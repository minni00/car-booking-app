import type { Booking, Settings } from '../types.js'

/**
 * ============================================================
 *  กติกาการใช้รถเกินเวลา (Overdue) — โมดูลกลาง ไม่มี I/O
 * ============================================================
 *  ใช้ร่วมกัน 2 ที่ (ตรรกะชุดเดียว ไม่ซ้ำซ้อน):
 *  1) ในแอป: bookingService เรียก runOverdueSweep ทุกครั้งที่โหลดข้อมูลการจอง (เหมือนการตัดสิทธิ์ No-Show)
 *  2) Scheduled Task ฝั่งเซิร์ฟเวอร์: jobs/overdue-sweep.ts เรียกฟังก์ชันเดียวกันทุก 5 นาที แม้ไม่มีใครเปิดแอป
 *  เวลาในฐานข้อมูลเป็น ISO (UTC) — การเปรียบเทียบใช้ epoch ms จึงไม่ขึ้นกับ timezone
 *  ข้อความที่แสดงเวลาใช้ Asia/Bangkok เสมอ (เซิร์ฟเวอร์ที่รันเป็น UTC ก็ได้เวลาไทยถูกต้อง)
 */

export const TIMEZONE = 'Asia/Bangkok'

export const OVERDUE_DEFAULTS = {
  /** เตือนก่อนถึงเวลาคืนรถ (นาที) */
  returnReminderMinutes: 30,
  /** เตือนซ้ำเมื่อยังไม่คืนรถ ทุก ๆ (นาที) */
  overdueRepeatMinutes: 30,
  /** เตือนซ้ำสูงสุดกี่ครั้ง (กันส่งไม่รู้จบ) */
  overdueRepeatMax: 8,
  /** แจ้งคิวถัดไปเมื่อคิวนั้นจะเริ่มภายใน (นาที) */
  nextBookingWindowMinutes: 120,
  /** รถที่เกินกำหนด: กันเวลาเพิ่มจากตอนนี้ไม่ให้จองทับ (นาที) */
  holdMinutes: 30,
} as const

const MIN = 60_000
const ms = (iso: string) => new Date(iso).getTime()

/** รถยังไม่ถูกคืน (กำลังใช้ หรือ เกินกำหนดคืน) */
export const isInUse = (b: Pick<Booking, 'status'>) => b.status === 'in_progress' || b.status === 'overdue'

/** ระยะเวลาที่เกินกำหนด (ms): กำลังใช้อยู่ = ถึงตอนนี้, คืนแล้ว = ตามที่บันทึก */
export function overdueMs(b: Pick<Booking, 'status' | 'end' | 'actualEnd' | 'overdueMinutes'>, now = Date.now()): number {
  if (isInUse(b)) return Math.max(0, now - ms(b.end))
  if (b.status === 'completed') {
    if (b.overdueMinutes != null) return b.overdueMinutes * MIN
    return b.actualEnd ? Math.max(0, ms(b.actualEnd) - ms(b.end)) : 0
  }
  return 0
}

/** "1 ชม. 25 นาที" / "40 นาที" */
export function fmtOverdue(value: number): string {
  const total = Math.max(0, Math.floor(value / MIN))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (!h) return `${m} นาที`
  return m ? `${h} ชม. ${m} นาที` : `${h} ชม.`
}

/** เวลาไทยเสมอ ไม่ขึ้นกับ timezone ของเครื่อง เช่น "16:00" หรือ "28 พ.ย. 16:00" */
export function fmtBangkok(iso: string | number, withDate = false): string {
  const parts = new Intl.DateTimeFormat('th-TH', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false, ...(withDate ? { day: 'numeric', month: 'short' } : {}) }).formatToParts(new Date(iso))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const time = `${get('hour')}:${get('minute')}`
  return withDate ? `${get('day')} ${get('month')} ${time}` : time
}

// ---------------- แผนการตรวจ ----------------
export type TripNoticeKind = 'return_due_soon' | 'overdue' | 'overdue_repeat' | 'next_booking_delayed'

export interface TripNotice {
  kind: TripNoticeKind
  /** การจองที่ถูกประทับตรา (คิวถัดไป สำหรับ next_booking_delayed) */
  bookingId: string
  /** การจองที่เกินกำหนด (สำหรับ next_booking_delayed) */
  relatedBookingId?: string
  overdueMinutes?: number
}

export interface SweepUpdate {
  id: string
  patch: Partial<Booking>
  /** อัปเดตเฉพาะเมื่อสถานะยังเป็นค่านี้ (กันเปลี่ยนสถานะซ้ำ/ชนกับการคืนรถพร้อมกัน) */
  expectStatus: Booking['status']
}

export interface SweepPlan {
  updates: SweepUpdate[]
  notices: TripNotice[]
}

