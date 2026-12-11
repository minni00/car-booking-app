import { ArrowRight, CalendarClock, ChevronRight, Eye, FileImage, History, Plus, Receipt, RotateCcw, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { BOOKING_STATUS_LABEL, PICKUP_LABEL, pickupLabel, pickupNote } from '../components/StatusBadge'
import { AttachmentViewer } from '../components/Attachments'
import { errorMessage, useToast } from '../components/Toast'
import { Button, Input, LinkButton, Loading, Modal, PageHeader, Segmented } from '../components/ui'
import { useCurrentUser } from '../context/AuthContext'
import { fmtDateShort, fmtDateTime, fmtDuration, fmtRange, fmtTime } from '../lib/date'
import { cn, fmtBaht, fmtKm } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { Link, useLocation } from '../router'
import { bookingService, distanceOf } from '../services/bookingService'
import { carName, carService } from '../services/carService'
import { fileService } from '../services/fileService'
import { carBusyFor, closedCarIds, fmtOverdue, isInUse, OVERDUE_DEFAULTS, overdueMs, pickupState, type PickupState } from '../services/overdueRules'
import { settingsService } from '../services/settingsService'
import { ticketService, ticketStatusLabel } from '../services/ticketService'
import { userService } from '../services/userService'
import type { Booking, Car, Ticket, User } from '../types'
import { CarWaitNotice } from '../components/CarWaitNotice'
import { CarUnavailableNotice } from '../components/CarUnavailableNotice'
import { ReportTicketModal, TicketAckBox, TripInfo } from '../components/TicketPanel'
import { LoadFailed } from '../components/LoadErrorBar'

type Tab = 'queue' | 'history' | 'tickets'

/** เหตุผลยกเลิกที่พบบ่อย — แตะเลือกได้ทันที ไม่ต้องพิมพ์ */
const CANCEL_REASONS = ['ประชุม/นัดหมายถูกเลื่อน', 'เปลี่ยนแผนการเดินทาง', 'ใช้รถคันอื่นหรือเดินทางวิธีอื่น', 'จองผิดวันหรือเวลา']
const OTHER = 'อื่น ๆ'

export function MyBookingsPage() {
  const user = useCurrentUser()
  const toast = useToast()
  const { search } = useLocation()
  const initialTab = search.get('tab')
  const [tab, setTab] = useState<Tab>(initialTab === 'history' || initialTab === 'tickets' ? initialTab : 'queue')
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelReason, setCancelReason] = useState<string | null>(null)
  const [cancelOther, setCancelOther] = useState('')
  // บันทึกใบสั่งเอง (เลือกรายการใช้รถก่อน)
  const [reporting, setReporting] = useState(false)
  const openCancel = (b: Booking) => {
    setCancelReason(null)
    setCancelOther('')
    setCancelTarget(b)
  }
  const reasonText = cancelReason === OTHER ? cancelOther.trim() : (cancelReason ?? '')

  // สถานะใกล้คืน / เกินกำหนด อัปเดตตามเวลาปัจจุบัน
  const now = useNow(30_000)
  const { data, loading, error: loadError } = useQuery(async () => {
    const [bookings, cars, users, tickets, settings] = await Promise.all([bookingService.listForUser(user.id), carService.listAll(), userService.list(), ticketService.listForDriver(user.id), settingsService.get()])
    // คิวที่ถึงเวลารับรถแล้ว → ข้อมูลรถคันเดียวกัน (คนก่อนคืนรถหรือยัง) สำหรับสถานะ "ถึงเวลารับรถ / รอรถคืน"
    const pickupCtx = await bookingService.pickupContext(bookings)
    return { bookings, cars, users, tickets, settings, pickupCtx }
  }, [user.id])

  if (!data) return loadError && !loading ? <LoadFailed message={loadError} /> : <Loading />

  const carOf = (id: string) => data.cars.find((c) => c.id === id)
  const reminderMs = (data.settings.returnReminderMinutes ?? OVERDUE_DEFAULTS.returnReminderMinutes) * MIN
  const noShowMinutes = data.settings.noShowMinutes
  const closed = closedCarIds(data.cars)
  const phase = (b: Booking) => phaseOf(b, now, reminderMs, pickupState(b, data.pickupCtx, noShowMinutes, now, closed))
  // คิวจอง: เกินกำหนด → กำลังใช้ → รอใช้รถ (ในกลุ่มเรียงตามเวลาเริ่มเหมือนเดิม) — ยังไม่คืนรถจะไม่ย้ายไปประวัติ
  const queue = data.bookings
    .filter((b) => b.status === 'upcoming' || isInUse(b))
    .map((b, i) => ({ b, i, rank: PHASE_RANK[phase(b).phase] }))
    .sort((x, y) => x.rank - y.rank || x.i - y.i)
    .map((x) => x.b)
  const history = data.bookings.filter((b) => !queue.includes(b)).reverse()
  // รายการที่บันทึกใบสั่งได้: เริ่มใช้รถแล้ว ภายใน 90 วัน (ใบสั่งทางไปรษณีย์มาถึงช้า) — ใหม่สุดก่อน
  const ticketTrips = data.bookings
    .filter((b) => b.actualStart && Date.now() - new Date(b.actualStart).getTime() <= 90 * 86_400_000)
    .sort((a, b) => (b.actualStart ?? '').localeCompare(a.actualStart ?? ''))

  const doCancel = async () => {
    if (!cancelTarget) return
    setCancelling(true)
    try {
      await bookingService.cancel(cancelTarget.id, user.id, reasonText)
      toast('ยกเลิกการจองแล้ว')
      setCancelTarget(null)
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setCancelling(false)
    }
  }

  const list = (items: Booking[], withCancel: boolean) => (
    <ul className="divide-y divide-line border-y border-line">
      {items.map((b) => {
        const car = carOf(b.carId)
        return car ? <BookingRow key={b.id} booking={b} info={phase(b)} carBusy={carBusyFor(b, data.pickupCtx, now)} car={car} users={data.users} userId={user.id} onCancel={withCancel ? () => openCancel(b) : undefined} /> : null
      })}
    </ul>
  )

  return (
    <div>
      <PageHeader
        title="การจองของฉัน"
        action={
          <div className="hidden md:block">
            <LinkButton to="/fleet" variant="secondary">
              จองรถใหม่ <ArrowRight className="size-4" strokeWidth={1.75} />
            </LinkButton>
          </div>
        }
      />

      <Segmented
        value={tab}
        onChange={setTab}
        className="mb-6 w-full md:w-auto"
        options={[
          { value: 'queue', label: <>คิวจอง <span className="num ml-1 text-muted">{queue.length}</span></> },
          { value: 'history', label: <>ประวัติ <span className="num ml-1 text-muted">{history.length}</span></> },
          { value: 'tickets', label: <>ใบสั่ง <span className="num ml-1 text-muted">{data.tickets.length}</span></> },
        ]}
      />

      {tab === 'queue' && (queue.length ? list(queue, true) : <ListEmpty icon={CalendarClock} title="ยังไม่มีคิวจอง" description="เลือกรถและช่วงเวลาที่ต้องการ การจองที่รอใช้รถจะแสดงที่นี่" action={<LinkButton to="/fleet">จองรถ</LinkButton>} />)}

      {tab === 'history' && (history.length ? (
        <ul className="divide-y divide-line border-y border-line">
          {[...history]
            .sort((a, b) => (b.actualStart ?? b.start).localeCompare(a.actualStart ?? a.start))
            .map((b) => {
              const car = carOf(b.carId)
              return car ? <HistoryRow key={b.id} booking={b} info={phase(b)} car={car} users={data.users} userId={user.id} /> : null
            })}
        </ul>
      ) : <ListEmpty icon={History} title="ยังไม่มีประวัติการใช้รถ" description="รายการที่คืนรถแล้ว ยกเลิก หรือ No-Show จะแสดงที่นี่" />)}

      {tab === 'tickets' && ticketTrips.length > 0 && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="text-[13px] leading-snug text-muted">ได้รับใบสั่งระหว่างใช้รถ? บันทึกไว้ให้ฝ่ายยานพาหนะทราบ</p>
          <Button size="sm" icon={Plus} onClick={() => setReporting(true)} className="shrink-0">บันทึกใบสั่ง</Button>
        </div>
      )}
      {reporting && <ReportTicketModal trips={ticketTrips} cars={data.cars} onClose={() => setReporting(false)} />}
      {tab === 'tickets' &&
        (data.tickets.length ? (
          <ul className="divide-y divide-line border-y border-line">
            {[...data.tickets]
              .sort((x, y) => (y.createdAt ?? y.occurredAt).localeCompare(x.createdAt ?? x.occurredAt))
              .map((t) => (
                <TicketRow key={t.id} ticket={t} userId={user.id} recorder={ticketRecorder(t, user.id, data.users)} car={carOf(t.carId)} driver={data.users.find((u) => u.id === t.matchedDriverId)} trip={data.bookings.find((b) => b.id === t.matchedBookingId)} />
              ))}
          </ul>
        ) : (
          <ListEmpty icon={Receipt} title="ไม่มีใบสั่ง" description="ใบสั่งที่เกิดระหว่างเวลาใช้รถจริงของคุณจะแสดงที่นี่" />
        ))}

      <Modal
        open={!!cancelTarget}
        onClose={() => setCancelTarget(null)}
        title="ยกเลิกการจอง?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>ไม่ยกเลิก</Button>
            <Button variant="danger" onClick={() => void doCancel()} loading={cancelling} disabled={!reasonText}>ยืนยันยกเลิก</Button>
          </>
        }
      >
        {cancelTarget && (
          <div className="space-y-4">
            <p className="text-muted">การจอง {fmtRange(cancelTarget.start, cancelTarget.end)} จะถูกยกเลิกและปล่อยคิวให้ผู้อื่นทันที</p>
            <div>
              <p className="mb-2 text-sm font-medium">เหตุผลที่ยกเลิก</p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="เหตุผลที่ยกเลิก">
                {[...CANCEL_REASONS, OTHER].map((r) => (
                  <button key={r} type="button" role="radio" aria-checked={cancelReason === r} onClick={() => setCancelReason(r)} className={cn('min-h-10 rounded-full border px-3.5 text-[13.5px] transition-colors', cancelReason === r ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink active:bg-paper md:hover:border-ink/30')}>
                    {r}
                  </button>
                ))}
              </div>
              {cancelReason === OTHER && <Input autoFocus value={cancelOther} onChange={(e) => setCancelOther(e.target.value)} maxLength={120} placeholder="ระบุเหตุผล" className="mt-3" />}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

// ---------------- สถานะการใช้รถ (เฉพาะหน้านี้ — ไม่แก้ Badge กลาง) ----------------
const MIN = 60_000

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

type Phase = 'upcoming' | 'pickup_due' | 'pickup_wait' | 'running' | 'due_soon' | 'overdue' | 'returned' | 'returned_late' | 'cancelled' | 'no_show'
/** ms = เวลาที่เหลือ (running / due_soon) หรือเวลาที่เกิน (overdue / returned_late) */
interface PhaseInfo {
  phase: Phase
  ms: number
  pickup?: PickupState | null
}

/**
 * เงื่อนไขเดียวกับระบบตรวจเกินกำหนด (overdueRules): ยังไม่คืนรถ และเลยเวลาคืน (end รวมเวลาที่ขยายแล้ว) = เกินกำหนด
 * ไม่รอสถานะ overdue จากรอบตรวจถัดไป จึงแสดงทันทีที่เลยเวลา
 */
function phaseOf(b: Booking, now: number, reminderMs: number, pickup?: PickupState | null): PhaseInfo {
  // ถึงเวลารับรถแล้วแต่ยังไม่กดเริ่ม (แสดงผลอย่างเดียว)
  if (b.status === 'upcoming' && pickup) return pickup.kind === 'due' ? { phase: 'pickup_due', ms: pickup.msLeft, pickup } : { phase: 'pickup_wait', ms: 0, pickup }
  if (isInUse(b)) {
    const remaining = new Date(b.end).getTime() - now
    // เกินกำหนดเมื่อเลยครบ 1 นาที (เหมือน isPastDue) — ไม่ขึ้น "เกิน 0 นาที"
    if (remaining <= -60_000) return { phase: 'overdue', ms: -remaining }
    return { phase: remaining <= reminderMs ? 'due_soon' : 'running', ms: remaining }
  }
  if (b.status === 'completed') {
    const late = overdueMs(b, now)
    return late >= MIN ? { phase: 'returned_late', ms: late } : { phase: 'returned', ms: 0 }
  }
  if (b.status === 'cancelled' || b.status === 'no_show') return { phase: b.status, ms: 0 }
  return { phase: 'upcoming', ms: 0 }
}

/** ลำดับในคิวจอง: เกินกำหนดก่อน แล้วกำลังใช้ */
const PHASE_RANK: Record<Phase, number> = { overdue: 0, pickup_due: 1, due_soon: 1, running: 1, pickup_wait: 2, upcoming: 2, returned: 3, returned_late: 3, cancelled: 3, no_show: 3 }

const PHASE: Record<Phase, { label: string; style: string; dot?: string }> = {
  upcoming: { label: 'รอใช้รถ', style: 'bg-brand-soft text-brand' },
  pickup_due: { label: PICKUP_LABEL.due, style: 'bg-amber-100 text-amber-900', dot: 'bg-amber-500' },
  pickup_wait: { label: PICKUP_LABEL.waiting, style: 'bg-amber-50 text-amber-800' },
  running: { label: 'กำลังใช้งาน', style: 'bg-sun text-brand', dot: 'bg-brand' },
  due_soon: { label: 'ใกล้ถึงเวลาคืน', style: 'bg-amber-100 text-amber-900', dot: 'bg-amber-500' },
  overdue: { label: 'เกินกำหนดคืนรถ', style: 'bg-red-600 text-white', dot: 'bg-white' },
  returned: { label: 'คืนรถแล้ว', style: 'bg-emerald-50 text-emerald-700' },
  returned_late: { label: 'คืนรถแล้ว', style: 'bg-emerald-50 text-emerald-700' },
  cancelled: { label: BOOKING_STATUS_LABEL.cancelled, style: 'bg-paper text-muted' },
  no_show: { label: BOOKING_STATUS_LABEL.no_show, style: 'bg-red-50 text-red-700' },
}

function StatusPill({ info, size = 'md' }: { info: PhaseInfo; size?: 'md' | 'sm' }) {
  const p = PHASE[info.phase]
  return (
    <span className={cn('inline-flex items-center rounded-full font-medium whitespace-nowrap', size === 'sm' ? 'h-5 px-2 text-[11px] leading-[1.5]' : 'h-6 px-2.5 text-[12px] leading-[1.5]', p.style)}>
      {p.dot && <span className={cn('mr-1.5 size-1.5 animate-pulse rounded-full', p.dot)} />}
      {info.pickup ? pickupLabel(info.pickup) : p.label}
    </span>
  )
}

/** ข้อความสั้นข้าง Badge — เวลาที่เหลือ / เกิน (ไม่ซ้ำกับชื่อสถานะ) */
function PhaseNote({ info }: { info: PhaseInfo }) {
  if (info.phase === 'overdue')
    return (
      <span className="text-[12px] font-medium text-red-600">
        <span className="num font-semibold">เกิน {fmtOverdue(info.ms)}</span> · กรุณาคืนรถโดยเร็ว
      </span>
    )
  if (info.phase === 'due_soon') return <span className="num text-[12px] font-medium text-amber-700">อีก {fmtOverdue(info.ms + MIN - 1)}</span>
  if (info.phase === 'running') return <span className="num text-[12px] text-muted">เหลือ {fmtOverdue(info.ms + MIN - 1)}</span>
  if (info.phase === 'pickup_due' && info.pickup) return <span className="num text-[12px] font-medium text-amber-700">{pickupNote(info.pickup)}</span>
  if (info.phase === 'returned_late') return <span className="num text-[12px] font-medium text-red-600">เกินกำหนด {fmtOverdue(info.ms)}</span>
  return null
}

function ListEmpty({ icon: Icon, title, description, action }: { icon: LucideIcon; title: string; description: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center border-y border-line px-6 py-12 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-brand-soft text-brand">
        <Icon className="size-6" strokeWidth={1.6} />
      </span>
      <p className="mt-4 text-[17px] font-semibold">{title}</p>
      <p className="mt-1 max-w-xs text-sm text-muted">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

function BookingRow({ booking: b, info, carBusy, car, users, userId, onCancel }: { booking: Booking; info: PhaseInfo; carBusy?: boolean; car: Car; users: User[]; userId: string; onCancel?: () => void }) {
  const driver = users.find((u) => u.id === b.driverId)
  const booker = users.find((u) => u.id === b.bookedById)
  const distance = distanceOf(b)
  const muted = b.status === 'cancelled' || b.status === 'no_show'
  const proxy = b.driverId !== b.bookedById ? (b.bookedById === userId ? `จองแทน ${driver?.name ?? '-'}` : `${booker?.name ?? '-'} จองให้คุณ`) : null
  // แอดมินปิดซ่อมรถคันนี้หลังจองแล้ว → ไม่มีปุ่มเริ่มใช้รถ ให้เปลี่ยนรถหรือยกเลิกแทน
  const carDown = b.status === 'upcoming' && car.status === 'maintenance'
  // ถึงเวลารับแล้วแต่คนก่อนหน้ายังไม่คืนรถ → ยังเริ่มไม่ได้ ปุ่มหลักเป็นดูสถานะรถ (ไม่ชวนกดเริ่มใช้รถ)
  // รถยังไม่ว่างสำหรับคิวนี้ (มีคนใช้อยู่ / คิวก่อนหน้ารอรับก่อน — มีกล่องแจ้งรถแสดงอยู่) → ยังเริ่มไม่ได้ ปุ่มหลักเป็นดูสถานะรถ
  const waitCar = info.phase === 'pickup_wait' || !!carBusy
  const startLabel = waitCar ? 'ดูสถานะรถ' : 'เริ่มใช้รถ'
  const startVariant = waitCar ? ('secondary' as const) : ('primary' as const)

  return (
    // คอม: 3 คอลัมน์ เวลา | ข้อมูล | ปุ่ม (ชิดขวา) ใช้ความกว้างจอเต็มที่
    <li className="grid grid-cols-[5rem_1fr] gap-x-3 py-4 md:grid-cols-[7rem_1fr] md:gap-x-6 lg:grid-cols-[7rem_minmax(0,1fr)_auto] lg:py-5">
      {/* ซ้าย: เวลาเริ่ม–สิ้นสุด */}
      <div className={cn('pt-0.5', muted && 'opacity-50')}>
        <p className="num text-[20px] leading-tight font-semibold md:text-2xl">{fmtTime(b.start)}</p>
        {info.phase === 'overdue' ? (
          <p className="num text-[13px] leading-[1.45] font-medium text-red-600">กำหนดคืน {fmtTime(b.end)}</p>
        ) : (
          <p className="num text-[13px] leading-[1.6] text-muted">ถึง {fmtTime(b.end)}</p>
        )}
        <p className="mt-1 text-[12px] leading-[1.5] whitespace-nowrap text-muted">{fmtDateShort(b.start)}</p>
      </div>

      {/* ขวา: รุ่นรถ / ทะเบียน / รายละเอียด / สถานะ */}
      <div className="min-w-0">
        <div className="flex items-start gap-2">
          <p className={cn('line-clamp-2 min-w-0 flex-1 leading-snug font-semibold break-words', muted && 'text-muted')}>{carName(car)}</p>
          <Link
            to={`/trip/${b.id}`}
            data-detail
            aria-label="ดูรายละเอียด"
            className="-mt-1.5 -mr-2 inline-flex h-9 shrink-0 items-center gap-0.5 rounded-lg px-2 text-[13px] font-medium text-brand transition-colors hover:bg-brand-soft lg:hidden"
          >
            <span className="hidden md:inline">รายละเอียด</span>
            <ChevronRight className="size-5 md:size-4" strokeWidth={1.75} />
          </Link>
        </div>
        <p className="mt-0.5 truncate text-[13px] leading-[1.6] text-muted">
          <span className="num font-medium text-ink/80">{car.plate}</span>
          <span className="mx-1.5">·</span>
          {b.purpose}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusPill info={info} />
          <PhaseNote info={info} />
          {proxy && <span className="text-[12px] text-muted">{proxy}</span>}
          {b.status === 'completed' && <span className="num text-[12px] text-muted">{distance != null ? fmtKm(distance) : '-'}</span>}
        </div>

        {/* รถถูกปิดซ่อม: ปุ่มเปลี่ยนรถ/ยกเลิกอยู่ในกล่องแจ้งด้านล่างแทน */}
        {((b.status === 'upcoming' && !carDown) || isInUse(b)) && (
          <div className="mt-3 flex flex-wrap gap-2 lg:hidden">
            {b.status === 'upcoming' && (
              <>
                <LinkButton to={`/trip/${b.id}`} size="sm" variant={startVariant}>{startLabel}</LinkButton>
                {/* ผู้ขับที่ถูกจองให้มีสิทธิ์เหมือนคนจอง: เริ่มใช้รถ แก้ไข ยกเลิก */}
                <LinkButton to={`/book/${b.carId}?edit=${b.id}`} size="sm" variant="secondary">แก้ไข</LinkButton>
                {onCancel && <Button size="sm" variant="ghost" onClick={onCancel} className="text-red-600 hover:bg-red-50">ยกเลิก</Button>}
              </>
            )}
            {isInUse(b) && <LinkButton to={`/trip/${b.id}`} size="sm">ไปหน้าระหว่างขับขี่</LinkButton>}
          </div>
        )}
        {carDown ? <CarUnavailableNotice booking={b} car={car} onCancel={onCancel} className="mt-3" /> : <CarWaitNotice booking={b} className="mt-3" />}
      </div>

      {/* คอม: ปุ่มอยู่ขวาแถวเดียวกับข้อมูล */}
      <div className="hidden lg:col-start-3 lg:row-start-1 lg:flex lg:items-start lg:justify-end lg:gap-2">
        {b.status === 'upcoming' && !carDown && (
          <>
            {onCancel && <Button variant="ghost" onClick={onCancel} className="text-red-600 hover:bg-red-50">ยกเลิก</Button>}
            <LinkButton to={`/book/${b.carId}?edit=${b.id}`} variant="secondary">แก้ไข</LinkButton>
            <LinkButton to={`/trip/${b.id}`} variant={startVariant}>{startLabel}</LinkButton>
          </>
        )}
        {isInUse(b) && <LinkButton to={`/trip/${b.id}`}>ไปหน้าระหว่างขับขี่</LinkButton>}
        {(carDown || (b.status !== 'upcoming' && !isInUse(b))) && (
          <LinkButton to={`/trip/${b.id}`} variant="secondary">รายละเอียด</LinkButton>
        )}
      </div>
    </li>
  )
}

/** Tab ประวัติ: รายการกระชับ เวลาซ้าย ข้อมูลรถขวา (ไม่มีปุ่มดำเนินการ) */
function HistoryRow({ booking: b, info, car, users, userId }: { booking: Booking; info: PhaseInfo; car: Car; users: User[]; userId: string }) {
  const driver = users.find((u) => u.id === b.driverId)
  const booker = users.find((u) => u.id === b.bookedById)
  const distance = distanceOf(b)
  const muted = b.status === 'cancelled' || b.status === 'no_show'
  const proxy = b.driverId !== b.bookedById ? (b.bookedById === userId ? `จองแทน ${driver?.name ?? '-'}` : `${booker?.name ?? '-'} จองให้คุณ`) : null

  return (
    <li className="flex items-center gap-1">
      <Link to={`/trip/${b.id}?from=history`} className="grid min-w-0 flex-1 grid-cols-[5rem_1fr_auto] items-start gap-x-3 py-3.5 transition-colors hover:bg-paper/60 md:grid-cols-[7rem_1fr_auto] md:gap-x-6">
        <div className={cn(muted && 'opacity-60')}>
          <p className="num text-[15px] leading-[1.5] font-semibold">{fmtTime(b.start)}</p>
          <p className="num text-[12px] leading-[1.5] text-muted">ถึง {fmtTime(b.end)}</p>
          <p className="text-[12px] leading-[1.5] whitespace-nowrap text-muted">{fmtDateShort(b.start)}</p>
        </div>
        <div className="min-w-0">
          <p className={cn('line-clamp-2 leading-snug font-semibold break-words', muted && 'text-ink/60')}>{carName(car)}</p>
          <p className="truncate text-[13px] leading-[1.6] text-muted">
            <span className="num font-medium text-ink/80">{car.plate}</span>
            <span className="mx-1.5">·</span>
            {b.purpose}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <StatusPill info={info} size="sm" />
            <PhaseNote info={info} />
            {b.status === 'completed' && distance != null && <span className="num text-[12px] text-muted">{fmtKm(distance)}</span>}
            {proxy && <span className="text-[12px] text-muted">{proxy}</span>}
            {b.status === 'cancelled' && b.cancelReason && <span className="max-w-full truncate text-[12px] text-muted">เหตุผล: {b.cancelReason}</span>}
            {(b.startIssue || b.endIssue) && (
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-amber-700">
                <span className="size-1.5 rounded-full bg-amber-500" />
                แจ้งปัญหา/รอย
              </span>
            )}
          </div>
        </div>
        <ChevronRight className="mt-0.5 size-4 text-muted max-sm:hidden" strokeWidth={1.75} aria-hidden />
      </Link>
      {/* จองแบบเดิมอีกครั้ง: เติมวัตถุประสงค์/ผู้ขับ/ปลายทางให้ เลือกเวลาใหม่ */}
      {car.status === 'available' && (
        <Link to={`/book/${b.carId}?again=${b.id}`} aria-label={`จองอีกครั้ง ${car.plate} · ${b.purpose}`} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-brand transition-colors hover:bg-brand-soft max-sm:w-10 max-sm:justify-center max-sm:px-0">
          <RotateCcw className="size-4" strokeWidth={1.9} />
          <span className="max-sm:sr-only">จองอีกครั้ง</span>
        </Link>
      )}
    </li>
  )
}

const TICKET_STYLE: Record<Ticket['status'], string> = {
  pending: 'bg-red-50 text-red-700',
  notified: 'bg-amber-50 text-amber-800',
  paid: 'bg-emerald-50 text-emerald-700',
}

/** Tab ใบสั่ง: วันที่+ทะเบียน → ข้อหา → รายละเอียด → หลักฐาน → ยอดเงิน+สถานะ */
/** ผู้บันทึกใบสั่ง: พนักงาน (คุณ/ชื่อ) หรือฝ่ายยานพาหนะ — ใบสั่งที่ไม่ได้บันทึกโดยพนักงาน = แอดมินเพิ่ม (ใบสั่งเก่าไม่มีชื่อแอดมิน) */
function ticketRecorder(t: Ticket, userId: string, users: User[]): string {
  const nameOf = (id: string) => users.find((u) => u.id === id)?.name
  if (t.reportedById) return t.reportedById === userId ? 'คุณ' : `${nameOf(t.reportedById) ?? 'ผู้จอง'} (ผู้จอง)`
  const admin = t.createdById ? nameOf(t.createdById) : undefined
  return admin ? `ฝ่ายยานพาหนะ · ${admin}` : 'ฝ่ายยานพาหนะ'
}

function TicketRow({ ticket: t, userId, recorder, car, driver, trip }: { ticket: Ticket; userId: string; recorder: string; car?: Car; driver?: User; trip?: Booking }) {
  const [detail, setDetail] = useState(false)
  return (
    <li className="py-4">
      <div className="md:grid md:grid-cols-[1fr_auto] md:gap-x-8">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 text-[13px] leading-[1.6] text-muted">
            <span className="num">{fmtDateTime(t.occurredAt)}</span>
            {car && (
              <>
                <span>·</span>
                <span className="num font-medium text-ink/80">{car.plate}</span>
              </>
            )}
          </p>
          <p className="mt-0.5 text-[16px] leading-snug font-semibold break-words">{t.violation}</p>
          <p className="mt-0.5 text-sm leading-[1.6] break-words text-ink/80">{t.location}</p>

          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px] leading-[1.6]">
            <dt className="text-muted">ผู้ขับ</dt>
            <dd className="min-w-0 break-words">{driver?.name ?? 'ไม่พบผู้ขับ'}</dd>
            {trip && (
              <>
                <dt className="text-muted">รายการ</dt>
                <dd className="min-w-0 break-words">
                  <span className="num">{fmtRange(trip.actualStart ?? trip.start, trip.actualEnd ?? trip.end)}</span>
                  <span className="text-muted"> · {trip.purpose}</span>
                </dd>
              </>
            )}
            <dt className="text-muted">บันทึกโดย</dt>
            <dd className="min-w-0 break-words">{recorder}</dd>
            {t.acknowledgedAt && t.reportedById !== userId && (
              <>
                <dt className="text-muted">รับทราบ</dt>
                <dd className="num min-w-0">{fmtDateTime(t.acknowledgedAt)}</dd>
              </>
            )}
          </dl>

          <TicketAckBox ticket={t} userId={userId} className="mt-3" />

          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => setDetail(true)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[13px] font-medium text-brand transition-colors hover:bg-brand-soft">
              <Eye className="size-4" strokeWidth={1.75} />
              ดูรายละเอียด
            </button>
            {t.attachment && (
              <AttachmentViewer attachment={t.attachment} title="ดูหลักฐาน" className="h-9 gap-2 rounded-lg border border-line px-3 text-[13px] font-medium text-brand transition-colors hover:bg-brand-soft">
                <span className="inline-flex items-center gap-2">
                  <FileImage className="size-4" strokeWidth={1.75} />
                  ดูหลักฐาน
                </span>
              </AttachmentViewer>
            )}
          </div>
        </div>

        {/* ท้ายรายการ: ยอดเงิน + สถานะการชำระ */}
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 md:mt-0 md:flex-col md:items-end md:justify-start md:border-t-0 md:pt-0">
          <p className="num text-[20px] leading-tight font-semibold">{fmtBaht(t.amount)}</p>
          <span className={cn('inline-flex h-6 items-center rounded-full px-2.5 text-[12px] leading-[1.5] font-medium whitespace-nowrap', TICKET_STYLE[t.status])}>{ticketStatusLabel(t)}</span>
        </div>
      </div>
      {detail && <TicketDetailModal ticket={t} userId={userId} recorder={recorder} car={car} driver={driver} trip={trip} onClose={() => setDetail(false)} />}
    </li>
  )
}

/**
 * รายละเอียดใบสั่ง — ดูอย่างเดียว ข้อมูลใบสั่งแก้ไม่ได้
 * ลำดับ: ข้อหา/ค่าปรับ/สถานะ → สิ่งที่ผู้ขับต้องทำ → รูปใบสั่ง → ข้อมูลในใบสั่ง → การใช้รถช่วงนั้น → ความคืบหน้า
 */
function TicketDetailModal({ ticket: t, userId, recorder, car, driver, trip, onClose }: { ticket: Ticket; userId: string; recorder: string; car?: Car; driver?: User; trip?: Booking; onClose: () => void }) {
  const tripStart = trip ? (trip.actualStart ?? trip.start) : null
  const sinceStart = tripStart ? new Date(t.occurredAt).getTime() - new Date(tripStart).getTime() : null
  const isImage = t.attachment ? fileService.isImage(t.attachment) : false

  // ความคืบหน้า — เรียงตามเวลาที่เกิดจริง
  const steps: Array<{ at: string; title: string; detail?: string; tone?: 'red' | 'green' }> = [
    { at: t.createdAt, title: 'บันทึกใบสั่ง', detail: `โดย${recorder === 'คุณ' ? 'คุณ' : ' ' + recorder}` },
    ...(t.acknowledgedAt && t.reportedById !== t.matchedDriverId ? [{ at: t.acknowledgedAt, title: t.matchedDriverId === userId ? 'คุณรับทราบใบสั่ง' : `${driver?.name ?? 'ผู้ขับ'} รับทราบใบสั่ง` }] : []),
    ...(t.disputedAt ? [{ at: t.disputedAt, title: 'ผู้ขับแจ้งว่าไม่ใช่ผู้ขับ', detail: t.disputeReason ?? undefined, tone: 'red' as const }] : []),
  ].sort((a, b) => a.at.localeCompare(b.at))

  return (
    <Modal open onClose={onClose} title="รายละเอียดใบสั่ง" footer={<Button variant="secondary" onClick={onClose}>ปิด</Button>}>
      <div className="space-y-5">
        <div>
          <div className="flex items-start justify-between gap-4">
            <p className="min-w-0 text-[17px] leading-snug font-semibold break-words">{t.violation}</p>
            <p className="num shrink-0 text-[20px] leading-tight font-semibold">{fmtBaht(t.amount)}</p>
          </div>
          <span className={cn('mt-2 inline-flex h-6 items-center rounded-full px-2.5 text-[12px] leading-[1.5] font-medium whitespace-nowrap', TICKET_STYLE[t.status])}>{ticketStatusLabel(t)}</span>
          {/* ผู้ขับกด "รับทราบ" ได้จากหน้านี้ หลังดูหลักฐานครบ (ไม่ใช่การแก้ไขใบสั่ง) */}
          <TicketAckBox ticket={t} userId={userId} className="mt-3" />
        </div>

        {t.attachment ? (
          <AttachmentViewer attachment={t.attachment} title="ดูรูปใบสั่งเต็มจอ" className="group relative block w-full overflow-hidden rounded-xl border border-line bg-paper">
            {isImage ? (
              <img src={t.attachment.url} alt="รูปใบสั่ง" decoding="async" className="mx-auto max-h-64 w-full object-contain" />
            ) : (
              <span className="flex h-20 items-center justify-center gap-2 text-[13px] font-medium text-brand">
                <FileImage className="size-5" strokeWidth={1.75} />
                เปิดไฟล์ใบสั่ง (PDF)
              </span>
            )}
            {isImage && <span className="absolute right-2 bottom-2 rounded-md bg-ink/70 px-2 py-1 text-[11.5px] font-medium text-white">แตะเพื่อขยาย</span>}
          </AttachmentViewer>
        ) : (
          <p className="rounded-xl border border-dashed border-line px-3.5 py-3 text-[13px] text-muted">ไม่มีรูปใบสั่งแนบไว้</p>
        )}

        <DetailSection title="ข้อมูลในใบสั่ง">
          <dl>
          <DetailRow label="วันเวลา"><span className="num">{fmtDateTime(t.occurredAt)}</span></DetailRow>
          <DetailRow label="สถานที่">{t.location || '—'}</DetailRow>
          <DetailRow label="ทะเบียนรถ">{car ? <><span className="num font-medium">{car.plate}</span><span className="text-muted"> · {car.brand} {car.model}</span></> : '—'}</DetailRow>
          {t.note && <DetailRow label="หมายเหตุ">{t.note}</DetailRow>}
          </dl>
        </DetailSection>

        <DetailSection title="การใช้รถช่วงเวลานั้น">
          {trip ? (
            <>
              <TripInfo trip={trip} car={car} />
              {sinceStart != null && sinceStart >= 0 && <p className="mt-2 text-[12.5px] text-muted">เกิดหลังเริ่มใช้รถ {fmtDuration(sinceStart)}</p>}
            </>
          ) : (
            <p className="rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-800">ไม่พบรายการใช้รถที่ตรงกับเวลาในใบสั่ง ฝ่ายยานพาหนะกำลังตรวจสอบ</p>
          )}
        </DetailSection>

        <DetailSection title="ความคืบหน้า">
          <ol className="relative space-y-3 border-l border-line pl-4">
            {steps.map((st, i) => (
              <li key={i} className="relative">
                <span className={cn('absolute top-1.5 -left-[21px] size-2.5 rounded-full ring-4 ring-white', st.tone === 'red' ? 'bg-red-500' : 'bg-brand')} />
                <p className="text-[13.5px] leading-snug font-medium">{st.title}</p>
                <p className="text-[12.5px] leading-[1.6] text-muted"><span className="num">{fmtDateTime(st.at)}</span>{st.detail && <> · {st.detail}</>}</p>
              </li>
            ))}
            {t.status === 'paid' && (
              <li className="relative">
                <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-emerald-500 ring-4 ring-white" />
                <p className="text-[13.5px] leading-snug font-medium">ชำระค่าปรับแล้ว</p>
              </li>
            )}
          </ol>
        </DetailSection>
      </div>
    </Modal>
  )
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-[12.5px] font-semibold tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  )
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-x-3 py-1 text-[13.5px] leading-[1.6]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}
