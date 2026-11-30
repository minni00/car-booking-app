/**
 * ============================================================
 *  Scheduled Task: ตรวจการใช้รถเกินเวลา (รันฝั่งเซิร์ฟเวอร์ ทุก 5 นาที)
 * ============================================================
 *  ใช้ตรรกะชุดเดียวกับแอป (src/services/overdueRules.ts) — ไม่มีกติกาซ้ำซ้อน
 *  คุยกับ REST API ตามสัญญาเดียวกับ HttpDataSource ในแอป:
 *    GET  {API_BASE_URL}/bookings | /users | /cars | /settings/global
 *    PATCH {API_BASE_URL}/bookings/{id}
 *    POST {API_BASE_URL}/notifications/email
 *
 *  ตัวแปรแวดล้อม:
 *    API_BASE_URL  เช่น https://fleetgo-api.azurewebsites.net/api   (บังคับ)
 *    API_TOKEN     token สำหรับเรียก API (service principal / function key)
 *    WEB_URL       ลิงก์เว็บแอป ใช้ในอีเมล (ไม่บังคับ)
 *
 *  build + รันทดสอบ: npm run job:build && npm run job:overdue
 *  เวลาในข้อความเป็น Asia/Bangkok เสมอ (fmtBangkok) แม้เซิร์ฟเวอร์รันเป็น UTC
 */
import { noticeContent, runOverdueSweep, type OverdueAdapter } from '../src/services/overdueRules.js'
import type { Booking, Car, Settings, User } from '../src/types.js'

const API = (process.env.API_BASE_URL ?? '').replace(/\/$/, '')
const TOKEN = process.env.API_TOKEN ?? ''
const WEB_URL = (process.env.WEB_URL ?? '').replace(/\/$/, '')

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}), ...init.headers },
  })
  if (!res.ok) throw new Error(`API ${res.status} ${path}: ${await res.text()}`)
  return (res.status === 204 ? undefined : await res.json()) as T
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

export async function runOnce(now = Date.now()) {
  if (!API) throw new Error('ยังไม่ได้ตั้งค่า API_BASE_URL')
  const [users, cars] = await Promise.all([api<User[]>('/users'), api<Car[]>('/cars')])
  const userOf = (id: string) => users.find((u) => u.id === id)
  const carOf = (id: string) => cars.find((c) => c.id === id)
  const admins = users.filter((u) => (u.role === 'admin' || u.role === 'system_admin') && u.email).map((u) => u.email)

  const adapter: OverdueAdapter = {
    listBookings: () => api<Booking[]>('/bookings'),
    getSettings: () => api<Partial<Settings>>('/settings/global').catch(() => ({})),
    async updateBooking(id, patch, expectStatus) {
      // อัปเดตแบบมีเงื่อนไข: ถ้าสถานะเปลี่ยนไปแล้ว (เช่นเพิ่งคืนรถ) ไม่ต้องทำ
      // แนะนำให้ API รองรับ ?expectStatus= เพื่อตรวจในธุรกรรมเดียว (กันชนกันเมื่อมีหลาย instance)
      const cur = await api<Booking>(`/bookings/${encodeURIComponent(id)}`)
      if (cur.status !== expectStatus) return false
      await api(`/bookings/${encodeURIComponent(id)}?expectStatus=${expectStatus}`, { method: 'PATCH', body: JSON.stringify(patch) })
      return true
    },
    async notify(n, b, related) {
      const car = carOf(b.carId)
      const booker = userOf(b.bookedById)
      const driver = userOf(b.driverId)
      const c = noticeContent(n, {
        booking: b,
        related,
        now,
        carLabel: car ? `${car.brand} ${car.model} · ${car.plate}` : '-',
        driverName: driver?.name ?? booker?.name ?? '',
        overdueDriverName: related ? userOf(related.driverId)?.name : undefined,
      })
      const to = [booker?.email, driver?.email].filter((e, i, a): e is string => !!e && a.indexOf(e) === i)
      const cc = c.audience === 'driver' ? [] : admins.filter((e) => !to.includes(e))
      if (!to.length && !cc.length) return
      const link = WEB_URL ? `${WEB_URL}/trip/${b.id}` : ''
      const text = [c.heading, '', c.intro, '', ...c.rows.map(([k, v]) => `${k}: ${v}`), '', c.note, link].filter((l) => l !== undefined).join('\n')
      const html = `<h2>${esc(c.heading)}</h2><p>${esc(c.intro)}</p><table>${c.rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table><p>${esc(c.note)}</p>${link ? `<p><a href="${link}">เปิดในแอป</a></p>` : ''}`
      await api('/notifications/email', { method: 'POST', body: JSON.stringify({ to: to.length ? to : cc, cc: to.length ? cc : [], subject: c.subject, text, html, kind: 'trip_alert', bookingId: b.id }) })
    },
  }

  const plan = await runOverdueSweep(adapter, now)
  return { updates: plan.updates.length, notices: plan.notices.map((n) => `${n.kind}:${n.bookingId}`) }
}

// รันตรง: node jobs/dist/jobs/overdue-sweep.js
const direct = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '')
if (direct) {
  runOnce()
    .then((r) => console.log(`[overdue-sweep] ${new Date().toISOString()} updates=${r.updates} notices=${r.notices.join(', ') || '-'}`))
    .catch((err) => {
      console.error('[overdue-sweep] failed:', err instanceof Error ? err.message : err)
      process.exitCode = 1
    })
}
