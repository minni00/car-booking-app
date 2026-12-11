import { AlarmClock, ArrowLeftRight, Ban, ImageIcon, MapPin } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BOOKING_STATUS_LABEL, BookingStatusBadge, pickupNote } from '../../components/StatusBadge'
import { TripDetails } from '../../components/TripDetails'
import { Button, Field, Input, Loading, Modal, Plate, Segmented, Select, Stat } from '../../components/ui'
import { ticketService } from '../../services/ticketService'
import { DeptReport } from './DeptReport'
import { addDays, fmtDateShort, fmtDuration, fmtTime, parseDateKey, toDateKey } from '../../lib/date'
import { downloadCSV } from '../../lib/download'
import { cn, fmtBaht, fmtKm } from '../../lib/format'
import { useQuery } from '../../lib/useQuery'
import { bookingService } from '../../services/bookingService'
import { carService } from '../../services/carService'
import { userService } from '../../services/userService'
import type { Booking, Car, GeoPoint, User } from '../../types'
import { fuelLogs, fuelMethods, fuelSummary, fuelTotal } from '../../lib/fuel'
import { expenseTotal } from '../../lib/expense'
import { hasCoords } from '../../types'
import { useBranchScope } from './branchScope'
import { CancelBookingModal } from './CancelBookingModal'
import { navigate, useLocation } from '../../router'
import { ChangeCarModal } from './ChangeCarModal'
import { closedCarIds, fmtOverdue, isInUse, overdueMs, pickupState, type PickupState } from '../../services/overdueRules'
import { settingsService } from '../../services/settingsService'
import { ExportButton, ExportPreviewModal, MobileCard, Table, Td } from './shared'
import { LoadFailed } from '../../components/LoadErrorBar'

/** วันเวลาเต็มสำหรับไฟล์ส่งออก เช่น 26/11/2569 15:00 */
const fmtExport = (v: string) => new Date(v).toLocaleString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })


/** พิกัดสำหรับไฟล์ส่งออก: ละติจูด · ลองจิจูด · ที่มา (GPS ±ม. / ปักหมุดเอง) · ลิงก์ Google Maps */
const gpsCols = (p?: GeoPoint | null): string[] =>
  p ? [p.lat.toFixed(6), p.lng.toFixed(6), p.label?.startsWith('GPS') ? p.label.replace('GPS', 'GPS ความแม่นยำ') : 'ปักหมุดบนแผนที่', `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`] : ['', '', '', '']

/** รายการนี้มีการแจ้งปัญหา/รอยหรือไม่ */
const accidentsOf = (b: Booking) => (b.roadIssues ?? []).filter((r) => r.kind === 'accident')
const hasIssue = (b: Booking) => !!(b.startIssue || b.endIssue || b.roadIssues?.length)

const problemsOf = (b: Booking) => (b.roadIssues ?? []).filter((r) => r.kind !== 'accident')

/** ป้ายสรุปเรื่องที่แจ้งในรายการ: อุบัติเหตุ (แดง) · รถเสีย/มีปัญหาระหว่างใช้รถ · รอย/ปัญหาตอนรับ-คืนรถ */
function IssueTags({ b }: { b: Booking }) {
  const acc = accidentsOf(b)
  const prob = problemsOf(b)
  const dmg = (b.startIssue ? 1 : 0) + (b.endIssue ? 1 : 0)
  const tag = (tone: 'red' | 'amber', text: string) => (
    <span key={text} className={cn('inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap', tone === 'red' ? 'text-red-700' : 'text-amber-700')}>
      <span className={cn('size-1.5 rounded-full', tone === 'red' ? 'bg-red-500' : 'bg-amber-500')} />
      {text}
    </span>
  )
  return (
    <>
      {acc.length > 0 && tag('red', `อุบัติเหตุ${acc.length > 1 ? ` ${acc.length} ครั้ง` : ''}${acc.some((r) => r.accident?.injured) ? ' · มีผู้บาดเจ็บ' : ''}`)}
      {prob.length > 0 && tag('amber', `รถเสีย/มีปัญหา${prob.length > 1 ? ` ${prob.length} ครั้ง` : ''}`)}
      {dmg > 0 && tag('amber', 'แจ้งรอย/ปัญหาตอนรับ-คืน')}
    </>
  )
}

/** ข้อความที่แจ้ง เรียงอุบัติเหตุ → รถเสีย → ตอนรับ/คืนรถ */
const issueNotes = (b: Booking) => [...accidentsOf(b).map((r) => r.note), ...problemsOf(b).map((r) => r.note), b.startIssue?.note, b.endIssue?.note].filter(Boolean).join(' · ')