/**
 * วางแผนการตรวจ ณ เวลา now — คำนวณจากข้อมูลล้วน ๆ (ไม่แก้ข้อมูลเอง)
 * - in_progress ใกล้ถึงเวลาคืน → เตือนผู้ใช้ 1 ครั้งต่อเวลาคืน
 * - in_progress เลยเวลาคืน → เปลี่ยนเป็น overdue + เตือนผู้ใช้และแอดมิน
 * - overdue → เตือนซ้ำทุก overdueRepeatMinutes (ไม่เกิน overdueRepeatMax ครั้ง)
 * - overdue และมีคิวถัดไปของรถคันเดียวกันใกล้เริ่ม → แจ้งผู้จองคิวถัดไปและแอดมิน 1 ครั้ง
 * ไม่แตะการจองที่คืนแล้ว/ยกเลิก/No-Show/รอใช้รถ (ยกเว้นประทับตราแจ้งคิวถัดไป)
 * เรียกซ้ำกี่ครั้งก็ได้ผลเท่าเดิม เพราะทุกการแจ้งเตือนมีตราประทับใน alerts
 */
export function planOverdueSweep(bookings: Booking[], settings: Partial<Settings>, now = Date.now()): SweepPlan {
  const remind = (settings.returnReminderMinutes ?? OVERDUE_DEFAULTS.returnReminderMinutes) * MIN
  const repeat = (settings.overdueRepeatMinutes ?? OVERDUE_DEFAULTS.overdueRepeatMinutes) * MIN
  const at = new Date(now).toISOString()
  const updates: SweepUpdate[] = []
  const notices: TripNotice[] = []
  const overdueNow: Booking[] = []

  for (const b of bookings) {
    const end = ms(b.end)
    if (b.status === 'in_progress') {
      if (now > end) {
        updates.push({ id: b.id, expectStatus: 'in_progress', patch: { status: 'overdue', overdueSince: b.end, alerts: { ...b.alerts, overdueAt: at, lastOverdueAt: at, overdueCount: 1 } } })
        notices.push({ kind: 'overdue', bookingId: b.id, overdueMinutes: Math.floor((now - end) / MIN) })
        overdueNow.push(b)
      } else if (remind > 0 && now >= end - remind && b.alerts?.dueSoonFor !== b.end) {
        updates.push({ id: b.id, expectStatus: 'in_progress', patch: { alerts: { ...b.alerts, dueSoonAt: at, dueSoonFor: b.end } } })
        notices.push({ kind: 'return_due_soon', bookingId: b.id })
      }
    } else if (b.status === 'overdue') {
      overdueNow.push(b)
      const last = b.alerts?.lastOverdueAt ? ms(b.alerts.lastOverdueAt) : 0
      const count = b.alerts?.overdueCount ?? 0
      if (repeat > 0 && now - last >= repeat && count < OVERDUE_DEFAULTS.overdueRepeatMax) {
        updates.push({ id: b.id, expectStatus: 'overdue', patch: { alerts: { ...b.alerts, lastOverdueAt: at, overdueCount: count + 1 } } })
        notices.push({ kind: 'overdue_repeat', bookingId: b.id, overdueMinutes: Math.floor((now - end) / MIN) })
      }
    }
  }

  // คิวถัดไปของรถที่ยังไม่ถูกคืน
  const window = OVERDUE_DEFAULTS.nextBookingWindowMinutes * MIN
  for (const b of overdueNow) {
    const next = bookings
      .filter((x) => x.carId === b.carId && x.id !== b.id && x.status === 'upcoming' && ms(x.start) >= ms(b.start))
      .sort((x, y) => ms(x.start) - ms(y.start))[0]
    if (!next || ms(next.start) - now > window || next.alerts?.delayWarnedFor === b.id) continue
    updates.push({ id: next.id, expectStatus: 'upcoming', patch: { alerts: { ...next.alerts, delayWarnedAt: at, delayWarnedFor: b.id } } })
    notices.push({ kind: 'next_booking_delayed', bookingId: next.id, relatedBookingId: b.id, overdueMinutes: Math.floor((now - ms(b.end)) / MIN) })
  }

  return { updates, notices }
}

// ---------------- ตัวรันการตรวจ (ใช้กับ adapter ใดก็ได้) ----------------
export interface OverdueAdapter {
  listBookings(): Promise<Booking[]>
  getSettings(): Promise<Partial<Settings>>
  /** อัปเดตแบบมีเงื่อนไข — คืน false ถ้าสถานะเปลี่ยนไปแล้ว (เช่นเพิ่งคืนรถ) */
  updateBooking(id: string, patch: Partial<Booking>, expectStatus: Booking['status']): Promise<boolean>
  notify(notice: TripNotice, booking: Booking, related?: Booking): Promise<void>
}

