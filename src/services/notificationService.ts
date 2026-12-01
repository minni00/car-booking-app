import { config } from '../config'
import { fmtDateShort, fmtTime } from '../lib/date'
import type { Booking, Car, TripIssue, User } from '../types'
import { db, getAuthToken, newId } from './dataSource'
import { emitChange } from './events'
import { isStaffRole } from './roles'
import { settingsService } from './settingsService'
import { noticeContent, type TripNotice } from './overdueRules'

/**
 * แจ้งเตือน — ตอนนี้แจ้งผ่านแอปอย่างเดียว (config.emailEnabled = false): บันทึกข้อความไว้ให้กระดิ่งในแอปแสดง ไม่ส่งอีเมลออก
 * เมื่อเปิด VITE_EMAIL_ENABLED=true จะส่งอีเมลด้วยตามนี้
 * - โหมด mock: สร้างอีเมลจริง (หัวเรื่อง/เนื้อหา/ผู้รับ) แล้วเก็บใน "กล่องอีเมลทดสอบ" ในเครื่อง (ยังไม่ส่งออกจริง)
 * - ตั้ง VITE_MAIL_API_URL: POST {mailApiUrl}/notifications/email → jobs/mail-server.ts ส่งจริงผ่าน Microsoft 365 ถึงอีเมลที่กรอกในรายชื่อพนักงาน
 * - โหมด api : POST {apiBaseUrl}/notifications/email → เซิร์ฟเวอร์ส่งจริง (เช่น Azure Communication Services / Microsoft Graph)
 * การส่งไม่สำเร็จจะไม่ทำให้การจอง/ขยายเวลาล้มเหลว
 */

export type EmailKind =
  // ผู้จอง
  | 'booking_confirmed'
  | 'booking_updated'
  | 'booking_cancelled'
  | 'car_unavailable'
  | 'car_changed'
  | 'extension_approved'
  | 'trip_reminder'
  | 'trip_alert'
  | 'car_returned'
  // แอดมิน / ผู้ดูแล
  | 'no_show'
  | 'car_problem'
  | 'issue_reported'

/** แจ้งเตือนที่ส่งถึงแอดมิน/ผู้ดูแลเท่านั้น (กระดิ่งพาไปหน้าแอดมิน) */
export const ADMIN_KINDS: ReadonlySet<EmailKind> = new Set<EmailKind>(['no_show', 'car_problem', 'issue_reported'])

export interface EmailMessage {
  id: string
  kind: EmailKind
  bookingId: string
  to: string[]
  cc: string[]
  subject: string
  text: string
  html: string
  /** sent = เซิร์ฟเวอร์รับส่งแล้ว, test = โหมดทดสอบ (เก็บในเครื่อง), failed = ส่งไม่สำเร็จ */
  status: 'sent' | 'test' | 'failed'
  error?: string
  createdAt: string
}

const OUTBOX_KEY = 'fleetgo.outbox'
const OUTBOX_LIMIT = 200

function readOutbox(): EmailMessage[] {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]') as EmailMessage[]
  } catch {
    return []
  }
}

function saveOutbox(msg: EmailMessage): void {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([msg, ...readOutbox()].slice(0, OUTBOX_LIMIT)))
  } catch {
    // พื้นที่เต็ม — ข้ามการเก็บประวัติ ไม่กระทบการจอง
  }
  emitChange('outbox')
}

