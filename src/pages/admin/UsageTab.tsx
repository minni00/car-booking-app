import { ArrowLeftRight, ImageIcon, MapPin } from 'lucide-react'
import { useState } from 'react'
import { BOOKING_STATUS_LABEL, BookingStatusBadge } from '../../components/StatusBadge'
import { TripDetails } from '../../components/TripDetails'
import { Button, Field, Input, Loading, Modal, Plate, Segmented, Select, Stat } from '../../components/ui'
import { ticketService } from '../../services/ticketService'
import { DeptReport } from './DeptReport'
import { addDays, fmtDateTime, fmtDuration, parseDateKey, toDateKey } from '../../lib/date'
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
import { ChangeCarModal } from './ChangeCarModal'
import { overdueMs } from '../../services/overdueRules'
import { ExportButton, ExportPreviewModal, MobileCard, Table, Td } from './shared'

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
  // เปลี่ยนรถได้เฉพาะการจองที่ยังไม่เริ่มใช้รถ (เลขไมล์/รูปของรายการที่เริ่มแล้วผูกกับรถคันเดิม)
  const [changing, setChanging] = useState<Booking | null>(null)
  /** รายการใช้รถ / สรุปตามแผนก (ฝ่ายบัญชี) */
  const [view, setView] = useState<'list' | 'dept'>('list')

  // ดึงเฉพาะช่วงวันที่ที่เลือกจากฐานข้อมูล — ไม่โหลดประวัติทั้งหมด (ข้อมูลไม่โตตามอายุระบบ ไม่กินโควตาฐานข้อมูลตอนเปิดรายงาน)
  const { data, loading } = useQuery(async () => {
    const range = { startAfter: parseDateKey(from).toISOString(), startBefore: new Date(parseDateKey(to).getTime() + 86_400_000).toISOString() }
    const [bookings, cars, users, tickets] = await Promise.all([bookingService.list(range), carService.listAll(), userService.list(), ticketService.list()])
    return { bookings, cars, users, tickets }
  }, [from, to])

  if (loading || !data) return <Loading />
  const { users } = data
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

  const usedTime = (b: Booking) => (b.actualStart ? `${fmtDateTime(b.actualStart)}${b.actualEnd ? ` – ${fmtDateTime(b.actualEnd)}` : ' (กำลังใช้)'}` : `จอง ${fmtDateTime(b.start)}`)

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
        head={['เวลาใช้รถ', 'รถ', 'ผู้ขับ / วัตถุประสงค์', 'ไมล์ / ระยะทาง', 'ค่าใช้จ่าย', 'สถานะ', '']}
        empty={!rows.length}
        mobile={rows.map((b) => {
          const car = carOf(b.carId)
          const driver = userOf(b.driverId)
          const km = distanceOf(b)
          return (
            <MobileCard key={b.id} className="p-0">
              {/* แตะทั้งการ์ด = ดูรายละเอียดและรูป */}
              <button type="button" onClick={() => setDetail(b)} className="block w-full px-4 py-3.5 text-left active:bg-paper/70">
                <div className="flex items-start justify-between gap-3">
                  <p className="line-clamp-2 min-w-0 leading-snug font-semibold break-words">{driver?.name ?? '—'}</p>
                  <BookingStatusBadge status={b.status} />
                </div>
                <p className="line-clamp-2 text-[13px] break-words text-muted">{b.purpose}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
                  {car && <Plate plate={car.plate} size="sm" />}
                  <span className="num">{usedTime(b)}</span>
                </div>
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
                <div className="border-t border-line px-4 py-2">
                  <Button size="sm" variant="ghost" icon={ArrowLeftRight} onClick={() => setChanging(b)} className="-ml-2 text-brand">
                    เปลี่ยนรถ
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
          return (
            <tr key={b.id}>
              <Td className="text-[13px]">{usedTime(b)}</Td>
              <Td>{car && <Plate plate={car.plate} size="sm" />}</Td>
              <Td className="min-w-[200px]">
                <p className="font-medium">{driver?.name ?? '—'}</p>
                <p className="line-clamp-2 text-xs text-muted">{b.purpose}</p>
                <div className="mt-1"><TripCounts b={b} /></div>
                {hasIssue(b) && (
                  <div className="mt-1 text-xs">
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5"><IssueTags b={b} /></div>
                    {issueNotes(b) && <p className={cn('mt-0.5 line-clamp-2', accidentsOf(b).length ? 'text-red-800' : 'text-amber-800')} title={issueNotes(b)}>{issueNotes(b)}</p>}
                  </div>
                )}
              </Td>
              <Td className="num whitespace-nowrap">
                {b.startMileage != null ? `${b.startMileage.toLocaleString('th-TH')} → ${b.endMileage?.toLocaleString('th-TH') ?? '…'}` : '—'}
                {km != null && <span className="block text-xs text-muted">{fmtKm(km)}</span>}
              </Td>
              <Td className="whitespace-nowrap">
                {fuelLogs(b).length ? <>น้ำมัน <span className="num">{fmtBaht(fuelTotal(b))}</span></> : b.fuelMethod === 'none' ? 'ไม่ได้เติม' : '—'}
                {expenseTotal(b) > 0 && <span className="num block text-xs text-muted">ทางด่วน/ที่จอด {fmtBaht(expenseTotal(b))}</span>}
              </Td>
              <Td className="whitespace-nowrap"><BookingStatusBadge status={b.status} /></Td>
              <Td className="w-px pl-2 text-right whitespace-nowrap">
                <div className="flex items-center justify-end gap-1.5">
                  {b.status === 'upcoming' && (
                    <Button size="sm" variant="secondary" icon={ArrowLeftRight} onClick={() => setChanging(b)}>
                      เปลี่ยนรถ
                    </Button>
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
        {detail && <UsageDetail booking={detail} car={carOf(detail.carId)} driver={userOf(detail.driverId)} usedTime={usedTime(detail)} />}
      </Modal>
      {changing && <ChangeCarModal booking={changing} cars={cars} onClose={() => setChanging(null)} />}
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
function UsageDetail({ booking: b, car, driver, usedTime }: { booking: Booking; car?: Car; driver?: User; usedTime: string }) {
  const km = distanceOf(b)
  const meta = [car ? `${car.brand} ${car.model}` : '', km != null ? fmtKm(km) : '', fuelLogs(b).length ? `น้ำมัน ${fuelSummary(b)}` : ''].filter(Boolean).join(' · ')
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div className="min-w-0">
          <p className="font-semibold break-words">
            {driver?.name ?? '—'} <span className="font-normal text-muted">· {b.purpose}</span>
          </p>
          <p className="mt-0.5 text-[13px] text-muted">{usedTime}</p>
          {meta && <p className="mt-0.5 text-[13px] text-muted">{meta}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {car && <Plate plate={car.plate} size="sm" />}
          <BookingStatusBadge status={b.status} />
        </div>
      </div>
      <TripDetails booking={b} />
    </div>
  )
}
