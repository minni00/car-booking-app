import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { navigate } from '../router'
import type { Booking, Settings } from '../types'
import { alertMinutes, fmtBangkok, fmtOverdue, isInUse } from './overdueRules'

/**
 * แจ้งเตือนเด้งบนเครื่องของผู้ขับ — ไม่ต้องมีเซิร์ฟเวอร์
 * ตั้งเวลาไว้ในเครื่อง (ตามกติกาเดียวกับ overdueRules):
 *   รอใช้รถ  → ก่อนเวลารับรถ · กำลังใช้ → ก่อนเวลาคืน · เกินเวลา (นาทีตามหน้าตั้งค่า)
 * - แอป Android / iOS: ตั้งเวลาผ่านระบบ แม้ปิดแอปก็ยังเด้ง
 * - เว็บ/PWA: เด้งได้ขณะเปิดแอปค้างไว้ (เบราว์เซอร์ไม่รองรับการตั้งเวลาล่วงหน้า)
 * คืนรถหรือขยายเวลา → ตั้งใหม่/ยกเลิกให้อัตโนมัติจากข้อมูลการจองล่าสุด (ไม่แตะระบบจอง/คืนรถ)
 */

const native = Capacitor.isNativePlatform()
const MIN = 60_000

interface Planned {
  /** คีย์ต่อเหตุการณ์ เช่น bk-1001:pickup_soon */
  key: string
  bookingId: string
  at: number
  title: string
  body: string
}

/** id ตัวเลขคงที่ต่อการจอง (Android ต้องเป็น int32) */
const numId = (s: string) => {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h) || 1
}

function plans(b: Booking, carLabel: string, settings?: Partial<Settings> | null): Planned[] {
  const m = alertMinutes(settings)
  const label = (min: number) => fmtOverdue(min * MIN)
  const start = new Date(b.start).getTime()
  const end = new Date(b.end).getTime()
  const mk = (kind: string, at: number, title: string, body: string): Planned => ({ key: `${b.id}:${kind}`, bookingId: b.id, at, title, body })
  if (b.status === 'upcoming') {
    return [mk('pickup_soon', start - m.pickup * MIN, `อีก ${label(m.pickup)}ถึงเวลารับรถ`, `${carLabel} · รับรถ ${fmtBangkok(b.start)} น.`)]
  }
  if (!isInUse(b)) return []
  return [
    mk('return_soon', end - m.return * MIN, `อีก ${label(m.return)}ถึงเวลาคืนรถ`, `${carLabel} · คืนรถ ${fmtBangkok(b.end)} น. ต้องการใช้ต่อ ขอขยายเวลาในแอป`),
    mk('overdue', end + m.overdue * MIN, `ใช้รถเกินเวลา ${label(m.overdue)}`, `${carLabel} · คืนตามกำหนด ${fmtBangkok(b.end)} น. กรุณาคืนรถโดยเร็ว หรือขอขยายเวลาในแอป`),
  ]
}

// ---------- สิทธิ์ ----------
export type AlertPermission = 'granted' | 'denied' | 'default' | 'unsupported'

export async function alertPermission(): Promise<AlertPermission> {
  if (native) {
    const p = await LocalNotifications.checkPermissions()
    return p.display === 'granted' ? 'granted' : p.display === 'denied' ? 'denied' : 'default'
  }
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission
}

/** ต้องเรียกจากการกดปุ่มของผู้ใช้ (เบราว์เซอร์บังคับ) */
export async function requestAlertPermission(): Promise<AlertPermission> {
  if (native) {
    const p = await LocalNotifications.requestPermissions()
    return p.display === 'granted' ? 'granted' : 'denied'
  }
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.requestPermission()
}

// ---------- เว็บ: ตั้งเวลาขณะเปิดแอป ----------
const webTimers = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>()

async function showWeb(p: Planned) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const opts: NotificationOptions = { body: p.body, tag: p.key, icon: '/brand/logo-mark.png', data: { url: `/trip/${p.bookingId}` } }
  try {
    const n = new Notification(p.title, opts)
    n.onclick = () => {
      window.focus()
      navigate(`/trip/${p.bookingId}`)
      n.close()
    }
  } catch {
    // มือถือ (Chrome Android) ต้องแสดงผ่าน Service Worker
    const reg = await navigator.serviceWorker?.getRegistration()
    await reg?.showNotification(p.title, opts)
  }
}

