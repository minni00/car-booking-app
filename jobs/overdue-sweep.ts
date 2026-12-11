/**
 * ============================================================
 *  Scheduled Task: ตรวจการใช้รถเกินเวลา (รันฝั่งเซิร์ฟเวอร์ ทุก 5 นาที)
 * ============================================================
 *  ใช้ตรรกะชุดเดียวกับแอป (src/services/overdueRules.ts) — ไม่มีกติกาซ้ำซ้อน
 *  คุยกับ REST API ตามสัญญาเดียวกับ HttpDataSource ในแอป:
 *    GET  {API_BASE_URL}/bookings | /users | /cars | /settings/global
 *    PATCH {API_BASE_URL}/bookings/{id}
 *    POST {API_BASE_URL}/notifications          (แจ้งเตือนในแอป 1 แถวต่อผู้รับ)
 *
 *  ตัวแปรแวดล้อม:
 *    API_BASE_URL  เช่น https://fleetgo-api.azurewebsites.net/api   (บังคับ)
 *    API_TOKEN     token สำหรับเรียก API (service principal / function key)
 *    WEB_URL       ลิงก์เว็บแอป ใช้ในอีเมล (ไม่บังคับ)
 *
 *  build + รันทดสอบ: npm run job:build && npm run job:overdue
 *  เวลาในข้อความเป็น Asia/Bangkok เสมอ (fmtBangkok) แม้เซิร์ฟเวอร์รันเป็น UTC
 */
import { randomUUID } from 'node:crypto'
import { ACTIVE_STATUSES, CLOSED_CAR_CANCEL_REASON, closedCarIds, fmtBangkok, nextInLine, nextQueueOf, noShowSince, noticeContent, planClosedCarLapses, planNoShows, runOverdueSweep, type OverdueAdapter } from '../src/services/overdueRules.js'
import type { Booking, Car, EmailKind, EmailMessage, Settings, User } from '../src/types.js'

const API = (process.env.API_BASE_URL ?? '').replace(/\/$/, '')
const TOKEN = process.env.API_TOKEN ?? ''
const WEB_URL = (process.env.WEB_URL ?? '').replace(/\/$/, '')
/** เซิร์ฟเวอร์ส่งเมล (jobs/mail-server.ts) — ไม่ตั้ง = ส่งผ่าน API_BASE_URL */
const MAIL_API = (process.env.MAIL_API_URL ?? '').replace(/\/$/, '')

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}), ...init.headers },
  })
  if (!res.ok) throw new Error(`API ${res.status} ${path}: ${await res.text()}`)
  return (res.status === 204 ? undefined : await res.json()) as T
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

/**
 * แจ้งเตือนในแอป: เขียนลงตาราง notifications 1 แถวต่อผู้รับ (รูปแบบเดียวกับ notificationService ในแอป)
 * text: หัวข้อ / ว่าง / ข้อความหลัก / ว่าง / "หัวข้อ: ค่า" ... / ว่าง / หมายเหตุ — กระดิ่งอ่านตามรูปแบบนี้
 */
async function notifyInApp(m: { kind: EmailKind; bookingId: string; to: string[]; cc: string[]; subject: string; heading: string; intro: string; rows: Array<[string, string]>; note?: string }) {
  const text = [m.heading, '', m.intro, '', ...m.rows.map(([k, v]) => `${k}: ${v}`), ...(m.note ? ['', m.note] : [])].join('\n')
  const createdAt = new Date().toISOString()
  const people = [...new Set([...m.to, ...m.cc].map((e) => e.toLowerCase()))]
  for (const recipient of people) {
    const row: EmailMessage = { id: `ntf-${randomUUID().slice(0, 8)}`, recipient, kind: m.kind, bookingId: m.bookingId, to: m.to, cc: m.cc, subject: m.subject, text, status: 'test', createdAt }
    await api('/notifications', { method: 'POST', body: JSON.stringify(row) })
  }
}

