import { Capacitor } from '@capacitor/core'
import { AlarmClock, Bell, BellOff, BellRing, CalendarCheck, CalendarClock, CalendarX, CarFront, CircleCheck, Clock3, PencilLine, TriangleAlert, UserX, Wrench, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { fmtDateTime } from '../lib/date'
import { cn } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { Link } from '../router'
import { bookingService } from '../services/bookingService'
import { carService } from '../services/carService'
import { alertPermission, requestAlertPermission, syncLocalAlerts, type AlertPermission } from '../services/localAlerts'
import { ADMIN_KINDS, notificationService, type EmailKind, type EmailMessage } from '../services/notificationService'

/**
 * กระดิ่งแจ้งเตือนในแอป — แสดงแจ้งเตือนที่ส่งถึงผู้ใช้ (ข้อความเดียวกับอีเมล ไม่ต้องรอเมลส่งออกจริง)
 * และตั้งแจ้งเตือนเด้งบนเครื่อง: ก่อนเวลารับรถ · ก่อนเวลาคืน · เกินเวลา 15 นาที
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
  no_show: UserX,
  car_problem: TriangleAlert,
  issue_reported: TriangleAlert,
}
/** เรื่องด่วน/ผิดปกติ — ไอคอนสีแดง */
const URGENT = new Set<EmailKind>(['trip_alert', 'car_unavailable', 'no_show', 'car_problem'])
const LIMIT = 20
const seenKey = (userId: string) => `fleetgo.notif.seen.${userId}`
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
  const by = m.subject.match(/ โดย (.+)$/)?.[1]
  const parts = [car, when, by && `โดย ${by}`].filter(Boolean)
  return parts.length >= 2 ? parts.join(' · ') : d.intro
}

function Detail({ m }: { m: EmailMessage }) {
  const line = shortLine(m)
  return line ? <span className="mt-0.5 line-clamp-2 block text-[12px] leading-snug text-ink/65">{line}</span> : null
}

function readSeen(userId: string): string {
  try {
    return localStorage.getItem(seenKey(userId)) ?? ''
  } catch {
    return ''
  }
}

export function NotificationBell() {
  const { user, isAdmin } = useAuth()
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(() => (user ? readSeen(user.id) : ''))
  const [perm, setPerm] = useState<AlertPermission>('unsupported')
  const box = useRef<HTMLDivElement>(null)

  const { data } = useQuery(async () => {
    if (!user) return { inbox: [] as EmailMessage[] }
    const [inbox, bookings, cars] = await Promise.all([notificationService.inbox(user.email), bookingService.listForUser(user.id), carService.list()])
    // ตั้ง/ยกเลิกแจ้งเตือนเด้งตามข้อมูลล่าสุด (เริ่มใช้รถ / ขยายเวลา / คืนรถ)
    const carOf = new Map(cars.map((c) => [c.id, c]))
    void syncLocalAlerts(user.id, bookings, (id) => {
      const c = carOf.get(id)
      return c ? `${c.brand} ${c.model} ${c.plate}` : 'รถที่ใช้อยู่'
    })
    return { inbox: inbox.slice(0, LIMIT) }
  }, [user?.id])

  // ตรวจสิทธิ์ใหม่ทุกครั้งที่เปิดกล่อง (ผู้ใช้อาจเพิ่งไปเปิดในตั้งค่า)
  useEffect(() => {
    void alertPermission().then(setPerm)
  }, [open])

  // ปิดเมื่อกดนอกกล่อง / กด Esc · ปิดแล้ว = อ่านแล้ว (ล้างตัวเลขบนกระดิ่ง)
  useEffect(() => {
    if (!open) return
    const close = () => {
      setOpen(false)
      if (user) setSeen(readSeen(user.id))
    }
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, user])

  if (!user) return null
  const list = data?.inbox ?? []
  const unread = list.filter((m) => m.createdAt > seen).length
  const me = user.email.toLowerCase()
  const hrefOf = (m: EmailMessage) => {
    if (isAdmin && (ADMIN_KINDS.has(m.kind) || !m.to.some((e) => e.toLowerCase() === me))) return '/admin?tab=usage'
    return `/trip/${m.bookingId}`
  }

  const toggle = () => {
    if (open) {
      setSeen(readSeen(user.id))
    } else if (list[0]) {
      // เปิดดู = อ่านแล้ว (จุดแดงบนแต่ละรายการยังแสดงจนกว่าจะปิดกล่อง)
      try {
        localStorage.setItem(seenKey(user.id), list[0].createdAt)
      } catch {
        // ไม่บันทึกสถานะอ่านแล้ว
      }
    }
    setOpen(!open)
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
            {unread > 0 && <span className="text-[12px] text-muted">ใหม่ {unread} รายการ</span>}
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
                const isNew = m.createdAt > seen
                return (
                  <li key={m.id}>
                    <Link to={hrefOf(m)} onClick={() => { setOpen(false); setSeen(readSeen(user.id)) }} className={cn('flex gap-3 px-4 py-3 transition-colors hover:bg-paper/70', isNew && 'bg-brand-soft/25')}>
                      <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', alert ? 'bg-red-50 text-red-600' : 'bg-brand-soft text-brand')}>
                        <Icon className="size-4" strokeWidth={2} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-[13px] leading-snug', isNew ? 'font-semibold text-ink' : 'text-ink/80')}>{m.text.split('\n')[0] || title(m)}</span>
                        <Detail m={m} />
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