function syncWeb(wanted: Planned[]) {
  const keep = new Set(wanted.map((p) => p.key))
  for (const [id, t] of webTimers) {
    if (!keep.has(id)) {
      clearTimeout(t.timer)
      webTimers.delete(id)
    }
  }
  for (const p of wanted) {
    const cur = webTimers.get(p.key)
    if (cur?.at === p.at) continue
    if (cur) clearTimeout(cur.timer)
    const delay = p.at - Date.now()
    if (delay <= 0) continue // เลยเวลาแจ้งแล้ว — ดูได้ที่กระดิ่ง
    // setTimeout รองรับได้ราว 24 วัน — เกินนั้นค่อยตั้งตอนเปิดแอปครั้งถัดไป
    if (delay > 2 ** 31 - 1) continue
    webTimers.set(p.key, { at: p.at, timer: setTimeout(() => void showWeb(p), delay) })
  }
}

// ---------- แอป Android / iOS: ตั้งเวลาผ่านระบบ ----------
const NATIVE_KEY = 'fleetgo.localAlerts'
/** ช่องแจ้งเตือนระดับสูง — Android แสดงเป็นแบนเนอร์เด้งทับแอปอื่น (heads-up) พร้อมเสียง/สั่น และขึ้นบนหน้าจอล็อก */
const CHANNEL = 'fleetgo-overdue'
let listening = false

async function syncNative(wanted: Planned[]) {
  if ((await alertPermission()) !== 'granted') return
  if (!listening) {
    listening = true
    // ช่องแจ้งเตือน (channel) มีเฉพาะ Android — iOS ไม่รองรับ เรียกแล้วจะ error
    if (Capacitor.getPlatform() === 'android')
      await LocalNotifications.createChannel({ id: CHANNEL, name: 'แจ้งเตือนการใช้รถ', description: 'ก่อนเวลารับรถ ก่อนเวลาคืน และเมื่อใช้รถเกินเวลา', importance: 5, visibility: 1, vibration: true, lights: true })
    void LocalNotifications.addListener('localNotificationActionPerformed', (e) => {
      const id = e.notification.extra?.bookingId as string | undefined
      if (id) navigate(`/trip/${id}`)
    })
  }
  let prev: Record<string, number> = {}
  try {
    prev = JSON.parse(localStorage.getItem(NATIVE_KEY) ?? '{}') as Record<string, number>
  } catch {
    // ไม่มีประวัติ
  }
  const next: Record<string, number> = {}
  const stale = Object.keys(prev).filter((k) => !wanted.some((p) => p.key === k && p.at === prev[k]))
  if (stale.length) await LocalNotifications.cancel({ notifications: stale.map((k) => ({ id: numId(k) })) })
  const fresh = wanted.filter((p) => prev[p.key] !== p.at && p.at > Date.now())
  if (fresh.length) {
    await LocalNotifications.schedule({
      notifications: fresh.map((p) => ({ id: numId(p.key), title: p.title, body: p.body, schedule: { at: new Date(p.at), allowWhileIdle: true }, channelId: CHANNEL, extra: { bookingId: p.bookingId } })),
    })
  }
  for (const p of wanted) next[p.key] = p.at
  localStorage.setItem(NATIVE_KEY, JSON.stringify(next))
}

/**
 * ตั้งแจ้งเตือนให้ตรงกับข้อมูลการจองล่าสุด
 * เฉพาะรายการที่ผู้ใช้คนนี้เป็นผู้ขับ (รอใช้รถ หรือกำลังใช้) — ตั้งเฉพาะที่ยังไม่ถึงเวลา (เลยแล้วดูที่กระดิ่ง)
 * แก้เวลา/ขยายเวลา = ตั้งใหม่ · เริ่มใช้รถ/คืนรถ/ยกเลิก = ยกเลิกรายการที่ไม่เกี่ยวแล้ว
 * ตั้งล่วงหน้าไม่เกิน 7 วัน (ที่เหลือตั้งเมื่อเปิดแอปครั้งถัดไป)
 */
export async function syncLocalAlerts(userId: string, bookings: Booking[], carLabel: (carId: string) => string, settings?: Partial<Settings> | null): Promise<void> {
  const wanted = bookings
    .filter((b) => b.driverId === userId && (b.status === 'upcoming' || isInUse(b)))
    .flatMap((b) => plans(b, carLabel(b.carId), settings))
    .filter((p) => p.at > Date.now() && p.at - Date.now() < 7 * 24 * 60 * MIN)
  try {
    if (native) await syncNative(wanted)
    else syncWeb(wanted)
  } catch {
    // ตั้งแจ้งเตือนไม่สำเร็จไม่กระทบการใช้งาน
  }
}
