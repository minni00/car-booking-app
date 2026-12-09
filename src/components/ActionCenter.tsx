import { AlarmClock, ChevronDown, ChevronRight, Clock3, Gauge, Hourglass, IdCard, Receipt, ShieldAlert, Wrench, type LucideIcon } from 'lucide-react'
import { licenseState, licenseText } from '../lib/license'
import { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { daysUntil, fmtDateShort, fmtTime, toDateKey } from '../lib/date'
import { fmtMoney } from '../lib/fuel'
import { cn } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { Link } from '../router'
import { bookingService } from '../services/bookingService'
import { carService } from '../services/carService'
import { maintenanceService } from '../services/maintenanceService'
import { fmtOverdue, isInUse, waitingOn } from '../services/overdueRules'
import { settingsService } from '../services/settingsService'
import { needsAck, ticketService } from '../services/ticketService'
import { userService } from '../services/userService'
import type { Car } from '../types'

/**
 * "ต้องดำเนินการ" บนหน้าแรก — คำนวณจากสถานะจริงทุกครั้ง (ไม่ใช่ประวัติแจ้งเตือน) จัดการเสร็จแล้วหายไปเอง
 * พนักงาน: ยังไม่คืนรถ · ใกล้ถึงเวลาคืน · รถที่จองไม่พร้อมใช้ · รถยังไม่ถูกคืนจากคิวก่อน · ใบสั่งรอชำระ
 * ทุกคน: พ.ร.บ./ประกัน/เช็กระยะ ของรถในสาขาที่เลือก
 * แอดมิน (เพิ่ม): ผู้อื่นใช้รถเกินเวลา · ใบสั่งรอแจ้งผู้ขับ
 * ไม่มีเรื่องค้าง = ไม่แสดงส่วนนี้เลย
 */

type Tone = 'critical' | 'warning'
interface ActionItem {
  id: string
  tone: Tone
  icon: LucideIcon
  title: string
  detail: string
  to: string
  /** ปุ่มสั้นด้านขวา เช่น "คืนรถ" (ไม่มี = ลูกศร) */
  cta?: string
}

const DUE_SOON_MS = 30 * 60_000
const COLLAPSED = 3

export function ActionCenter({ branchId }: { branchId?: string | null }) {
  const { user, isAdmin } = useAuth()
  const [expanded, setExpanded] = useState(false)

  const { data, reload } = useQuery(async () => {
    if (!user) return [] as ActionItem[]
    const now = Date.now()
    // เฉพาะที่ต้องเตือน: การจองที่ยังไม่จบของฉัน + ใบสั่งรอชำระของฉัน (+ ใบสั่งรอแจ้งสำหรับแอดมิน) — ไม่โหลดประวัติ/ใบสั่งทั้งบริษัททุกครั้งที่เปิดหน้าแรก
    const [mine, cars, myTickets0, pendingTickets] = await Promise.all([
      bookingService.listForUser(user.id, { activeOnly: true }),
      carService.listAll(),
      ticketService.list({ matchedDriverId: user.id, status: ['pending', 'notified'] }),
      isAdmin ? ticketService.list({ status: 'pending' }) : Promise.resolve([]),
    ])
    // แอดมินที่เป็นผู้ขับด้วย: ใบเดียวกันอาจอยู่ทั้งสองรายการ
    const tickets = [...new Map([...myTickets0, ...pendingTickets].map((t) => [t.id, t])).values()]
    const carOf = new Map(cars.map((c) => [c.id, c]))
    const plate = (id: string) => carOf.get(id)?.plate ?? 'รถ'
    const items: ActionItem[] = []

    const active = mine.some((b) => b.status === 'upcoming') || isAdmin ? await bookingService.listActive() : []

    for (const b of mine) {
      const end = new Date(b.end).getTime()
      if (b.status === 'overdue' || (b.status === 'in_progress' && now > end)) {
        items.push({ id: `od-${b.id}`, tone: 'critical', icon: AlarmClock, title: `ยังไม่ได้คืนรถ ${plate(b.carId)}`, detail: `เกินกำหนด ${fmtOverdue(now - end)} · ควรคืนที่ ${fmtTime(b.end)} น.`, to: `/trip/${b.id}`, cta: 'คืนรถ' })
      } else if (b.status === 'in_progress' && end - now <= DUE_SOON_MS) {
        items.push({ id: `ds-${b.id}`, tone: 'warning', icon: Clock3, title: `ใกล้ถึงเวลาคืนรถ ${plate(b.carId)}`, detail: `อีก ${fmtOverdue(end - now)} · คืนภายใน ${fmtTime(b.end)} น.`, to: `/trip/${b.id}`, cta: 'คืนรถ' })
      } else if (b.status === 'upcoming') {
        const car = carOf.get(b.carId)
        const prev = waitingOn(b, active, now)
        if (car?.status === 'maintenance') {
          items.push({ id: `cu-${b.id}`, tone: 'critical', icon: Wrench, title: `รถที่จองไว้ต้องเข้าซ่อมบำรุง`, detail: `${car.plate}${car.maintenanceReason ? ` · ${car.maintenanceReason}` : ''} · ${toDateKey(b.start) === toDateKey() ? 'วันนี้' : fmtDateShort(b.start)} ${fmtTime(b.start)} น. · เลือกรถคันอื่นหรือยกเลิก`, to: `/trip/${b.id}`, cta: 'จัดการ' })
        } else if (prev) {
          items.push({ id: `wt-${b.id}`, tone: 'warning', icon: Hourglass, title: `รถ ${plate(b.carId)} ยังไม่ถูกคืน`, detail: `ผู้ใช้ก่อนหน้าเกินเวลา ${fmtOverdue(now - new Date(prev.end).getTime())} · คิวคุณ ${fmtTime(b.start)} น.`, to: `/trip/${b.id}` })
        }
      }
    }

    // ใบขับขี่ของฉัน: หมดอายุ / ใกล้หมด (30 วัน)
    const lic = licenseState(user)
    if (lic.kind === 'expired' || lic.kind === 'soon') {
      items.push({ id: 'lic-mine', tone: lic.kind === 'expired' ? 'critical' : 'warning', icon: IdCard, title: lic.kind === 'expired' ? 'ใบขับขี่ของคุณหมดอายุแล้ว' : 'ใบขับขี่ใกล้หมดอายุ', detail: `${licenseText(lic)} · ต่ออายุแล้วอัปเดตวันที่ในโปรไฟล์`, to: '/profile' })
    }

    // ใบสั่งที่ต้องกดรับทราบก่อน · ที่เหลือ (รับทราบแล้ว ไม่ได้โต้แย้ง) = รอชำระ
    const toAck = tickets.filter((t) => t.matchedDriverId === user.id && needsAck(t))
    if (toAck.length) {
      items.push({ id: 'tk-ack', tone: 'warning', icon: Receipt, title: toAck.length > 1 ? `ใบสั่งจราจรรอคุณรับทราบ ${toAck.length} ใบ` : 'ใบสั่งจราจรรอคุณรับทราบ', detail: toAck.length > 1 ? 'ตรวจสอบแล้วกดรับทราบ หรือแจ้งถ้าไม่ใช่คุณขับ' : `${toAck[0].violation} · ${plate(toAck[0].carId)} · ${fmtMoney(toAck[0].amount)}`, to: '/bookings?tab=tickets', cta: 'ตรวจสอบ' })
    }
    const myTickets = tickets.filter((t) => t.matchedDriverId === user.id && t.status === 'notified' && !needsAck(t) && !t.disputedAt)
    if (myTickets.length) {
      const sum = myTickets.reduce((s, t) => s + t.amount, 0)
      items.push({ id: 'tk-mine', tone: 'warning', icon: Receipt, title: myTickets.length > 1 ? `ใบสั่งจราจรรอชำระ ${myTickets.length} ใบ` : 'ใบสั่งจราจรรอชำระ', detail: myTickets.length > 1 ? `รวม ${fmtMoney(sum)}` : `${fmtMoney(sum)} · ${myTickets[0].violation} · ${plate(myTickets[0].carId)}`, to: '/bookings?tab=tickets' })
    }

    // พ.ร.บ. / ประกัน / เช็กระยะ — ทุกคนเห็น (กรองตามสาขาที่เลือกบนหน้าแรก) · แอดมินกดไปบันทึก, พนักงานกดดูรถคันนั้น
    const inBranch = (car?: Car) => !branchId || car?.branchId === branchId
    const settings = await settingsService.get()
    for (const a of maintenanceService.alerts(cars.filter((c) => !c.removedAt && inBranch(c)), settings)) {
      const car = carOf.get(a.carId)
      if (!car) continue
      const expiry = a.kind === 'act' ? car.actExpiry : a.kind === 'insurance' ? car.insurance.expiry : ''
      const critical = a.level === 'overdue' || (!!expiry && daysUntil(expiry) <= 0)
      const title = a.kind !== 'service' && expiry && daysUntil(expiry) === 0 ? a.title.replace('ใกล้หมดอายุ', 'หมดอายุวันนี้') : a.title
      items.push({ id: `mt-${a.carId}-${a.kind}`, tone: critical ? 'critical' : 'warning', icon: a.kind === 'service' ? Gauge : ShieldAlert, title, detail: `${car.plate} · ${a.detail}`, to: isAdmin ? '/admin?tab=maintenance' : `/book/${car.id}` })
    }

    if (isAdmin) {
      const users = await userService.list()
      const nameOf = new Map(users.map((u) => [u.id, u.name]))
      const mineIds = new Set(mine.map((b) => b.id))

      for (const b of active) {
        if (mineIds.has(b.id) || !isInUse(b) || !inBranch(carOf.get(b.carId))) continue
        const end = new Date(b.end).getTime()
        if (now <= end) continue
        const who = nameOf.get(b.driverId) ?? nameOf.get(b.bookedById) ?? 'ผู้ใช้'
        items.push({ id: `aod-${b.id}`, tone: 'critical', icon: AlarmClock, title: `${who} ยังไม่คืนรถ ${plate(b.carId)}`, detail: `เกินกำหนด ${fmtOverdue(now - end)} · กำหนดคืน ${fmtTime(b.end)} น.`, to: '/admin?tab=usage' })
      }

      const pending = tickets.filter((t) => t.status === 'pending' && inBranch(carOf.get(t.carId)))
      if (pending.length) {
        items.push({ id: 'tk-admin', tone: 'warning', icon: Receipt, title: `ใบสั่งรอแจ้งผู้ขับ ${pending.length} ใบ`, detail: `รวม ${fmtMoney(pending.reduce((s, t) => s + t.amount, 0))} · ล่าสุด ${plate(pending[0].carId)}`, to: '/admin?tab=tickets' })
      }
    }

    // เรื่องด่วนก่อน (ลำดับเดิมในกลุ่มเดียวกัน)
    return items.filter((x) => x.tone === 'critical').concat(items.filter((x) => x.tone === 'warning'))
  }, [user?.id, user?.licenseExpiry, isAdmin, branchId])

  // นาทีที่เกินกำหนดเดินตามเวลาจริง
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), 60_000)
    return () => clearInterval(t)
  }, [reload])

  const items = data ?? []
  if (!items.length) return null
  const critical = items.filter((x) => x.tone === 'critical').length
  const shown = expanded ? items : items.slice(0, COLLAPSED)
  const hidden = items.length - shown.length

  return (
    <section className="mt-7" aria-labelledby="action-center">
      <div className="mb-2 flex min-h-11 items-center gap-2">
        <h2 id="action-center" className="text-[17px] font-semibold tracking-[-0.01em]">
          ต้องดำเนินการ
        </h2>
        <span className={cn('num grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold', critical ? 'bg-red-600 text-white' : 'bg-amber-100 text-amber-800')}>{items.length}</span>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
        {shown.map((it) => (
          <li key={it.id}>
            <Link to={it.to} className="flex items-center gap-3 px-4 py-3 transition-colors active:bg-paper md:hover:bg-paper/60">
              <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', it.tone === 'critical' ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700')}>
                <it.icon className="size-[18px]" strokeWidth={2} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] leading-snug font-semibold text-ink">{it.title}</span>
                <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">{it.detail}</span>
              </span>
              {it.cta ? (
                <span className={cn('shrink-0 rounded-full px-3 py-1.5 text-[12px] font-semibold', it.tone === 'critical' ? 'bg-red-600 text-white' : 'bg-brand text-white')}>{it.cta}</span>
              ) : (
                <ChevronRight className="size-5 shrink-0 text-muted" />
              )}
            </Link>
          </li>
        ))}
        {(hidden > 0 || expanded) && items.length > COLLAPSED && (
          <li>
            <button type="button" onClick={() => setExpanded(!expanded)} className="flex min-h-11 w-full items-center justify-center gap-1 text-[13px] font-medium text-brand active:bg-paper">
              {expanded ? 'ย่อรายการ' : `ดูอีก ${hidden} รายการ`}
              <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} strokeWidth={2} />
            </button>
          </li>
        )}
      </ul>
    </section>
  )
}
