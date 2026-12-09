import { FileWarning, Plus } from 'lucide-react'
import { useState } from 'react'
import { fmtDateShort, fmtDateTime, fmtRange, fmtTime, fromLocalInput, toLocalInput } from '../lib/date'
import { cn, fmtBaht } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { COMMON_VIOLATIONS, needsAck, ticketService, ticketStatusLabel } from '../services/ticketService'
import { userService } from '../services/userService'
import { useCurrentUser } from '../context/AuthContext'
import type { Attachment, Booking, Car, Ticket } from '../types'
import { AttachmentThumb, AttachmentViewer, PhotoInput } from './Attachments'
import { errorMessage, useToast } from './Toast'
import { Button, Card, CardHeader, ErrorText, Field, Input, Modal, Select, Textarea } from './ui'

const OTHER = 'อื่น ๆ'

/** ช่วงที่บันทึกใบสั่งได้: เริ่มใช้จริง → คืนจริง (ยังไม่คืน = ตอนนี้) */
const tripWindow = (b: Booking) => ({ start: new Date(b.actualStart ?? b.start).getTime(), end: b.actualEnd ? new Date(b.actualEnd).getTime() : Date.now() })

/**
 * ใบสั่งจราจรของการจองนี้ + ปุ่มบันทึก — พนักงานบันทึกได้ทั้งระหว่างใช้รถ ตอนคืน และหลังคืนรถ
 * card = การ์ด (ระหว่างขับขี่ / หลังคืนรถ) · inline = อยู่ในขั้นตอนคืนรถ
 */
export function TicketPanel({ booking, car, variant = 'card' }: { booking: Booking; car?: Car; variant?: 'card' | 'inline' }) {
  const [adding, setAdding] = useState(false)
  const { data: tickets, reload } = useQuery(async () => (await ticketService.list({ matchedBookingId: booking.id })).filter((t) => t.matchedBookingId === booking.id), [booking.id])
  const list = tickets ?? []
  if (!booking.actualStart) return null

  const body = (
    <>
      {list.length > 0 ? (
        <TicketList tickets={list} />
      ) : variant === 'inline' ? (
        <p className="rounded-xl bg-paper px-4 py-3 text-sm text-muted">ไม่มีใบสั่ง · ถ้าได้รับใบสั่งระหว่างใช้รถ กดบันทึกด้านล่าง</p>
      ) : null}
      <button
        type="button"
        onClick={() => setAdding(true)}
        className={cn('mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-brand/30 text-sm font-medium text-brand transition-colors hover:bg-brand-soft/60', !list.length && variant === 'card' && 'mt-0')}
      >
        <Plus className="size-4" strokeWidth={2.2} /> บันทึกใบสั่ง
      </button>
      {adding && <ReportTicketModal booking={booking} car={car} onClose={() => setAdding(false)} onSaved={reload} />}
    </>
  )

  if (variant === 'inline') return <div>{body}</div>
  return (
    <Card>
      <CardHeader icon={FileWarning} title="ใบสั่งจราจร" subtitle={list.length ? `บันทึกแล้ว ${list.length} ใบ · ${fmtBaht(list.reduce((n, t) => n + t.amount, 0))}` : 'ถ้าได้รับใบสั่งระหว่างใช้รถ บันทึกไว้ให้ฝ่ายยานพาหนะทราบ'} />
      <div className="p-5 pt-3">{body}</div>
    </Card>
  )
}

