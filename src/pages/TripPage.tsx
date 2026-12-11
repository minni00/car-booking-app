import { AlarmClock, ArrowLeft, Check, Clock, ExternalLink, Flag, Hourglass, KeyRound, MapPin, Phone, PhoneCall, Play, TimerReset, TriangleAlert, Wrench } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { MultiPhotoInput, PhotoInput, PhotoSlots } from '../components/Attachments'
import { FuelLogList, FuelLogPanel } from '../components/FuelLogPanel'
import { ExpenseList, ExpensePanel } from '../components/ExpensePanel'
import { expensesOf, sumExpenses } from '../lib/expense'
import { fmtMoney } from '../lib/fuel'
import { LocationCapture } from '../components/LocationCapture'
import { LazyTripMap } from '../components/LazyMap'
import { COLORS, coords, IssueCard, mapsUrl, Photo, tripSpots } from '../components/TripDetails'
import { errorMessage, useToast } from '../components/Toast'
import { Badge, Button, Card, CardHeader, ErrorText, Field, InfoRow, Input, LinkButton, Loading, Modal, Plate, Segmented, Textarea } from '../components/ui'
import { LoadFailed } from '../components/LoadErrorBar'
import { useCurrentUser } from '../context/AuthContext'
import { addMinutes, fmtDate, fmtDuration, fmtRange, fmtTime } from '../lib/date'
import { getCurrentPosition } from '../lib/geo'
import { cn, fmtBaht, fmtKm } from '../lib/format'
import { fuelLogs, fuelSummary, fuelWord } from '../lib/fuel'
import { useQuery } from '../lib/useQuery'
import { clearDraft, hasDraft, useTripDraft } from '../lib/tripDraft'
import { onBackButton } from '../lib/backButton'
import { Link, useLocation } from '../router'
import { bookingService, distanceOf } from '../services/bookingService'
import { MileageWarning, useMileageCheck } from '../components/MileageCheck'
import { carName, carService, carSpot, gearLabel } from '../services/carService'
import { closedCarIds, fmtBangkok, fmtOverdue, isInUse, isPastDue, OVERDUE_DEFAULTS, overdueMs, pickupState, queueAhead, type PickupState } from '../services/overdueRules'
import { pickupLabel, pickupNote } from '../components/StatusBadge'
import { fleetContact, settingsService } from '../services/settingsService'
import { userService } from '../services/userService'
import type { Attachment, Booking, BookingStatus, Car, Destination, GeoPoint, Settings, TripIssue, User } from '../types'
import { hasCoords } from '../types'
import { CarWaitNotice } from '../components/CarWaitNotice'
import { CarUnavailableNotice } from '../components/CarUnavailableNotice'
import { TicketPanel } from '../components/TicketPanel'

const STEPS = ['เริ่มใช้รถ', 'ระหว่างขับขี่', 'คืนรถ'] as const

export function TripPage({ bookingId }: { bookingId: string }) {
  const user = useCurrentUser()
  const { search } = useLocation()
  const returnToHistory = search.get('from') === 'history'
  const [returning, setReturning] = useState(false)
  // กรอกขั้นคืนรถค้างไว้ (แอปรีโหลดตอนเปิดกล้อง / ปิดแอป) → เปิดขั้นคืนรถพร้อมข้อมูลเดิมให้เลย
  useEffect(() => {
    let alive = true
    void hasDraft(bookingId, 'return').then((d) => alive && d && setReturning(true))
    return () => {
      alive = false
    }
  }, [bookingId])
  // นาฬิกาสำหรับสถานะการคืนรถในส่วนหัว (ใกล้ถึงกำหนด / เกินกำหนด)
  const now = useNow(30_000)
  const { data, loading, error } = useQuery(async () => {
    const booking = await bookingService.get(bookingId)
    if (!booking) return null
    const [car, driver, users, settings, pickupCtx] = await Promise.all([carService.get(booking.carId), userService.get(booking.driverId), userService.list(), settingsService.get(), bookingService.pickupContext([booking])])
    return { booking, car, driver, users, settings, pickupCtx }
  }, [bookingId])

  if (loading) return <Loading />
  if (error && !data) return <LoadFailed message={error} />
  // หน้าผู้ใช้: เปิดดูได้เฉพาะรายการที่ตัวเองจอง
  if (!data?.car || (data.booking.bookedById !== user.id && data.booking.driverId !== user.id)) return (
      <Card className="p-8 text-center">
        <p className="font-semibold">ไม่พบรายการนี้</p>
        <p className="mt-1 text-sm text-muted">รายการอาจถูกยกเลิก หรือไม่ใช่รายการของคุณ</p>
        <LinkButton to="/bookings" variant="secondary" className="mt-4">ไปที่การจองของฉัน</LinkButton>
      </Card>
    )

  const { booking, car, driver, users, settings } = data
  const step = booking.status === 'upcoming' ? 0 : isInUse(booking) ? (returning ? 2 : 1) : 3
  const contact = fleetContact(settings, users)
  const reminderMs = reminderOf(settings)
  const ret = returnState(booking, now, reminderMs)

  return (
    <div>
      <Link to={returnToHistory ? '/bookings?tab=history' : '/bookings'} className="-my-2.5 mb-1.5 inline-flex items-center gap-1.5 py-2.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> การจองของฉัน
      </Link>

      <TripHeader booking={booking} car={car} ret={ret} pickup={pickupState(booking, data.pickupCtx, data.settings.noShowMinutes, undefined, closedCarIds([car]))} />

      {(booking.status === 'upcoming' || isInUse(booking)) && <Stepper step={step} />}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start lg:gap-6">
        <div className="min-w-0 space-y-5 lg:col-span-7 xl:col-span-8">
          {booking.status === 'upcoming' && car.status === 'maintenance' ? (
            // รถถูกปิดซ่อมหลังจอง → ไม่แสดงขั้นตอนเริ่มใช้รถ
            <CarUnavailableNotice booking={booking} car={car} />
          ) : booking.status === 'upcoming' ? (
            <StartStep booking={booking} car={car} driver={driver ?? undefined} />
          ) : isInUse(booking) && !returning ? (
            <DrivingStep booking={booking} car={car} adminPhone={contact?.phone} reminderMs={reminderMs} onReturn={() => setReturning(true)} />
          ) : isInUse(booking) ? (
            <ReturnStep booking={booking} car={car} onBack={() => setReturning(false)} />
          ) : booking.status === 'completed' ? (
            <>
              <TripSummary booking={booking} ret={ret} />
              {/* ใบสั่งที่มาถึงทีหลัง (เช่น ส่งทางไปรษณีย์) บันทึกหลังคืนรถได้ */}
              <TicketPanel booking={booking} car={car} />
              <TripRoute booking={booking} />
              <TripEvidence booking={booking} />
            </>
          ) : (
            <TripClosed booking={booking} />
          )}
        </div>

        <aside className="min-w-0 space-y-5 lg:sticky lg:top-8 lg:col-span-5 xl:col-span-4">
          {/* ระหว่างขับบนมือถือ ข้อมูลรถอยู่ที่หัวหน้าและการ์ดการเดินทางแล้ว */}
          <div className={isInUse(booking) && !returning ? 'hidden lg:block' : undefined}>
            <CarCard booking={booking} car={car} driverName={driver?.name ?? '-'} bookerName={booking.bookedById === booking.driverId ? undefined : booking.bookedById === user.id ? 'คุณ' : (users.find((u) => u.id === booking.bookedById)?.name ?? '-')} />
          </div>
          {/* ระหว่างขับขี่บนมือถือ แสดงการ์ดประกันในขั้นตอนแล้ว — ซ่อนตัวนี้เพื่อไม่ให้ซ้ำ */}
          <div className={isInUse(booking) && !returning ? 'hidden lg:block' : undefined}>
            <InsuranceCard car={car} adminPhone={contact?.phone} />
          </div>
        </aside>
      </div>
    </div>
  )
}

// ---------------- สถานะ: การใช้รถ / การคืนรถ (แยกกัน) ----------------
type Tone = 'neutral' | 'brand' | 'green' | 'amber' | 'red'

