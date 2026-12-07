import { ArrowRight, CalendarClock, ChevronRight, FileImage, History, Receipt, RotateCcw, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { BOOKING_STATUS_LABEL } from '../components/StatusBadge'
import { AttachmentViewer } from '../components/Attachments'
import { errorMessage, useToast } from '../components/Toast'
import { Button, Input, LinkButton, Loading, Modal, PageHeader, Segmented } from '../components/ui'
import { useCurrentUser } from '../context/AuthContext'
import { fmtDateShort, fmtDateTime, fmtRange, fmtTime } from '../lib/date'
import { cn, fmtBaht, fmtKm } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { Link, useLocation } from '../router'
import { bookingService, distanceOf } from '../services/bookingService'
import { carName, carService } from '../services/carService'
import { fmtOverdue, isInUse, OVERDUE_DEFAULTS, overdueMs } from '../services/overdueRules'
import { settingsService } from '../services/settingsService'
import { TICKET_STATUS_LABEL, ticketService } from '../services/ticketService'
import { userService } from '../services/userService'
import type { Booking, Car, Ticket, User } from '../types'
import { CarWaitNotice } from '../components/CarWaitNotice'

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
  const openCancel = (b: Booking) => {
    setCancelReason(null)
    setCancelOther('')
    setCancelTarget(b)
  }
  const reasonText = cancelReason === OTHER ? cancelOther.trim() : (cancelReason ?? '')

  // สถานะใกล้คืน / เกินกำหนด อัปเดตตามเวลาปัจจุบัน
  const now = useNow(30_000)
  const { data, loading } = useQuery(async () => {
    const [bookings, cars, users, tickets, settings] = await Promise.all([bookingService.listForUser(user.id), carService.listAll(), userService.list(), ticketService.listForDriver(user.id), settingsService.get()])
    return { bookings, cars, users, tickets, settings }
  }, [user.id])

  if (loading || !data) return <Loading />

  const carOf = (id: string) => data.cars.find((c) => c.id === id)
  const reminderMs = (data.settings.returnReminderMinutes ?? OVERDUE_DEFAULTS.returnReminderMinutes) * MIN
  const phase = (b: Booking) => phaseOf(b, now, reminderMs)
  // คิวจอง: เกินกำหนด → กำลังใช้ → รอใช้รถ (ในกลุ่มเรียงตามเวลาเริ่มเหมือนเดิม) — ยังไม่คืนรถจะไม่ย้ายไปประวัติ
  const queue = data.bookings
    .filter((b) => b.status === 'upcoming' || isInUse(b))
    .map((b, i) => ({ b, i, rank: PHASE_RANK[phase(b).phase] }))
    .sort((x, y) => x.rank - y.rank || x.i - y.i)
    .map((x) => x.b)
  const history = data.bookings.filter((b) => !queue.includes(b)).reverse()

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
        return car ? <BookingRow key={b.id} booking={b} info={phase(b)} car={car} users={data.users} userId={user.id} onCancel={withCancel ? () => openCancel(b) : undefined} /> : null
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

      {tab === 'tickets' &&
        (data.tickets.length ? (
          <ul className="divide-y divide-line border-y border-line">
            {[...data.tickets]
              .sort((x, y) => y.occurredAt.localeCompare(x.occurredAt))
              .map((t) => (
                <TicketRow key={t.id} ticket={t} car={carOf(t.carId)} driver={data.users.find((u) => u.id === t.matchedDriverId)} trip={data.bookings.find((b) => b.id === t.matchedBookingId)} />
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

type Phase = 'upcoming' | 'running' | 'due_soon' | 'overdue' | 'returned' | 'returned_late' | 'cancelled' | 'no_show'
/** ms = เวลาที่เหลือ (running / due_soon) หรือเวลาที่เกิน (overdue / returned_late) */
interface PhaseInfo {
  phase: Phase
  ms: number
}

/**
 * เงื่อนไขเดียวกับระบบตรวจเกินกำหนด (overdueRules): ยังไม่คืนรถ และเลยเวลาคืน (end รวมเวลาที่ขยายแล้ว) = เกินกำหนด
 * ไม่รอสถานะ overdue จากรอบตรวจถัดไป จึงแสดงทันทีที่เลยเวลา
 */
function phaseOf(b: Booking, now: number, reminderMs: number): PhaseInfo {
  if (isInUse(b)) {
    const remaining = new Date(b.end).getTime() - now
    if (remaining < 0) return { phase: 'overdue', ms: -remaining }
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
const PHASE_RANK: Record<Phase, number> = { overdue: 0, due_soon: 1, running: 1, upcoming: 2, returned: 3, returned_late: 3, cancelled: 3, no_show: 3 }

const PHASE: Record<Phase, { label: string; style: string; dot?: string }> = {
  upcoming: { label: 'รอใช้รถ', style: 'bg-brand-soft text-brand' },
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
      {p.label}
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

function BookingRow({ booking: b, info, car, users, userId, onCancel }: { booking: Booking; info: PhaseInfo; car: Car; users: User[]; userId: string; onCancel?: () => void }) {
  const driver = users.find((u) => u.id === b.driverId)
  const booker = users.find((u) => u.id === b.bookedById)
  const distance = distanceOf(b)
  const muted = b.status === 'cancelled' || b.status === 'no_show'
  const proxy = b.driverId !== b.bookedById ? (b.bookedById === userId ? `จองแทน ${driver?.name ?? '-'}` : `${booker?.name ?? '-'} จองให้คุณ`) : null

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

        {(b.status === 'upcoming' || isInUse(b)) && (
          <div className="mt-3 flex flex-wrap gap-2 lg:hidden">
            {b.status === 'upcoming' && (
              <>
                <LinkButton to={`/trip/${b.id}`} size="sm">เริ่มใช้รถ</LinkButton>
                {/* ผู้ขับที่ถูกจองให้มีสิทธิ์เหมือนคนจอง: เริ่มใช้รถ แก้ไข ยกเลิก */}
                <LinkButton to={`/book/${b.carId}?edit=${b.id}`} size="sm" variant="secondary">แก้ไข</LinkButton>
                {onCancel && <Button size="sm" variant="ghost" onClick={onCancel} className="text-red-600 hover:bg-red-50">ยกเลิก</Button>}
              </>
            )}
            {isInUse(b) && <LinkButton to={`/trip/${b.id}`} size="sm">ไปหน้าระหว่างขับขี่</LinkButton>}
          </div>
        )}
        <CarWaitNotice booking={b} className="mt-3" />
      </div>

      {/* คอม: ปุ่มอยู่ขวาแถวเดียวกับข้อมูล */}
      <div className="hidden lg:col-start-3 lg:row-start-1 lg:flex lg:items-start lg:justify-end lg:gap-2">
        {b.status === 'upcoming' && (
          <>
            {onCancel && <Button variant="ghost" onClick={onCancel} className="text-red-600 hover:bg-red-50">ยกเลิก</Button>}
            <LinkButton to={`/book/${b.carId}?edit=${b.id}`} variant="secondary">แก้ไข</LinkButton>
            <LinkButton to={`/trip/${b.id}`}>เริ่มใช้รถ</LinkButton>
          </>
        )}
        {isInUse(b) && <LinkButton to={`/trip/${b.id}`}>ไปหน้าระหว่างขับขี่</LinkButton>}
        {b.status !== 'upcoming' && !isInUse(b) && (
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
function TicketRow({ ticket: t, car, driver, trip }: { ticket: Ticket; car?: Car; driver?: User; trip?: Booking }) {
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
          </dl>

          {t.attachment && (
            <AttachmentViewer attachment={t.attachment} title="ดูหลักฐาน" className="mt-3 h-9 gap-2 rounded-lg border border-line px-3 text-[13px] font-medium text-brand transition-colors hover:bg-brand-soft">
              <span className="inline-flex items-center gap-2">
                <FileImage className="size-4" strokeWidth={1.75} />
                ดูหลักฐาน
              </span>
            </AttachmentViewer>
          )}
        </div>

        {/* ท้ายรายการ: ยอดเงิน + สถานะการชำระ */}
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 md:mt-0 md:flex-col md:items-end md:justify-start md:border-t-0 md:pt-0">
          <p className="num text-[20px] leading-tight font-semibold">{fmtBaht(t.amount)}</p>
          <span className={cn('inline-flex h-6 items-center rounded-full px-2.5 text-[12px] leading-[1.5] font-medium whitespace-nowrap', TICKET_STYLE[t.status])}>{TICKET_STATUS_LABEL[t.status]}</span>
        </div>
      </div>
    </li>
  )
}
