import { Capacitor } from '@capacitor/core'
import { AlarmClock, Bell, BellOff, BellRing, CalendarCheck, CalendarClock, CalendarX, CarFront, CircleCheck, Clock3, Gauge, PencilLine, Receipt, ShieldAlert, TriangleAlert, UserX, Wrench, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { fmtDateTime } from '../lib/date'
import { cn } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { Link } from '../router'
import { bookingService } from '../services/bookingService'
import { carService } from '../services/carService'
import { settingsService } from '../services/settingsService'
import { userService } from '../services/userService'
import { alertPermission, requestAlertPermission, syncLocalAlerts, type AlertPermission } from '../services/localAlerts'
import { ADMIN_KINDS, MAINTENANCE_KINDS, notificationService, type EmailKind, type EmailMessage } from '../services/notificationService'

/**
 * กระดิ่งแจ้งเตือนในแอป — แสดงแจ้งเตือนที่ส่งถึงผู้ใช้ (ข้อความเดียวกับอีเมล ไม่ต้องรอเมลส่งออกจริง)
 * และตั้งแจ้งเตือนเด้งบนเครื่อง: ก่อนเวลารับรถ · ก่อนเวลาคืน · เกินเวลา (นาทีตามหน้าตั้งค่า)
 * สถานะ "อ่านแล้ว" เก็บต่อผู้ใช้ในเครื่อง (เชื่อมฐานข้อมูลกลางแล้วย้ายไปเก็บที่เซิร์ฟเวอร์ได้)
 */

const ICON: Record<EmailKind, LucideIcon> = {
  booking_confirmed: CalendarCheck,
  booking_updated: PencilLine,
  booking_cancelled: CalendarX,
  car_unavailable: Wrench,
  car_changed: CarFront,
  extension_approved: Clock3,
  trip_reminder: CalendarClock,
  trip_alert: AlarmClock,
  car_returned: CircleCheck,
  ticket_issued: Receipt,
  ticket_reported: Receipt,
  ticket_disputed: Receipt,
  no_show: UserX,
  car_problem: TriangleAlert,
  issue_reported: TriangleAlert,
  mileage_confirmed: Gauge,
  maintenance_due: ShieldAlert,
  maintenance_overdue: ShieldAlert,
}
/** เรื่องด่วน/ผิดปกติ — ไอคอนสีแดง */
const URGENT = new Set<EmailKind>(['ticket_issued', 'trip_alert', 'car_unavailable', 'no_show', 'car_problem', 'maintenance_overdue'])
const LIMIT = 20
/** เก่ากว่าเวลานี้ = อ่านแล้วทั้งหมด (กด "อ่านทั้งหมด") */
const seenKey = (userId: string) => `fleetgo.notif.seen.${userId}`
/** รายการที่กดดูแล้ว (อ่านทีละรายการ) */
const readKey = (userId: string) => `fleetgo.notif.read.${userId}`
/** หัวเรื่องแจ้งเตือน "คุณไม่ได้เป็นผู้ขับแล้ว" (notificationService.bookingUpdated) */
const DRIVER_REMOVED = /คุณไม่ได้เป็นผู้ขับแล้ว/
const title = (m: EmailMessage) => m.subject.replace(/^\[FleetGo MCS\]\s*/, '')

/** รายละเอียดสั้น ๆ จากเนื้อหาแจ้งเตือน: ข้อความหลัก + รายการสำคัญ (ไม่รวมเลขที่จอง/ลิงก์) */
const SKIP = new Set(['เลขที่จอง', 'เลขที่จองของคุณ', 'ดูรายละเอียด'])
function detailOf(m: EmailMessage): { intro: string; rows: Array<[string, string]> } {
  const lines = m.text.split('\n')
  const intro = lines[2] ?? ''
  const rows: Array<[string, string]> = []
  for (const line of lines.slice(4)) {
    if (!line.trim()) break
    const i = line.indexOf(': ')
    if (i > 0 && !SKIP.has(line.slice(0, i))) rows.push([line.slice(0, i), line.slice(i + 2)])
  }
  return { intro, rows: rows.slice(0, 4) }
}

/** ข้อความสั้นแบบแจ้งเตือนในแอป: รถ · วันเวลา · โดยใคร (ไม่มีข้อมูลรถ/เวลา ใช้ข้อความหลัก) */
function shortLine(m: EmailMessage): string {
  const d = detailOf(m)
  const get = (...keys: string[]) => d.rows.find(([k]) => keys.includes(k))?.[1]
  const car = get('รถคันใหม่', 'รถ')?.split(' · ').pop()
  const when = get('วันเวลา', 'เวลาจอง', 'เวลาจองของคุณ', 'เวลาคืนตามกำหนด')?.replace(/ น\.$/, '')
  // "… โดย X" (แก้ไข/ยกเลิก) หรือ "X จองรถให้คุณ" (จองแทน)
  const by = m.subject.match(/ โดย (.+)$/)?.[1] ?? m.subject.match(/^(?:\[FleetGo MCS\]\s*)?(.+?) จองรถให้คุณ/)?.[1]
  const parts = [car, when, by && `โดย ${by}`].filter(Boolean)
  return parts.length >= 2 ? parts.join(' · ') : d.intro
}

/** owner = ชื่อเจ้าของรายการ (แอดมินเห็นแจ้งเตือนของคนอื่น) */
function Detail({ m, owner }: { m: EmailMessage; owner?: string }) {
  const line = shortLine(m)
  if (!line && !owner) return null
  return (
    <span className="mt-0.5 line-clamp-2 block text-[12px] leading-snug text-ink/65">
      {owner && <span className="font-medium text-ink">{owner}</span>}
      {owner && line && ' · '}
      {line}
    </span>
  )
}

function readSeen(userId: string): string {
  try {
    return localStorage.getItem(seenKey(userId)) ?? ''
  } catch {
    return ''
  }
}

function readIds(userId: string): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(readKey(userId)) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // ไม่บันทึกสถานะอ่านแล้ว
  }
}

