import { ChevronRight, FileWarning, Link2, Pencil, Search, Plus, UserRoundX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AttachmentInput, AttachmentThumb, AttachmentViewer } from '../../components/Attachments'
import { TripInfo } from '../../components/TicketPanel'
import { errorMessage, useToast } from '../../components/Toast'
import { Badge, Button, ErrorText, Field, Input, Loading, Modal, Plate, Select, Stat, Textarea } from '../../components/ui'
import { fmtDateShort, fmtDateTime, fmtRange, fmtTime, fromLocalInput, toDateKey, toLocalInput } from '../../lib/date'
import { downloadCSV } from '../../lib/download'
import { cn, fmtBaht } from '../../lib/format'
import { useQuery } from '../../lib/useQuery'
import { bookingService } from '../../services/bookingService'
import { carService } from '../../services/carService'
import { COMMON_VIOLATIONS, needsAck, TICKET_STATUS_LABEL, ticketService, type TicketInput, type TicketMatch } from '../../services/ticketService'
import { userService } from '../../services/userService'
import type { Booking, Car, Ticket, User } from '../../types'
import { useBranchScope } from './branchScope'
import { DeleteButton, ExportButton, ExportPreviewModal, MobileActions, MobileCard, Table, Td } from './shared'
import { LoadFailed } from '../../components/LoadErrorBar'

const OTHER = 'อื่น ๆ'

/** ผู้บันทึกใบสั่ง รูปแบบเดียวกันทุกที่: "พนักงาน · ชื่อ" / "แอดมิน · ชื่อ" (ใบสั่งเก่าก่อนเก็บชื่อแอดมิน = "แอดมิน") */
function ticketRecorder(t: Ticket, users: User[]): string {
  const id = t.reportedById ?? t.createdById
  const name = id ? users.find((u) => u.id === id)?.name : undefined
  const role = t.reportedById ? 'พนักงาน' : 'แอดมิน'
  return name ? `${role} · ${name}` : role
}

const STATUS_TONE: Record<Ticket['status'], 'neutral' | 'amber' | 'green'> = { pending: 'neutral', notified: 'amber', paid: 'green' }

/** การรับทราบของผู้ขับ (แสดงใต้สถานะ) */
function ackText(t: Ticket): { text: string; tone: string } | null {
  if (!t.matchedDriverId || t.status === 'paid') return null
  if (t.disputedAt) return { text: 'ผู้ขับโต้แย้ง', tone: 'font-medium text-red-600' }
  if (needsAck(t)) return { text: 'รอผู้ขับรับทราบ', tone: 'text-amber-700' }
  if (t.acknowledgedAt) return { text: 'ผู้ขับรับทราบแล้ว', tone: 'text-muted' }
  return null
}
function AckNote({ ticket, className }: { ticket: Ticket; className?: string }) {
  const a = ackText(ticket)
  return a ? <span className={cn('text-xs', a.tone, className)}>{a.text}</span> : null
}

