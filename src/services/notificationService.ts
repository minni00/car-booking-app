import { config } from '../config'
import { daysUntil, fmtDate, fmtDateShort, fmtTime, parseDateKey } from '../lib/date'
import { fmtBaht } from '../lib/format'
import type { Booking, Car, EmailKind, EmailMessage, RoadIssue, Ticket, TripIssue, User } from '../types'
import { db, getAuthToken, newId } from './dataSource'
import { maintenanceService } from './maintenanceService'
import { isStaffRole } from './roles'
import { settingsService } from './settingsService'
import { nextQueueOf, noticeContent, type TripNotice } from './overdueRules'

/**
 * แจ้งเตือน — แจ้งผ่านแอปเป็นหลัก (ไม่ส่งอีเมล): บันทึกลงตาราง notifications 1 แถวต่อผู้รับ
 * กระดิ่งของแต่ละคนดึงเฉพาะแถวของตัวเอง จึงเห็นได้ทุกเครื่อง (โหมด api) และ Scheduled Task ฝั่งเซิร์ฟเวอร์เขียนลงตารางเดียวกัน
 * ตัวเลือก (ปิดไว้): VITE_EMAIL_ENABLED=true จะส่งอีเมลด้วยผ่าน VITE_MAIL_API_URL / {apiBaseUrl}/notifications/email
 * การแจ้งไม่สำเร็จจะไม่ทำให้การจอง/ขยายเวลาล้มเหลว
 */

export type { EmailKind, EmailMessage }

/** แจ้งเตือนที่ส่งถึงแอดมิน/ผู้ดูแลเท่านั้น (กระดิ่งพาไปหน้าแอดมิน) */
export const ADMIN_KINDS: ReadonlySet<EmailKind> = new Set<EmailKind>(['car_returned', 'no_show', 'car_problem', 'issue_reported', 'mileage_confirmed', 'ticket_reported', 'ticket_disputed', 'maintenance_due', 'maintenance_overdue'])
/** แจ้งเตือนเรื่องรถ (ไม่ผูกกับการจอง) — กระดิ่งพาไปแท็บซ่อมบำรุง */
export const MAINTENANCE_KINDS: ReadonlySet<EmailKind> = new Set<EmailKind>(['maintenance_due', 'maintenance_overdue'])

/** กระดิ่งดึงย้อนหลังกี่วัน — ไม่ดึงแจ้งเตือนเก่าทั้งหมด */
const INBOX_DAYS = 30
/** โหมด mock เก็บในเครื่อง — เก็บล่าสุดไม่เกินเท่านี้ (localStorage จำกัดราว 5 MB) */
const LOCAL_LIMIT = 300

type Draft = Omit<EmailMessage, 'id' | 'recipient' | 'status' | 'createdAt'>
/** แจ้งเตือนที่สร้างแล้ว (ก่อนแยกเป็นแถวต่อผู้รับ) */
type Sent = Omit<EmailMessage, 'recipient'>

/** บันทึกแจ้งเตือน 1 แถวต่อผู้รับ */
async function store(msg: Sent): Promise<void> {
  const people = [...new Set([...msg.to, ...msg.cc].map((e) => e.toLowerCase()))]
  const html = config.emailEnabled ? msg.html : undefined
  await Promise.all(people.map((recipient) => db.create('notifications', { ...msg, html, id: newId('ntf'), recipient })))
  if (config.dataSource !== 'api') {
    const all = await db.list('notifications')
    if (all.length > LOCAL_LIMIT) for (const old of all.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, all.length - LOCAL_LIMIT)) await db.remove('notifications', old.id)
  }
}