/** ชื่อผู้ใช้รถของแต่ละรายการจอง (ผู้ขับ ไม่มีค่อยใช้ผู้จอง) */
/** ชื่อเจ้าของรายการที่เคยโหลดแล้ว — ไม่ดึงการจองซ้ำทุกครั้งที่กระดิ่งรีเฟรช */
const ownerCache = new Map<string, string>()

async function ownersOf(list: EmailMessage[]): Promise<Map<string, string>> {
  const ids = [...new Set(list.filter((m) => !MAINTENANCE_KINDS.has(m.kind)).map((m) => m.bookingId))].filter((id) => !ownerCache.has(id))
  if (ids.length) {
    const [bookings, users] = await Promise.all([bookingService.list({ id: ids }), userService.list()]) // คำขอเดียวแทนทีละรายการ
    const nameOf = new Map(users.map((u) => [u.id, u.name]))
    for (const b of bookings) {
      // จองแทน: ผู้ขับ + ผู้จอง
      const driver = b && (nameOf.get(b.driverId) ?? nameOf.get(b.bookedById))
      const name = driver && b.bookedById !== b.driverId && nameOf.get(b.bookedById) ? `${driver} (จองโดย ${nameOf.get(b.bookedById)})` : driver
      if (b && name) ownerCache.set(b.id, name)
    }
  }
  return ownerCache
}

/** ดึงแจ้งเตือนใหม่ทุก 2 นาทีเฉพาะตอนเปิดหน้าจออยู่ + ทันทีที่กลับมาที่แอป (ไม่มี push server จึงไม่มีค่าใช้จ่ายเพิ่ม) */
const POLL_MS = 2 * 60_000
/** ตรวจ พ.ร.บ./ประกัน/เช็กระยะ ไม่เกินชั่วโมงละครั้งต่อเครื่อง (กันส่งซ้ำด้วยคีย์ในตารางแจ้งเตือนอยู่แล้ว) */
const MAINT_SWEEP_MS = 60 * 60_000
const MAINT_SWEEP_KEY = 'fleetgo.maint.sweepAt'

async function sweepMaintenance(): Promise<void> {
  try {
    const last = Number(localStorage.getItem(MAINT_SWEEP_KEY) ?? 0)
    if (Date.now() - last < MAINT_SWEEP_MS) return
    localStorage.setItem(MAINT_SWEEP_KEY, String(Date.now()))
  } catch {
    // เก็บเวลาไม่ได้ → ตรวจทุกรอบ (คีย์กันส่งซ้ำยังทำงาน)
  }
  try {
    await notificationService.maintenanceSweep()
  } catch (err) {
    console.warn('ตรวจกำหนด พ.ร.บ./ประกัน/เช็กระยะ ไม่สำเร็จ', err)
  }
}

