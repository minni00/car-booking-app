import type { Booking, Settings } from '../types.js'

/**
 * ============================================================
 *  กติกาการใช้รถเกินเวลา (Overdue) — โมดูลกลาง ไม่มี I/O
 * ============================================================
 *  ใช้ร่วมกัน 2 ที่ (ตรรกะชุดเดียว ไม่ซ้ำซ้อน):
 *  1) ในแอป (โหมด mock เท่านั้น): bookingService เรียก runOverdueSweep ทุกครั้งที่โหลดข้อมูลการจอง
 *  2) Scheduled Task ฝั่งเซิร์ฟเวอร์: jobs/overdue-sweep.ts เรียกทุก 5 นาที — โหมด api ตรวจที่นี่ที่เดียว (รวม No-Show)
 *  เวลาในฐานข้อมูลเป็น ISO (UTC) — การเปรียบเทียบใช้ epoch ms จึงไม่ขึ้นกับ timezone
 *  ข้อความที่แสดงเวลาใช้ Asia/Bangkok เสมอ (เซิร์ฟเวอร์ที่รันเป็น UTC ก็ได้เวลาไทยถูกต้อง)
 */

export const TIMEZONE = 'Asia/Bangkok'

export const OVERDUE_DEFAULTS = {
  /** แจ้งเตือนครั้งเดียว เมื่อเกินกำหนดคืนรถครบกี่นาที — ไม่แจ้งก่อนถึงเวลา และไม่เตือนซ้ำ */
  overdueNotifyMinutes: 15,
  /** เตือนก่อนถึงเวลาคืนรถ (นาที) — และช่วงแสดงสถานะ "ใกล้ถึงเวลาคืน" ในแอป */
  returnReminderMinutes: 30,
  /** เตือนก่อนถึงเวลารับรถ (นาที) */
  pickupReminderMinutes: 30,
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

/** เวลาแจ้งเตือนตามที่แอดมินตั้ง (ไม่ได้ตั้ง = ค่าเริ่มต้น) — หน่วยนาที */
export function alertMinutes(s?: Partial<Settings> | null) {
  return {
    pickup: s?.pickupReminderMinutes ?? OVERDUE_DEFAULTS.pickupReminderMinutes,
    return: s?.returnReminderMinutes ?? OVERDUE_DEFAULTS.returnReminderMinutes,
    overdue: s?.overdueNotifyMinutes ?? OVERDUE_DEFAULTS.overdueNotifyMinutes,
  }
}
/** เหมือน alertMinutes แต่เป็นมิลลิวินาที */
export function alertTimes(s?: Partial<Settings> | null) {
  const m = alertMinutes(s)
  return { pickupBefore: m.pickup * MIN, returnBefore: m.return * MIN, notifyAfter: m.overdue * MIN }
}
const ms = (iso: string) => new Date(iso).getTime()

/** รถยังไม่ถูกคืน (กำลังใช้ หรือ เกินกำหนดคืน) */
export const isInUse = (b: Pick<Booking, 'status'>) => b.status === 'in_progress' || b.status === 'overdue'

/** แจ้งผู้รอคิวเมื่อใกล้เวลารับรถ 60 นาที (ทุกคิวของรถคันนั้น ไม่เฉพาะคิวถัดไป) */
export const WAIT_NOTICE_MS = 60 * MIN

/** มีคนใช้รถของคิวนี้อยู่ก่อนหน้า (เริ่มใช้แล้ว ยังไม่คืน — ยังไม่เกินเวลาก็นับ) */
export function carInUseBefore(b: Booking, all: Booking[], now = Date.now()): Booking | undefined {
  if (b.status !== 'upcoming' || now < ms(b.start) - WAIT_NOTICE_MS) return undefined
  return all.find((x) => x.carId === b.carId && x.id !== b.id && isInUse(x))
}

/** รถของคิวนี้ยังไม่ถูกคืน (ผู้ใช้ก่อนหน้าเลยกำหนดคืนแล้ว) */
export function waitingOn(b: Booking, all: Booking[], now = Date.now()): Booking | undefined {
  const prev = carInUseBefore(b, all, now)
  return prev && now > ms(prev.end) ? prev : undefined
}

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
export type TripNoticeKind = 'pickup_soon' | 'pickup_now' | 'return_due_soon' | 'return_due' | 'overdue' | 'overdue_repeat' | 'next_booking_delayed'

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
 * แจ้งผู้จอง (+ผู้ขับ ถ้าจองแทน) ครั้งเดียวต่อเหตุการณ์:
 * เวลาทั้งหมดตั้งได้ในหน้าตั้งค่า (ค่าเริ่มต้นในวงเล็บ)
 * - รอใช้รถ: ก่อนเวลารับรถ (30 นาที)
 * - กำลังใช้: ก่อนเวลาคืน (30 นาที) · เลยเวลาคืน → เปลี่ยนสถานะเป็น overdue ทันที (ยังไม่แจ้ง)
 * - เกินกำหนดครบ overdueNotifyMinutes (15 นาที) → แจ้งผู้ใช้และแอดมิน 1 ครั้ง
 * - เกินครบ 15 นาที และมีคิวถัดไปของรถคันเดียวกันใกล้เริ่ม (เวลาทับซ้อน) → แจ้งผู้จองคิวถัดไปและแอดมิน 1 ครั้ง
 * ข้ามเหตุการณ์ที่เลยมานานแล้ว (เช่น เปิดแอปหลังเวลารับรถ ไม่ส่ง "อีก 30 นาที" ย้อนหลัง)
 * เรียกซ้ำกี่ครั้งก็ได้ผลเท่าเดิม เพราะทุกการแจ้งเตือนมีตราประทับใน alerts (ผูกกับเวลาเริ่ม/คืน — แก้เวลาแล้วเตือนใหม่)
 */
export function planOverdueSweep(bookings: Booking[], settings: Partial<Settings>, now = Date.now()): SweepPlan {
  const { notifyAfter, pickupBefore, returnBefore } = alertTimes(settings)
  const at = new Date(now).toISOString()
  const updates: SweepUpdate[] = []
  const notices: TripNotice[] = []
  const overdueNow: Booking[] = []

  for (const b of bookings) {
    const start = ms(b.start)
    const end = ms(b.end)
    const created = b.createdAt ? ms(b.createdAt) : 0

    // ---- รอใช้รถ: เตือนก่อนรับรถ / ถึงเวลารับรถ ----
    if (b.status === 'upcoming') {
      const alerts = { ...b.alerts }
      let changed = false
      // จองไว้ก่อนช่วงเตือน (ไม่เตือนการจองที่เพิ่งสร้างใกล้เวลา)
      if (now >= start - pickupBefore && now < start && created < start - pickupBefore && alerts.pickupSoonFor !== b.start) {
        alerts.pickupSoonFor = b.start
        changed = true
        notices.push({ kind: 'pickup_soon', bookingId: b.id })
      }
      if (changed) updates.push({ id: b.id, expectStatus: 'upcoming', patch: { alerts } })
      continue
    }

    if (b.status !== 'in_progress' && b.status !== 'overdue') continue
    const alerts = { ...b.alerts }
    let changed = false
    const patch: Partial<Booking> = {}

    // ---- ก่อนเวลาคืน 30 นาที ----
    if (now >= end - returnBefore && now < end && alerts.dueSoonFor !== b.end) {
      alerts.dueSoonFor = b.end
      alerts.dueSoonAt = at
      changed = true
      notices.push({ kind: 'return_due_soon', bookingId: b.id })
    }
    if (now > end) {
      const late = now - end
      // ---- เกินกำหนด 15 นาที ----
      if (late >= notifyAfter) {
        overdueNow.push(b)
        if (!alerts.overdueCount) {
          Object.assign(alerts, { overdueAt: at, lastOverdueAt: at, overdueCount: 1, dueFor: b.end, dueSoonFor: b.end })
          changed = true
          notices.push({ kind: 'overdue', bookingId: b.id, overdueMinutes: Math.floor(late / MIN) })
        }
      }
      if (b.status === 'in_progress') {
        Object.assign(patch, { status: 'overdue', overdueSince: b.end })
        changed = true
      }
    }
    if (changed) updates.push({ id: b.id, expectStatus: b.status, patch: { ...patch, alerts } })
  }

  // คิวถัดไปของรถที่ยังไม่ถูกคืน
  const window = OVERDUE_DEFAULTS.nextBookingWindowMinutes * MIN
  for (const b of overdueNow) {
    const next = bookings
      .filter((x) => x.carId === b.carId && x.id !== b.id && x.status === 'upcoming' && ms(x.start) >= ms(b.start))
      .sort((x, y) => ms(x.start) - ms(y.start))[0]
    if (!next || ms(next.start) - now > window || next.alerts?.delayWarnedFor === b.id) continue
    const existing = updates.find((u) => u.id === next.id)
    if (existing) existing.patch.alerts = { ...existing.patch.alerts, delayWarnedAt: at, delayWarnedFor: b.id }
    else updates.push({ id: next.id, expectStatus: 'upcoming', patch: { alerts: { ...next.alerts, delayWarnedAt: at, delayWarnedFor: b.id } } })
    notices.push({ kind: 'next_booking_delayed', bookingId: next.id, relatedBookingId: b.id, overdueMinutes: Math.floor((now - ms(b.end)) / MIN) })
  }

  return { updates, notices }
}

/** สถานะที่ยังกันเวลารถอยู่ (รอใช้ / กำลังใช้ / เกินกำหนดคืน) — ใช้กรองตอนดึงข้อมูลเพื่อไม่ต้องโหลดประวัติทั้งหมด */
export const ACTIVE_STATUSES: Booking['status'][] = ['upcoming', 'in_progress', 'overdue']

/**
 * ตัดสิทธิ์ No-Show: ไม่มารับรถภายใน X นาทีหลังเวลาเริ่ม — คำนวณจากข้อมูลล้วน ๆ
 * - รถคันนั้นยังถูกใช้อยู่ (ผู้ใช้ก่อนหน้ายังไม่คืน) → ยังไม่ตัดสิทธิ์คิวที่รอ
 * - ผู้ใช้ก่อนหน้าคืนรถหลังเวลาเริ่มของคิวนี้ → นับ X นาทีใหม่ตั้งแต่เวลาที่คืนรถ
 * `bookings` ต้องมีรายการที่ยัง active + รายการที่คืนแล้วตั้งแต่ noShowSince() (ไม่ต้องใช้ประวัติทั้งหมด)
 */
export function planNoShows(bookings: Booking[], noShowMinutes: number, now = Date.now()): string[] {
  const cut: string[] = []
  for (const b of bookings) {
    if (b.status !== 'upcoming') continue
    const start = ms(b.start)
    if (now <= start + noShowMinutes * MIN) continue
    const sameCar = bookings.filter((x) => x.carId === b.carId && x.id !== b.id)
    if (sameCar.some((x) => isInUse(x))) continue
    const returnedAt = Math.max(start, ...sameCar.map((x) => (x.actualEnd ? ms(x.actualEnd) : 0)))
    if (now > returnedAt + noShowMinutes * MIN) cut.push(b.id)
  }
  return cut
}

/** สถานะแสดงผลของคิวที่ถึงเวลารับรถแล้วแต่ยังไม่กดเริ่มใช้ */
export type PickupState = { kind: 'due'; msLeft: number } | { kind: 'waiting' }

/**
 * ถึงเวลารับรถแล้วแต่ยังไม่เริ่มใช้ — คำนวณจากเวลาเท่านั้น (ไม่เปลี่ยนข้อมูล) · กติกาเดียวกับ planNoShows
 * - waiting = รอรถคืน: ผู้ใช้ก่อนหน้ายังไม่คืนรถ → ยังไม่ถูกตัดสิทธิ์
 * - due = ถึงเวลารับรถ: msLeft = เวลาที่เหลือก่อนตัดสิทธิ์ No-Show (นับใหม่จากเวลาที่คนก่อนคืนรถ ถ้าคืนหลังเวลาเริ่ม)
 * - null = ยังไม่ถึงเวลา หรือไม่ใช่คิวที่รอใช้รถ
 * `others` = รายการ active + ที่เพิ่งคืนรถ (bookingService.pickupContext)
 */
export function pickupState(b: Booking, others: Booking[], noShowMinutes: number, now = Date.now()): PickupState | null {
  if (b.status !== 'upcoming' || now < ms(b.start)) return null
  const sameCar = others.filter((x) => x.carId === b.carId && x.id !== b.id)
  if (sameCar.some((x) => isInUse(x))) return { kind: 'waiting' }
  const from = Math.max(ms(b.start), ...sameCar.map((x) => (x.actualEnd ? ms(x.actualEnd) : 0)))
  return { kind: 'due', msLeft: Math.max(0, from + noShowMinutes * MIN - now) }
}

/** คิวที่เลยเวลาเริ่มแล้วเก่าสุด — ใช้ดึงเฉพาะรายการที่คืนรถหลังเวลานี้ (undefined = ไม่มีคิวที่ต้องตรวจ No-Show) */
export function noShowSince(active: Booking[], noShowMinutes: number, now = Date.now()): string | undefined {
  const due = active.filter((b) => b.status === 'upcoming' && now > ms(b.start) + noShowMinutes * MIN).map((b) => b.start)
  return due.length ? due.sort()[0] : undefined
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
  /** ผู้รับ: driver = ผู้ขับ (คนที่ใช้รถ), driver_admins = ผู้ขับ + แอดมิน, next = ผู้ขับคิวถัดไป */
  audience: 'driver' | 'driver_admins' | 'next'
}

export function noticeContent(n: TripNotice, ctx: { booking: Booking; related?: Booking; carLabel: string; driverName: string; overdueDriverName?: string; now?: number; parkingSpot?: string; keyLocation?: string; noShowMinutes?: number; overdueNotifyMinutes?: number }): NoticeContent {
  const b = ctx.booking
  const now = ctx.now ?? Date.now()
  const tag = '[FleetGo MCS]'
  const pickupRows: Array<[string, string]> = [
    ['รถ', ctx.carLabel],
    ['เวลาจอง', `${fmtBangkok(b.start, true)} – ${fmtBangkok(b.end)} น.`],
    ...(ctx.parkingSpot ? [['จุดจอดรถ', ctx.parkingSpot] as [string, string]] : []),
    ...(ctx.keyLocation ? [['จุดรับกุญแจ', ctx.keyLocation] as [string, string]] : []),
  ]
  if (n.kind === 'pickup_soon') {
    const left = Math.max(1, Math.round((ms(b.start) - now) / MIN))
    return {
      audience: 'driver',
      subject: `${tag} อีก ${left} นาทีถึงเวลารับรถ ${ctx.carLabel}`,
      heading: 'ใกล้ถึงเวลารับรถ',
      intro: `อีกประมาณ ${left} นาทีจะถึงเวลารับรถที่คุณจองไว้ (${fmtBangkok(b.start)} น.)`,
      rows: pickupRows,
      note: 'ถึงจุดจอดแล้วกด "เริ่มใช้รถ" ในแอป · หากไม่ใช้แล้ว กรุณายกเลิกเพื่อให้คนอื่นจองได้',
    }
  }
  if (n.kind === 'pickup_now') {
    return {
      audience: 'driver',
      subject: `${tag} ถึงเวลารับรถแล้ว · ${ctx.carLabel}`,
      heading: 'ถึงเวลารับรถแล้ว',
      intro: `ถึงเวลารับรถที่คุณจองไว้แล้ว กรุณากด "เริ่มใช้รถ" ในแอปภายใน ${ctx.noShowMinutes ?? 30} นาที`,
      rows: pickupRows,
      note: `หากไม่เริ่มใช้รถภายใน ${ctx.noShowMinutes ?? 30} นาที ระบบจะตัดสิทธิ์ (No-Show) และปล่อยคิวให้ผู้อื่น`,
    }
  }
  if (n.kind === 'return_due_soon') {
    const left = Math.max(1, Math.round((ms(b.end) - now) / MIN))
    return {
      audience: 'driver',
      subject: `${tag} อีก ${left} นาทีถึงเวลาคืนรถ ${ctx.carLabel}`,
      heading: 'ใกล้ถึงเวลาคืนรถ',
      intro: `อีกประมาณ ${left} นาทีจะถึงเวลาคืนรถ (${fmtBangkok(b.end)} น.)`,
      rows: [['รถ', ctx.carLabel], ['เวลาคืนตามกำหนด', `${fmtBangkok(b.end, true)} น.`]],
      note: 'หากต้องการใช้ต่อ กด "ขอขยายเวลาคืนรถ" ในแอป ระบบอนุมัติอัตโนมัติถ้าไม่ชนคิวถัดไป',
    }
  }
  if (n.kind === 'return_due') {
    return {
      audience: 'driver',
      subject: `${tag} ถึงกำหนดคืนรถแล้ว · ${ctx.carLabel}`,
      heading: 'ถึงกำหนดคืนรถแล้ว',
      intro: `ถึงเวลาคืนรถตามที่จองไว้แล้ว (${fmtBangkok(b.end)} น.) กรุณาคืนรถและกด "ยืนยันคืนรถ" ในแอป`,
      rows: [['รถ', ctx.carLabel], ['เวลาคืนตามกำหนด', `${fmtBangkok(b.end, true)} น.`]],
      note: `หากเกินเวลา ${ctx.overdueNotifyMinutes ?? OVERDUE_DEFAULTS.overdueNotifyMinutes} นาที ระบบจะแจ้งแอดมิน · ต้องการใช้ต่อ ขอขยายเวลาในแอปได้`,
    }
  }
  if (n.kind === 'next_booking_delayed') {
    const over = ctx.related
    return {
      audience: 'next',
      subject: `${tag} เวลาจองทับซ้อน · ${ctx.carLabel} ยังไม่ถูกคืน ก่อนคิว ${fmtBangkok(b.start)} น.`,
      heading: 'รายการจองเวลาทับซ้อน',
      intro: `รถที่จองไว้ยังอยู่กับผู้ใช้ก่อนหน้าและเกินเวลาคืนแล้ว ทำให้เวลาทับกับคิวของคุณ ณ ${fmtBangkok(b.start)} น. — รอรถคันนี้ หรือเปลี่ยนรถในแอปได้ (ระหว่างรอไม่ถูกตัดสิทธิ์)`,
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
    subject: `${tag} ${repeat ? `(เตือนครั้งที่ ${b.alerts?.overdueCount ?? 2}) ` : ''}ใช้รถเกินเวลา ${over} · ${ctx.carLabel}`,
    heading: 'ใช้รถเกินเวลาที่กำหนด',
    intro: `${ctx.driverName} ยังไม่คืนรถ และเลยเวลาคืนตามกำหนดแล้ว ${over}`,
    rows: [['เลขที่จอง', b.id.toUpperCase()], ['รถ', ctx.carLabel], ['เวลาคืนตามกำหนด', `${fmtBangkok(b.end, true)} น.`], ['เกินมาแล้ว', over]],
    note: 'กรุณาคืนรถโดยเร็ว หรือกดขอขยายเวลาในแอป (ขยายได้เมื่อไม่ชนคิวถัดไป) — แจ้งแอดมินแล้ว',
  }
}