async function deliver(draft: Draft): Promise<Sent> {
  const msg: Sent = { ...draft, id: newId('mail'), status: 'test', createdAt: new Date().toISOString() }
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
  await store(msg)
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
async function toAdmins(draft: { kind: EmailKind; bookingId: string; subject: string; heading: string; intro: string; rows: Array<[string, string]>; note?: string }): Promise<Sent | null> {
  const admins = await adminEmails()
  if (!admins.length) return null
  const { html, text } = render({ heading: draft.heading, intro: draft.intro, rows: draft.rows, note: draft.note, bookingId: draft.bookingId })
  return deliver({ kind: draft.kind, bookingId: draft.bookingId, to: admins, cc: [], subject: draft.subject, html, text })
}

export const notificationService = {
  /** จองรถสำเร็จ → ผู้จอง · ถ้าจองแทน แจ้งผู้ขับที่ถูกจองให้แยกอีกข้อความ */
  async bookingConfirmed(b: Booking): Promise<Sent | null> {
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
    let sent: Sent | null = null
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
  async bookingCancelled(b: Booking, cancelledById?: string): Promise<Sent | null> {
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
        ...(b.cancelReason ? [['เหตุผลที่ยกเลิก', b.cancelReason] as [string, string]] : []),
      ],
      note: 'หากยังต้องการใช้รถ กรุณาจองใหม่ในแอป',
      bookingId: b.id,
    })
    const who = by ? ` โดย ${by.name}` : ''
    return deliver({ kind: 'booking_cancelled', bookingId: b.id, ...r, subject: `[FleetGo MCS] ยกเลิกการจองรถ ${car?.plate ?? ''} · ${range(b)}${who}`, html, text })
  },

  /** แก้ไขรายละเอียดการจอง → แจ้งผู้จองและผู้ขับ (รวมคนที่แก้เอง และผู้ขับเดิมถ้าเปลี่ยนคน) พร้อมสรุปสิ่งที่เปลี่ยน */
  async bookingUpdated(b: Booking, prev: Booking, editedById?: string): Promise<Sent | null> {
    const [{ car, booker, driver }, prevCar, prevDriver, by] = await Promise.all([
      context(b),
      prev.carId !== b.carId ? db.get('cars', prev.carId) : Promise.resolve(undefined),
      prev.driverId !== b.driverId ? db.get('users', prev.driverId) : Promise.resolve(undefined),
      editedById ? db.get('users', editedById) : Promise.resolve(undefined),
    ])
    const changes: Array<[string, string]> = []
    if (prev.start !== b.start || prev.end !== b.end) changes.push(['เวลา', `${range(prev)} → ${range(b)}`])
    if (prevCar) changes.push(['รถ', `${carLabel(prevCar)} → ${carLabel(car)}`])
    if (prevDriver) changes.push(['ผู้ขับขี่', `${prevDriver.name} → ${driver?.name ?? '-'}`])
    if (prev.purpose !== b.purpose) changes.push(['วัตถุประสงค์', b.purpose])
    if (prev.passengers !== b.passengers) changes.push(['ผู้โดยสาร', `${b.passengers} คน`])
    if ((prev.destination?.label ?? '') !== (b.destination?.label ?? '')) changes.push(['ปลายทาง', b.destination?.label || 'ไม่ระบุ'])
    if (!changes.length) return null
    // เปลี่ยนผู้ขับ: คนใหม่ได้ "มีการจองรถให้คุณ" · คนเดิมได้ "คุณไม่ได้เป็นผู้ขับแล้ว" — ข้อความ "แก้ไขการจอง" ถึงผู้จอง (และผู้ขับถ้าคนเดิม)
    if (prevDriver) {
      const rows: Array<[string, string]> = [['รถ', carLabel(car)], ['วันเวลา', range(b)], ['วัตถุประสงค์', b.purpose], ['จุดจอดรถ', car?.parkingSpot ?? '-'], ['จุดรับกุญแจ', car?.keyLocation ?? '-']]
      if (driver?.email && driver.id !== booker?.id) {
        const m = render({ heading: 'มีการจองรถให้คุณ', intro: `คุณ${by?.name ?? booker?.name ?? '-'} เปลี่ยนให้คุณเป็นผู้ขับของการจองนี้`, rows, note: 'ระบบจะเตือนก่อนเวลารับรถ 30 นาที · หากไม่เริ่มใช้รถภายในเวลาที่กำหนด ระบบจะตัดสิทธิ์และปล่อยคิวอัตโนมัติ', bookingId: b.id })
        await deliver({ kind: 'booking_updated', bookingId: b.id, to: [driver.email], cc: [], subject: `[FleetGo MCS] ${by?.name ?? booker?.name ?? '-'} จองรถให้คุณ · ${car?.plate ?? ''} ${range(b)}`, html: m.html, text: m.text })
      }
      if (prevDriver.email && prevDriver.id !== booker?.id) {
        const m = render({ heading: 'คุณไม่ได้เป็นผู้ขับการจองนี้แล้ว', intro: `คุณ${by?.name ?? booker?.name ?? '-'} เปลี่ยนผู้ขับเป็นคุณ${driver?.name ?? '-'} · คุณไม่ต้องไปรับรถตามการจองนี้`, rows: [['รถ', carLabel(car)], ['วันเวลา', range(b)], ['ผู้ขับคนใหม่', driver?.name ?? '-']], bookingId: b.id })
        await deliver({ kind: 'booking_updated', bookingId: b.id, to: [prevDriver.email], cc: [], subject: `[FleetGo MCS] คุณไม่ได้เป็นผู้ขับแล้ว · ${car?.plate ?? ''} ${range(b)} โดย ${by?.name ?? booker?.name ?? '-'}`, html: m.html, text: m.text })
      }
    }
    const r = others(prevDriver ? [booker, driver?.id === booker?.id ? driver : undefined] : [booker, driver])
    if (!r) return null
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
        intro: `รถ ${carLabel(car)} ที่คุณจองไว้ต้องเข้าซ่อมบำรุง${car.maintenanceReason ? ` (${car.maintenanceReason})` : ''} จึงไม่สามารถใช้ตามการจองนี้ได้ กรุณาเลือกรถคันอื่นในแอป หรือติดต่อแอดมิน`,
        rows: [
          ['รถ', carLabel(car)],
          ['วันเวลา', range(b)],
          ['วัตถุประสงค์', b.purpose],
          ...(car.maintenanceReason ? [['ปิดซ่อมเพื่อ', car.maintenanceReason] as [string, string]] : []),
          ...(car.maintenanceUntil ? [['คาดว่าพร้อมใช้', fmtDateShort(parseDateKey(car.maintenanceUntil))] as [string, string]] : []),
        ],
        note: 'เปิดหน้า "การจองของฉัน" แล้วกด "เลือกรถคันอื่น" หรือยกเลิกการจองหากไม่ต้องการใช้แล้ว',
        bookingId: b.id,
      })
      await deliver({ kind: 'car_unavailable', bookingId: b.id, ...r, subject: `[FleetGo MCS] รถที่จองไม่พร้อมใช้งาน · ${car.plate} ${range(b)}`, html, text })
    }
    // แอดมินเป็นคนปิดซ่อมเอง — ไม่ต้องแจ้งแอดมินซ้ำ
  },

  /** ผู้จองไม่มารับรถ (ถูกตัดสิทธิ์ No-Show) → แอดมิน */
  async noShow(b: Booking): Promise<Sent | null> {
    const { car, booker, driver } = await context(b)
    return toAdmins({
      kind: 'no_show',
      bookingId: b.id,
      // จองแทน: ชื่อคือผู้ขับ (คนที่ต้องมารับรถ) + บอกผู้จอง
      subject: `[FleetGo MCS] ไม่มารับรถ · ${driver?.name ?? booker?.name ?? '-'} · ${car?.plate ?? ''}${booker && driver && booker.id !== driver.id ? ` · จองโดย ${booker.name}` : ''}`,
      heading: 'ไม่มารับรถ (No-Show)',
      intro: `${driver?.name ?? booker?.name ?? '-'} ไม่เริ่มใช้รถภายในเวลาที่กำหนด ระบบตัดสิทธิ์และปล่อยคิวแล้ว`,
      rows: [['รถ', carLabel(car)], ['เวลาจอง', range(b)], ['ผู้ขับขี่', driver?.name ?? '-'], ...(booker && driver && booker.id !== driver.id ? [['จองโดย', booker.name] as [string, string]] : [])],
    })
  },

  /** รถที่แจ้งแอดมินว่าเกินเวลาไปแล้ว ถูกคืนแล้ว → แอดมิน (ปิดเรื่อง ไม่ต้องตามต่อ) */
  async overdueReturned(b: Booking): Promise<Sent | null> {
    const { car, driver, booker } = await context(b)
    const late = b.overdueMinutes ?? 0
    const lateText = late >= 60 ? `${Math.floor(late / 60)} ชม. ${late % 60} นาที` : `${late} นาที`
    return toAdmins({
      kind: 'car_returned',
      bookingId: b.id,
      subject: `[FleetGo MCS] คืนรถแล้ว · ${driver?.name ?? booker?.name ?? '-'} · ${car?.plate ?? ''} · ช้า ${lateText}`,
      heading: 'คืนรถแล้ว (หลังเกินเวลา)',
      intro: `${driver?.name ?? booker?.name ?? '-'} คืนรถแล้ว ช้ากว่ากำหนด ${lateText}`,
      rows: [['รถ', carLabel(car)], ['เวลาคืนตามกำหนด', `${fmtTime(b.end)} น.`], ['คืนจริง', b.actualEnd ? `${fmtTime(b.actualEnd)} น.` : '-'], ['เหตุผล', b.endNote || '-']],
    })
  },

  /** มีการรายงานปัญหา/รอยบนรถ ตอนเริ่มหรือคืนรถ → แอดมิน */
  async issueReported(b: Booking, when: 'start' | 'return', issue: TripIssue): Promise<Sent | null> {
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

  /** ผู้ขับยืนยันเลขไมล์ที่สูงกว่าปกติเอง → แอดมินตรวจกับรูปหน้าปัด (แก้ได้ถ้าพิมพ์ผิด) */
  async mileageConfirmed(b: Booking, when: 'start' | 'fuel' | 'return', from: number, mileage: number): Promise<Sent | null> {
    const { car, driver, booker } = await context(b)
    const label = when === 'start' ? 'ตอนเริ่มใช้รถ' : when === 'fuel' ? 'ตอนเติมน้ำมัน' : 'ตอนคืนรถ'
    const km = (n: number) => `${n.toLocaleString('th-TH')} กม.`
    return toAdmins({
      kind: 'mileage_confirmed',
      bookingId: b.id,
      subject: `[FleetGo MCS] เลขไมล์สูงกว่าปกติ · ${car?.plate ?? ''} (${label})`,
      heading: 'ผู้ขับยืนยันเลขไมล์ที่สูงกว่าปกติ',
      intro: `${driver?.name ?? booker?.name ?? '-'} กดยืนยันว่าเลขไมล์${label}ถูกต้อง แม้สูงกว่าเลขล่าสุดมาก`,
      rows: [['รถ', carLabel(car)], ['เลขไมล์ล่าสุด', km(from)], ['เลขไมล์ที่บันทึก', km(mileage)], ['ต่างกัน', km(mileage - from)]],
      note: 'ตรวจกับรูปหน้าปัดที่ แอดมิน → บันทึกการใช้รถ → ดูรายละเอียด · ถ้าพิมพ์ผิด แก้เลขไมล์รถได้ที่แท็บรถ',
    })
  },

  /** รถเสียหรือมีปัญหาระหว่างใช้รถ → แอดมิน */
  async carProblem(b: Booking, issue: RoadIssue): Promise<Sent | null> {
    const { car, driver, booker } = await context(b)
    const who = driver ?? booker
    const acc = issue.kind === 'accident' ? issue.accident : undefined
    if (issue.kind === 'accident') {
      const rows: Array<[string, string]> = [['รถ', carLabel(car)], ['ผู้บาดเจ็บ', acc?.injured ? 'มีผู้บาดเจ็บ' : 'ไม่มี'], ['คู่กรณี', acc?.otherParty || 'ไม่มี / ไม่ระบุ'], ['เลขเคลมประกัน', acc?.claimNo || 'ยังไม่ได้รับ'], ['เหตุการณ์', issue.note], ['รูปประกอบ', `${issue.photos.length} รูป`]]
      if (acc?.gps) rows.push(['ตำแหน่ง', `https://www.google.com/maps?q=${acc.gps.lat},${acc.gps.lng}`])
      rows.push(['ติดต่อผู้ขับ', who?.phone ?? '-'])
      return toAdmins({
        kind: 'car_problem',
        bookingId: b.id,
        subject: `[FleetGo MCS] อุบัติเหตุ${acc?.injured ? ' · มีผู้บาดเจ็บ' : ''} · ${car?.plate ?? ''} · ${who?.name ?? '-'}`,
        heading: `รถเกิดอุบัติเหตุ${acc?.injured ? ' · มีผู้บาดเจ็บ' : ''}`,
        intro: `${who?.name ?? '-'} แจ้งอุบัติเหตุระหว่างใช้รถ`,
        rows,
        note: 'โทรหาผู้ขับทันที ตรวจสอบว่าแจ้งบริษัทประกันแล้ว และเตรียมรถสำรองให้คิวถัดไป',
      })
    }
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
  async tripAlert(n: TripNotice, b: Booking, related?: Booking): Promise<Sent | null> {
    const [{ car, booker, driver }, users, overDriver, settings] = await Promise.all([context(b), db.list('users'), related ? db.get('users', related.driverId) : Promise.resolve(undefined), settingsService.get()])
    // เกินเวลา: บอกคิวถัดไปที่รอรถคันนี้ (ผู้ขับ + ผู้จองถ้าจองแทน)
    const q = n.kind === 'overdue' || n.kind === 'overdue_repeat' ? nextQueueOf(b, await db.list('bookings', { carId: b.carId, status: 'upcoming' })) : undefined
    const nameOf = (id: string) => users.find((u) => u.id === id)?.name ?? '-'
    const nextQueue = q && { start: q.start, driverName: nameOf(q.driverId), bookerName: q.bookedById !== q.driverId ? nameOf(q.bookedById) : undefined }
    const c = noticeContent(n, { booking: b, related, nextQueue, carLabel: carLabel(car), driverName: driver?.name ?? booker?.name ?? '', overdueDriverName: overDriver?.name, parkingSpot: car?.parkingSpot, keyLocation: car?.keyLocation, noShowMinutes: settings.noShowMinutes, overdueNotifyMinutes: settings.overdueNotifyMinutes })
    // ส่งถึงผู้ขับ (คนที่ใช้รถจริง) — ไม่มีอีเมลผู้ขับค่อยส่งถึงผู้จอง
    const user = driver?.email ? driver : booker
    const admins = c.audience === 'driver_admins' ? users.filter((u) => isStaffRole(u.role) && u.email).map((u) => u.email) : []
    const to = user?.email ? [user.email] : []
    const cc = admins.filter((e) => !to.includes(e))
    if (!to.length && !cc.length) return null
    const { html, text } = render({ heading: c.heading, intro: c.intro, rows: c.rows, note: c.note, bookingId: b.id })
    const kind: EmailKind = n.kind === 'overdue' || n.kind === 'overdue_repeat' || n.kind === 'next_booking_delayed' || n.kind === 'next_booking_shifted' ? 'trip_alert' : 'trip_reminder'
    return deliver({ kind, bookingId: b.id, to: to.length ? to : cc, cc: to.length ? cc : [], subject: c.subject, html, text })
  },

  /**
   * รถว่างแล้ว ถึงคิวถัดไปที่รออยู่ (ถึงเวลารับรถแล้ว) → แจ้งให้มารับรถ
   * how: returned = คนก่อนคืนรถ · no_show = คิวก่อนหน้าไม่มารับ ถูกตัดสิทธิ์ · cancelled = คิวก่อนหน้ายกเลิก/เปลี่ยนรถ
   */
  async carReturned(next: Booking, prev: Booking, how: 'returned' | 'no_show' | 'cancelled' = 'returned'): Promise<Sent | null> {
    const [{ car, booker, driver }, prevDriver, settings] = await Promise.all([context(next), db.get('users', prev.driverId), settingsService.get()])
    // ถึงผู้ขับคนเดียว (คนที่ต้องไปรับรถ) — ผู้จองแทนไม่ต้องได้ "ถึงคิวของคุณ" · ไม่มีอีเมลผู้ขับค่อยส่งถึงผู้จอง
    const user = driver?.email ? driver : booker
    if (!user?.email) return null
    const r = { to: [user.email], cc: [] as string[] }
    const { html, text } = render({
      heading: how === 'returned' ? 'รถคืนแล้ว ถึงคิวของคุณ' : 'ถึงคิวของคุณแล้ว',
      intro:
        how === 'returned'
          ? `${prevDriver?.name ?? 'ผู้ใช้ก่อนหน้า'} คืนรถแล้ว เริ่มใช้รถได้เลย ภายใน ${settings.noShowMinutes} นาที (ระบบเลื่อนเวลาคืนชดเชยเวลาที่รอให้อัตโนมัติ)`
          : `คิวก่อนหน้า (${prevDriver?.name ?? '-'}) ${how === 'no_show' ? 'ไม่มารับรถ ระบบปล่อยคิวแล้ว' : 'ยกเลิกหรือเปลี่ยนรถแล้ว'} เริ่มใช้รถได้เลย ภายใน ${settings.noShowMinutes} นาที (ระบบเลื่อนเวลาคืนชดเชยเวลาที่รอให้อัตโนมัติ)`,
      rows: [
        ['รถ', carLabel(car)],
        ['เวลาจอง', `${fmtDateShort(next.start)} · ${fmtTime(next.start)}–${fmtTime(next.end)} น.`],
        ['จุดจอด', prev.returnParkingSpot || car?.parkingSpot || '-'],
        ['รับกุญแจที่', prev.returnKeyLocation || car?.keyLocation || '-'],
      ],
      bookingId: next.id,
    })
    return deliver({ kind: 'trip_reminder', bookingId: next.id, ...r, subject: `[FleetGo MCS] ${how === 'returned' ? 'รถคืนแล้ว ถึงคิวของคุณ' : 'ถึงคิวของคุณแล้ว'} · ${car?.plate ?? ''}`, html, text })
  },

  /** แอดมินบันทึกใบสั่งจราจร → แจ้งผู้ขับที่ระบบจับคู่ได้จากเวลาเกิดเหตุ */
  async ticketIssued(t: Ticket): Promise<Sent | null> {
    if (!t.matchedDriverId || !t.matchedBookingId) return null
    const [driver, car] = await Promise.all([db.get('users', t.matchedDriverId), db.get('cars', t.carId)])
    if (!driver?.email) return null
    const when = `${fmtDateShort(t.occurredAt)} · ${fmtTime(t.occurredAt)} น.`
    const { html, text } = render({
      heading: 'มีใบสั่งจราจรระหว่างที่คุณใช้รถ',
      intro: `${t.violation || 'ใบสั่งจราจร'} · ค่าปรับ ${fmtBaht(t.amount)}`,
      rows: [
        ['รถ', carLabel(car)],
        ['วันเวลา', when],
        ['สถานที่', t.location || '-'],
        ['ข้อหา', t.violation || '-'],
        ['ค่าปรับ', fmtBaht(t.amount)],
      ],
      note: 'ตรวจสอบรายละเอียดและหลักฐานที่หน้า "การจอง" → แท็บใบสั่ง แล้วกด "รับทราบ"',
      bookingId: t.matchedBookingId,
    })
    return deliver({ kind: 'ticket_issued', bookingId: t.matchedBookingId, to: [driver.email], cc: [], subject: `[FleetGo MCS] ใบสั่งจราจร · ${car?.plate ?? ''} · ${when}`, html, text })
  },

  /** ผู้ขับแจ้งว่าไม่ใช่ตนขับ → แจ้งแอดมินทุกคนให้ตรวจสอบ */
  async ticketDisputed(t: Ticket): Promise<Sent | null> {
    if (!t.matchedBookingId) return null
    const [driver, car] = await Promise.all([t.matchedDriverId ? db.get('users', t.matchedDriverId) : undefined, db.get('cars', t.carId)])
    const when = `${fmtDateShort(t.occurredAt)} · ${fmtTime(t.occurredAt)} น.`
    return toAdmins({
      kind: 'ticket_disputed',
      bookingId: t.matchedBookingId,
      subject: `[FleetGo MCS] ผู้ขับโต้แย้งใบสั่ง · ${car?.plate ?? ''} · ${driver?.name ?? '-'}`,
      heading: 'ผู้ขับแจ้งว่าไม่ใช่ผู้ขับในเวลานั้น',
      intro: `${driver?.name ?? 'ผู้ขับ'} โต้แย้งใบสั่ง ${t.violation} · ค่าปรับ ${fmtBaht(t.amount)}`,
      rows: [
        ['รถ', carLabel(car)],
        ['วันเวลา', when],
        ['ข้อหา', t.violation],
        ['เหตุผล', t.disputeReason ?? '-'],
      ],
      note: 'ตรวจสอบเวลาและทะเบียนตามใบสั่งได้ที่ Admin Console → ใบสั่ง',
    })
  },

  /** พนักงานบันทึกใบสั่งเอง → แจ้งแอดมินทุกคน (ติดตามการชำระ) */
  async ticketReported(t: Ticket, reporterId: string): Promise<Sent | null> {
    if (!t.matchedBookingId) return null
    const [reporter, driver, car] = await Promise.all([db.get('users', reporterId), t.matchedDriverId ? db.get('users', t.matchedDriverId) : undefined, db.get('cars', t.carId)])
    const when = `${fmtDateShort(t.occurredAt)} · ${fmtTime(t.occurredAt)} น.`
    return toAdmins({
      kind: 'ticket_reported',
      bookingId: t.matchedBookingId,
      subject: `[FleetGo MCS] พนักงานแจ้งใบสั่ง · ${car?.plate ?? ''} · ${reporter?.name ?? '-'}`,
      heading: 'พนักงานแจ้งใบสั่งจราจร',
      intro: `${reporter?.name ?? 'พนักงาน'} บันทึกใบสั่งที่ได้รับระหว่างใช้รถ · ${t.violation} · ค่าปรับ ${fmtBaht(t.amount)}`,
      rows: [
        ['รถ', carLabel(car)],
        ['วันเวลา', when],
        ['สถานที่', t.location || '-'],
        ['ข้อหา', t.violation],
        ['ค่าปรับ', fmtBaht(t.amount)],
        ['ผู้ขับ', driver?.name ?? '-'],
        ...(t.note ? [['หมายเหตุ', t.note] as [string, string]] : []),
      ],
      note: 'ตรวจสอบรูปใบสั่งและติดตามการชำระได้ที่ Admin Console → ใบสั่ง',
    })
  },

  /** แอดมินเปลี่ยนรถให้การจอง → แจ้งผู้จอง/ผู้ขับขี่ */
  async carChanged(b: Booking, previousCarId: string, changedById?: string): Promise<Sent | null> {
    const [{ car, booker, driver }, prev, actor] = await Promise.all([context(b), db.get('cars', previousCarId), changedById ? db.get('users', changedById) : undefined])
    const r = others([booker, driver], changedById)
    if (!r) return null
    const { html, text } = render({
      heading: 'เปลี่ยนรถสำหรับการจองของคุณ',
      intro: actor ? `${isStaffRole(actor.role) ? 'แอดมิน ' : ''}${actor.name} เปลี่ยนรถสำหรับการจองของคุณ` : 'มีการเปลี่ยนรถสำหรับการจองของคุณ',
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
    return deliver({ kind: 'car_changed', bookingId: b.id, ...r, subject: `[FleetGo MCS] เปลี่ยนรถเป็น ${car?.plate ?? ''} · ${range(b)}${actor ? ` โดย ${actor.name}` : ''}`, html, text })
  },

  /**
   * เตือนแอดมินเรื่อง พ.ร.บ. / ประกัน / เช็กระยะ เป็นจังหวะ ไม่แจ้งซ้ำทุกวัน:
   * พ.ร.บ./ประกัน → เหลือ 30 วัน · เหลือ 7 วัน · ถึงวันหมดอายุ — เช็กระยะ → ใกล้ถึง (≤1,000 กม.) · เลยกำหนด
   * แต่ละช่วงส่งครั้งเดียวต่อรถ (คีย์ผูกกับวันหมดอายุ/เลขไมล์เช็กล่าสุด) → ต่อ พ.ร.บ. หรือบันทึกเช็กระยะแล้วจะหยุดเตือนเอง
   * คืนค่าจำนวนเรื่องที่แจ้งใหม่
   */
  async maintenanceSweep(): Promise<number> {
    const [all, settings, admins] = await Promise.all([db.list('cars'), settingsService.get(), adminEmails()])
    const cars = all.filter((c) => !c.removedAt)
    if (!admins.length) return 0
    const carOf = new Map(cars.map((c) => [c.id, c]))
    let sent = 0
    for (const a of maintenanceService.alerts(cars, settings)) {
      const car = carOf.get(a.carId)
      if (!car) continue
      const plate = car.plate
      let key: string, heading: string, intro: string, urgent: boolean
      if (a.kind === 'service') {
        urgent = a.level === 'overdue'
        key = `maint:${car.id}:service:${car.lastServiceMileage}:${a.level}`
        heading = urgent ? `${plate} เลยกำหนดเช็กระยะ` : `${plate} ใกล้ถึงระยะเช็ก`
        intro = a.detail
      } else {
        const label = a.kind === 'act' ? 'พ.ร.บ.' : 'ประกันภัย'
        const expiry = a.kind === 'act' ? car.actExpiry : car.insurance.expiry
        const d = daysUntil(expiry)
        const stage = d <= 0 ? 'expired' : d <= 7 ? '7d' : '30d'
        urgent = d <= 0
        key = `maint:${car.id}:${a.kind}:${expiry}:${stage}`
        heading = d < 0 ? `${label} ${plate} หมดอายุแล้ว` : d === 0 ? `${label} ${plate} หมดอายุวันนี้` : `${label} ${plate} ใกล้หมดอายุ`
        const when = `หมดอายุ ${fmtDate(parseDateKey(expiry))}`
        intro = d < 0 ? `เกินมา ${-d} วัน · ${when}` : d === 0 ? `${when} — ต่ออายุก่อนนำรถออกใช้` : `เหลืออีก ${d} วัน · ${when}`
      }
      const kind: EmailKind = urgent ? 'maintenance_overdue' : 'maintenance_due'
      if ((await db.list('notifications', { bookingId: key, kind })).length) continue
      const rows: Array<[string, string]> = [['รถ', carLabel(car)]]
      const note = 'ต่ออายุหรือเช็กระยะแล้ว บันทึกในแท็บ "ซ่อมบำรุง & พ.ร.บ." ระบบจะหยุดเตือนเอง'
      const text = [heading, '', intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', note].join('\n')
      await deliver({ kind, bookingId: key, to: admins, cc: [], subject: `[FleetGo MCS] ${heading}`, text })
      sent++
    }
    return sent
  },

  /** แจ้งเตือนของผู้ใช้ย้อนหลัง 30 วัน หรือเฉพาะที่ใหม่กว่า since (ล่าสุดก่อน) — GET /notifications?recipient=&createdAfter= */
  async inbox(email: string, since?: string): Promise<EmailMessage[]> {
    const createdAfter = since ?? new Date(Date.now() - INBOX_DAYS * 86_400_000).toISOString()
    const rows = await db.list('notifications', { recipient: email.toLowerCase(), createdAfter })
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },

  /** แจ้งเตือนล่าสุดของการจองนี้ (ใช้แสดง "ส่งแล้ว") */
  async latestFor(bookingId: string, kind: EmailKind): Promise<EmailMessage | undefined> {
    const rows = await db.list('notifications', { bookingId, kind })
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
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