/** ดึงเฉพาะรายการที่ยังกันเวลารถ — ไม่ดึงประวัติทั้งหมดทุก 5 นาที (ประหยัดค่าอ่านฐานข้อมูล/egress) */
const ACTIVE_QUERY = `?status=${ACTIVE_STATUSES.join(',')}`

export async function runOnce(now = Date.now()) {
  if (!API) throw new Error('ยังไม่ได้ตั้งค่า API_BASE_URL')
  const [activeAll, settings] = await Promise.all([api<Booking[]>(`/bookings${ACTIVE_QUERY}`), api<Partial<Settings>>('/settings/global').catch(() => ({}) as Partial<Settings>)])
  // ไม่มีรายการ active (เช่น กลางคืน/วันหยุด) → จบด้วยคำขอเดียว ไม่ต้องโหลดผู้ใช้/รถ
  if (!activeAll.length) return { updates: 0, noShows: 0, notices: [] as string[] }

  // ---- ตัดสิทธิ์ No-Show (โหมด api แอปไม่ตรวจเอง — ทำที่นี่ที่เดียว) ----
  const noShowMinutes = settings.noShowMinutes ?? 30
  const since = noShowSince(activeAll, noShowMinutes, now)
  const returned = since ? await api<Booking[]>(`/bookings?status=completed&endAfter=${encodeURIComponent(since)}`) : []
  // คิวที่หมดสิทธิ์/ยกเลิกไปไม่นาน — หาเวลาที่คิวก่อนหน้าปล่อยรถให้คิวถัดไป (overdueRules.pickupFrom)
  const released = since ? await api<Booking[]>(`/bookings?status=no_show,cancelled&startAfter=${encodeURIComponent(new Date(new Date(since).getTime() - 24 * 3_600_000).toISOString())}`) : []
  // ผู้ใช้/รถ โหลดเฉพาะเมื่อมีแจ้งเตือนต้องส่ง (รอบส่วนใหญ่ไม่มี → ไม่ต้องโหลด)
  let ref: Promise<{ users: User[]; cars: Car[] }> | null = null
  const lookup = async () => {
    ref ??= Promise.all([api<User[]>('/users'), api<Car[]>('/cars')]).then(([users, cars]) => ({ users, cars }))
    const { users, cars } = await ref
    return {
      userOf: (id: string) => users.find((u) => u.id === id),
      carOf: (id: string) => cars.find((c) => c.id === id),
      admins: users.filter((u) => (u.role === 'admin' || u.role === 'system_admin') && u.email).map((u) => u.email),
    }
  }
  const carLabel = (car?: Car) => (car ? `${car.brand} ${car.model} · ${car.plate}` : '-')

  const cut = new Set<string>()
  // รถที่ปิดซ่อม: คิวไม่ถูกตัดสิทธิ์ No-Show · เลยเวลาคืนแล้วยังไม่เปลี่ยนรถ/ยกเลิก → ยกเลิกให้ (ไม่นับ No-Show)
  let closed = new Set<string>()
  if (since) {
    await lookup()
    closed = closedCarIds((await ref!).cars)
  }
  for (const id of planClosedCarLapses(activeAll, closed, now)) {
    await api(`/bookings/${encodeURIComponent(id)}?expectStatus=upcoming`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled', cancelReason: CLOSED_CAR_CANCEL_REASON, cancelledById: null, cancelledAt: new Date(now).toISOString() }) })
    cut.add(id)
  }
  for (const id of planNoShows([...activeAll, ...returned, ...released], noShowMinutes, now, closed)) {
    await api(`/bookings/${encodeURIComponent(id)}?expectStatus=upcoming`, { method: 'PATCH', body: JSON.stringify({ status: 'no_show', cancelledAt: new Date(now).toISOString() }) })
    cut.add(id)
    // แจ้งแอดมินในแอป (ข้อความเดียวกับ notificationService.noShow)
    const b = activeAll.find((x) => x.id === id)
    if (!b) continue
    try {
      const { userOf, carOf, admins } = await lookup()
      const car = carOf(b.carId)
      const booker = userOf(b.bookedById)
      const driver = userOf(b.driverId)
      await notifyInApp({
        kind: 'no_show',
        bookingId: b.id,
        to: admins,
        cc: [],
        subject: `[FleetGo MCS] ไม่มารับรถ · ${driver?.name ?? booker?.name ?? '-'} · ${car?.plate ?? ''}${booker && driver && booker.id !== driver.id ? ` · จองโดย ${booker.name}` : ''}`,
        heading: 'ไม่มารับรถ (No-Show)',
        intro: `${driver?.name ?? booker?.name ?? '-'} ไม่เริ่มใช้รถภายในเวลาที่กำหนด ระบบตัดสิทธิ์และปล่อยคิวแล้ว`,
        rows: [['รถ', carLabel(car)], ['เวลาจอง', `${fmtBangkok(b.start, true)}–${fmtBangkok(b.end)} น.`], ['ผู้ขับขี่', driver?.name ?? '-'], ...(booker && driver && booker.id !== driver.id ? [['จองโดย', booker.name] as [string, string]] : [])],
      })
    } catch (err) {
      console.warn('[overdue-sweep] แจ้งเตือน No-Show ไม่สำเร็จ', err instanceof Error ? err.message : err)
    }
  }
  // คิวก่อนหน้าถูกตัดสิทธิ์ → คิวที่ได้รถต่อ (ถึงเวลารับรถแล้ว) ได้แจ้ง "ถึงคิวของคุณแล้ว" (ข้อความเดียวกับ notificationService.carReturned)
  const remaining = activeAll.filter((b) => !cut.has(b.id))
  for (const carId of new Set(activeAll.filter((b) => cut.has(b.id) && b.status === 'upcoming').map((b) => b.carId))) {
    const next = nextInLine(carId, remaining, now)
    const prev = activeAll.filter((b) => cut.has(b.id) && b.carId === carId).sort((x, y) => x.start.localeCompare(y.start))[0]
    if (!next || !prev) continue
    try {
      const { userOf, carOf } = await lookup()
      const car = carOf(carId)
      // ถึงผู้ขับคนเดียว (ไม่มีอีเมลค่อยส่งผู้จอง) — เหมือน notificationService.carReturned
      const people = [userOf(next.driverId)?.email || userOf(next.bookedById)?.email].filter((e): e is string => !!e)
      if (!people.length) continue
      await notifyInApp({
        kind: 'trip_reminder',
        bookingId: next.id,
        to: people.slice(0, 1),
        cc: people.slice(1),
        subject: `[FleetGo MCS] ถึงคิวของคุณแล้ว · ${car?.plate ?? ''}`,
        heading: 'ถึงคิวของคุณแล้ว',
        intro: `คิวก่อนหน้า (${userOf(prev.driverId)?.name ?? '-'}) ไม่มารับรถ ระบบปล่อยคิวแล้ว เริ่มใช้รถได้เลย ภายใน ${noShowMinutes} นาที (ระบบเลื่อนเวลาคืนชดเชยเวลาที่รอให้อัตโนมัติ)`,
        rows: [['รถ', carLabel(car)], ['เวลาจอง', `${fmtBangkok(next.start, true)}–${fmtBangkok(next.end)} น.`], ['จุดจอด', car?.parkingSpot || '-'], ['รับกุญแจที่', car?.keyLocation || '-']],
      })
    } catch (err) {
      console.warn('[overdue-sweep] แจ้งคิวถัดไปไม่สำเร็จ', err instanceof Error ? err.message : err)
    }
  }
  const active = remaining

  // เกินเวลา: คิวถัดไปที่รอรถคันนี้ (เหมือน notificationService.tripAlert)
  const nextQueueInfo = async (n: { kind: string }, b: Booking) => {
    if (n.kind !== 'overdue' && n.kind !== 'overdue_repeat') return undefined
    const q = nextQueueOf(b, activeAll)
    if (!q) return undefined
    const { userOf } = await lookup()
    return { start: q.start, driverName: userOf(q.driverId)?.name ?? '-', bookerName: q.bookedById !== q.driverId ? userOf(q.bookedById)?.name : undefined }
  }

  const adapter: OverdueAdapter = {
    listBookings: async () => active,
    getSettings: async () => settings,
    async updateBooking(id, patch, expectStatus) {
      // อัปเดตแบบมีเงื่อนไข: ถ้าสถานะเปลี่ยนไปแล้ว (เช่นเพิ่งคืนรถ) ไม่ต้องทำ
      // แนะนำให้ API รองรับ ?expectStatus= เพื่อตรวจในธุรกรรมเดียว (กันชนกันเมื่อมีหลาย instance)
      const cur = await api<Booking>(`/bookings/${encodeURIComponent(id)}`)
      if (cur.status !== expectStatus) return false
      await api(`/bookings/${encodeURIComponent(id)}?expectStatus=${expectStatus}`, { method: 'PATCH', body: JSON.stringify(patch) })
      return true
    },
    async notify(n, b, related) {
      const { userOf, carOf, admins } = await lookup()
      const car = carOf(b.carId)
      const booker = userOf(b.bookedById)
      const driver = userOf(b.driverId)
      const c = noticeContent(n, {
        booking: b,
        related,
        now,
        carLabel: carLabel(car),
        driverName: driver?.name ?? booker?.name ?? '',
        overdueDriverName: related ? userOf(related.driverId)?.name : undefined,
        nextQueue: await nextQueueInfo(n, b),
        parkingSpot: car?.parkingSpot,
        keyLocation: car?.keyLocation,
        noShowMinutes,
        overdueNotifyMinutes: settings.overdueNotifyMinutes,
      })
      const user = driver?.email ? driver : booker
      const to = user?.email ? [user.email] : []
      const cc = c.audience === 'driver_admins' ? admins.filter((e) => !to.includes(e)) : []
      if (!to.length && !cc.length) return
      // แจ้งในแอป (กระดิ่ง) — ช่องทางหลัก
      const kind = n.kind === 'overdue' || n.kind === 'overdue_repeat' || n.kind === 'next_booking_delayed' ? 'trip_alert' : 'trip_reminder'
      await notifyInApp({ kind, bookingId: b.id, to: to.length ? to : cc, cc: to.length ? cc : [], subject: c.subject, heading: c.heading, intro: c.intro, rows: c.rows, note: c.note })
      // อีเมล: ไม่ใช้ (เปิดได้ด้วย MAIL_ENABLED=true)
      if (process.env.MAIL_ENABLED !== 'true') return
      const link = WEB_URL ? `${WEB_URL}/trip/${b.id}` : ''
      const text = [c.heading, '', c.intro, '', ...c.rows.map(([k, v]) => `${k}: ${v}`), '', c.note, link].filter((l) => l !== undefined).join('\n')
      const html = `<h2>${esc(c.heading)}</h2><p>${esc(c.intro)}</p><table>${c.rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table><p>${esc(c.note)}</p>${link ? `<p><a href="${link}">เปิดในแอป</a></p>` : ''}`
      const mailBody = JSON.stringify({ to: to.length ? to : cc, cc: to.length ? cc : [], subject: c.subject, text, html, kind: 'trip_alert', bookingId: b.id })
      if (MAIL_API) {
        const res = await fetch(`${MAIL_API}/notifications/email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: mailBody })
        if (!res.ok) throw new Error(`MAIL ${res.status}: ${await res.text()}`)
      } else await api('/notifications/email', { method: 'POST', body: mailBody })
    },
  }

  const plan = await runOverdueSweep(adapter, now)
  return { updates: plan.updates.length, noShows: cut.size, notices: plan.notices.map((n) => `${n.kind}:${n.bookingId}`) }
}

// รันตรง: node jobs/dist/jobs/overdue-sweep.js
const direct = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '')
if (direct) {
  runOnce()
    .then((r) => console.log(`[overdue-sweep] ${new Date().toISOString()} updates=${r.updates} noShows=${r.noShows} notices=${r.notices.join(', ') || '-'}`))
    .catch((err) => {
      console.error('[overdue-sweep] failed:', err instanceof Error ? err.message : err)
      process.exitCode = 1
    })
}