export function NotificationBell() {
  const { user, isAdmin } = useAuth()
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(() => (user ? readSeen(user.id) : ''))
  const [read, setRead] = useState(() => new Set(user ? readIds(user.id) : []))
  const [perm, setPerm] = useState<AlertPermission>('unsupported')
  const box = useRef<HTMLDivElement>(null)

  // แจ้งเตือนในกระดิ่ง — ครั้งแรกโหลดย้อนหลัง 30 วัน, รอบถัดไปขอเฉพาะรายการใหม่ (ส่วนใหญ่ได้ผลว่าง → แทบไม่มีข้อมูลขาออก)
  const loaded = useRef<{ email: string; list: EmailMessage[] } | null>(null)
  const { data, reload } = useQuery(async () => {
    if (!user) return { inbox: [] as EmailMessage[], owners: new Map<string, string>() }
    // แอดมินเปิดแอป → ตรวจกำหนด พ.ร.บ./ประกัน/เช็กระยะ แล้วแจ้งแอดมินทุกคน
    if (isAdmin) await sweepMaintenance()
    const prev = loaded.current?.email === user.email ? loaded.current.list : []
    // เผื่อเวลาเครื่องคลาดกัน 5 นาที แล้วตัดรายการซ้ำด้วย id
    const since = prev[0] ? new Date(new Date(prev[0].createdAt).getTime() - 5 * 60_000).toISOString() : undefined
    const fresh = await notificationService.inbox(user.email, since)
    const byId = new Map([...fresh, ...prev].map((m) => [m.id, m]))
    const list = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, LIMIT)
    loaded.current = { email: user.email, list }
    return { inbox: list, owners: isAdmin ? await ownersOf(list) : new Map<string, string>() }
  }, [user?.id, isAdmin])

  useEffect(() => {
    const tick = () => document.visibilityState === 'visible' && reload()
    const t = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [reload])

  // ตั้ง/ยกเลิกแจ้งเตือนเด้งบนเครื่องตามการจองล่าสุด (เริ่มใช้รถ / ขยายเวลา / คืนรถ) — ไม่ต้องรีเฟรชตามรอบ
  useQuery(async () => {
    if (!user) return null
    // แจ้งเตือนบนเครื่องใช้เฉพาะรายการที่ยังไม่จบ
    const [bookings, cars, settings] = await Promise.all([bookingService.listForUser(user.id, { activeOnly: true }), carService.list(), settingsService.get()])
    const carOf = new Map(cars.map((c) => [c.id, c]))
    await syncLocalAlerts(user.id, bookings, (id) => {
      const c = carOf.get(id)
      return c ? `${c.brand} ${c.model} ${c.plate}` : 'รถที่ใช้อยู่'
    }, settings)
    return null
  }, [user?.id])

  // ตรวจสิทธิ์ใหม่ทุกครั้งที่เปิดกล่อง (ผู้ใช้อาจเพิ่งไปเปิดในตั้งค่า)
  useEffect(() => {
    void alertPermission().then(setPerm)
  }, [open])

  // ปิดเมื่อกดนอกกล่อง / กด Esc · ปิดแล้ว = อ่านแล้ว (ล้างตัวเลขบนกระดิ่ง)
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!user) return null
  const list = data?.inbox ?? []
  const isUnread = (m: EmailMessage) => m.createdAt > seen && !read.has(m.id)
  const unread = list.filter(isUnread).length
  const me = user.email.toLowerCase()
  /** แอดมินได้รับในฐานะผู้ดูแล (ไม่ใช่รายการของตัวเอง) */
  const asAdmin = (m: EmailMessage) => isAdmin && (ADMIN_KINDS.has(m.kind) || !m.to.some((e) => e.toLowerCase() === me))
  // ถูกเปลี่ยนออกจากการเป็นผู้ขับ → เปิดหน้าการจองนี้ไม่ได้แล้ว ไปหน้าการจองของฉันแทน
  const hrefOf = (m: EmailMessage) => (DRIVER_REMOVED.test(m.subject) ? '/bookings' : MAINTENANCE_KINDS.has(m.kind) ? '/admin?tab=maintenance' : m.kind === 'ticket_reported' || m.kind === 'ticket_disputed' ? '/admin?tab=tickets' : m.kind === 'ticket_issued' ? '/bookings?tab=tickets' : asAdmin(m) ? `/admin?tab=usage&booking=${encodeURIComponent(m.bookingId)}` : `/trip/${m.bookingId}`)
  const ownerOf = (m: EmailMessage) => {
    const name = asAdmin(m) ? data?.owners.get(m.bookingId) : undefined
    // รายละเอียดที่มีชื่ออยู่แล้ว ("โดย ...") ไม่ต้องใส่ซ้ำ
    return name && !shortLine(m).includes(name.split(' (')[0]) ? name : undefined
  }

  const toggle = () => setOpen(!open)

  /** กดดูรายการ = อ่านรายการนั้น (เก็บเฉพาะรายการที่ยังแสดงอยู่ ไม่ให้โตไม่สิ้นสุด) */
  const markRead = (m: EmailMessage) => {
    setOpen(false)
    if (!isUnread(m)) return
    const shown = new Set(list.map((x) => x.id))
    const next = new Set([...read].filter((id) => shown.has(id)).concat(m.id))
    setRead(next)
    store(readKey(user.id), JSON.stringify([...next]))
  }

  const markAllRead = () => {
    if (!list.length) return
    const latest = list.reduce((a, m) => (m.createdAt > a ? m.createdAt : a), '')
    setSeen(latest)
    setRead(new Set())
    store(seenKey(user.id), latest)
    store(readKey(user.id), '[]')
  }

  const enable = async () => setPerm(await requestAlertPermission())

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-label={unread ? `การแจ้งเตือน ยังไม่อ่าน ${unread} รายการ` : 'การแจ้งเตือน'}
        aria-expanded={open}
        className={cn('relative grid size-9 place-items-center rounded-full text-ink/70 transition-colors hover:bg-paper hover:text-ink', open && 'bg-paper text-ink')}
      >
        <Bell className="size-[20px]" strokeWidth={1.8} />
        {unread > 0 && (
          <span className="num absolute -top-0.5 -right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[10px] leading-none font-semibold text-white ring-2 ring-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-x-3 top-[calc(3.5rem+env(safe-area-inset-top)+4px)] z-50 overflow-hidden rounded-2xl border border-line bg-white shadow-[0_12px_32px_rgba(11,31,58,0.14)] md:absolute md:inset-x-auto md:top-[calc(100%+10px)] md:right-0 md:w-[380px]">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-[15px] font-semibold">การแจ้งเตือน</p>
            {unread > 0 && (
              <button type="button" onClick={markAllRead} className="-my-2 -mr-2 rounded-full px-2 py-2 text-[12px] font-medium text-brand hover:bg-paper">
                อ่านทั้งหมด ({unread})
              </button>
            )}
          </div>

          {perm === 'default' && (
            <div className="flex items-center gap-3 border-b border-line bg-brand-soft/50 px-4 py-3">
              <BellRing className="size-5 shrink-0 text-brand" strokeWidth={1.8} />
              <p className="min-w-0 flex-1 text-[13px] leading-snug">ให้แจ้งเตือนเด้งบนเครื่องนี้ ก่อนรับรถ ก่อนคืนรถ และเมื่อใช้รถเกินเวลา</p>
              <button type="button" onClick={() => void enable()} className="shrink-0 rounded-full bg-brand px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-brand/90">
                เปิด
              </button>
            </div>
          )}
          {perm === 'denied' && (
            <div className="flex gap-3 border-b border-line bg-amber-50/60 px-4 py-3">
              <BellOff className="mt-0.5 size-5 shrink-0 text-amber-700" strokeWidth={1.8} />
              <div className="min-w-0 text-[12px] leading-relaxed">
                <p className="text-[13px] font-medium text-ink">แจ้งเตือนเด้งถูกปิดไว้บนเครื่องนี้</p>
                {Capacitor.isNativePlatform() ? (
                  <p className="mt-0.5 text-muted">เปิดที่ ตั้งค่าเครื่อง → แอป → FleetGo → การแจ้งเตือน → อนุญาต</p>
                ) : (
                  <p className="mt-0.5 text-muted">กดไอคอนหน้าลิงก์เว็บ (ข้าง https://) → การแจ้งเตือน → อนุญาต แล้วโหลดหน้าใหม่</p>
                )}
              </div>
            </div>
          )}

          {list.length ? (
            <ul className="max-h-[min(60dvh,440px)] divide-y divide-line overflow-y-auto">
              {list.map((m) => {
                const Icon = ICON[m.kind] ?? Bell
                const alert = URGENT.has(m.kind)
                const isNew = isUnread(m)
                return (
                  <li key={m.id}>
                    <Link to={hrefOf(m)} onClick={() => markRead(m)} className={cn('flex gap-3 px-4 py-3 transition-colors hover:bg-paper/70', isNew && 'bg-brand-soft/25')}>
                      <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', alert ? 'bg-red-50 text-red-600' : 'bg-brand-soft text-brand')}>
                        <Icon className="size-4" strokeWidth={2} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-[13px] leading-snug', isNew ? 'font-semibold text-ink' : 'text-ink/80')}>{m.text.split('\n')[0] || title(m)}</span>
                        <Detail m={m} owner={ownerOf(m)} />
                        <span className="num mt-1 block text-[11px] text-muted">{fmtDateTime(m.createdAt)}</span>
                      </span>
                      {isNew && <span className="mt-2 size-2 shrink-0 rounded-full bg-red-600" aria-label="ใหม่" />}
                    </Link>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="px-4 py-10 text-center text-[13px] text-muted">ยังไม่มีการแจ้งเตือน</p>
          )}
        </div>
      )}
    </div>
  )
}