export function TicketsTab() {
  const { scopeCars, scopeByCar } = useBranchScope()
  const [editing, setEditing] = useState<Ticket | 'new' | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportFilename, setExportFilename] = useState('')
  // ตัวกรอง: ค้นหา + สถานะ (ไม่พบผู้ขับ = ยังจับคู่ไม่ได้)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Ticket['status'] | 'unmatched' | 'disputed' | 'all'>('all')
  const { data, loading, error: loadError } = useQuery(async () => {
    // โหลดเฉพาะรายการที่ใบสั่งจับคู่ไว้ — ไม่โหลดประวัติการจองทั้งหมด
    const [tickets, cars, users] = await Promise.all([ticketService.list(), carService.listAll(), userService.list()])
    const ids = [...new Set(tickets.map((t) => t.matchedBookingId).filter((id): id is string => !!id))]
    const bookings = ids.length ? await bookingService.list({ id: ids }) : []
    return { tickets, cars, users, bookings }
  })

  if (!data) return loadError && !loading ? <LoadFailed message={loadError} /> : <Loading />
  const { users } = data
  const cars = scopeCars(data.cars)
  const tickets = scopeByCar(data.tickets, cars)
  const bookings = scopeByCar(data.bookings, cars)
  const carOf = (id: string) => cars.find((c) => c.id === id)
  const userOf = (id?: string | null) => users.find((u) => u.id === id)
  const tripOf = (id?: string | null) => bookings.find((b) => b.id === id)
  const recorderOf = (t: Ticket) => ticketRecorder(t, users)
  const inFilter = (t: Ticket, f: typeof filter) => (f === 'all' ? true : f === 'unmatched' ? !t.matchedDriverId : f === 'disputed' ? !!t.disputedAt : t.status === f)
  const needle = q.trim().toLowerCase()
  const shown = tickets.filter((t) => inFilter(t, filter) && (!needle || [carOf(t.carId)?.plate, t.violation, t.location, userOf(t.matchedDriverId)?.name, recorderOf(t), t.note].some((v) => v?.toLowerCase().includes(needle))))
  const FILTERS: Array<{ value: typeof filter; label: string }> = [
    { value: 'all', label: 'ทั้งหมด' },
    { value: 'pending', label: TICKET_STATUS_LABEL.pending },
    { value: 'notified', label: TICKET_STATUS_LABEL.notified },
    { value: 'paid', label: TICKET_STATUS_LABEL.paid },
    { value: 'unmatched', label: 'ไม่พบผู้ขับ' },
    { value: 'disputed', label: 'ผู้ขับโต้แย้ง' },
  ]

  const exportHeaders = ['เลขที่', 'วันเวลาเกิดเหตุ', 'ทะเบียนรถ', 'ข้อหา', 'สถานที่', 'จำนวนเงิน (บาท)', 'ผู้ขับขี่', 'อีเมลผู้ขับ', 'แผนก', 'รายการ (เวลาใช้จริง)', 'สถานะ', 'การรับทราบของผู้ขับ', 'ไฟล์แนบ', 'บันทึกโดย']
  const exportRows = shown.map((t) => {
    const driver = userOf(t.matchedDriverId)
    const trip = tripOf(t.matchedBookingId)
    return [
      t.id.toUpperCase(),
      fmtDateTime(t.occurredAt),
      carOf(t.carId)?.plate ?? '',
      t.violation,
      t.location,
      t.amount,
      driver?.name ?? 'ไม่พบผู้ขับ',
      driver?.email ?? '',
      driver?.department ?? '',
      trip?.actualStart ? fmtRange(trip.actualStart, trip.actualEnd ?? new Date()) : '',
      TICKET_STATUS_LABEL[t.status],
      t.disputedAt ? `โต้แย้ง: ${t.disputeReason ?? ''}` : ackText(t)?.text ?? '',
      t.attachment?.name ?? '',
      recorderOf(t),
    ]
  })

  const exportExcel = () => {
    setExportFilename(`fleetgo-tickets-${new Date().toISOString().slice(0, 10)}.csv`)
    setExportOpen(true)
  }
  const confirmExport = () => downloadCSV(exportFilename, exportHeaders, exportRows)

  const total = tickets.reduce((s, t) => s + t.amount, 0)
  const unmatched = tickets.filter((t) => !t.matchedDriverId).length

  return (
    <div>
      <div className="mb-6 grid grid-cols-2 md:mb-8 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
        <Stat label="ใบสั่งทั้งหมด" value={tickets.length} />
        <Stat label="รอแจ้งผู้ขับ" value={tickets.filter((t) => t.status === 'pending').length} tone="amber" />
        <Stat label="ไม่พบผู้ขับ" value={unmatched} tone={unmatched ? 'red' : undefined} />
        <Stat label="ยอดรวม" value={fmtBaht(total)} />
      </div>

      {/* ค้นหา + ส่งออก + เพิ่ม ในแถวเดียว (มือถือปุ่มเหลือไอคอน) */}
      <div className="mb-3 flex items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาทะเบียน ข้อหา ผู้ขับ" aria-label="ค้นหาใบสั่ง" className="pl-9 max-[359px]:pr-2" />
        </div>
        <div className="ml-auto flex shrink-0 gap-2">
          <ExportButton onClick={exportExcel} disabled={!shown.length} />
          <Button icon={Plus} onClick={() => setEditing('new')} aria-label="เพิ่มใบสั่ง" className="max-md:w-11 max-md:gap-0 max-md:px-0">
            <span className="max-md:sr-only">เพิ่มใบสั่ง</span>
          </Button>
        </div>
      </div>
      {/* กรองตามสถานะ — ขึ้นบรรทัดใหม่เมื่อจอแคบ (เห็นครบทุกปุ่ม) */}
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="กรองตามสถานะ">
        {FILTERS.map((o) => {
          const n = tickets.filter((t) => inFilter(t, o.value)).length
          const active = filter === o.value
          return (
            <button key={o.value} type="button" role="tab" aria-selected={active} onClick={() => setFilter(o.value)} className={cn('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium transition-colors', active ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink/80 md:hover:border-ink/30')}>
              {o.label}
              <span className={cn('num text-[12px]', active ? 'text-white/80' : (o.value === 'unmatched' || o.value === 'disputed') && n ? 'text-red-600' : 'text-muted')}>{n}</span>
            </button>
          )
        })}
      </div>

      <Table
        head={['วันเวลาที่ทำผิด', 'ใบสั่ง', 'รถ / ผู้ขับ', 'ค่าปรับ', 'สถานะ', '']}
        empty={!shown.length}
        mobile={shown.map((t) => {
          const car = carOf(t.carId)
          const driver = userOf(t.matchedDriverId)
          const trip = tripOf(t.matchedBookingId)
          return (
            <MobileCard key={t.id}>
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 leading-snug font-semibold">{t.violation}</p>
                <p className="num shrink-0 font-semibold">{fmtBaht(t.amount)}</p>
              </div>
              <p className="truncate text-[13px] text-muted">{t.location}</p>
              <p className="mt-0.5 text-[12px] text-muted">บันทึกโดย <span className="font-medium text-ink/75">{recorderOf(t)}</span> · <span className="num">{fmtDateTime(t.createdAt)}</span></p>
              {t.note && <p className="mt-0.5 text-[12px] break-words text-muted">หมายเหตุ: {t.note}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
                {car && <Plate plate={car.plate} size="sm" />}
                <span className="num">ทำผิด {fmtDateTime(t.occurredAt)}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px]">
                <Badge tone={STATUS_TONE[t.status]}>{TICKET_STATUS_LABEL[t.status]}</Badge>
                <AckNote ticket={t} />
                {driver ? <span>ผู้ขับ <span className="font-medium">{driver.name}</span></span> : <span className="font-medium text-red-600">ไม่พบผู้ขับ</span>}
              </div>
              {trip?.actualStart && <p className="mt-1 text-[12.5px] text-muted">ใช้รถ <span className="num">{fmtRange(trip.actualStart, trip.actualEnd ?? new Date())}</span> · {trip.purpose}</p>}
              <MobileActions>
                {t.attachment ? (
                  <AttachmentViewer attachment={t.attachment} className="gap-2 text-[13px] font-medium text-brand">
                    <AttachmentThumb attachment={t.attachment} className="size-8" /> ดูใบสั่ง
                  </AttachmentViewer>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-1"><Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing(t)}>แก้ไข</Button><DeleteButton itemLabel={`${t.violation} · ${fmtBaht(t.amount)}`} title="ลบใบสั่งนี้?" successMessage="ลบใบสั่งแล้ว" onConfirm={() => ticketService.remove(t.id)} /></div>
              </MobileActions>
            </MobileCard>
          )
        })}
      >
        {shown.map((t) => {
          const car = carOf(t.carId)
          const driver = userOf(t.matchedDriverId)
          const trip = tripOf(t.matchedBookingId)
          return (
            <tr key={t.id}>
              <Td className="whitespace-nowrap">
                {fmtDateTime(t.occurredAt)}
                <p className="num mt-0.5 text-xs text-muted">บันทึก {fmtDateTime(t.createdAt)}</p>
              </Td>
              <Td>
                <div className="flex min-w-[220px] items-start gap-3">
                  {t.attachment ? (
                    <AttachmentViewer attachment={t.attachment} title={`ใบสั่ง · ${t.violation}`}>
                      <AttachmentThumb attachment={t.attachment} className="size-10 border border-line" />
                    </AttachmentViewer>
                  ) : (
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-paper text-muted" title="ไม่มีรูปใบสั่ง"><FileWarning className="size-4" strokeWidth={1.75} /></span>
                  )}
                  <div className="min-w-0">
                    <p className="font-medium">{t.violation}</p>
                    {t.location && <p className="text-xs text-muted">{t.location}</p>}
                    <p className="mt-0.5 text-xs text-muted" title={t.note || undefined}>บันทึกโดย <span className="font-medium text-ink/75">{recorderOf(t)}</span></p>
                  </div>
                </div>
              </Td>
              <Td>
                {car && <div><Plate plate={car.plate} size="sm" /></div>}
                {driver ? (
                  <>
                    <p className="mt-1.5 flex items-center gap-1.5 whitespace-nowrap"><Link2 className="size-3.5 text-accent" />{driver.name}</p>
                    {trip?.actualStart && <p className="num text-xs whitespace-nowrap text-muted" title={trip.purpose}>ใช้รถ {fmtTime(trip.actualStart)}–{trip.actualEnd ? fmtTime(trip.actualEnd) : 'ยังไม่คืน'}</p>}
                  </>
                ) : (
                  <p className="mt-1.5 flex items-center gap-1.5 whitespace-nowrap text-red-600"><UserRoundX className="size-3.5" />ไม่พบผู้ขับ</p>
                )}
              </Td>
              <Td className="num font-medium whitespace-nowrap">{fmtBaht(t.amount)}</Td>
              <Td>
                <Badge tone={STATUS_TONE[t.status]}>{TICKET_STATUS_LABEL[t.status]}</Badge>
                <AckNote ticket={t} className="mt-1 block whitespace-nowrap" />
              </Td>
              <Td>
                <div className="flex items-center gap-1"><Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing(t)}>แก้ไข</Button><DeleteButton itemLabel={`${t.violation} · ${fmtBaht(t.amount)}`} title="ลบใบสั่งนี้?" successMessage="ลบใบสั่งแล้ว" onConfirm={() => ticketService.remove(t.id)} /></div>
              </Td>
            </tr>
          )
        })}
      </Table>

      <ExportPreviewModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        filename={exportFilename}
        headers={exportHeaders}
        rows={exportRows}
        onConfirm={confirmExport}
      />
      {editing && <TicketFormModal key={editing === 'new' ? 'new' : editing.id} ticket={editing === 'new' ? null : editing} cars={cars.filter((c) => !c.removedAt || c.id === (editing === 'new' ? null : editing.carId))} users={users} bookings={bookings} onClose={() => setEditing(null)} />}
    </div>
  )
}

function TicketFormModal({ ticket, cars, users, bookings, onClose }: { ticket: Ticket | null; cars: Car[]; users: User[]; bookings: Booking[]; onClose: () => void }) {
  const toast = useToast()
  const [form, setForm] = useState<TicketInput>(() =>
    ticket
      ? { carId: ticket.carId, occurredAt: ticket.occurredAt, location: ticket.location, violation: ticket.violation, amount: ticket.amount, status: ticket.status, attachment: ticket.attachment ?? null, note: ticket.note ?? '' }
      : { carId: '', occurredAt: new Date().toISOString(), location: '', violation: '', amount: 0, status: 'pending', attachment: null, note: '' },
  )
  const [match, setMatch] = useState<TicketMatch | null>(null)
  // ข้อหา: เลือกจากที่พบบ่อย หรือ อื่น ๆ (พิมพ์เอง) · ใบสั่งเดิมที่ข้อหาไม่อยู่ในรายการ = อื่น ๆ
  const [choice, setChoice] = useState<string | null>(() => (!ticket ? null : COMMON_VIOLATIONS.includes(ticket.violation) ? ticket.violation : OTHER))
  const [amountText, setAmountText] = useState(() => (ticket ? String(ticket.amount) : ''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof TicketInput>(k: K, v: TicketInput[K]) => setForm((f) => ({ ...f, [k]: v }))
  const pickViolation = (v: string) => {
    setChoice(v)
    set('violation', v === OTHER ? (COMMON_VIOLATIONS.includes(form.violation) ? '' : form.violation) : v)
  }
  const amount = Number(amountText.replace(/,/g, ''))

  // แสดงผลการจับคู่ผู้ขับแบบสด จาก actual_start – actual_end
  useEffect(() => {
    let alive = true
    void ticketService.matchDriver(form.carId, form.occurredAt).then((m) => alive && setMatch(m))
    return () => {
      alive = false
    }
  }, [form.carId, form.occurredAt])

  const matchedDriver = users.find((u) => u.id === match?.driverId)
  const matchedTrip = match?.booking ?? bookings.find((b) => b.id === match?.bookingId)
  // ระบุผู้ขับ: เลือกจากรายการใช้รถของทะเบียนนั้น (ใบสั่งใหม่) หรือกรอกวันเวลาให้ระบบจับคู่ (ค่าเริ่มต้นตอนแก้ไข)
  const [mode, setMode] = useState<'trip' | 'time'>(ticket ? 'time' : 'trip')
  const [tripId, setTripId] = useState<string | null>(null)
  const [day, setDay] = useState('')
  const { data: carTrips } = useQuery(async () => {
    if (!form.carId) return []
    const list = await bookingService.list({ carId: form.carId, startAfter: new Date(Date.now() - 90 * 86_400_000).toISOString() })
    return list.filter((b) => b.carId === form.carId && b.actualStart).sort((a, b) => b.actualStart!.localeCompare(a.actualStart!))
  }, [form.carId])
  const shownTrips = (carTrips ?? []).filter((b) => !day || (toDateKey(b.actualStart!) <= day && toDateKey(b.actualEnd ?? new Date()) >= day))
  const pickedTrip = mode === 'trip' ? carTrips?.find((b) => b.id === tripId) : undefined
  const formCar = cars.find((c) => c.id === form.carId)
  const tAt = new Date(form.occurredAt).getTime()
  const outside = !!pickedTrip && (tAt < new Date(pickedTrip.actualStart!).getTime() || tAt > (pickedTrip.actualEnd ? new Date(pickedTrip.actualEnd).getTime() : Date.now()))
  const pickCar = (id: string) => {
    set('carId', id)
    setTripId(null)
    setDay('')
  }
  const pickTrip = (b: Booking) => {
    setTripId(b.id)
    set('occurredAt', b.actualStart!)
  }
  // รูปใบสั่งบังคับ — ใบสั่งเก่าที่ไม่มีรูปยังแก้ไขได้ (แต่ลบรูปที่มีอยู่ออกไม่ได้)
  const needPhoto = !ticket || !!ticket.attachment
  const ready = !!form.carId && !!form.violation.trim() && amount > 0 && (!needPhoto || !!form.attachment) && (mode === 'time' || (!!pickedTrip && !outside))

  const [resolving, setResolving] = useState(false)
  const resolve = async () => {
    if (!ticket) return
    setResolving(true)
    setError(null)
    try {
      await ticketService.resolveDispute(ticket.id)
      toast('ยืนยันผู้ขับเดิมแล้ว · แจ้งผู้ขับให้รับทราบอีกครั้ง')
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setResolving(false)
    }
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const input = { ...form, amount, violation: form.violation.trim(), location: form.location.trim(), note: form.note?.trim() || undefined }
      if (ticket) await ticketService.update(ticket.id, input, ticket)
      else await ticketService.create(input)
      toast(ticket ? 'บันทึกใบสั่งแล้ว' : 'เพิ่มใบสั่งแล้ว')
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={ticket ? 'แก้ไขใบสั่ง' : 'เพิ่มใบสั่ง'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button onClick={() => void save()} loading={busy} disabled={!ready}>บันทึก</Button>
        </>
      }
    >
      <div className="space-y-4">
        {ticket && (
          <div className="rounded-xl bg-paper px-4 py-3 text-[13px]">
            <p><span className="text-muted">บันทึกโดย</span> <span className="font-medium">{ticketRecorder(ticket, users)}</span></p>
            <p className="num mt-0.5 text-xs text-muted">เมื่อ {fmtDateTime(ticket.createdAt)} น.</p>
            {ticket.acknowledgedAt && !ticket.disputedAt && <p className="num mt-0.5 text-xs text-muted">ผู้ขับรับทราบเมื่อ {fmtDateTime(ticket.acknowledgedAt)} น.</p>}
            {!ticket.disputedAt && needsAck(ticket) && <p className="mt-0.5 text-xs text-amber-700">รอผู้ขับรับทราบ</p>}
          </div>
        )}
        {ticket?.disputedAt && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <p className="font-medium">ผู้ขับแจ้งว่าไม่ใช่ผู้ขับในเวลานั้น</p>
            <p className="mt-0.5 break-words">เหตุผล: {ticket.disputeReason}</p>
            <p className="num mt-0.5 text-xs text-red-800/70">แจ้งเมื่อ {fmtDateTime(ticket.disputedAt)} น.</p>
            <p className="mt-2 text-xs text-red-800/80">ถ้าผู้ขับไม่ถูกต้อง แก้ทะเบียนหรือเวลาให้ตรงใบสั่ง ระบบจะจับคู่ผู้ขับใหม่และแจ้งให้รับทราบ · ถ้าตรวจแล้วถูกต้อง กดยืนยันผู้ขับเดิม</p>
            <Button size="sm" variant="secondary" className="mt-2" loading={resolving} onClick={() => void resolve()}>ยืนยันผู้ขับเดิม</Button>
          </div>
        )}

        <Field label={<>ทะเบียนรถในใบสั่ง <Req /></>}>
          <Select value={form.carId} onChange={(e) => pickCar(e.target.value)}>
            {!form.carId && <option value="" disabled>เลือกทะเบียนรถ</option>}
            {cars.map((c) => <option key={c.id} value={c.id}>{c.plate} · {c.brand} {c.model}</option>)}
          </Select>
        </Field>

        {!form.carId ? (
          <p className="rounded-xl bg-paper px-4 py-3 text-sm text-muted">เลือกทะเบียนรถตามใบสั่ง แล้วเลือกรายการใช้รถ หรือกรอกวันเวลาให้ระบบหาผู้ขับให้</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-paper p-1" role="tablist" aria-label="วิธีระบุผู้ขับ">
              {(['trip', 'time'] as const).map((m) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={cn('h-10 rounded-lg text-[13.5px] font-medium transition-colors', mode === m ? 'bg-white text-brand shadow-sm' : 'text-muted md:hover:text-ink')}>
                  {m === 'trip' ? 'เลือกจากรายการใช้รถ' : 'กรอกวันเวลาเอง'}
                </button>
              ))}
            </div>

            {mode === 'trip' ? (
              pickedTrip ? (
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-3">
                    <p className="inline-flex items-center gap-1.5 text-sm font-medium text-accent"><Link2 className="size-3.5" />รายการที่เลือก</p>
                    <button type="button" onClick={() => setTripId(null)} className="text-[13px] font-medium text-brand">เปลี่ยนรายการ</button>
                  </div>
                  <TripInfo trip={pickedTrip} car={formCar} />
                  <Field label={<>เวลาในใบสั่ง <Req /></>} hint={`ต้องอยู่ในช่วงที่ใช้รถ ${fmtDateShort(pickedTrip.actualStart!)} ${fmtTime(pickedTrip.actualStart!)}–${pickedTrip.actualEnd ? fmtTime(pickedTrip.actualEnd) : 'ตอนนี้'} น.`} className="mt-3">
                    <Input type="datetime-local" value={toLocalInput(form.occurredAt)} min={toLocalInput(pickedTrip.actualStart!)} max={toLocalInput(pickedTrip.actualEnd ?? new Date())} onChange={(e) => e.target.value && set('occurredAt', fromLocalInput(e.target.value))} />
                  </Field>
                  {outside ? <ErrorText>เวลาที่กรอกอยู่นอกช่วงที่ใช้รถของรายการนี้</ErrorText> : !ticket && <p className="mt-1.5 text-xs text-muted">บันทึกแล้วระบบจะแจ้ง {users.find((u) => u.id === pickedTrip.driverId)?.name ?? 'ผู้ขับ'} ในแอปทันที</p>}
                </div>
              ) : (
                <div>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 text-[13px] font-medium text-ink/80">รายการใช้รถของ {formCar?.plate} <span className="font-normal text-muted">· 90 วันล่าสุด</span></p>
                    <label className="flex w-full items-center gap-2 text-[13px] text-muted">
                      <span className="shrink-0">ค้นหาตามวันที่</span>
                      <Input type="date" value={day} min={toDateKey(new Date(Date.now() - 90 * 86_400_000))} max={toDateKey()} onChange={(e) => setDay(e.target.value)} className="h-9 min-w-0 flex-1 px-2.5 text-[13px]" />
                      {day && <button type="button" onClick={() => setDay('')} className="text-[13px] font-medium text-brand">ล้าง</button>}
                    </label>
                  </div>
                  {!carTrips ? (
                    <p className="rounded-xl bg-paper px-4 py-3 text-sm text-muted">กำลังโหลด…</p>
                  ) : shownTrips.length ? (
                    <ul className="max-h-80 space-y-2 overflow-y-auto overscroll-contain">
                      {shownTrips.map((b) => {
                        const s = new Date(b.actualStart!)
                        return (
                          <li key={b.id}>
                            <button type="button" onClick={() => pickTrip(b)} className="flex w-full items-center gap-3 rounded-xl border border-line bg-white p-3 text-left transition-colors active:bg-paper md:hover:border-brand/40">
                              <span className="w-12 shrink-0 rounded-lg bg-paper py-1.5 text-center leading-tight">
                                <span className="block text-[11px] text-muted">{s.toLocaleDateString('th-TH', { month: 'short' })}</span>
                                <span className="num block text-lg font-semibold">{s.getDate()}</span>
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-x-2">
                                  <span className="num text-[14px] font-semibold">{fmtTime(s)}–{b.actualEnd ? fmtTime(b.actualEnd) : '…'}</span>
                                  {!b.actualEnd && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">กำลังใช้รถ</span>}
                                  {b.actualEnd && toDateKey(b.actualEnd) !== toDateKey(s) && <span className="text-[11.5px] text-muted">ถึง {fmtDateShort(b.actualEnd)}</span>}
                                </span>
                                <span className="block truncate text-[13px] font-medium">{users.find((u) => u.id === b.driverId)?.name ?? '—'}</span>
                                <span className="block truncate text-[12px] text-muted">{b.purpose}{b.destination?.label && <> · {b.destination.label.split(',')[0]}</>}</span>
                              </span>
                              <ChevronRight className="size-4 shrink-0 text-muted" />
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <div className="rounded-xl bg-paper px-4 py-3 text-sm text-muted">
                      {day ? 'ไม่มีรายการใช้รถคันนี้ในวันที่เลือก' : 'ไม่มีรายการใช้รถคันนี้ใน 90 วันล่าสุด'}
                      <button type="button" onClick={() => setMode('time')} className="ml-1 font-medium text-brand">กรอกวันเวลาเอง</button>
                    </div>
                  )}
                </div>
              )
            ) : (
              <>
                <Field label={<>วันเวลาที่กระทำผิด <Req /></>}>
                  <Input type="datetime-local" value={toLocalInput(form.occurredAt)} max={toLocalInput(new Date())} onChange={(e) => e.target.value && set('occurredAt', fromLocalInput(e.target.value))} />
                </Field>
                {matchedDriver && matchedTrip ? (
                  <div>
                    <p className="mb-1.5 inline-flex items-center gap-1.5 text-sm font-medium text-accent"><Link2 className="size-3.5" />จับคู่รายการใช้รถอัตโนมัติ</p>
                    <TripInfo trip={matchedTrip} car={formCar} />
                    {!ticket && <p className="mt-1.5 text-xs text-muted">บันทึกแล้วระบบจะแจ้ง {matchedDriver.name} ในแอปทันที</p>}
                  </div>
                ) : (
                  <div className={`rounded-xl border p-3 text-sm ${matchedDriver ? 'border-accent/20 bg-accent-soft' : 'border-red-200 bg-red-50'}`}>
                    {matchedDriver ? (
                      <p className="font-medium">จับคู่ผู้ขับอัตโนมัติ: {matchedDriver.name}</p>
                    ) : (
                      <>
                        <p className="font-medium text-red-700">ไม่พบรายการที่ใช้รถคันนี้ในเวลาดังกล่าว</p>
                        <p className="mt-0.5 text-xs text-red-700/80">ตรวจทะเบียนและเวลาตามใบสั่งอีกครั้ง · ถ้าบันทึกไว้ก่อน ใบสั่งจะขึ้นว่า "ไม่พบผู้ขับ" และจะไม่มีการแจ้งใคร</p>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        <div>
          <p className="mb-2 text-[13px] font-medium text-ink/80">ข้อหา <Req /></p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ข้อหา">
            {[...COMMON_VIOLATIONS, OTHER].map((v) => (
              <button key={v} type="button" role="radio" aria-checked={choice === v} onClick={() => pickViolation(v)} className={cn('min-h-10 rounded-full border px-3.5 text-[13.5px] transition-colors', choice === v ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink active:bg-paper md:hover:border-ink/30')}>
                {v}
              </button>
            ))}
          </div>
          {choice === OTHER && <Input autoFocus={!ticket} value={form.violation} onChange={(e) => set('violation', e.target.value)} maxLength={120} placeholder="ระบุข้อหาตามใบสั่ง" className="mt-3" />}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={<>ค่าปรับ (บาท) <Req /></>}>
            <div className="relative">
              <Input type="number" inputMode="decimal" min={0} step="1" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="0" className="num pl-8 font-semibold" />
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted">฿</span>
            </div>
          </Field>
          <Field label="สถานะ">
            <Select value={form.status} onChange={(e) => set('status', e.target.value as Ticket['status'])}>
              {(Object.keys(TICKET_STATUS_LABEL) as Ticket['status'][]).map((s) => <option key={s} value={s}>{TICKET_STATUS_LABEL[s]}</option>)}
            </Select>
          </Field>
        </div>

        <Field label="สถานที่" optional>
          <Input value={form.location} onChange={(e) => set('location', e.target.value)} maxLength={120} placeholder="เช่น ถ.บางนา-ตราด กม.3 ขาออก" />
        </Field>

        <AttachmentInput required={needPhoto} label="รูป/PDF ใบสั่ง" hint="แนบไว้ให้ผู้ขับดูรายละเอียดและเลขที่ใบสั่ง" value={form.attachment} onChange={(v) => set('attachment', v)} />

        <Field label="หมายเหตุ" optional>
          <Textarea rows={2} value={form.note ?? ''} onChange={(e) => set('note', e.target.value)} maxLength={300} placeholder="เช่น ใบสั่งมาทางไปรษณีย์, กล้องตรวจจับความเร็ว" />
        </Field>
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  )
}

const Req = () => <span className="font-normal text-red-600">*</span>