const TONE: Record<Tone, string> = {
  neutral: 'bg-paper text-ink/75 ring-line',
  brand: 'bg-brand/[0.07] text-brand ring-brand/20',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
}
const DOT: Record<Tone, string> = { neutral: 'bg-ink/30', brand: 'bg-brand', green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-red-500' }

/** สถานะการใช้รถ — เกินกำหนดยังนับเป็น "กำลังใช้รถ" (เรื่องเวลาคืนแสดงในสถานะการคืนรถ) */
const USAGE: Record<BookingStatus, [string, Tone]> = {
  upcoming: ['รอใช้รถ', 'neutral'],
  in_progress: ['กำลังใช้รถ', 'brand'],
  overdue: ['กำลังใช้รถ', 'brand'],
  completed: ['ใช้งานเสร็จสิ้น', 'green'],
  cancelled: ['ยกเลิกการจอง', 'neutral'],
  no_show: ['ไม่มารับรถ (No-Show)', 'red'],
}

type ReturnKind = 'scheduled' | 'running' | 'due_soon' | 'overdue' | 'on_time' | 'late' | 'none'
interface ReturnInfo {
  kind: ReturnKind
  label: string
  tone: Tone
  /** due_soon/running = เวลาที่เหลือ, overdue/late = เวลาที่เกิน (ms) */
  ms: number
}

const MIN = 60_000
const reminderOf = (s?: Partial<Settings>) => (s?.returnReminderMinutes ?? OVERDUE_DEFAULTS.returnReminderMinutes) * MIN
/** เวลาไทย (Asia/Bangkok) เช่น "30 พ.ย. 16:00 น." */
const fmtBkk = (v: string | number) => `${fmtBangkok(v, true)} น.`
const sameBkkDay = (a: string | number, b: string | number) => fmtBangkok(a, true).split(' ').slice(0, 2).join(' ') === fmtBangkok(b, true).split(' ').slice(0, 2).join(' ')
const fmtBkkRange = (start: string, end: string) => (sameBkkDay(start, end) ? `${fmtBangkok(start, true)}–${fmtBangkok(end)} น.` : `${fmtBkk(start)} – ${fmtBkk(end)}`)

/** สถานะการคืนรถ ตามเวลาคืนตามกำหนด (end — รวมเวลาที่ขยายแล้ว) */
function returnState(b: Booking, now: number, reminderMs: number): ReturnInfo {
  const end = new Date(b.end).getTime()
  if (b.status === 'upcoming') return { kind: 'scheduled', label: 'ยังไม่ถึงเวลาคืน', tone: 'neutral', ms: end - now }
  if (isInUse(b)) {
    const remaining = end - now
    if (remaining <= -MIN) return { kind: 'overdue', label: `เกินกำหนดคืน ${fmtOverdue(-remaining)}`, tone: 'red', ms: -remaining }
    if (remaining <= reminderMs) return { kind: 'due_soon', label: `ใกล้ถึงกำหนดคืน · อีก ${fmtOverdue(remaining + MIN - 1)}`, tone: 'amber', ms: remaining }
    return { kind: 'running', label: `คืนภายใน ${fmtBangkok(b.end, !sameBkkDay(b.end, now))} น.`, tone: 'brand', ms: remaining }
  }
  if (b.status === 'completed') {
    const late = overdueMs(b, now)
    return late >= MIN ? { kind: 'late', label: `คืนเกินกำหนด ${fmtOverdue(late)}`, tone: 'red', ms: late } : { kind: 'on_time', label: 'คืนตรงเวลา', tone: 'green', ms: 0 }
  }
  return { kind: 'none', label: 'ไม่มีการคืนรถ', tone: 'neutral', ms: 0 }
}

function StatusChip({ tone, label, pulse }: { tone: Tone; label: string; pulse?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] leading-snug font-medium ring-1 ring-inset', TONE[tone])}>
      <span className={cn('size-1.5 shrink-0 rounded-full', DOT[tone], pulse && 'animate-pulse')} />
      {label}
    </span>
  )
}

function TripHeader({ booking, car, ret, pickup }: { booking: Booking; car: Car; ret: ReturnInfo; pickup?: PickupState | null }) {
  // ถึงเวลารับรถแล้วแต่ยังไม่เริ่ม → "ถึงเวลารับรถ" / "รอรถคืน" (แสดงผลอย่างเดียว)
  const [usage, usageTone]: [string, Tone] = pickup ? [pickupLabel(pickup), 'amber'] : USAGE[booking.status]
  return (
    <header className="mb-5 md:mb-7 lg:flex lg:items-end lg:justify-between lg:gap-8">
      <div className="min-w-0">
        <h1 className="text-[24px] leading-[1.15] font-semibold tracking-[-0.025em] md:text-[40px]">รายละเอียดการใช้รถ</h1>
        <p className="mt-1 text-muted">{booking.purpose}</p>
        {/* เวลาที่จอง (เริ่ม–คืน) + นับถอยหลังเมื่อถึงเวลารับรถ */}
        <p className="mt-2 flex items-center gap-1.5 text-[14px] font-medium text-ink"><Clock className="size-3.5 shrink-0 text-muted" strokeWidth={1.75} /><span className="num">{fmtRange(booking.start, booking.end)} น.</span></p>
        {pickup && <p className="mt-0.5 pl-5 text-[14px] font-medium text-amber-700">{pickupNote(pickup)}</p>}
      </div>
      {/* มือถือ: ทะเบียน + สถานะ 2 ตัว ในแถวเดียว */}
      <div className="mt-3 flex flex-wrap items-center gap-2 sm:hidden">
        <Plate plate={car.plate} size="sm" />
        <StatusChip tone={usageTone} label={usage} pulse={isInUse(booking)} />
        {booking.status !== 'cancelled' && booking.status !== 'no_show' && <StatusChip tone={ret.tone} label={ret.label} pulse={ret.kind === 'overdue'} />}
      </div>
      <dl className="mt-4 hidden grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid sm:grid-cols-3 lg:mt-0 lg:shrink-0 lg:grid-cols-[auto_auto_auto]">
        <div className="col-span-2 flex items-center justify-between gap-3 bg-white px-4 py-3 sm:col-span-1 sm:block lg:min-w-[132px]">
          <dt className="text-[12px] text-muted">ทะเบียนรถ</dt>
          <dd className="sm:mt-1.5">
            <Plate plate={car.plate} province={car.province} />
          </dd>
        </div>
        <div className="bg-white px-4 py-3 lg:min-w-[150px]">
          <dt className="text-[12px] text-muted">สถานะการใช้รถ</dt>
          <dd className="mt-1.5">
            <StatusChip tone={usageTone} label={usage} pulse={isInUse(booking)} />
          </dd>
        </div>
        <div className="bg-white px-4 py-3 lg:min-w-[170px]">
          <dt className="text-[12px] text-muted">สถานะการคืนรถ</dt>
          <dd className="mt-1.5">
            <StatusChip tone={ret.tone} label={ret.label} pulse={ret.kind === 'overdue'} />
          </dd>
        </div>
      </dl>
    </header>
  )
}

function Stepper({ step }: { step: number }) {
  return (
    <ol className="mb-5 grid grid-cols-3 gap-2 md:mb-6">
      {STEPS.map((label, i) => (
        <li key={label} className="flex flex-col gap-2">
          <span className={cn('h-1.5 rounded-full', i <= step ? 'bg-brand' : 'bg-line')} />
          <span className={cn('flex items-center gap-1.5 text-xs font-medium md:text-sm', i <= step ? 'text-ink' : 'text-muted')}>
            <span className={cn('grid size-5 place-items-center rounded-full text-[11px]', i < step ? 'bg-brand text-white' : i === step ? 'bg-sun text-ink' : 'bg-line text-muted')}>{i < step ? <Check className="size-3" /> : i + 1}</span>
            {label}
          </span>
        </li>
      ))}
    </ol>
  )
}

/** แจ้งว่ากู้ข้อมูลที่กรอกค้างไว้กลับมาให้แล้ว */
function DraftNotice() {
  return <p className="mx-5 mt-4 rounded-lg bg-brand-soft px-3 py-2 text-[13px] text-brand">กู้ข้อมูลที่กรอกค้างไว้กลับมาให้แล้ว ตรวจสอบแล้วกดบันทึกได้เลย</p>
}