/** รายการใบสั่ง (อ่านอย่างเดียว) */
function TicketList({ tickets }: { tickets: Ticket[] }) {
  const me = useCurrentUser()
  // ชื่อผู้บันทึก (พนักงาน/แอดมิน) — โหลดเฉพาะคนที่เกี่ยวข้อง
  const ids = [...new Set(tickets.flatMap((t) => [t.reportedById, t.createdById]).filter((id): id is string => !!id && id !== me.id))]
  const { data: names } = useQuery(async () => Object.fromEntries((await Promise.all(ids.map((id) => userService.get(id)))).filter((u) => !!u).map((u) => [u!.id, u!.name])), [ids.join(',')])
  // รูปแบบเดียวกับแท็บใบสั่ง: บันทึกโดย คุณ / ชื่อ (ผู้จอง) / ฝ่ายยานพาหนะ · ชื่อ
  const recorder = (t: Ticket) => (t.reportedById ? (t.reportedById === me.id ? 'คุณ' : `${names?.[t.reportedById] ?? 'ผู้จอง'} (ผู้จอง)`) : `ฝ่ายยานพาหนะ${t.createdById && names?.[t.createdById] ? ` · ${names[t.createdById]}` : ''}`)
  return (
    <ul className="divide-y divide-line">
      {tickets.map((t) => (
        <li key={t.id} className="py-3">
          <div className="flex items-center gap-3">
          {t.attachment ? (
            <AttachmentViewer attachment={t.attachment} title={`ใบสั่ง · ${t.violation}`}>
              <AttachmentThumb attachment={t.attachment} className="size-11 border border-line" />
            </AttachmentViewer>
          ) : (
            <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-paper text-muted">
              <FileWarning className="size-5" strokeWidth={1.75} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="num text-[16px] font-semibold">{fmtBaht(t.amount)}</span>
              <span className="text-[13px] font-medium break-words">{t.violation}</span>
            </p>
            <p className="mt-0.5 truncate text-[12px] text-muted">
              <span className="num">{fmtDateTime(t.occurredAt)} น.</span>
              {t.location && <> · {t.location}</>}
            </p>
            <p className="mt-0.5 text-[12px] break-words text-muted">บันทึกโดย {recorder(t)}</p>
          </div>
          <span className="shrink-0 rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium text-ink/70">{ticketStatusLabel(t)}</span>
          </div>
          <TicketAckBox ticket={t} userId={me.id} className="mt-2.5" />
        </li>
      ))}
    </ul>
  )
}

/** ข้อมูลการจองที่ได้รับใบสั่ง — ให้ผู้บันทึกตรวจว่าเลือกรายการถูก และกรอกเวลาให้อยู่ในช่วงที่ใช้รถ */
export function TripInfo({ trip, car }: { trip: Booking; car?: Car }) {
  const { data: people } = useQuery(
    async () => {
      const [driver, booker] = await Promise.all([userService.get(trip.driverId), trip.bookedById !== trip.driverId ? userService.get(trip.bookedById) : undefined])
      return { driver: driver?.name, booker: booker?.name }
    },
    [trip.driverId, trip.bookedById],
  )
  const used = trip.actualStart ? (trip.actualEnd ? fmtRange(trip.actualStart, trip.actualEnd) : `${fmtDateTime(trip.actualStart)} – ยังไม่คืนรถ`) : '—'
  const rows: Array<[string, string]> = [
    ['ผู้ขับขี่', people?.driver ?? '…'],
    ...(people?.booker ? [['ผู้จอง', people.booker] as [string, string]] : []),
    ['เวลาที่จอง', fmtRange(trip.start, trip.end)],
    ['ใช้รถจริง', used],
    ...(trip.destination ? [['ปลายทาง', trip.destination.label?.split(',')[0] || 'ปักหมุดไว้'] as [string, string]] : []),
    ['วัตถุประสงค์', trip.purpose],
  ]
  return (
    <div className="rounded-xl border border-line bg-paper/60 px-4 py-3">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="num text-[15px] font-semibold text-brand">{car?.plate ?? '—'}</span>
        {car && <span className="text-[13px] text-muted">{car.brand} {car.model}</span>}
      </p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className={cn('min-w-0 break-words', k === 'ใช้รถจริง' && 'num font-medium', k === 'เวลาที่จอง' && 'num')}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/**
 * หน้าต่างบันทึกใบสั่ง
 * - ส่ง booking = บันทึกให้การจองนี้ (หน้าระหว่างขับขี่ / คืนรถ / หลังคืน)
 * - ส่ง trips = ให้เลือกรายการใช้รถก่อน (หน้า "การจองของฉัน" → ใบสั่ง)
 */
export function ReportTicketModal({ booking, car, trips, cars, onClose, onSaved }: { booking?: Booking; car?: Car; trips?: Booking[]; cars?: Car[]; onClose: () => void; onSaved?: () => void }) {
  const toast = useToast()
  const [tripId, setTripId] = useState(booking?.id ?? trips?.[0]?.id ?? '')
  const trip = booking ?? trips?.find((b) => b.id === tripId)
  const tripCar = car ?? cars?.find((c) => c.id === trip?.carId)
  // ค่าเริ่มต้น: ตอนนี้ (ถ้ายังใช้รถอยู่) หรือเวลาคืนรถ — ผู้ใช้แก้เป็นเวลาในใบสั่ง
  const defaultAt = (b?: Booking) => (b ? toLocalInput(new Date(Math.min(Date.now(), tripWindow(b).end))) : '')
  const [at, setAt] = useState(() => defaultAt(trip))
  const [choice, setChoice] = useState<string | null>(null)
  const [other, setOther] = useState('')
  const [location, setLocation] = useState('')
  const [amount, setAmount] = useState('')
  const [photo, setPhoto] = useState<Attachment | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const violation = choice === OTHER ? other.trim() : (choice ?? '')
  const amt = Number(amount.replace(/,/g, ''))
  const ready = !!trip && !!at && !!violation && amt > 0 && !!photo

  const pickTrip = (id: string) => {
    setTripId(id)
    setAt(defaultAt(trips?.find((b) => b.id === id)))
  }

  const save = async () => {
    if (!trip) return
    setBusy(true)
    setError(null)
    try {
      await ticketService.report(trip.id, { occurredAt: fromLocalInput(at), location, violation, amount: amt, attachment: photo, note })
      toast('บันทึกใบสั่งแล้ว · แจ้งฝ่ายยานพาหนะแล้ว')
      onSaved?.()
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const win = trip ? tripWindow(trip) : null

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title="บันทึกใบสั่งจราจร"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button onClick={() => void save()} loading={busy} disabled={!ready}>บันทึก</Button>
        </>
      }
    >
      <div className="space-y-4">
        {trips && !booking ? (
          <Field label="รายการใช้รถที่ได้รับใบสั่ง">
            <Select value={tripId} onChange={(e) => pickTrip(e.target.value)}>
              {trips.map((b) => {
                const c = cars?.find((x) => x.id === b.carId)
                return <option key={b.id} value={b.id}>{fmtDateShort(b.actualStart ?? b.start)} · {c?.plate ?? ''} · {b.purpose}</option>
              })}
            </Select>
          </Field>
        ) : null}
        {trip && <TripInfo trip={trip} car={tripCar} />}

        <Field label={<>วันเวลาที่ได้รับใบสั่ง <span className="font-normal text-red-600">*</span></>} hint={win ? `ช่วงที่ใช้รถ ${fmtDateShort(win.start)} ${fmtTime(win.start)}–${trip?.actualEnd ? fmtTime(win.end) : 'ตอนนี้'} น.` : undefined}>
          <Input type="datetime-local" value={at} min={win ? toLocalInput(win.start) : undefined} max={win ? toLocalInput(win.end) : undefined} onChange={(e) => setAt(e.target.value)} />
        </Field>

        <div>
          <p className="mb-2 text-sm font-medium">ข้อหา <span className="font-normal text-red-600">*</span></p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ข้อหา">
            {[...COMMON_VIOLATIONS, OTHER].map((v) => (
              <button key={v} type="button" role="radio" aria-checked={choice === v} onClick={() => setChoice(v)} className={cn('min-h-10 rounded-full border px-3.5 text-[13.5px] transition-colors', choice === v ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink active:bg-paper md:hover:border-ink/30')}>
                {v}
              </button>
            ))}
          </div>
          {choice === OTHER && <Input autoFocus value={other} onChange={(e) => setOther(e.target.value)} maxLength={120} placeholder="ระบุข้อหาตามใบสั่ง" className="mt-3" />}
        </div>

        <Field label={<>ค่าปรับ (บาท) <span className="font-normal text-red-600">*</span></>}>
          <div className="relative">
            <Input type="number" inputMode="decimal" min={0} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" className="num h-14 pl-9 text-[22px] font-semibold" />
            <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-lg text-muted">฿</span>
          </div>
        </Field>

        <Field label="สถานที่" optional>
          <Input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="เช่น ถ.วิภาวดีรังสิต ขาเข้า หน้าเซ็นทรัลลาดพร้าว" />
        </Field>

        <PhotoInput value={photo} onChange={setPhoto} purpose="document" label="รูปใบสั่ง" icon={FileWarning} placeholder="ถ่ายรูปใบสั่งให้เห็นเลขที่และรายละเอียด" />

        <Field label="หมายเหตุ" optional>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="เช่น เจ้าหน้าที่เรียกตรวจ, ใบสั่งส่งมาทางไปรษณีย์" />
        </Field>

        <p className="text-[12.5px] leading-relaxed text-muted">ระบบจะแจ้งฝ่ายยานพาหนะทันที เพื่อติดตามเรื่องการชำระค่าปรับ</p>
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </Modal>
  )
}

/**
 * ผู้ขับรับทราบใบสั่ง — มีแค่ปุ่ม "รับทราบ"
 * แสดงเฉพาะผู้ขับของใบสั่ง · ใบที่เคยโต้แย้งไว้ (ข้อมูลเดิม) = แสดงสถานะรอตรวจสอบ
 */
export function TicketAckBox({ ticket: t, userId, className }: { ticket: Ticket; userId: string; className?: string }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (t.matchedDriverId !== userId) return null

  if (t.disputedAt) {
    return (
      <div className={cn('rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-800', className)}>
        <p className="font-medium">คุณแจ้งว่าไม่ใช่ผู้ขับ · รอฝ่ายยานพาหนะตรวจสอบ</p>
        <p className="mt-0.5 break-words text-red-800/80">เหตุผล: {t.disputeReason}</p>
      </div>
    )
  }
  if (!needsAck(t)) return null

  const acknowledge = async () => {
    setBusy(true)
    setError(null)
    try {
      await ticketService.acknowledge(t.id)
      toast('รับทราบใบสั่งแล้ว')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={className}>
      <Button size="sm" loading={busy} onClick={() => void acknowledge()}>รับทราบ</Button>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  )
}