/** จำนวนจุดตำแหน่ง / รูปถ่าย ที่บันทึกในรายการ */
const pointCount = (b: Booking) => [b.pickupPin, b.startGps, hasCoords(b.destination) ? b.destination : null, b.endGps].filter(Boolean).length
const photoCount = (b: Booking) =>
  [b.startOdometerPhoto, b.endOdometerPhoto].filter(Boolean).length + fuelLogs(b).reduce((n, f) => n + (f.slip ? 1 : 0) + (f.odometerPhoto ? 1 : 0), 0) + (b.startPhotos?.length ?? 0) + (b.endPhotos?.length ?? 0) + (b.startIssue?.photos.length ?? 0) + (b.roadIssues ?? []).reduce((n, r) => n + r.photos.length, 0) + (b.endIssue?.photos.length ?? 0)

/** ตัวนับตำแหน่ง/รูป (บอกว่ารายการนี้มีหลักฐานอะไรบ้าง) */
function TripCounts({ b }: { b: Booking }) {
  const pts = pointCount(b), pics = photoCount(b)
  if (!pts && !pics) return null
  return (
    <span className="inline-flex items-center gap-2.5 text-[12px] whitespace-nowrap text-muted">
      {pts > 0 && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" strokeWidth={1.8} /><span className="num">{pts}</span> จุด</span>}
      {pics > 0 && <span className="inline-flex items-center gap-1"><ImageIcon className="size-3.5" strokeWidth={1.8} /><span className="num">{pics}</span> รูป</span>}
    </span>
  )
}

/** เวลาจอง เช่น "14:00–16:00 น." · ข้ามวัน "14:00 – ศ. 11 ธ.ค. 09:00 น." */
const bookedTime = (b: Booking) => (toDateKey(b.start) === toDateKey(b.end) ? `${fmtTime(b.start)}–${fmtTime(b.end)} น.` : `${fmtTime(b.start)} – ${fmtDateShort(b.end)} ${fmtTime(b.end)} น.`)

/** เวลาใช้จริง เช่น "ใช้จริง 08:47–16:45" · ยังไม่คืน "เริ่มใช้ 08:47" (สถานะบอกว่ากำลังใช้/เกินเวลา) · ยังไม่เริ่ม = null */
const actualTime = (b: Booking) => {
  if (!b.actualStart) return null
  if (!b.actualEnd) return `เริ่มใช้ ${fmtTime(b.actualStart)}`
  const end = toDateKey(b.actualEnd) === toDateKey(b.actualStart) ? fmtTime(b.actualEnd) : `${fmtDateShort(b.actualEnd)} ${fmtTime(b.actualEnd)}`
  return `ใช้จริง ${fmtTime(b.actualStart)}–${end}`
}

/** ข้อความใต้สถานะ: เกินเวลาเท่าไร · กำหนดคืน · นับถอยหลังรับรถ · คืนช้า · เหตุผลยกเลิก */
function statusNote(b: Booking, pickup?: PickupState | null): { text: string; tone: string } | null {
  if (isInUse(b)) {
    const late = overdueMs(b)
    return late >= 60_000 ? { text: `เกิน ${fmtOverdue(late)}`, tone: 'text-red-700' } : { text: `คืน ${fmtTime(b.end)} น.`, tone: 'text-muted' }
  }
  // มุมมองแอดมิน (สั้น ให้พอดีคอลัมน์): ถึงเวลาแล้วยังไม่มารับ → นับถอยหลังก่อนปล่อยคิว · รอคันก่อนคืน
  if (pickup) return { text: pickup.kind === 'due' ? (pickup.msLeft > 0 ? `ปล่อยคิวใน ${fmtOverdue(pickup.msLeft + 60_000 - 1)}` : 'กำลังปล่อยคิว') : pickup.reason === 'queue' ? 'รอคิวก่อนหน้ารับรถ' : 'คนก่อนหน้ายังไม่คืน', tone: 'text-amber-700' }
  if (b.status === 'completed' && overdueMs(b) >= 60_000) return { text: `คืนเกินกำหนด ${fmtOverdue(overdueMs(b))}`, tone: 'text-red-700' }
  if (b.status === 'cancelled' && b.cancelReason) return { text: b.cancelReason, tone: 'text-muted' }
  return null
}

/** ระยะทางของรายการ (กม.) ถ้ามีเลขไมล์ครบ */
const distanceOf = (b: Booking) => (b.startMileage != null && b.endMileage != null ? Math.max(0, b.endMileage - b.startMileage) : null)

/** บันทึกการใช้รถ (Car Usage Log) + ส่งออก Excel */
export function UsageTab() {
  const today = toDateKey()
  const [from, setFrom] = useState(() => toDateKey(addDays(new Date(), -30)))
  const [to, setTo] = useState(today)
  const [pickedCarId, setCarId] = useState('all')
  const { all, current, scopeCars, scopeByCar } = useBranchScope()
  const [status, setStatus] = useState<'all' | 'issue' | Booking['status']>('all')
  const [exportOpen, setExportOpen] = useState(false)
  const [detail, setDetail] = useState<Booking | null>(null)
  // เปิดจากแจ้งเตือน (?booking=) → เปิดรายละเอียดรายการนั้นทันที แล้วล้างพารามิเตอร์ (กดกลับ/รีเฟรชไม่เปิดซ้ำ)
  const { search } = useLocation()
  const focusId = search.get('booking')
  useEffect(() => {
    if (!focusId) return
    let alive = true
    void bookingService.get(focusId).then((b) => {
      if (alive && b) setDetail(b)
      navigate('/admin?tab=usage', { replace: true })
    })
    return () => {
      alive = false
    }
  }, [focusId])
  // เปลี่ยนรถได้เฉพาะการจองที่ยังไม่เริ่มใช้รถ (เลขไมล์/รูปของรายการที่เริ่มแล้วผูกกับรถคันเดิม)
  const [changing, setChanging] = useState<Booking | null>(null)
  // ยกเลิกได้เฉพาะการจองที่ยังไม่เริ่มใช้รถ (กติกาเดียวกับผู้จอง) → แจ้งผู้จอง/ผู้ขับในแอป
  const [cancelling, setCancelling] = useState<Booking | null>(null)
  /** รายการใช้รถ / สรุปตามแผนก (ฝ่ายบัญชี) */
  const [view, setView] = useState<'list' | 'dept'>('list')

  // ดึงเฉพาะช่วงวันที่ที่เลือกจากฐานข้อมูล — ไม่โหลดประวัติทั้งหมด (ข้อมูลไม่โตตามอายุระบบ ไม่กินโควตาฐานข้อมูลตอนเปิดรายงาน)
  const { data, loading, error: loadError } = useQuery(async () => {
    const range = { startAfter: parseDateKey(from).toISOString(), startBefore: new Date(parseDateKey(to).getTime() + 86_400_000).toISOString() }
    const [bookings, cars, users, tickets, settings] = await Promise.all([bookingService.list(range), carService.listAll(), userService.list(), ticketService.list(), settingsService.get()])
    // คิวที่ถึงเวลารับรถแล้วแต่ยังไม่เริ่ม → สถานะ "ถึงเวลารับรถ / รอรถคืน" (แอดมินเห็นก่อนหลุดคิว)
    const pickupCtx = await bookingService.pickupContext(bookings)
    return { bookings, cars, users, tickets, noShowMinutes: settings.noShowMinutes, pickupCtx }
  }, [from, to])

  if (!data) return loadError && !loading ? <LoadFailed message={loadError} /> : <Loading />
  const { users } = data
  const closed = closedCarIds(data.cars)
  const pickupOf = (b: Booking) => pickupState(b, data.pickupCtx, data.noShowMinutes, undefined, closed)
  const cars = scopeCars(data.cars)
  const bookings = scopeByCar(data.bookings, cars)
  // รถที่เลือกไว้ไม่อยู่ในสาขาปัจจุบัน → ทุกคัน
  const carId = cars.some((c) => c.id === pickedCarId) ? pickedCarId : 'all'
  const carOf = (id: string) => cars.find((c) => c.id === id)
  const userOf = (id: string) => users.find((u) => u.id === id)

  // กรองตามวันเริ่มใช้ (ใช้เวลาจริงถ้ามี ไม่มีใช้เวลาจอง) — ใหม่สุดก่อน
  const fromMs = parseDateKey(from).getTime()
  const toMs = parseDateKey(to).getTime() + 86_400_000
  const rows = bookings
    .filter((b) => {
      const t = new Date(b.actualStart ?? b.start).getTime()
      return t >= fromMs && t < toMs && (carId === 'all' || b.carId === carId) && (status === 'all' || (status === 'issue' ? hasIssue(b) : b.status === status))
    })
    .sort((a, b) => (b.actualStart ?? b.start).localeCompare(a.actualStart ?? a.start))

  const totalKm = rows.reduce((s, b) => s + (distanceOf(b) ?? 0), 0)
  const totalFuel = rows.reduce((s, b) => s + fuelTotal(b) + expenseTotal(b), 0)
  const done = rows.filter((b) => b.status === 'completed').length

  const exportFilename = `fleetgo-usage-${all ? '' : `${current?.code ?? ''}-`}${from}_${to}.csv`
  const exportHeaders = ['เลขที่จอง', 'สถานะ', 'ทะเบียนรถ', 'ยี่ห้อ/รุ่น', 'ผู้ขับขี่', 'อีเมลผู้ขับ', 'แผนก', 'ผู้จอง', 'วัตถุประสงค์', 'ผู้โดยสาร', 'ปลายทาง', 'เวลาจอง (เริ่ม)', 'เวลาจอง (สิ้นสุด)', 'เริ่มใช้จริง', 'คืนรถจริง', 'ระยะเวลาใช้จริง', 'เกินกำหนดคืน (นาที)', 'ไมล์เริ่ม', 'ไมล์คืน', 'ระยะทาง (กม.)', 'การเติมน้ำมัน (ครั้ง)', 'วิธีจ่ายน้ำมัน', 'ค่าน้ำมันรวม (บาท)', 'น้ำมัน · บัตรบริษัท (บาท)', 'น้ำมัน · สำรองจ่าย (บาท)', 'ค่าทางด่วน (บาท)', 'ค่าที่จอดรถ (บาท)', 'ค่าใช้จ่ายอื่น (บาท)', 'ทางด่วน/ที่จอด/อื่น · สำรองจ่าย (บาท)', 'จุดจอดตอนคืน', 'จุดเก็บกุญแจ', 'จุดขึ้นรถ · ละติจูด', 'จุดขึ้นรถ · ลองจิจูด', 'จุดขึ้นรถ · ที่มาพิกัด', 'จุดขึ้นรถ · แผนที่', 'จุดคืนรถ · ละติจูด', 'จุดคืนรถ · ลองจิจูด', 'จุดคืนรถ · ที่มาพิกัด', 'จุดคืนรถ · แผนที่', 'ขยายเวลา (ครั้ง)', 'รูปเลขไมล์ (เริ่ม)', 'รูปเลขไมล์ (คืน)', 'ปัญหา/รอย ตอนเริ่ม', 'ปัญหา/รอย ตอนคืน', 'จำนวนรูปปัญหา', 'หมายเหตุตอนเริ่ม', 'หมายเหตุตอนคืน', 'แจ้งรถเสีย/มีปัญหา (ครั้ง)', 'อุบัติเหตุ (ครั้ง)', 'อุบัติเหตุ · ผู้บาดเจ็บ', 'อุบัติเหตุ · เลขเคลม', 'เหตุผลที่ยกเลิก']
  const exportRows = rows.map((b) => {
    const car = carOf(b.carId)
    const driver = userOf(b.driverId)
    return [
      b.id.toUpperCase(),
      BOOKING_STATUS_LABEL[b.status],
      car?.plate ?? '',
      car ? `${car.brand} ${car.model}` : '',
      driver?.name ?? '',
      driver?.email ?? '',
      driver?.department ?? '',
      userOf(b.bookedById)?.name ?? '',
      b.purpose,
      b.passengers,
      b.destination?.label ?? '',
      fmtExport(b.start),
      fmtExport(b.end),
      b.actualStart ? fmtExport(b.actualStart) : '',
      b.actualEnd ? fmtExport(b.actualEnd) : '',
      b.actualStart && b.actualEnd ? fmtDuration(new Date(b.actualEnd).getTime() - new Date(b.actualStart).getTime()) : '',
      Math.floor(overdueMs(b) / 60_000) || '',
      b.startMileage ?? '',
      b.endMileage ?? '',
      distanceOf(b) ?? '',
      fuelLogs(b).length || (b.fuelMethod === 'none' ? 0 : ''),
      fuelMethods(fuelLogs(b)),
      fuelTotal(b) || '',
      fuelTotal(b, 'company_card') || '',
      fuelTotal(b, 'reimburse') || '',
      expenseTotal(b, { kind: 'toll' }) || '',
      expenseTotal(b, { kind: 'parking' }) || '',
      expenseTotal(b, { kind: 'other' }) || '',
      expenseTotal(b, { method: 'reimburse' }) || '',
      b.returnParkingSpot ?? '',
      b.returnKeyLocation ?? '',
      ...gpsCols(b.startGps),
      ...gpsCols(b.endGps),
      b.extensions?.filter((e) => e.status === 'approved').length ?? 0,
      b.startOdometerPhoto ? 'มี' : '',
      b.endOdometerPhoto ? 'มี' : '',
      b.startIssue?.note ?? '',
      b.endIssue?.note ?? '',
      (b.startIssue?.photos.length ?? 0) + (b.roadIssues ?? []).reduce((n, r) => n + r.photos.length, 0) + (b.endIssue?.photos.length ?? 0) || '',
      b.startNote ?? '',
      b.endNote ?? '',
      (b.roadIssues ?? []).filter((r) => r.kind !== 'accident').length || '',
      accidentsOf(b).length || '',
      accidentsOf(b).some((r) => r.accident?.injured) ? 'มี' : accidentsOf(b).length ? 'ไม่มี' : '',
      accidentsOf(b).map((r) => r.accident?.claimNo).filter(Boolean).join(', '),
      b.status === 'cancelled' ? (b.cancelReason ?? '') : '',
    ]
  })

  const exportExcel = () => setExportOpen(true)
  const confirmExport = () => downloadCSV(exportFilename, exportHeaders, exportRows)

  // แผนกผู้ขับ · จองแทน (ผู้จองไม่ใช่ผู้ขับ)
  const whoLine = (b: Booking) => {
    const booker = b.bookedById !== b.driverId ? userOf(b.bookedById) : undefined
    return [userOf(b.driverId)?.department, booker && `จองแทนโดย ${booker.name}`].filter(Boolean).join(' · ')
  }


  return (
    <div>
      <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:mb-8 md:grid-cols-4">
        <Stat label="รายการในช่วงที่เลือก" value={rows.length} />
        <Stat label="คืนรถแล้ว" value={done} tone="accent" />
        <Stat label="ระยะทางรวม" value={fmtKm(totalKm)} />
        <Stat label="น้ำมัน + ทางด่วน/ที่จอด" value={fmtBaht(totalFuel)} />
      </div>

      {/* เลือกช่วงเดือนเร็ว ๆ สำหรับรายงาน */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={view}
          onChange={setView}
          className="max-md:w-full"
          options={[
            { value: 'list', label: 'รายการใช้รถ' },
            { value: 'dept', label: 'สรุปตามแผนก' },
          ]}
        />
        <div className="flex gap-2 max-md:w-full">
          {[0, 1].map((back) => {
            const d = new Date()
            const first = new Date(d.getFullYear(), d.getMonth() - back, 1)
            const last = back === 0 ? d : new Date(d.getFullYear(), d.getMonth() - back + 1, 0)
            const f = toDateKey(first), t = toDateKey(last)
            const active = from === f && to === t
            return (
              <Button key={back} size="sm" variant={active ? 'primary' : 'secondary'} onClick={() => { setFrom(f); setTo(t) }} className="max-md:flex-1">
                {back === 0 ? 'เดือนนี้' : first.toLocaleDateString('th-TH', { month: 'short', year: '2-digit' })}
              </Button>
            )
          })}
        </div>
      </div>

      {view === 'dept' && (
        <>
          <div className="mb-5 grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4 md:gap-3">
            <Field label="ตั้งแต่วันที่">
              <Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
            </Field>
            <Field label="ถึงวันที่">
              <Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
            </Field>
          </div>
          <DeptReport
            bookings={bookings.filter((b) => { const t = new Date(b.actualStart ?? b.start).getTime(); return t >= fromMs && t < toMs && (carId === 'all' || b.carId === carId) })}
            tickets={data.tickets.filter((t) => { const ms = new Date(t.occurredAt).getTime(); return ms >= fromMs && ms < toMs && (carId === 'all' || t.carId === carId) && cars.some((c) => c.id === t.carId) })}
            users={users}
            filename={`fleetgo-dept-${all ? '' : `${current?.code ?? ''}-`}${from}_${to}.csv`}
          />
        </>
      )}

      {view === 'list' && <>
      {/* ตัวกรอง + ส่งออก */}
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold md:text-lg">
          รายการใช้รถ <span className="num text-sm font-normal text-muted">{rows.length} รายการ</span>
        </h2>
        <ExportButton onClick={exportExcel} disabled={!rows.length} />
      </div>
      {/* มือถือ: วันที่ 2 ช่อง + รถ/สถานะ 2 ช่อง (ไม่มีหัวข้อ — ตัวเลือกแรกบอกความหมายอยู่แล้ว) */}
      <div className="mb-5 grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4 md:gap-3">
        <Field label="ตั้งแต่วันที่">
          <Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </Field>
        <Field label="ถึงวันที่">
          <Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </Field>
        <Field label={<span className="max-md:sr-only">รถ</span>}>
          <Select value={carId} onChange={(e) => setCarId(e.target.value)} aria-label="รถ">
            <option value="all">ทุกคัน</option>
            {cars.map((c) => <option key={c.id} value={c.id}>{c.plate} · {c.brand} {c.model}{c.removedAt ? ' (ลบแล้ว)' : ''}</option>)}
          </Select>
        </Field>
        <Field label={<span className="max-md:sr-only">สถานะ</span>}>
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="สถานะ">
            <option value="all">ทุกสถานะ</option>
            <option value="issue">มีปัญหา / อุบัติเหตุ</option>
            {(Object.keys(BOOKING_STATUS_LABEL) as Booking['status'][]).map((s) => <option key={s} value={s}>{BOOKING_STATUS_LABEL[s]}</option>)}
          </Select>
        </Field>
      </div>

      <Table
        head={['เวลาใช้รถ', 'รถ', 'ผู้ขับ / วัตถุประสงค์', 'ระยะทาง', 'ค่าใช้จ่าย', 'สถานะ', '']}
        empty={!rows.length}
        mobile={rows.map((b) => {
          const car = carOf(b.carId)
          const driver = userOf(b.driverId)
          const km = distanceOf(b)
          const note = statusNote(b, pickupOf(b))
          return (
            <MobileCard key={b.id} className="p-0">
              {/* แตะทั้งการ์ด = ดูรายละเอียดและรูป */}
              <button type="button" onClick={() => setDetail(b)} className="block w-full px-4 py-3.5 text-left active:bg-paper/70">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="line-clamp-2 leading-snug font-semibold break-words">{driver?.name ?? '—'}</p>
                    <p className="text-[12px] leading-snug text-muted">{whoLine(b)}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <BookingStatusBadge status={b.status} pickup={pickupOf(b)} />
                    {note && <span className={cn('max-w-[10rem] truncate text-right text-[12px] font-medium', note.tone)}>{note.text}</span>}
                  </div>
                </div>
                <p className="mt-1 line-clamp-2 text-[13px] break-words">{b.purpose}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
                  {car && <Plate plate={car.plate} size="sm" />}
                  {car && <span className="min-w-0 truncate">{car.brand} {car.model}</span>}
                </div>
                <p className="num mt-1 text-[12.5px]">
                  <span className="font-medium">{fmtDateShort(b.start)} · {bookedTime(b)}</span>
                  {actualTime(b) && <span className="text-muted"> · {actualTime(b)}</span>}
                </p>
                {(km != null || fuelLogs(b).length > 0 || hasIssue(b) || pointCount(b) > 0 || photoCount(b) > 0) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
                    {km != null && <span className="num font-medium">{fmtKm(km)}</span>}
                    {fuelLogs(b).length > 0 && <span className="text-muted">{fuelSummary(b)}</span>}
                    {hasIssue(b) && <IssueTags b={b} />}
                    <TripCounts b={b} />
                  </div>
                )}
              </button>
              {b.status === 'upcoming' && (
                <div className="flex items-center justify-between border-t border-line px-4 py-2">
                  <Button size="sm" variant="ghost" icon={ArrowLeftRight} onClick={() => setChanging(b)} className="-ml-2 text-brand">
                    เปลี่ยนรถ
                  </Button>
                  <Button size="sm" variant="ghost" icon={Ban} onClick={() => setCancelling(b)} className="-mr-2 text-red-700">
                    ยกเลิกการจอง
                  </Button>
                </div>
              )}
            </MobileCard>
          )
        })}
      >
        {rows.map((b) => {
          const car = carOf(b.carId)
          const driver = userOf(b.driverId)
          const km = distanceOf(b)
          const note = statusNote(b, pickupOf(b))
          return (
            <tr key={b.id}>
              {/* เวลาจอง (วัน + ช่วงเวลา) · เวลาใช้จริงบรรทัดรอง */}
              <Td className="text-[13px] whitespace-nowrap">
                <p className="font-medium">{fmtDateShort(b.start)}</p>
                <p className="num">{bookedTime(b)}</p>
                {actualTime(b) && <p className="num text-xs text-muted">{actualTime(b)}</p>}
              </Td>
              <Td className="w-[112px] max-w-[112px]">
                {car && <Plate plate={car.plate} size="sm" />}
                {car && <p className="mt-1 text-xs leading-snug break-words text-muted">{car.brand} {car.model}</p>}
              </Td>
              <Td className="min-w-[170px]">
                <p className="font-medium">{driver?.name ?? '—'}</p>
                <p className="text-xs text-muted">{whoLine(b)}</p>
                <p className="mt-0.5 line-clamp-2 text-xs">{b.purpose}</p>
                <div className="mt-1"><TripCounts b={b} /></div>
                {hasIssue(b) && (
                  <div className="mt-1 text-xs">
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5"><IssueTags b={b} /></div>
                    {issueNotes(b) && <p className={cn('mt-0.5 line-clamp-2', accidentsOf(b).length ? 'text-red-800' : 'text-amber-800')} title={issueNotes(b)}>{issueNotes(b)}</p>}
                  </div>
                )}
              </Td>
              <Td className="num whitespace-nowrap">
                {/* ระยะทางเป็นตัวหลัก · เลขไมล์เริ่ม→คืน ตัวเล็กบรรทัดรอง */}
                {km != null ? <span className="font-medium">{fmtKm(km)}</span> : b.startMileage != null ? <span className="text-muted">กำลังใช้</span> : '—'}
                {b.startMileage != null && <span className="block text-xs text-muted">{b.startMileage.toLocaleString('th-TH')}→{b.endMileage?.toLocaleString('th-TH') ?? '…'}</span>}
                {(b.startMileageConfirmed || b.endMileageConfirmed || b.fuelLogs?.some((f) => f.mileageConfirmed)) && (
                  <span className="mt-1 block text-xs font-medium text-amber-700" title="เลขไมล์สูงกว่าปกติ ผู้ขับกดยืนยันเอง — ตรวจกับรูปหน้าปัด">ผู้ขับยืนยันเลขไมล์</span>
                )}
              </Td>
              <Td className="whitespace-nowrap">
                {fuelLogs(b).length ? <>น้ำมัน <span className="num">{fmtBaht(fuelTotal(b))}</span></> : b.fuelMethod === 'none' ? 'ไม่ได้เติม' : '—'}
                {expenseTotal(b) > 0 && <span className="num block text-xs text-muted">ทางด่วน/จอด {fmtBaht(expenseTotal(b))}</span>}
              </Td>
              <Td className="whitespace-nowrap">
                <BookingStatusBadge status={b.status} pickup={pickupOf(b)} />
                {note && <p className={cn('mt-1 max-w-[150px] truncate text-xs font-medium', note.tone)} title={note.text}>{note.text}</p>}
              </Td>
              <Td className="w-px pl-2 text-right whitespace-nowrap">
                {/* คิวที่ยังไม่เริ่ม: เปลี่ยนรถ · ยกเลิก (แถวบน) + รายละเอียด (แถวล่าง) — คอลัมน์ไม่กว้างขึ้น ตารางยังพอดีจอ */}
                <div className="flex flex-col items-end gap-1.5">
                  {b.status === 'upcoming' && (
                  <div className="flex items-center gap-1.5">
                    {/* จอไม่กว้างมาก: เหลือไอคอน (ชื่อปุ่มยังอ่านได้ด้วย title / screen reader) — ตารางพอดี ปุ่มที่ตรึงขวาไม่ทับคอลัมน์สถานะ */}
                    <Button size="sm" variant="secondary" icon={ArrowLeftRight} onClick={() => setChanging(b)} title="เปลี่ยนรถ" className="max-2xl:gap-0">
                      <span className="max-2xl:sr-only">เปลี่ยนรถ</span>
                    </Button>
                    <Button size="sm" variant="secondary" icon={Ban} onClick={() => setCancelling(b)} title="ยกเลิกการจอง" aria-label="ยกเลิกการจอง" className="gap-0 text-red-700" />
                  </div>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => setDetail(b)}>รายละเอียด</Button>
                </div>
              </Td>
            </tr>
          )
        })}
      </Table>
      </>}
      <Modal open={!!detail} onClose={() => setDetail(null)} title="รายละเอียดการใช้รถ" size="lg">
        {detail && <UsageDetail booking={detail} car={carOf(detail.carId)} driver={userOf(detail.driverId)} pickup={pickupOf(detail)} />}
      </Modal>
      {changing && <ChangeCarModal booking={changing} cars={cars} onClose={() => setChanging(null)} />}
      {cancelling && <CancelBookingModal booking={cancelling} car={carOf(cancelling.carId)} booker={userOf(cancelling.bookedById)} driver={userOf(cancelling.driverId)} onClose={() => setCancelling(null)} />}
      <ExportPreviewModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        filename={exportFilename}
        headers={exportHeaders}
        rows={exportRows}
        onConfirm={confirmExport}
      />
    </div>
  )
}

/** รายละเอียดการใช้รถ 1 รายการ (ในหน้าต่าง) */
function UsageDetail({ booking: b, car, driver, pickup }: { booking: Booking; car?: Car; driver?: User; pickup?: PickupState | null }) {
  const km = distanceOf(b)
  const late = overdueMs(b)
  const inUse = isInUse(b)
  const extended = b.extensions?.some((x) => x.status === 'approved')
  // เวลาใช้จริง: เริ่ม–คืน (+ ระยะเวลา) · ยังไม่คืน · ยังไม่เริ่ม
  const actual = b.actualStart
    ? b.actualEnd
      ? `${fmtDateShort(b.actualStart)} · ${fmtTime(b.actualStart)}–${toDateKey(b.actualEnd) === toDateKey(b.actualStart) ? '' : `${fmtDateShort(b.actualEnd)} `}${fmtTime(b.actualEnd)} น.`
      : `${fmtDateShort(b.actualStart)} · เริ่ม ${fmtTime(b.actualStart)} น. · ยังไม่คืนรถ`
    : b.status === 'upcoming' ? 'ยังไม่เริ่มใช้รถ' : '—'
  const meta = [car ? `${car.brand} ${car.model}` : '', km != null ? fmtKm(km) : '', fuelLogs(b).length ? `น้ำมัน ${fuelSummary(b)}` : ''].filter(Boolean).join(' · ')
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div className="min-w-0">
          <p className="font-semibold break-words">
            {driver?.name ?? '—'} <span className="font-normal text-muted">· {b.purpose}</span>
          </p>
          {meta && <p className="mt-0.5 text-[13px] text-muted">{meta}</p>}
          {pickup && <p className="mt-0.5 text-[13px] font-medium text-amber-700">{pickupNote(pickup)}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {car && <Plate plate={car.plate} size="sm" />}
          <BookingStatusBadge status={b.status} pickup={pickup} />
        </div>
        {/* เวลาที่จอง · เวลาใช้จริง */}
        <dl className="grid w-full gap-px overflow-hidden rounded-xl border border-line bg-line text-sm sm:grid-cols-2">
          <div className="bg-white px-3.5 py-2.5">
            <dt className="text-[12px] text-muted">เวลาที่จอง</dt>
            <dd className="num mt-0.5 font-medium">{fmtDateShort(b.start)} · {bookedTime(b)}</dd>
            {extended && <dd className="text-[12px] text-muted">รวมเวลาที่ขยายแล้ว</dd>}
            {b.waitShift && <dd className="text-[12px] text-muted">เลื่อนเวลาคืน {fmtOverdue(b.waitShift.minutes * 60_000)} ชดเชยรอรถจากคิวก่อน (เดิมคืน {fmtTime(b.waitShift.fromEnd)} น.)</dd>}
          </div>
          <div className="bg-white px-3.5 py-2.5">
            <dt className="text-[12px] text-muted">เวลาใช้จริง</dt>
            <dd className={cn('num mt-0.5 font-medium', !b.actualStart && 'text-muted')}>{actual}</dd>
            {b.actualStart && b.actualEnd && <dd className="text-[12px] text-muted">ใช้ไป {fmtDuration(new Date(b.actualEnd).getTime() - new Date(b.actualStart).getTime())}</dd>}
          </div>
        </dl>
        {/* คืนเกินกำหนด / ยังไม่คืนรถทั้งที่เลยเวลา */}
        {late >= 60_000 && (
          <div className="flex w-full items-start gap-3 rounded-xl bg-red-50 px-3.5 py-3 text-red-800">
            <AlarmClock className="mt-0.5 size-5 shrink-0 text-red-600" strokeWidth={1.9} />
            <div className="min-w-0 text-sm">
              <p className="font-semibold">{inUse ? `เกินกำหนดคืน ${fmtOverdue(late)} · ยังไม่คืนรถ` : `คืนเกินกำหนด ${fmtOverdue(late)}`}</p>
              <p className="num mt-0.5 text-red-800/80">
                กำหนดคืน {fmtTime(b.end)} น.{b.actualEnd && <> · คืนจริง {toDateKey(b.actualEnd) === toDateKey(b.end) ? '' : `${fmtDateShort(b.actualEnd)} `}{fmtTime(b.actualEnd)} น.</>}
              </p>
            </div>
          </div>
        )}
      </div>
      <TripDetails booking={b} />
    </div>
  )
}