// ---------------- ขั้นที่ 1: เริ่มใช้รถ ----------------
function StartStep({ booking, car }: { booking: Booking; car: Car; driver?: User }) {
  const toast = useToast()
  const [mileage, setMileage] = useState(String(car.mileage))
  // ตำแหน่งจุดขึ้นรถ (บังคับกด · ดึง GPS ไม่ได้ปักหมุดเองได้)
  const [gps, setGps] = useState<GeoPoint | null>(null)
  const [photos, setPhotos] = useState<Attachment[]>([])
  const [odometerPhoto, setOdometerPhoto] = useState<Attachment | null>(null)
  const [issue, setIssue] = useState<TripIssue | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // เก็บร่างลงเครื่อง — แอปรีโหลดตอนเปิดกล้อง / ปิดแอป ข้อมูลที่กรอกไม่หาย
  const { restored } = useTripDraft(booking.id, 'start', { mileage, gps, photos, odometerPhoto, issue, note }, (d) => {
    setMileage(d.mileage)
    setGps(d.gps)
    setPhotos(d.photos)
    setOdometerPhoto(d.odometerPhoto)
    setIssue(d.issue)
    setNote(d.note)
  })

  // รถยังอยู่กับผู้ใช้คิวก่อนหน้า (ยังไม่กดคืนรถ) → กดเริ่มใช้รถไม่ได้จนกว่าจะคืน · ตรวจใหม่ทุก 30 วินาทีขณะเปิดหน้าจอ
  const { data: carQueue, reload: recheckCar } = useQuery(() => bookingService.listActive(booking.carId), [booking.carId])
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && recheckCar(), 30_000)
    return () => clearInterval(t)
  }, [recheckCar])
  const carNotBack = !!carQueue?.some((x) => x.carId === booking.carId && x.id !== booking.id && isInUse(x))
  // รถคืนแล้วแต่ยังมีคิวก่อนหน้าที่ยังไม่ได้รับรถ → รถต้องไปที่คิวนั้นก่อน
  const ahead = carQueue ? queueAhead(booking, carQueue)[0] : undefined
  const blockedMsg = carNotBack ? 'กดได้เมื่อผู้ใช้ก่อนหน้าคืนรถแล้ว' : ahead ? `กดได้เมื่อคิว ${fmtTime(ahead.start)}–${fmtTime(ahead.end)} น. รับรถแล้ว` : undefined

  const jump = useMileageCheck(mileage, car.mileage, 'เลขไมล์')
  const mileageOk = mileage !== '' && Number(mileage) >= car.mileage && jump.ok
  const missing = [!gps && 'ตำแหน่งจุดขึ้นรถ', !mileageOk && 'เลขไมล์', !odometerPhoto && 'รูปเลขไมล์', issueMissing(issue)].filter(Boolean) as string[]

  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      await bookingService.startTrip(booking.id, { mileage: Number(mileage), mileageConfirmed: jump.confirmed, gps, photos, odometerPhoto, issue, note })
      void clearDraft(booking.id, 'start')
      toast('เริ่มใช้รถแล้ว ขับขี่ปลอดภัย')
    } catch (err) {
      setError(errorMessage(err))
      recheckCar()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="overflow-clip">
      <CardHeader
        icon={Play}
        title="เริ่มใช้รถ"
        subtitle="ทำให้ครบก่อนออกรถ"
      />
      {restored && <DraftNotice />}
      <CarWaitNotice booking={booking} className="mx-5 my-4" />
      {/* จุดจอด + จุดรับกุญแจ เขียนต่อกันบรรทัดเดียว (เหมือนหน้าจองรถ) */}
      <div className="border-b border-line bg-paper/60 px-5 py-4">
        <Handover icon={MapPin} label="รถจอดอยู่ที่ · รับกุญแจที่" value={carSpot(car)} />
      </div>
      <div className="divide-y divide-line">
        <Task n={1} title="ตำแหน่งจุดขึ้นรถ" done={!!gps}>
          <LocationCapture value={gps} onChange={setGps} reference={booking.pickupPin?.label} />
        </Task>
        <Task n={2} title="เลขไมล์เริ่มต้น" done={mileageOk && !!odometerPhoto}>
          <div className="space-y-3">
            <Field label={<>เลขไมล์บนหน้าปัด (กม.) <span className="font-normal text-red-600">*</span></>} hint={`ล่าสุดในระบบ ${fmtKm(car.mileage)}`}>
              <Input type="number" inputMode="numeric" value={mileage} onChange={(e) => setMileage(e.target.value)} aria-invalid={!jump.ok} />
            </Field>
            <MileageWarning check={jump.check} confirmed={jump.confirmed} onConfirm={jump.setConfirmed} />
            <PhotoInput value={odometerPhoto} onChange={setOdometerPhoto} label="รูปหน้าปัดเลขไมล์" placeholder="แตะเพื่อถ่ายรูปเลขไมล์" />
          </div>
        </Task>
        <Task n={3} title="สภาพรถก่อนใช้" optional done={photos.length > 0 || !!issue}>
          <div className="space-y-3">
            <PhotoSlots value={photos} onChange={setPhotos} labels={['ด้านหน้า', 'ด้านหลัง']} />
            <IssueReport value={issue} onChange={setIssue} />
          </div>
        </Task>
        <Task n={4} title="หมายเหตุ" optional done={!!note.trim()}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="เช่น น้ำมันเหลือน้อย, รับรถช้าเพราะรอกุญแจ" />
        </Task>
      </div>
      <TaskFooter missing={missing} error={error} blocked={blockedMsg} note={`เวลาเริ่มจะบันทึกอัตโนมัติ (ตอนนี้ ${fmtTime(new Date())} น.)`}>
        <Button block size="lg" icon={blockedMsg ? Hourglass : Play} onClick={() => void start()} loading={busy} disabled={missing.length > 0 || !!blockedMsg}>
          {carNotBack ? 'รอรถคืน' : ahead ? 'รอคิวก่อนหน้า' : 'เริ่มใช้รถ'}
        </Button>
      </TaskFooter>
    </Card>
  )
}

/** ข้อความที่ยังขาดของการแจ้งปัญหา (ถ้าติ๊กแจ้งไว้) */
const issueMissing = (issue: TripIssue | null) => (issue && (!issue.note.trim() || !issue.photos.length) ? 'รายละเอียด/รูปปัญหา' : false)

/** หัวข้อสิ่งที่ต้องทำ — วงกลมตัวเลขเปลี่ยนเป็นเครื่องหมายถูกเมื่อทำครบ */
function Task({ n, title, done, optional, children }: { n: number; title: string; done: boolean; optional?: boolean; children: ReactNode }) {
  return (
    <section className="px-5 py-5">
      <h3 className="mb-3 flex items-center gap-2.5 text-[15px] font-semibold">
        <span className={cn('grid size-6 shrink-0 place-items-center rounded-full text-[12px] transition-colors', done ? 'bg-emerald-500 text-white' : 'bg-paper text-muted ring-1 ring-line')}>
          {done ? <Check className="size-3.5" strokeWidth={3} /> : n}
        </span>
        {title}
        {optional && <span className="text-[12px] font-normal text-muted">ไม่บังคับ</span>}
      </h3>
      {children}
    </section>
  )
}

/** ท้ายฟอร์ม: บอกสิ่งที่ยังขาด + ปุ่มหลัก */
function TaskFooter({ missing, error, note, blocked, children }: { missing: string[]; error: string | null; note?: string; blocked?: string; children: ReactNode }) {
  return (
    // มือถือ/iPad: ปุ่มยืนยันค้างเหนือเมนูล่าง กดได้ทันทีไม่ต้องเลื่อนหา
    <div className="space-y-2.5 border-t border-line bg-paper/50 px-5 py-4 max-lg:sticky web:bottom-0 app:bottom-[calc(4rem+env(safe-area-inset-bottom))] max-lg:z-20 max-lg:bg-white/95 max-lg:py-3 max-lg:backdrop-blur">
      <ErrorText>{error}</ErrorText>
      {children}
      {/* รอรถคืน: บรรทัดเดียวแทน "ยังขาด" (กดไม่ได้อยู่แล้ว) — ปุ่มค้างล่างจอไม่สูงเกินไป */}
      {blocked ? (
        <p role="status" className="text-center text-[12px] font-medium text-amber-800">{blocked}</p>
      ) : (
        <p className="text-center text-[12px] text-muted">{missing.length ? <>ยังขาด: <span className="font-medium text-ink/80">{missing.join(' · ')}</span></> : note}</p>
      )}
    </div>
  )
}

// ---------------- ขั้นที่ 2: ระหว่างขับขี่ ----------------
function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