/** ตรวจและบันทึกผล: อัปเดตสถานะ/ตราประทับก่อน แล้วค่อยส่งแจ้งเตือนเฉพาะรายการที่อัปเดตสำเร็จ */
export async function runOverdueSweep(adapter: OverdueAdapter, now = Date.now()): Promise<SweepPlan> {
  const [bookings, settings] = await Promise.all([adapter.listBookings(), adapter.getSettings()])
  const plan = planOverdueSweep(bookings, settings, now)
  if (!plan.updates.length) return plan
  const applied = new Set<string>()
  for (const u of plan.updates) if (await adapter.updateBooking(u.id, u.patch, u.expectStatus)) applied.add(u.id)
  const byId = new Map(bookings.map((b) => [b.id, b]))
  for (const n of plan.notices) {
    if (!applied.has(n.bookingId)) continue
    const booking = byId.get(n.bookingId)
    if (!booking) continue
    const patch = plan.updates.find((u) => u.id === n.bookingId)?.patch
    try {
      await adapter.notify(n, { ...booking, ...patch }, n.relatedBookingId ? byId.get(n.relatedBookingId) : undefined)
    } catch {
      // ส่งแจ้งเตือนไม่สำเร็จไม่กระทบสถานะ
    }
  }
  return plan
}

// ---------------- ข้อความแจ้งเตือน (ใช้ทั้งแอปและ Scheduled Task) ----------------
export interface NoticeContent {
  subject: string
  heading: string
  intro: string
  rows: Array<[string, string]>
  note: string
  /** ผู้รับ: driver = ผู้จอง+ผู้ขับ, driver_admins = + แอดมิน, next_admins = ผู้จองคิวถัดไป + แอดมิน */
  audience: 'driver' | 'driver_admins' | 'next_admins'
}

export function noticeContent(n: TripNotice, ctx: { booking: Booking; related?: Booking; carLabel: string; driverName: string; overdueDriverName?: string; now?: number }): NoticeContent {
  const b = ctx.booking
  const now = ctx.now ?? Date.now()
  const tag = '[FleetGo MCS]'
  if (n.kind === 'return_due_soon') {
    const left = Math.max(0, Math.round((ms(b.end) - now) / MIN))
    return {
      audience: 'driver',
      subject: `${tag} อีก ${left} นาทีถึงเวลาคืนรถ ${ctx.carLabel}`,
      heading: 'ใกล้ถึงเวลาคืนรถ',
      intro: `เรียน คุณ${ctx.driverName} อีกประมาณ ${left} นาทีจะถึงเวลาคืนรถตามที่จองไว้`,
      rows: [['เลขที่จอง', b.id.toUpperCase()], ['รถ', ctx.carLabel], ['เวลาคืนตามกำหนด', `${fmtBangkok(b.end, true)} น.`]],
      note: 'หากต้องการใช้ต่อ กด "ขอขยายเวลาคืนรถ" ในแอป ระบบจะอนุมัติอัตโนมัติถ้าไม่ชนคิวถัดไป',
    }
  }
  if (n.kind === 'next_booking_delayed') {
    const over = ctx.related
    return {
      audience: 'next_admins',
      subject: `${tag} รถ ${ctx.carLabel} ที่คุณจองไว้ ${fmtBangkok(b.start)} น. ยังไม่ถูกคืน`,
      heading: 'รถที่จองไว้ยังไม่ถูกคืน',
      intro: `เรียน คุณ${ctx.driverName} รถที่คุณจองไว้ยังอยู่กับผู้ใช้ก่อนหน้า และเกินเวลาคืนแล้ว แอดมินได้รับแจ้งแล้ว`,
      rows: [
        ['เลขที่จองของคุณ', b.id.toUpperCase()],
        ['รถ', ctx.carLabel],
        ['เวลาจองของคุณ', `${fmtBangkok(b.start, true)} – ${fmtBangkok(b.end)} น.`],
        ['ผู้ใช้ก่อนหน้า', ctx.overdueDriverName ?? '-'],
        ['ควรคืนเมื่อ', over ? `${fmtBangkok(over.end, true)} น. (เกินมา ${fmtOverdue((n.overdueMinutes ?? 0) * MIN)})` : '-'],
      ],
      note: 'แอดมินอาจเปลี่ยนรถคันอื่นให้ หากมีการเปลี่ยนแปลงระบบจะแจ้งอีกครั้ง',
    }
  }
  const repeat = n.kind === 'overdue_repeat'
  const over = fmtOverdue((n.overdueMinutes ?? 0) * MIN)
  return {
    audience: 'driver_admins',
    subject: `${tag} ${repeat ? `(เตือนครั้งที่ ${b.alerts?.overdueCount ?? 2}) ` : ''}เกินกำหนดคืนรถ ${over} · ${ctx.carLabel}`,
    heading: 'เกินกำหนดคืนรถ',
    intro: `เรียน คุณ${ctx.driverName} รถยังไม่ถูกคืนและเลยเวลาคืนตามกำหนดแล้ว ${over}`,
    rows: [['เลขที่จอง', b.id.toUpperCase()], ['รถ', ctx.carLabel], ['เวลาคืนตามกำหนด', `${fmtBangkok(b.end, true)} น.`], ['เกินมาแล้ว', over]],
    note: 'กรุณาคืนรถโดยเร็ว หรือกดขอขยายเวลาในแอป (ขยายได้เมื่อไม่ชนคิวถัดไป) — แจ้งแอดมินแล้ว',
  }
}