async function deliver(draft: Omit<EmailMessage, 'id' | 'status' | 'createdAt'>): Promise<EmailMessage> {
  const msg: EmailMessage = { ...draft, id: newId('mail'), status: 'test', createdAt: new Date().toISOString() }
  const base = !config.emailEnabled ? '' : config.mailApiUrl || (config.dataSource === 'api' ? config.apiBaseUrl : '')
  if (base) {
    try {
      const token = await getAuthToken()
      const res = await fetch(`${base}/notifications/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ to: msg.to, cc: msg.cc, subject: msg.subject, text: msg.text, html: msg.html, kind: msg.kind, bookingId: msg.bookingId }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? `API ${res.status}`)
      }
      msg.status = 'sent'
    } catch (err) {
      msg.status = 'failed'
      msg.error = err instanceof Error ? err.message : String(err)
    }
  }
  saveOutbox(msg)
  return msg
}

// ---------- เนื้อหาอีเมล ----------
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c])
const tripUrl = (id: string) => `${config.webUrl || location.origin}/trip/${id}`
const range = (b: Booking) => `${fmtDateShort(b.start)} · ${fmtTime(b.start)}–${fmtTime(b.end)} น.`

function render(opts: { heading: string; intro: string; rows: Array<[string, string]>; note?: string; bookingId: string }): { html: string; text: string } {
  const td = 'padding:10px 0;border-bottom:1px solid #e2e7ee;font-size:14px;vertical-align:top'
  const rows = opts.rows.map(([k, v]) => `<tr><td style="${td};color:#5b6678;width:38%">${esc(k)}</td><td style="${td};color:#0b1f3a;font-weight:600">${esc(v)}</td></tr>`).join('')
  const html = `<!doctype html><html lang="th"><body style="margin:0;padding:0;background:#f3f5f8">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f8;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e2e7ee;border-radius:12px;font-family:'IBM Plex Sans Thai',Tahoma,Arial,sans-serif">
<tr><td style="background:#003d7c;border-radius:12px 12px 0 0;padding:18px 24px"><span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#fad407;vertical-align:middle"></span><span style="color:#ffffff;font-size:17px;font-weight:700;vertical-align:middle;margin-left:8px">FleetGo MCS</span></td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0;color:#0b1f3a;font-size:20px;line-height:1.4">${esc(opts.heading)}</h1>
<p style="margin:8px 0 16px;color:#5b6678;font-size:14px;line-height:1.6">${esc(opts.intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e2e7ee">${rows}</table>
${opts.note ? `<p style="margin:16px 0 0;color:#5b6678;font-size:13px;line-height:1.6">${esc(opts.note)}</p>` : ''}
<p style="margin:24px 0 0"><a href="${esc(tripUrl(opts.bookingId))}" style="display:inline-block;background:#003d7c;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 20px;border-radius:10px">ดูรายละเอียดการจอง</a></p>
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e2e7ee;color:#8a94a6;font-size:12px">อีเมลนี้ส่งอัตโนมัติจากระบบจองรถองค์กร FleetGo MCS · เลขที่จอง ${esc(opts.bookingId.toUpperCase())}</td></tr>
</table></td></tr></table></body></html>`
  const text = [opts.heading, '', opts.intro, '', ...opts.rows.map(([k, v]) => `${k}: ${v}`), ...(opts.note ? ['', opts.note] : []), '', `ดูรายละเอียด: ${tripUrl(opts.bookingId)}`].join('\n')
  return { html, text }
}

async function context(b: Booking): Promise<{ car?: Car; booker?: User; driver?: User }> {
  const [car, booker, driver] = await Promise.all([db.get('cars', b.carId), db.get('users', b.bookedById), db.get('users', b.driverId)])
  return { car, booker, driver }
}

/** ผู้รับ: ผู้จอง (to) + ผู้ขับขี่ถ้าเป็นคนละคน (cc) */
function recipients(booker?: User, driver?: User): { to: string[]; cc: string[] } | null {
  const to = booker?.email ? [booker.email] : []
  const cc = driver?.email && driver.email !== booker?.email ? [driver.email] : []
  if (!to.length && !cc.length) return null
  return to.length ? { to, cc } : { to: cc, cc: [] }
}

const carLabel = (car?: Car) => (car ? `${car.brand} ${car.model} · ${car.plate}` : '-')

/** อีเมลแอดมิน/ผู้ดูแลทั้งหมด */
async function adminEmails(): Promise<string[]> {
  return (await db.list('users')).filter((u) => isStaffRole(u.role) && u.email).map((u) => u.email)
}

/** ผู้จอง/ผู้ขับ ยกเว้นคนที่ทำรายการเอง (ไม่แจ้งสิ่งที่ตัวเองเพิ่งทำ) */
function others(people: Array<User | undefined>, actorId?: string): { to: string[]; cc: string[] } | null {
  const emails = [...new Set(people.filter((u): u is User => !!u?.email && u.id !== actorId).map((u) => u.email))]
  return emails.length ? { to: emails.slice(0, 1), cc: emails.slice(1) } : null
}

/** ส่งถึงแอดมินอย่างเดียว */
async function toAdmins(draft: { kind: EmailKind; bookingId: string; subject: string; heading: string; intro: string; rows: Array<[string, string]>; note?: string }): Promise<EmailMessage | null> {
  const admins = await adminEmails()
  if (!admins.length) return null
  const { html, text } = render({ heading: draft.heading, intro: draft.intro, rows: draft.rows, note: draft.note, bookingId: draft.bookingId })
  return deliver({ kind: draft.kind, bookingId: draft.bookingId, to: admins, cc: [], subject: draft.subject, html, text })
}

export const notificationService = {
  /** จองรถสำเร็จ → ผู้จอง · ถ้าจองแทน แจ้งผู้ขับที่ถูกจองให้แยกอีกข้อความ */
  async bookingConfirmed(b: Booking): Promise<EmailMessage | null> {
    const { car, booker, driver } = await context(b)
    const proxy = !!driver && !!booker && driver.id !== booker.id
    const rows: Array<[string, string]> = [
      ['รถ', carLabel(car)],
      ['วันเวลา', range(b)],
      ...(proxy ? [['ผู้ขับขี่', driver?.name ?? '-'] as [string, string]] : []),
      ['วัตถุประสงค์', b.purpose],
      ['จุดจอดรถ', car?.parkingSpot ?? '-'],
      ['จุดรับกุญแจ', car?.keyLocation ?? '-'],
    ]
    const note = 'ระบบจะเตือนก่อนเวลารับรถ 30 นาที · หากไม่เริ่มใช้รถภายในเวลาที่กำหนด ระบบจะตัดสิทธิ์และปล่อยคิวอัตโนมัติ'
    // ผู้จอง: จองรถสำเร็จ
    let sent: EmailMessage | null = null
    if (booker?.email) {
      const { html, text } = render({ heading: 'จองรถสำเร็จ', intro: proxy ? `จองรถให้คุณ${driver?.name ?? '-'} เรียบร้อยแล้ว` : 'การจองของคุณได้รับการยืนยันแล้ว', rows, note, bookingId: b.id })
      sent = await deliver({ kind: 'booking_confirmed', bookingId: b.id, to: [booker.email], cc: [], subject: `[FleetGo MCS] จองรถสำเร็จ · ${car?.plate ?? ''} ${range(b)}`, html, text })
    }
    // ผู้ขับที่ถูกจองให้: มีการจองรถให้คุณ
    if (proxy && driver?.email && driver.email !== booker?.email) {
      const { html, text } = render({ heading: 'มีการจองรถให้คุณ', intro: `คุณ${booker?.name ?? '-'} จองรถให้คุณเป็นผู้ขับ`, rows, note, bookingId: b.id })
      sent = await deliver({ kind: 'booking_confirmed', bookingId: b.id, to: [driver.email], cc: [], subject: `[FleetGo MCS] ${booker?.name ?? '-'} จองรถให้คุณ · ${car?.plate ?? ''} ${range(b)}`, html, text })
    }
    return sent
  },

  /** ยกเลิกการจอง → แจ้งผู้จองและผู้ขับ (รวมคนที่ยกเลิกเอง) พร้อมระบุว่าใครยกเลิก */
  async bookingCancelled(b: Booking, cancelledById?: string): Promise<EmailMessage | null> {
    const { car, booker, driver } = await context(b)
    const r = others([booker, driver])
    if (!r) return null
    const by = cancelledById ? await db.get('users', cancelledById) : undefined
    const { html, text } = render({
      heading: 'ยกเลิกการจองรถแล้ว',
      intro: `การจองรถด้านล่างถูกยกเลิก${by ? `โดย คุณ${by.name}` : ''} และปล่อยคิวให้ผู้อื่นจองแล้ว`,
      rows: [
        ['รถ', carLabel(car)],
        ['วันเวลา', range(b)],
        ['ผู้จอง', booker?.name ?? '-'],
        ['ผู้ขับขี่', driver?.name ?? '-'],
        ['วัตถุประสงค์', b.purpose],
      ],
      note: 'หากยังต้องการใช้รถ กรุณาจองใหม่ในแอป',
      bookingId: b.id,
    })
    const who = by ? ` โดย ${by.name}` : ''
    return deliver({ kind: 'booking_cancelled', bookingId: b.id, ...r, subject: `[FleetGo MCS] ยกเลิกการจองรถ ${car?.plate ?? ''} · ${range(b)}${who}`, html, text })
  },

  /** แก้ไขรายละเอียดการจอง → แจ้งผู้จองและผู้ขับ (รวมคนที่แก้เอง และผู้ขับเดิมถ้าเปลี่ยนคน) พร้อมสรุปสิ่งที่เปลี่ยน */
  async bookingUpdated(b: Booking, prev: Booking, editedById?: string): Promise<EmailMessage | null> {
    const [{ car, booker, driver }, prevCar, prevDriver, by] = await Promise.all([
      context(b),
      prev.carId !== b.carId ? db.get('cars', prev.carId) : Promise.resolve(undefined),
      prev.driverId !== b.driverId ? db.get('users', prev.driverId) : Promise.resolve(undefined),
      editedById ? db.get('users', editedById) : Promise.resolve(undefined),
    ])
    const r = others([booker, driver, prevDriver])
    if (!r) return null
    const changes: Array<[string, string]> = []
    if (prev.start !== b.start || prev.end !== b.end) changes.push(['เวลา', `${range(prev)} → ${range(b)}`])
    if (prevCar) changes.push(['รถ', `${carLabel(prevCar)} → ${carLabel(car)}`])
    if (prevDriver) changes.push(['ผู้ขับขี่', `${prevDriver.name} → ${driver?.name ?? '-'}`])
    if (prev.purpose !== b.purpose) changes.push(['วัตถุประสงค์', b.purpose])
    if (prev.passengers !== b.passengers) changes.push(['ผู้โดยสาร', `${b.passengers} คน`])
    if ((prev.destination?.label ?? '') !== (b.destination?.label ?? '')) changes.push(['ปลายทาง', b.destination?.label || 'ไม่ระบุ'])
    if (!changes.length) return null
    const { html, text } = render({
      heading: 'แก้ไขรายละเอียดการจองแล้ว',
      intro: `การจองของคุณถูกแก้ไข${by ? `โดย คุณ${by.name}` : ''}`,
      rows: [['รถ', carLabel(car)], ['วันเวลา', range(b)], ...changes.map(([k, v]) => [`เปลี่ยน${k}`, v] as [string, string])],
      note: 'ตรวจรายละเอียดล่าสุดได้ในแอป',
      bookingId: b.id,
    })
    return deliver({ kind: 'booking_updated', bookingId: b.id, ...r, subject: `[FleetGo MCS] แก้ไขการจอง · ${changes.map(([k]) => k).join(' · ')}${by ? ` โดย ${by.name}` : ''}`, html, text })
  },

  /** รถที่จองไม่พร้อมใช้งาน (ปิดซ่อม) → ผู้จองทุกคิวที่กระทบ */
  async carUnavailable(car: Car, affected: Booking[]): Promise<void> {
    for (const b of affected) {
      const { booker, driver } = await context(b)
      const r = recipients(booker, driver)
      if (!r) continue
      const { html, text } = render({
        heading: 'รถที่จองไว้ไม่พร้อมใช้งาน',
        intro: `รถ ${carLabel(car)} ถูกปิดซ่อมบำรุง ใช้ตามการจองนี้ไม่ได้ กรุณาเปลี่ยนรถในแอป หรือติดต่อแอดมิน`,
        rows: [['รถ', carLabel(car)], ['วันเวลา', range(b)], ['วัตถุประสงค์', b.purpose]],
        note: 'กด "แก้ไข" ที่การจองเพื่อเลือกรถคันอื่น หรือยกเลิกถ้าไม่ใช้แล้ว',
        bookingId: b.id,
      })
      await deliver({ kind: 'car_unavailable', bookingId: b.id, ...r, subject: `[FleetGo MCS] รถที่จองไม่พร้อมใช้งาน · ${car.plate} ${range(b)}`, html, text })
    }
    // แอดมินเป็นคนปิดซ่อมเอง — ไม่ต้องแจ้งแอดมินซ้ำ
  },

  /** ผู้จองไม่มารับรถ (ถูกตัดสิทธิ์ No-Show) → แอดมิน */
  async noShow(b: Booking): Promise<EmailMessage | null> {
    const { car, booker, driver } = await context(b)
    return toAdmins({
      kind: 'no_show',
      bookingId: b.id,
      subject: `[FleetGo MCS] ผู้จองไม่มารับรถ · ${driver?.name ?? booker?.name ?? '-'} · ${car?.plate ?? ''}`,
      heading: 'ผู้จองไม่มารับรถ (No-Show)',
      intro: `ไม่มีการเริ่มใช้รถภายในเวลาที่กำหนด ระบบตัดสิทธิ์และปล่อยคิวแล้ว`,
      rows: [['รถ', carLabel(car)], ['เวลาจอง', range(b)], ['ผู้จอง', booker?.name ?? '-'], ['ผู้ขับขี่', driver?.name ?? '-']],
    })
  },

  /** มีการรายงานปัญหา/รอยบนรถ ตอนเริ่มหรือคืนรถ → แอดมิน */
  async issueReported(b: Booking, when: 'start' | 'return', issue: TripIssue): Promise<EmailMessage | null> {
    const { car, driver, booker } = await context(b)
    return toAdmins({
      kind: 'issue_reported',
      bookingId: b.id,
      subject: `[FleetGo MCS] รายงานปัญหารถ · ${car?.plate ?? ''} (${when === 'start' ? 'ตอนเริ่มใช้รถ' : 'ตอนคืนรถ'})`,
      heading: 'มีการรายงานปัญหารถ',
      intro: `${driver?.name ?? booker?.name ?? '-'} แจ้งปัญหา/รอยบนรถ${when === 'start' ? 'ตอนเริ่มใช้รถ' : 'ตอนคืนรถ'}`,
      rows: [['รถ', carLabel(car)], ['รายละเอียด', issue.note], ['รูปประกอบ', `${issue.photos.length} รูป`]],
      note: 'ดูรูปได้ที่ แอดมิน → บันทึกการใช้รถ → ดูรายละเอียด',
    })
  },

  /** รถเสียหรือมีปัญหาระหว่างใช้รถ → แอดมิน */
  async carProblem(b: Booking, issue: TripIssue): Promise<EmailMessage | null> {
    const { car, driver, booker } = await context(b)
    const who = driver ?? booker
    return toAdmins({
      kind: 'car_problem',
      bookingId: b.id,
      subject: `[FleetGo MCS] รถเสีย/มีปัญหา · ${car?.plate ?? ''} · ${who?.name ?? '-'}`,
      heading: 'รถเสียหรือมีปัญหาระหว่างใช้รถ',
      intro: `${who?.name ?? '-'} แจ้งว่ารถมีปัญหาระหว่างใช้งาน`,
      rows: [['รถ', carLabel(car)], ['รายละเอียด', issue.note], ['รูปประกอบ', `${issue.photos.length} รูป`], ['ติดต่อผู้ขับ', who?.phone ?? '-']],
      note: 'กรุณาติดต่อผู้ขับโดยเร็ว',
    })
  },

  /** แจ้งเตือนตามเวลา (ถึงผู้ขับ): ก่อนรับรถ 30 นาที · ก่อนคืน 30 นาที · เกินเวลา (+แอดมิน) · เวลาจองทับซ้อน (ผู้ขับคิวถัดไป) */
  async tripAlert(n: TripNotice, b: Booking, related?: Booking): Promise<EmailMessage | null> {
    const [{ car, booker, driver }, users, overDriver, settings] = await Promise.all([context(b), db.list('users'), related ? db.get('users', related.driverId) : Promise.resolve(undefined), settingsService.get()])
    const c = noticeContent(n, { booking: b, related, carLabel: carLabel(car), driverName: driver?.name ?? booker?.name ?? '', overdueDriverName: overDriver?.name, parkingSpot: car?.parkingSpot, keyLocation: car?.keyLocation, noShowMinutes: settings.noShowMinutes })
    // ส่งถึงผู้ขับ (คนที่ใช้รถจริง) — ไม่มีอีเมลผู้ขับค่อยส่งถึงผู้จอง
    const user = driver?.email ? driver : booker
    const admins = c.audience === 'driver_admins' ? users.filter((u) => isStaffRole(u.role) && u.email).map((u) => u.email) : []
    const to = user?.email ? [user.email] : []
    const cc = admins.filter((e) => !to.includes(e))
    if (!to.length && !cc.length) return null
    const { html, text } = render({ heading: c.heading, intro: c.intro, rows: c.rows, note: c.note, bookingId: b.id })
    const kind: EmailKind = n.kind === 'overdue' || n.kind === 'overdue_repeat' || n.kind === 'next_booking_delayed' ? 'trip_alert' : 'trip_reminder'
    return deliver({ kind, bookingId: b.id, to: to.length ? to : cc, cc: to.length ? cc : [], subject: c.subject, html, text })
  },

  /** แอดมินเปลี่ยนรถให้การจอง → แจ้งผู้จอง/ผู้ขับขี่ */
  async carChanged(b: Booking, previousCarId: string, changedById?: string): Promise<EmailMessage | null> {
    const [{ car, booker, driver }, prev] = await Promise.all([context(b), db.get('cars', previousCarId)])
    const r = others([booker, driver], changedById)
    if (!r) return null
    const { html, text } = render({
      heading: 'เปลี่ยนรถสำหรับการจองของคุณ',
      intro: `มีการเปลี่ยนรถสำหรับการจองของคุณ เวลาจองเดิมไม่เปลี่ยน`,
      rows: [
        ['เลขที่จอง', b.id.toUpperCase()],
        ['รถคันเดิม', carLabel(prev)],
        ['รถคันใหม่', carLabel(car)],
        ['วันเวลา', range(b)],
        ['จุดจอดรถ', car?.parkingSpot ?? '-'],
        ['จุดรับกุญแจ', car?.keyLocation ?? '-'],
      ],
      note: 'เวลาจองเดิมไม่เปลี่ยน กรุณารับรถคันใหม่ตามจุดจอดด้านบน',
      bookingId: b.id,
    })
    return deliver({ kind: 'car_changed', bookingId: b.id, ...r, subject: `[FleetGo MCS] เปลี่ยนรถเป็น ${car?.plate ?? ''} · ${range(b)}`, html, text })
  },

  /** อีเมลที่ส่งถึงผู้ใช้ (ล่าสุดก่อน) */
  async inbox(email: string): Promise<EmailMessage[]> {
    const e = email.toLowerCase()
    return readOutbox().filter((m) => [...m.to, ...m.cc].some((x) => x.toLowerCase() === e))
  },

  /** อีเมลล่าสุดของการจองนี้ (ใช้แสดง "ส่งอีเมลแล้ว") */
  async latestFor(bookingId: string, kind: EmailKind): Promise<EmailMessage | undefined> {
    return readOutbox().find((m) => m.bookingId === bookingId && m.kind === kind)
  },
}

/** ส่งแจ้งเตือนแบบไม่ให้ล้มงานหลัก */
export async function notifySafely(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
  } catch (err) {
    console.warn('ส่งอีเมลแจ้งเตือนไม่สำเร็จ', err)
  }
}