function DrivingStep({ booking, car, adminPhone, reminderMs, onReturn }: { booking: Booking; car: Car; adminPhone?: string; reminderMs: number; onReturn: () => void }) {
  const toast = useToast()
  // ไม่มีนาฬิกาจับเวลา — อัปเดตสถานะใกล้คืน/เกินกำหนดทุก 30 วินาทีพอ
  const now = useNow(30_000)
  const [busy, setBusy] = useState<number | null>(null)
  const ret = returnState(booking, now, reminderMs)
  const late = ret.kind === 'overdue'

  /** ตัวเลือกที่กดไว้ รอผู้ใช้ยืนยัน/ยกเลิก */
  const [pending, setPending] = useState<number | null>(null)

  // ตรวจล่วงหน้าว่าแต่ละตัวเลือกขยายได้ไหม + คิวถัดไปของรถคันนี้ (ใช้เงื่อนไขเดียวกับ requestExtension)
  const { data: preview } = useQuery(async () => {
    const base = Math.max(new Date(booking.end).getTime(), Date.now())
    const options = await Promise.all(
      EXTEND_OPTIONS.map(async (min) => {
        const newEnd = addMinutes(base, min)
        const conflict = await bookingService.findConflict(booking.carId, new Date(booking.end), newEnd, booking.id)
        return { min, newEnd, conflict }
      }),
    )
    const [all, users] = await Promise.all([bookingService.listActive(booking.carId), userService.list()])
    const queue = all
      .filter((b) => b.carId === booking.carId && b.id !== booking.id && (b.status === 'upcoming' || isInUse(b)) && new Date(b.end).getTime() > new Date(booking.end).getTime())
      .slice(0, 3)
      .map((b) => ({ booking: b, driver: users.find((u) => u.id === b.driverId) }))
    return { options, queue }
  }, [booking.end, booking.carId, booking.id, pending])

  const extend = async (minutes: number) => {
    setBusy(minutes)
    try {
      const r = await bookingService.requestExtension(booking.id, minutes)
      toast(r.approved ? `อนุมัติขยายเวลาถึง ${fmtTime(r.booking.end)} น.` : 'ขยายเวลาไม่ได้ เพราะมีคิวจองถัดไป', r.approved ? 'success' : 'error')
      setPending(null)
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  const label = (min: number) => (min >= 60 ? `${min / 60} ชม.` : `${min} นาที`)
  const chosen = preview?.options.find((o) => o.min === pending)
  const conflictDriver = chosen?.conflict && preview?.queue.find((q) => q.booking.id === chosen.conflict?.id)?.driver

  return (
    <div className="space-y-5">
      {late && (
        <div className="overflow-hidden rounded-2xl border border-red-200 bg-red-50" role="alert">
          <div className="flex items-start gap-3 px-4 py-3.5">
            <AlarmClock className="mt-0.5 size-5 shrink-0 text-red-600" strokeWidth={1.9} />
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-red-700">รถเกินกำหนดคืน</p>
              <p className="mt-0.5 leading-snug text-red-700/85">กรุณาคืนรถโดยเร็ว หรือติดต่อผู้ดูแลฝ่ายยานพาหนะ หากต้องใช้รถต่อ ขอขยายเวลาด้านล่างได้เมื่อไม่ชนคิวถัดไป</p>
            </div>
          </div>
          <dl className="grid grid-cols-2 border-t border-red-200/80 text-sm">
            <div className="px-4 py-2.5">
              <dt className="text-[12px] text-red-700/70">คืนตามกำหนด</dt>
              <dd className="num mt-0.5 font-semibold text-red-800">{fmtBkk(booking.end)}</dd>
            </div>
            <div className="border-l border-red-200/80 px-4 py-2.5">
              <dt className="text-[12px] text-red-700/70">เกินกำหนดมาแล้ว</dt>
              <dd className="num mt-0.5 font-semibold text-red-800">{fmtOverdue(overdueMs(booking, now))}</dd>
            </div>
          </dl>
          {adminPhone && (
            <a href={`tel:${adminPhone}`} className="flex items-center justify-center gap-2 border-t border-red-200/80 bg-white/70 px-4 py-2.5 text-sm font-medium text-red-700 transition-colors hover:bg-white">
              <Phone className="size-4" /> ติดต่อผู้ดูแล {adminPhone}
            </a>
          )}
        </div>
      )}
      {ret.kind === 'due_soon' && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5" role="status">
          <AlarmClock className="mt-0.5 size-5 shrink-0 text-amber-600" strokeWidth={1.9} />
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-amber-900">ใกล้ถึงเวลาคืนรถ · อีก {fmtOverdue(ret.ms + MIN - 1)}</p>
            <p className="mt-0.5 leading-snug text-amber-900/80">กำหนดคืน {fmtBkk(booking.end)} เตรียมคืนรถ หรือขอขยายเวลาด้านล่าง</p>
          </div>
        </div>
      )}
      {booking.waitShift && !late && (
        <div className="flex items-start gap-3 rounded-2xl border border-brand/15 bg-brand/[0.04] px-4 py-3.5" role="status">
          <Clock className="mt-0.5 size-5 shrink-0 text-brand" strokeWidth={1.9} />
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-ink">เลื่อนเวลาคืนเป็น {fmtBkk(booking.end)}</p>
            <p className="mt-0.5 leading-snug text-muted">ชดเชยเวลาที่รอรถคืนจากคิวก่อนหน้า {fmtOverdue(booking.waitShift.minutes * MIN)} (เดิม {fmtBkk(booking.waitShift.fromEnd)})</p>
          </div>
        </div>
      )}
      <StartInfo booking={booking} />
      <FuelLogPanel booking={booking} car={car} />
      <ExpensePanel booking={booking} />
      <TicketPanel booking={booking} car={car} />

      <Card>
        <CardHeader icon={TimerReset} title="ขอขยายเวลาคืนรถ" subtitle="อนุมัติอัตโนมัติหากไม่ชนคิวถัดไป" />
        <div className="grid grid-cols-3 gap-2 px-5 pt-5">
          {EXTEND_OPTIONS.map((min) => {
            const o = preview?.options.find((x) => x.min === min)
            return (
              <div key={min} className="flex flex-col items-center gap-1.5">
                <Button block variant="secondary" onClick={() => setPending(min)} disabled={busy !== null}>
                  +{label(min)}
                </Button>
                <span className={cn('text-[12px] leading-[1.5]', !o ? 'text-muted' : o.conflict ? 'text-red-600' : 'text-emerald-700')}>
                  {!o ? 'กำลังตรวจ…' : o.conflict ? 'ติดคิวถัดไป' : `ว่าง · ถึง ${fmtTime(o.newEnd)}`}
                </span>
              </div>
            )
          })}
        </div>

        {/* คิวถัดไปของรถคันนี้ */}
        <div className="px-5 pt-4 pb-5">
          <p className="text-[12px] font-medium text-muted">คิวจองถัดไปของรถคันนี้</p>
          {!preview ? null : preview.queue.length ? (
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line text-sm">
              {preview.queue.map(({ booking: q, driver }) => (
                <li key={q.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <span className="min-w-0 truncate leading-[1.6]">{driver?.name ?? 'ผู้ใช้'}</span>
                  <span className="num shrink-0 text-muted">{fmtRange(q.start, q.end)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 rounded-lg bg-paper px-3 py-2.5 text-sm">ไม่มีคนจองต่อจากคุณ ขยายเวลาได้ทุกตัวเลือก</p>
          )}
        </div>
        {!!booking.extensions?.length && (
          <ul className="space-y-1.5 px-5 pb-5 text-sm">
            {booking.extensions.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2">
                <span>ขอถึง {fmtTime(x.requestedEnd)} น.</span>
                <Badge tone={x.status === 'approved' ? 'green' : 'red'}>{x.status === 'approved' ? 'อนุมัติ' : x.reason ?? 'ไม่อนุมัติ'}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="max-lg:sticky web:bottom-4 app:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] max-lg:z-20">
        <Button block size="lg" icon={Flag} onClick={onReturn} className="shadow-[0_6px_20px_rgba(0,61,124,0.25)] lg:shadow-none">
          ไปขั้นตอนคืนรถ
        </Button>
      </div>

      <ProblemReport booking={booking} adminPhone={adminPhone} car={car} />

      <div className="lg:hidden">
        <InsuranceCard car={car} adminPhone={adminPhone} />
      </div>

      {/* ยืนยัน / ยกเลิก การขอขยายเวลา */}
      <Modal
        open={pending !== null}
        onClose={() => busy === null && setPending(null)}
        title={`ขอขยายเวลา +${pending ? label(pending) : ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPending(null)} disabled={busy !== null}>ยกเลิก</Button>
            <Button onClick={() => pending && void extend(pending)} loading={busy !== null} disabled={!chosen || !!chosen.conflict}>ยืนยันขยายเวลา</Button>
          </>
        }
      >
        {!chosen ? (
          <p className="text-sm text-muted">กำลังตรวจสอบคิว…</p>
        ) : (
          <div className="space-y-4">
            <div className="divide-y divide-line">
              <InfoRow label="เวลาคืนเดิม" value={`${fmtTime(booking.end)} น.`} />
              <InfoRow label="เวลาคืนใหม่" value={`${fmtTime(chosen.newEnd)} น.`} />
            </div>
            {chosen.conflict ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm">
                <p className="font-semibold text-red-700">ขยายเวลาไม่ได้ — มีคนจองรถคันนี้ต่อ</p>
                <p className="mt-1 text-red-700/80">
                  {conflictDriver?.name ?? 'ผู้ใช้อื่น'} จองไว้ {fmtRange(chosen.conflict.start, chosen.conflict.end)} ลองเลือกเวลาที่สั้นลง หรือคืนรถตามเวลาเดิม
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm">
                <p className="font-semibold text-emerald-800">ขยายเวลาได้ — ไม่มีคนจองในช่วงนี้</p>
                <p className="mt-1 text-emerald-800/80">กดยืนยันเพื่อขยายเวลาคืนรถเป็น {fmtTime(chosen.newEnd)} น.</p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

const EXTEND_OPTIONS = [30, 60, 120] as const

/** ชื่อสถานที่ หรือพิกัด (ถ้าเป็นหมุด GPS) */
const placeOf = (p?: Destination | null) => (p ? (p.label && !p.label.startsWith('GPS') && !p.label.startsWith('ปักหมุด ') ? p.label : hasCoords(p) ? `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : '—') : '—')

/** ระหว่างขับขี่: สรุปข้อมูลที่กรอกตอนเริ่ม (เฉพาะที่จำเป็น) */
function StartInfo({ booking: b }: { booking: Booking }) {
  return (
    <Card>
      <p className="px-5 pt-4 text-[12px] font-medium text-muted">การเดินทางนี้</p>
      <ol className="relative px-5 pt-1 pb-3">
        <span className="absolute top-[20px] bottom-[28px] left-[25px] w-px bg-line" aria-hidden />
        <li className="relative flex items-start gap-3 py-2">
          <span className="mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-white bg-emerald-500 ring-1 ring-emerald-500" />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-muted">ขึ้นรถ{b.actualStart && <span className="num"> · {fmtTime(b.actualStart)} น.</span>}</p>
            <p className="text-sm leading-snug font-medium break-words">{b.startGps ? placeOf(b.startGps) : 'เริ่มใช้รถแล้ว'}</p>
          </div>
        </li>
        <li className="relative flex items-start gap-3 py-2">
          <span className="mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-white bg-sun ring-1 ring-sun" />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-muted">ปลายทาง</p>
            <p className="text-sm leading-snug font-medium break-words">{b.destination ? placeOf(b.destination) : <span className="font-normal text-muted">ไม่ได้ระบุ</span>}</p>
          </div>
        </li>
      </ol>
      <dl className="grid grid-cols-2 divide-x divide-line border-t border-line">
        <div className="px-5 py-3">
          <dt className="text-[12px] text-muted">เลขไมล์ตอนเริ่ม</dt>
          <dd className="num mt-0.5 font-medium">{b.startMileage != null ? fmtKm(b.startMileage) : '—'}</dd>
        </div>
        <div className="px-5 py-3">
          <dt className="text-[12px] text-muted">ผู้โดยสาร</dt>
          <dd className="num mt-0.5 font-medium">{b.passengers} คน</dd>
        </div>
      </dl>
      {b.startIssue && (
        <div className="flex gap-2.5 border-t border-line bg-amber-50/60 px-5 py-3 text-[13px]">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" />
          <p className="min-w-0 leading-snug break-words">
            <span className="font-medium text-amber-800">แจ้งไว้ตอนเริ่ม · </span>
            {b.startIssue.note}
            {b.startIssue.photos.length > 0 && <span className="text-muted"> ({b.startIssue.photos.length} รูป)</span>}
          </p>
        </div>
      )}
    </Card>
  )
}

function InsuranceCard({ car, adminPhone }: { car: Car; adminPhone?: string }) {
  return (
    <Card>
      <CardHeader title="ประกันภัยประจำรถ" subtitle={car.insurance.type} />
      <div className="divide-y divide-line px-5 pt-1">
        <InfoRow label="บริษัทประกันภัย" value={car.insurance.company} />
        <InfoRow label="เลขกรมธรรม์" value={car.insurance.policyNo} />
        <InfoRow label="หมดอายุ" value={fmtDate(car.insurance.expiry)} />
        <InfoRow label="พ.ร.บ. หมดอายุ" value={fmtDate(car.actExpiry)} />
      </div>
      <div className="grid gap-2 p-5 sm:grid-cols-2 lg:grid-cols-1">
        <a href={`tel:${car.insurance.phone}`} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-red-600 px-4 text-[15px] font-medium text-white hover:bg-red-700">
          <PhoneCall className="size-4" /> โทรฉุกเฉินประกัน {car.insurance.phone}
        </a>
        {adminPhone && (
          <a href={`tel:${adminPhone}`} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-line bg-white px-4 text-[15px] font-medium hover:bg-paper">
            <Phone className="size-4" /> ติดต่อฝ่ายยานพาหนะ
          </a>
        )}
      </div>
    </Card>
  )
}

// ---------------- ขั้นที่ 3: คืนรถ ----------------
function ReturnStep({ booking, car, onBack }: { booking: Booking; car: Car; onBack: () => void }) {
  const toast = useToast()
  const startMileage = booking.startMileage ?? car.mileage
  const [parkingSpot, setParkingSpot] = useState(car.parkingSpot)
  const [keyLocation, setKeyLocation] = useState(car.keyLocation)
  const [mileage, setMileage] = useState('')
  // ตำแหน่งจุดคืนรถ (บังคับกด)
  const [gps, setGps] = useState<GeoPoint | null>(null)
  const [photos, setPhotos] = useState<Attachment[]>([])
  const [odometerPhoto, setOdometerPhoto] = useState<Attachment | null>(null)
  const [issue, setIssue] = useState<TripIssue | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { restored } = useTripDraft(booking.id, 'return', { parkingSpot, keyLocation, mileage, gps, photos, odometerPhoto, issue, note }, (d) => {
    setParkingSpot(d.parkingSpot)
    setKeyLocation(d.keyLocation)
    setMileage(d.mileage)
    setGps(d.gps)
    setPhotos(d.photos)
    setOdometerPhoto(d.odometerPhoto)
    setIssue(d.issue)
    setNote(d.note)
  })
  // ปุ่มย้อนกลับของ Android: กลับไปหน้าระหว่างขับขี่ (ร่างที่กรอกเก็บไว้แล้ว)
  useEffect(() => onBackButton(onBack), [onBack])
  // คืนเกินกำหนด → หมายเหตุ (เหตุผล) กลายเป็นข้อบังคับ
  const lateReturn = booking.status === 'overdue' || isPastDue(booking.end)

  const end = Number(mileage)
  const fuelMax = Math.max(0, ...(booking.fuelLogs ?? []).map((f) => f.mileage ?? 0))
  const jump = useMileageCheck(mileage, Math.max(startMileage, fuelMax), 'เลขไมล์')
  const distance = mileage && end >= startMileage && jump.ok ? end - startMileage : null
  const parkingOk = !!parkingSpot.trim() && !!keyLocation.trim()
  const missing = [
    !gps && 'ตำแหน่งจุดคืนรถ',
    !parkingOk && 'จุดจอด/กุญแจ',
    distance == null && 'เลขไมล์',
    !odometerPhoto && 'รูปเลขไมล์',
    issueMissing(issue),
    lateReturn && !note.trim() && 'เหตุผลที่คืนเกินเวลา',
  ].filter(Boolean) as string[]

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await bookingService.returnCar(booking.id, {
        mileage: end,
        mileageConfirmed: jump.confirmed,
        parkingSpot,
        keyLocation,
        gps,
        photos,
        odometerPhoto,
        issue,
        note,
      })
      void clearDraft(booking.id, 'return')
      toast('คืนรถเรียบร้อย ขอบคุณที่ใช้บริการ')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="overflow-clip">
      <CardHeader icon={Flag} title="คืนรถ" subtitle="จุดจอดและกุญแจจะส่งต่อให้คนถัดไป" action={<Button size="sm" variant="ghost" onClick={onBack}>ย้อนกลับ</Button>} />
      {restored && <DraftNotice />}
      <div className="divide-y divide-line">
        <Task n={1} title="ตำแหน่งจุดคืนรถ" done={!!gps}>
          <LocationCapture value={gps} onChange={setGps} pinColor="#003D7C" />
        </Task>
        <Task n={2} title="จุดจอดและกุญแจ" done={parkingOk}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ชั้น/เสาจอด">
              <Input value={parkingSpot} onChange={(e) => setParkingSpot(e.target.value)} placeholder="เช่น B1 · เสา A3" />
            </Field>
            <Field label="คืนกุญแจที่">
              <Input value={keyLocation} onChange={(e) => setKeyLocation(e.target.value)} placeholder="เช่น ตู้กุญแจ ชั้น 1 ช่อง 01" />
            </Field>
          </div>
        </Task>
        <Task n={3} title="เลขไมล์คืนรถ" done={distance != null && !!odometerPhoto}>
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_auto] items-start gap-4">
              <Field label={<>เลขไมล์บนหน้าปัด (กม.) <span className="font-normal text-red-600">*</span></>} hint={`ตอนเริ่ม ${fmtKm(startMileage)}`}>
                <Input type="number" inputMode="numeric" value={mileage} onChange={(e) => setMileage(e.target.value)} placeholder={String(startMileage)} aria-invalid={!jump.ok} />
              </Field>
              <div className="min-w-20 pt-[26px] text-right">
                <p className="text-[12px] text-muted">ระยะทาง</p>
                <p className="num text-lg leading-tight font-semibold">{distance != null ? fmtKm(distance) : '—'}</p>
              </div>
            </div>
            <MileageWarning check={jump.check} confirmed={jump.confirmed} onConfirm={jump.setConfirmed} />
            <PhotoInput value={odometerPhoto} onChange={setOdometerPhoto} label="รูปหน้าปัดเลขไมล์" placeholder="แตะเพื่อถ่ายรูปเลขไมล์" />
          </div>
        </Task>
        <Task n={4} title={`การ${fuelWord(car)}`} optional done={(booking.fuelLogs?.length ?? 0) > 0}>
          <FuelLogPanel booking={booking} car={car} variant="inline" />
        </Task>
        <Task n={5} title="ค่าทางด่วน / ที่จอดรถ" optional done={(booking.expenses?.length ?? 0) > 0}>
          <ExpensePanel booking={booking} variant="inline" />
        </Task>
        <Task n={6} title="ใบสั่งจราจร" optional done={false}>
          <TicketPanel booking={booking} car={car} variant="inline" />
        </Task>
        <Task n={7} title="สภาพรถหลังใช้" optional done={photos.length > 0 || !!issue}>
          <div className="space-y-3">
            <PhotoSlots value={photos} onChange={setPhotos} labels={['ด้านหน้า', 'ด้านหลัง']} />
            <IssueReport value={issue} onChange={setIssue} />
          </div>
        </Task>
        <Task n={8} title={lateReturn ? 'หมายเหตุ · เหตุผลที่คืนเกินเวลา' : 'หมายเหตุ'} optional={!lateReturn} done={!!note.trim()}>
          {lateReturn && <p className="mb-2 text-[13px] text-red-700">คืนเกินเวลากำหนด ({fmtTime(booking.end)} น.) กรุณาระบุเหตุผล</p>}
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={lateReturn ? 'เช่น รถติดหนักช่วงบางนา, ลูกค้าประชุมเกินเวลา' : 'เช่น น้ำมันใกล้หมด, ไฟเตือนยางขึ้น'} />
        </Task>
      </div>
      <TaskFooter missing={missing} error={error} note="ตรวจของในรถก่อนกดยืนยัน">
        <Button block size="lg" icon={Check} onClick={() => void submit()} loading={busy} disabled={missing.length > 0}>
          ยืนยันคืนรถ
        </Button>
      </TaskFooter>
    </Card>
  )
}

/** ระหว่างใช้รถ: แจ้งรถเสีย/มีปัญหา หรืออุบัติเหตุ → ส่งถึงแอดมินทันที */
function ProblemReport({ booking, adminPhone, car }: { booking: Booking; adminPhone?: string; car?: Car }) {
  const toast = useToast()
  const [kind, setKind] = useState<'problem' | 'accident' | null>(null)
  const [note, setNote] = useState('')
  const [photos, setPhotos] = useState<Attachment[]>([])
  const [injured, setInjured] = useState<'yes' | 'no' | null>(null)
  const [otherParty, setOtherParty] = useState('')
  const [claimNo, setClaimNo] = useState('')
  const [gps, setGps] = useState<GeoPoint | null>(null)
  const [gpsState, setGpsState] = useState<'idle' | 'locating' | 'failed'>('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sent = booking.roadIssues ?? []
  const accidents = sent.filter((r) => r.kind === 'accident').length
  const accident = kind === 'accident'

  const open = (k: 'problem' | 'accident') => {
    setKind(k)
    setError(null)
    // อุบัติเหตุ: ดึงตำแหน่งที่เกิดเหตุให้อัตโนมัติ (ไม่บังคับ — ดึงไม่ได้ก็ส่งได้)
    if (k === 'accident' && !gps) {
      setGpsState('locating')
      getCurrentPosition().then((g) => { setGps(g); setGpsState('idle') }, () => setGpsState('failed'))
    }
  }
  const reset = () => {
    setKind(null)
    setNote('')
    setPhotos([])
    setInjured(null)
    setOtherParty('')
    setClaimNo('')
    setGps(null)
    setGpsState('idle')
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await bookingService.reportProblem(booking.id, accident ? { note, photos, kind: 'accident', accident: { injured: injured === 'yes', otherParty, claimNo, gps } } : { note, photos, kind: 'problem' })
      toast(accident ? 'แจ้งอุบัติเหตุถึงแอดมินแล้ว' : 'แจ้งแอดมินแล้ว')
      reset()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const ready = accident ? !!note.trim() && photos.length > 0 && injured !== null : !!note.trim()
  const insurancePhone = car?.insurance.phone

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => open('problem')} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink transition-colors hover:bg-paper active:bg-paper">
          <Wrench className="size-4 text-muted" strokeWidth={2} /> รถเสีย / มีปัญหา
        </button>
        <button type="button" onClick={() => open('accident')} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 text-sm font-semibold text-red-700 transition-colors hover:bg-red-100 active:bg-red-100">
          <TriangleAlert className="size-4" strokeWidth={2} /> เกิดอุบัติเหตุ
        </button>
      </div>
      {sent.length > 0 && (
        <p className="-mt-3 text-center text-[12px] text-muted">
          แจ้งแอดมินแล้ว {sent.length} ครั้ง{accidents > 0 && ` (อุบัติเหตุ ${accidents})`} · ล่าสุด <span className="num">{fmtTime(sent[sent.length - 1].at)}</span> น.
        </p>
      )}
      <Modal
        open={kind !== null}
        onClose={() => !busy && setKind(null)}
        title={accident ? 'แจ้งอุบัติเหตุ' : 'แจ้งรถเสีย / มีปัญหา'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setKind(null)} disabled={busy}>ยกเลิก</Button>
            <Button variant="danger" onClick={() => void submit()} loading={busy} disabled={!ready}>{accident ? 'ส่งแจ้งอุบัติเหตุ' : 'ส่งแจ้งแอดมิน'}</Button>
          </>
        }
      >
        {accident ? (
          <div className="space-y-5">
            {/* สิ่งที่ต้องทำทันที — ก่อนกรอกข้อมูล */}
            <section className="rounded-xl border border-red-200 bg-red-50/70 p-4">
              <p className="text-sm font-semibold text-red-800">ทำทันที</p>
              <ol className="mt-2.5 space-y-2.5 text-[13.5px] leading-snug text-ink/90">
                <AccidentStep n={1}>เปิดไฟฉุกเฉิน แล้วออกจากรถไปยืนในจุดที่ปลอดภัย</AccidentStep>
                <AccidentStep n={2}>
                  มีผู้บาดเจ็บ โทรเรียกรถพยาบาลก่อน
                  <a href="tel:1669" className="mt-1.5 flex h-10 items-center justify-center gap-2 rounded-lg bg-red-600 text-[14px] font-semibold text-white active:bg-red-700"><PhoneCall className="size-4" /> โทร 1669</a>
                </AccidentStep>
                <AccidentStep n={3}>
                  แจ้งบริษัทประกัน{car?.insurance.company ? ` ${car.insurance.company}` : ''} และขอเลขรับแจ้ง (เลขเคลม)
                  {insurancePhone && <a href={`tel:${insurancePhone}`} className="mt-1.5 flex h-10 items-center justify-center gap-2 rounded-lg border border-red-200 bg-white text-[14px] font-semibold text-red-700 active:bg-red-50"><PhoneCall className="size-4" /> โทรประกัน <span className="num">{insurancePhone}</span></a>}
                </AccidentStep>
                <AccidentStep n={4}>อย่าตกลงยอมรับผิด เซ็นเอกสาร หรือจ่ายเงินเอง ให้รอเจ้าหน้าที่ประกันมาที่เกิดเหตุ</AccidentStep>
              </ol>
            </section>

            <Field label="มีผู้บาดเจ็บไหม">
              <Segmented<'no' | 'yes' | ''> value={injured ?? ''} onChange={(v) => setInjured(v || null)} className="w-full" options={[{ value: 'no', label: 'ไม่มี' }, { value: 'yes', label: 'มีผู้บาดเจ็บ' }]} />
            </Field>
            <div>
              <p className="mb-1 text-sm font-medium">รูปที่เกิดเหตุ <span className="font-normal text-red-600">*</span></p>
              <p className="mb-2 text-[12.5px] text-muted">ถ่ายรอบรถเรา · รถคู่กรณีพร้อมป้ายทะเบียน · จุดเกิดเหตุ</p>
              <MultiPhotoInput value={photos} onChange={setPhotos} />
            </div>
            <Field label="เล่าเหตุการณ์โดยย่อ">
              <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="เช่น ถูกรถกระบะชนท้ายขณะจอดติดไฟแดง แยกบางนา กันชนหลังบุบ" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="ทะเบียน / ชื่อคู่กรณี" optional>
                <Input value={otherParty} onChange={(e) => setOtherParty(e.target.value)} maxLength={80} placeholder="เช่น 3ขค 4567 กทม." />
              </Field>
              <Field label="เลขเคลมประกัน" optional hint="ยังไม่ได้ ส่งเพิ่มทีหลังได้">
                <Input value={claimNo} onChange={(e) => setClaimNo(e.target.value)} maxLength={40} className="num" />
              </Field>
            </div>
            <p className="flex items-center gap-2 text-[12.5px] text-muted">
              <MapPin className="size-3.5 shrink-0" />
              {gps ? <>บันทึกตำแหน่งที่เกิดเหตุแล้ว · <span className="num">{coords(gps)}</span></> : gpsState === 'locating' ? 'กำลังดึงตำแหน่งที่เกิดเหตุ…' : 'ดึงตำแหน่งไม่ได้ — ส่งได้ตามปกติ'}
            </p>
            {adminPhone && (
              <a href={`tel:${adminPhone}`} className="flex items-center gap-2 rounded-xl bg-paper px-4 py-3 text-sm font-medium text-brand">
                <Phone className="size-4" /> โทรหาผู้ดูแลรถ <span className="num">{adminPhone}</span>
              </a>
            )}
            {error && <ErrorText>{error}</ErrorText>}
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="อาการหรือปัญหาที่พบ">
              <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="เช่น ยางแบน, ไฟเตือนเครื่องยนต์ขึ้น, สตาร์ทไม่ติด" />
            </Field>
            <div>
              <p className="mb-1.5 text-sm font-medium">รูปประกอบ <span className="font-normal text-muted">(ไม่บังคับ)</span></p>
              <MultiPhotoInput value={photos} onChange={setPhotos} />
            </div>
            {adminPhone && (
              <a href={`tel:${adminPhone}`} className="flex items-center gap-2 rounded-xl bg-paper px-4 py-3 text-sm font-medium text-brand">
                <Phone className="size-4" /> เร่งด่วน โทรหาผู้ดูแล <span className="num">{adminPhone}</span>
              </a>
            )}
            {error && <ErrorText>{error}</ErrorText>}
          </div>
        )}
      </Modal>
    </>
  )
}

function AccidentStep({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="num mt-px grid size-5 shrink-0 place-items-center rounded-full bg-red-600 text-[11px] font-semibold text-white">{n}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  )
}

/** แจ้งปัญหา/รอยบนรถ (ไม่บังคับ) — ถ้าติ๊ก ต้องใส่รายละเอียดพร้อมรูป */
function IssueReport({ value, onChange }: { value: TripIssue | null; onChange: (v: TripIssue | null) => void }) {
  const on = value !== null
  return (
    <div className={cn('rounded-xl border p-4 transition-colors', on ? 'border-amber-300 bg-amber-50/60' : 'border-line')}>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked ? { note: '', photos: [] } : null)} className="mt-0.5 size-5 shrink-0 accent-brand" />
        <span>
          <span className="block text-sm font-medium">พบปัญหาหรือรอยบนรถ <span className="font-normal text-muted">(ไม่บังคับ)</span></span>
          <span className="block text-[13px] text-muted">เช่น รอยขีดข่วน บุบ ไฟเตือน ยางอ่อน — แจ้งไว้เพื่อไม่ต้องรับผิดชอบความเสียหายเดิม</span>
        </span>
      </label>
      {on && (
        <div className="mt-4 space-y-3">
          <Field label="รายละเอียดที่พบ">
            <Textarea rows={3} value={value.note} onChange={(e) => onChange({ ...value, note: e.target.value })} placeholder="เช่น รอยขีดข่วนประตูหลังซ้าย ยาว ~10 ซม." />
          </Field>
          <div>
            <p className="mb-1.5 text-sm font-medium">รูปปัญหา/รอย <span className="font-normal text-red-600">*</span> <span className="font-normal text-muted">อย่างน้อย 1 รูป</span></p>
            <MultiPhotoInput value={value.photos} onChange={(photos) => onChange({ ...value, photos })} />
          </div>
        </div>
      )}
    </div>
  )
}

function Handover({ icon: Icon, label, value }: { icon: typeof KeyRound; label: string; value: string }) {
  return (
    <div className="border-l-[3px] border-sun pl-3.5">
      <p className="flex items-center gap-1.5 text-[12px] text-muted"><Icon className="size-3.5" strokeWidth={1.75} />{label}</p>
      {value ? <p className="mt-1 text-base leading-snug font-semibold break-words sm:text-lg">{value}</p> : <p className="mt-1 text-[15px] leading-snug text-muted">ยังไม่ระบุจุดจอด</p>}
    </div>
  )
}

// ---------------- สรุปรายการ (คืนรถแล้ว) ----------------

/** การจองที่ยกเลิก / No-Show */
function TripClosed({ booking }: { booking: Booking }) {
  return (
    <Card className="p-6 text-center">
      <p className="font-semibold">{booking.status === 'cancelled' ? 'การจองนี้ถูกยกเลิกแล้ว' : 'การจองนี้ถูกตัดสิทธิ์ No-Show'}</p>
      {booking.status === 'cancelled' && (booking.cancelReason || booking.cancelledAt) && (
        <p className="mt-1.5 text-sm text-muted">
          {booking.cancelReason && <>เหตุผล: {booking.cancelReason}</>}
          {booking.cancelReason && booking.cancelledAt && ' · '}
          {booking.cancelledAt && <span className="num">{fmtBangkok(booking.cancelledAt, true)}</span>}
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <LinkButton to={`/book/${booking.carId}?again=${booking.id}`}>จองแบบเดิมอีกครั้ง</LinkButton>
        <LinkButton to="/fleet" variant="secondary">เลือกรถคันอื่น</LinkButton>
      </div>
    </Card>
  )
}

function Metric({ label, value, text, className }: { label: string; value: ReactNode; text?: boolean; className?: string }) {
  return (
    <div className={cn('bg-white px-5 py-4', className)}>
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className={cn('mt-1 font-medium', text ? 'text-[15px] leading-snug break-words' : 'num text-lg leading-tight')}>{value}</dd>
    </div>
  )
}

/** หมายเหตุใต้เวลาคืนตามกำหนด: ขยายเวลา / ชดเชยรอรถ */
function endNoteOf(b: Booking, extended?: boolean): string | undefined {
  const notes = [b.waitShift ? `ชดเชยรอรถ ${fmtOverdue(b.waitShift.minutes * MIN)}` : '', extended ? 'รวมเวลาที่ขยายแล้ว' : ''].filter(Boolean)
  return notes.length ? notes.join(' · ') : undefined
}

function TripSummary({ booking: b, ret }: { booking: Booking; ret: ReturnInfo }) {
  const distance = distanceOf(b)
  const duration = b.actualStart && b.actualEnd ? fmtDuration(new Date(b.actualEnd).getTime() - new Date(b.actualStart).getTime()) : '—'
  const fuel = fuelSummary(b)
  const fuels = fuelLogs(b)
  const expenses = expensesOf(b)
  const late = ret.kind === 'late'
  const extended = b.extensions?.some((x) => x.status === 'approved')
  const early = b.actualEnd ? new Date(b.end).getTime() - new Date(b.actualEnd).getTime() : 0

  return (
    <Card className="overflow-hidden">
      <CardHeader title="สรุปการใช้รถ" subtitle={b.actualEnd ? `คืนรถแล้ว ${fmtBkk(b.actualEnd)}` : 'คืนรถแล้ว'} />

      {/* ผลการคืนรถ */}
      <div className={cn('mx-5 mt-4 flex items-start gap-3 rounded-xl px-4 py-3', late ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800')}>
        {late ? <AlarmClock className="mt-0.5 size-5 shrink-0 text-red-600" strokeWidth={1.9} /> : <Check className="mt-0.5 size-5 shrink-0 text-emerald-600" strokeWidth={2.2} />}
        <div className="min-w-0 text-sm">
          <p className="font-semibold">{late ? `คืนเกินกำหนด ${fmtOverdue(ret.ms)}` : 'คืนตรงเวลา'}</p>
          <p className={cn('mt-0.5 leading-snug', late ? 'text-red-800/80' : 'text-emerald-800/80')}>
            {late ? 'บันทึกเวลาที่เกินไว้ในประวัติการใช้รถแล้ว' : early >= MIN ? `คืนก่อนกำหนด ${fmtOverdue(early)}` : 'คืนรถภายในเวลาที่จองไว้'}
          </p>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-px border-y border-line bg-line sm:grid-cols-4">
        <Metric label="ระยะเวลาใช้งานจริง" value={duration} />
        <Metric label="ระยะทางที่ใช้" value={distance != null ? fmtKm(distance) : '—'} />
        <Metric label="ค่าน้ำมัน" value={fuel} text />
        <Metric label="ทางด่วน / ที่จอด" value={expenses.length ? fmtMoney(sumExpenses(expenses)) : '—'} />
      </dl>
      {fuels.length > 0 && (
        <div className="border-b border-line px-5 pt-3 pb-4">
          <p className="text-[12px] text-muted">รายการเติมน้ำมัน · แตะรูปเพื่อดูใบเสร็จ</p>
          <FuelLogList logs={fuels} />
        </div>
      )}
      {expenses.length > 0 && (
        <div className="border-b border-line px-5 pt-3 pb-4">
          <p className="text-[12px] text-muted">ค่าทางด่วน / ที่จอดรถ</p>
          <ExpenseList logs={expenses} />
        </div>
      )}

      <dl className="grid gap-px bg-line sm:grid-cols-3">
        <TimeCell label="เริ่มใช้จริง" value={b.actualStart ? fmtBkk(b.actualStart) : '—'} />
        <TimeCell label="คืนตามกำหนด" value={fmtBkk(b.end)} note={endNoteOf(b, extended)} />
        <TimeCell label="คืนจริง" value={b.actualEnd ? fmtBkk(b.actualEnd) : '—'} tone={late ? 'text-red-700' : 'text-emerald-700'} />
      </dl>
      {(b.startNote || b.endNote) && (
        <dl className="space-y-3 border-t border-line px-5 py-4 text-sm">
          {b.startNote && <NoteRow label="หมายเหตุตอนเริ่มใช้รถ" text={b.startNote} />}
          {b.endNote && <NoteRow label={late ? 'หมายเหตุตอนคืนรถ · เหตุผลที่คืนเกินเวลา' : 'หมายเหตุตอนคืนรถ'} text={b.endNote} />}
        </dl>
      )}
      <div className="border-t border-line px-5 py-4">
        <LinkButton to={`/book/${b.carId}?again=${b.id}`} variant="secondary" block>จองแบบเดิมอีกครั้ง</LinkButton>
      </div>
    </Card>
  )
}

function NoteRow({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="mt-0.5 leading-relaxed break-words whitespace-pre-line">{text}</dd>
    </div>
  )
}

function TimeCell({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 bg-white px-5 py-3 sm:block sm:py-4">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="text-right sm:mt-1 sm:text-left">
        <span className={cn('num text-[15px] font-medium', tone)}>{value}</span>
        {note && <span className="block text-[11px] text-muted">{note}</span>}
      </dd>
    </div>
  )
}

/** เลขไมล์ จุดจอด/กุญแจ และตำแหน่ง GPS ที่บันทึกไว้ พร้อมแผนที่ */
function TripRoute({ booking: b }: { booking: Booking }) {
  const spots = tripSpots(b)
  return (
    <Card className="overflow-hidden">
      <CardHeader title="รายละเอียดการเดินทาง" subtitle={spots.length ? `บันทึกตำแหน่งไว้ ${spots.length} จุด` : undefined} />
      <dl className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
        <Metric label="เลขไมล์เริ่มต้น" value={b.startMileage != null ? fmtKm(b.startMileage) : '—'} />
        <Metric label="เลขไมล์คืน" value={b.endMileage != null ? fmtKm(b.endMileage) : '—'} />
        <Metric label="จุดจอดคืนรถ" value={b.returnParkingSpot || '—'} text />
        <Metric label="จุดคืนกุญแจ" value={b.returnKeyLocation || '—'} text />
      </dl>
      {/* ตำแหน่ง GPS จุดขึ้นรถ / คืนรถ */}
      {spots.length > 0 && (
      <div className="p-5">
        <h4 className="mb-3 flex items-center gap-2 text-[13px] font-medium text-muted">ตำแหน่ง GPS ที่บันทึกไว้</h4>
        {spots.length ? (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:items-start">
            <LazyTripMap points={spots.map((s) => ({ point: s.point, label: s.label, color: COLORS[s.key] }))} className="h-[180px] sm:h-[220px]" />
            <ol className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {spots.map((s) => (
                <li key={s.key} className="flex items-start gap-3 px-3.5 py-3">
                  <span className="mt-1.5 size-2.5 shrink-0 rounded-full ring-2 ring-white" style={{ background: COLORS[s.key], boxShadow: `0 0 0 1px ${COLORS[s.key]}` }} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[12px] text-muted">
                      {s.label}
                      {s.time && <span className="num">{fmtBkk(s.time)}</span>}
                    </p>
                    <p className="mt-0.5 text-sm leading-snug font-medium break-words">{placeOf(s.point)}</p>
                    {(() => { const extra = [placeOf(s.point) !== coords(s.point) ? coords(s.point) : null, s.note].filter(Boolean).join(' · '); return extra ? <p className="num mt-0.5 text-[12px] text-muted">{extra}</p> : null })()}
                  </div>
                  <a href={mapsUrl(s.point)} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-brand hover:bg-brand-soft" aria-label={`เปิด${s.label}ใน Google Maps`}>
                    แผนที่ <ExternalLink className="size-3.5" />
                  </a>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-line px-4 py-3 text-sm text-muted">ไม่ได้บันทึกตำแหน่งในรายการนี้</p>
        )}
      </div>
      )}
    </Card>
  )
}

type Shot = [Attachment, string]

/** การแจ้งปัญหา / รอยบนรถ และรูปถ่ายก่อน-หลังใช้งาน (แตะรูปเพื่อดูขนาดใหญ่) */
function TripEvidence({ booking: b }: { booking: Booking }) {
  const issues: Array<[string, TripIssue, string | undefined]> = []
  if (b.startIssue) issues.push(['แจ้งตอนเริ่มใช้รถ', b.startIssue, b.actualStart])
  for (const [i, r] of (b.roadIssues ?? []).entries()) issues.push([`${r.kind === 'accident' ? 'อุบัติเหตุ' : 'แจ้งรถเสีย/มีปัญหา'} ระหว่างใช้รถ${(b.roadIssues?.length ?? 0) > 1 ? ` #${i + 1}` : ''}`, r, r.at])
  if (b.endIssue) issues.push(['แจ้งตอนคืนรถ', b.endIssue, b.actualEnd])
  const before: Shot[] = [...(b.startOdometerPhoto ? [[b.startOdometerPhoto, 'เลขไมล์ตอนเริ่ม'] as Shot] : []), ...(b.startPhotos ?? []).map((p, i) => [p, `สภาพรถ ${i + 1}`] as Shot)]
  const after: Shot[] = [...(b.endOdometerPhoto ? [[b.endOdometerPhoto, 'เลขไมล์ตอนคืน'] as Shot] : []), ...(b.endPhotos ?? []).map((p, i) => [p, `สภาพรถ ${i + 1}`] as Shot)]

  return (
    <Card className="overflow-hidden">
      <CardHeader title="แจ้งปัญหาและรูปถ่าย" subtitle="แตะรูปเพื่อดูขนาดใหญ่" />
      <div className="space-y-6 p-5">
        <section>
          <h4 className="mb-2.5 text-[13px] font-medium text-muted">แจ้งปัญหา / รอยบนรถ</h4>
          {issues.length ? (
            <div className={cn('grid gap-3', issues.length > 1 && 'md:grid-cols-2')}>
              {issues.map(([when, issue, time]) => (
                <IssueCard key={when} issue={issue} when={when} time={time} />
              ))}
            </div>
          ) : (
            <p className="flex items-center gap-2 rounded-xl bg-paper px-4 py-3 text-sm text-muted">
              <Check className="size-4 text-emerald-600" strokeWidth={2.2} /> ไม่มีการแจ้งปัญหาในรายการนี้
            </p>
          )}
        </section>

        <div className="grid gap-6 md:grid-cols-2">
          <PhotoGroup title="รูปถ่ายก่อนใช้งาน" time={b.actualStart} photos={before} />
          <PhotoGroup title="รูปถ่ายหลังใช้งาน" time={b.actualEnd} photos={after} />
          {fuelLogs(b).some((f) => f.slip || f.odometerPhoto) && (
            <PhotoGroup
              title="การเติมน้ำมัน"
              photos={fuelLogs(b).flatMap((f) => [
                ...(f.slip ? [[f.slip, `ใบเสร็จ ${fmtBaht(f.amount)}`] as Shot] : []),
                ...(f.odometerPhoto ? [[f.odometerPhoto, `ไมล์ ${f.mileage != null ? fmtKm(f.mileage) : fmtTime(f.at)}`] as Shot] : []),
              ])}
            />
          )}
        </div>
      </div>
    </Card>
  )
}

function PhotoGroup({ title, time, photos }: { title: string; time?: string; photos: Shot[] }) {
  return (
    <section className="min-w-0">
      <h4 className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] font-medium text-muted">
        <span>
          {title} {photos.length > 0 && <span className="num font-normal">· {photos.length} รูป</span>}
        </span>
        {time && <span className="num text-[12px] font-normal">{fmtBkk(time)}</span>}
      </h4>
      {photos.length ? (
        <div className="grid grid-cols-3 gap-2.5">
          {photos.map(([p, label]) => (
            <Photo key={p.id + label} attachment={p} label={label} />
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-line px-4 py-3 text-sm text-muted">ไม่มีรูปถ่าย</p>
      )}
    </section>
  )
}

/** รายละเอียดรถ */
/** bookerName = จองแทน (ผู้จองไม่ใช่ผู้ขับ) → แสดงแถว "ผู้จอง" ให้ผู้ขับรู้ว่าใครจองให้ */
function CarCard({ booking, car, driverName, bookerName }: { booking: Booking; car: Car; driverName: string; bookerName?: string }) {
  return (
    <Card>
      <CardHeader title="รายละเอียดรถ" subtitle={`${car.color} · ${car.seats} ที่นั่ง`} />
      <div className="divide-y divide-line px-5 pt-1 pb-3">
        <InfoRow label="ยี่ห้อ / รุ่น" value={carName(car)} />
        <InfoRow label="ทะเบียนรถ" value={<Plate plate={car.plate} size="sm" />} />
        <InfoRow label="ผู้ขับขี่" value={driverName} />
        {bookerName && <InfoRow label="ผู้จอง" value={bookerName} />}
        <InfoRow label="เลขไมล์ล่าสุด" value={fmtKm(car.mileage)} />
        <InfoRow label="เชื้อเพลิง" value={car.fuel} />
        {gearLabel(car) && <InfoRow label="เกียร์" value={gearLabel(car)} />}
        <InfoRow label="เวลาที่จอง" value={<span className="num">{fmtBkkRange(booking.start, booking.end)}</span>} />
        {booking.destination && !isInUse(booking) && <InfoRow label="ปลายทาง" value={booking.destination.label ?? 'ปักหมุดไว้'} />}
      </div>
    </Card>
  )
}
