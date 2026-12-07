import { Car as CarIcon, Plus, Receipt, SquareParking, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { fmtTime } from '../lib/date'
import { cn } from '../lib/format'
import { EXPENSE_KIND_LABEL, sumExpenses } from '../lib/expense'
import { fmtMoney as fmtBaht, FUEL_PAY_LABEL } from '../lib/fuel'
import { bookingService } from '../services/bookingService'
import type { Booking, ExpenseKind, ExpenseLog, FuelPay } from '../types'
import { AttachmentThumb, AttachmentViewer, PhotoInput } from './Attachments'
import { errorMessage, useToast } from './Toast'
import { Button, Card, CardHeader, ErrorText, Field, Input, Modal, Segmented } from './ui'

const KIND_ICON: Record<ExpenseKind, typeof Receipt> = { toll: CarIcon, parking: SquareParking, other: Receipt }

const num = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(/,/g, '')))

/**
 * ค่าทางด่วน / ที่จอดรถ / อื่น ๆ ระหว่างใช้รถ — บันทึกได้หลายครั้ง
 * card = การ์ดในหน้าระหว่างขับขี่ · inline = อยู่ในขั้นตอนคืนรถ
 */
export function ExpensePanel({ booking, variant = 'card' }: { booking: Booking; variant?: 'card' | 'inline' }) {
  const logs = booking.expenses ?? []
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<ExpenseLog | null>(null)

  const body = (
    <>
      {logs.length > 0 ? (
        <ExpenseList logs={logs} onRemove={setRemoving} />
      ) : variant === 'inline' ? (
        <p className="rounded-xl bg-paper px-4 py-3 text-sm text-muted">ไม่มีค่าทางด่วน/ที่จอดรถ · ถ้ามีแล้วยังไม่ได้บันทึก กดเพิ่มด้านล่าง</p>
      ) : null}
      <button
        type="button"
        onClick={() => setAdding(true)}
        className={cn('mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-brand/30 text-sm font-medium text-brand transition-colors hover:bg-brand-soft/60', !logs.length && variant === 'card' && 'mt-0')}
      >
        <Plus className="size-4" strokeWidth={2.2} /> บันทึกค่าทางด่วน / ที่จอดรถ
      </button>
      <AddExpenseModal open={adding} onClose={() => setAdding(false)} booking={booking} />
      <RemoveExpenseModal log={removing} booking={booking} onClose={() => setRemoving(null)} />
    </>
  )

  if (variant === 'inline') return <div>{body}</div>
  return (
    <Card>
      <CardHeader icon={Receipt} title="ค่าทางด่วน / ที่จอดรถ" subtitle={logs.length ? `บันทึกแล้ว ${logs.length} รายการ · ${fmtBaht(sumExpenses(logs))}` : 'บันทึกไว้เพื่อเบิกค่าใช้จ่าย'} />
      <div className="p-5 pt-3">{body}</div>
    </Card>
  )
}

/** รายการค่าใช้จ่าย + ยอดรวม (ไม่ส่ง onRemove = อ่านอย่างเดียว) */
export function ExpenseList({ logs, onRemove }: { logs: ExpenseLog[]; onRemove?: (e: ExpenseLog) => void }) {
  if (!logs.length) return null
  const cash = sumExpenses(logs, { method: 'reimburse' })
  return (
    <div>
      <ul className="divide-y divide-line">
        {logs.map((e) => {
          const Icon = KIND_ICON[e.kind]
          return (
            <li key={e.id} className="flex items-center gap-3 py-3">
              {e.slip ? (
                <AttachmentViewer attachment={e.slip} title={`ใบเสร็จ${EXPENSE_KIND_LABEL[e.kind]} ${fmtBaht(e.amount)}`}>
                  <AttachmentThumb attachment={e.slip} className="size-11 border border-line" />
                </AttachmentViewer>
              ) : (
                <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-paper text-muted">
                  <Icon className="size-5" strokeWidth={1.75} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="num text-[16px] font-semibold">{fmtBaht(e.amount)}</span>
                  <span className="text-[13px] font-medium">{EXPENSE_KIND_LABEL[e.kind]}</span>
                  <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', e.method === 'reimburse' ? 'bg-amber-50 text-amber-800' : 'bg-brand-soft text-brand')}>{FUEL_PAY_LABEL[e.method]}</span>
                </p>
                <p className="mt-0.5 truncate text-[12px] text-muted">
                  <span className="num">{fmtTime(e.at)} น.</span>
                  {e.note && <> · {e.note}</>}
                </p>
              </div>
              {onRemove && (
                <button type="button" onClick={() => onRemove(e)} className="-mr-2 grid size-10 shrink-0 place-items-center rounded-full text-ink/40 transition-colors hover:bg-red-50 hover:text-red-600" aria-label={`ลบรายการ ${fmtBaht(e.amount)}`}>
                  <Trash2 className="size-[18px]" strokeWidth={1.8} />
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <div className="mt-1 rounded-xl bg-paper px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-muted">รวม {logs.length} รายการ</span>
          <span className="num text-lg font-semibold">{fmtBaht(sumExpenses(logs))}</span>
        </div>
        {cash > 0 && <p className="mt-1.5 text-[12px] leading-snug text-amber-800">ยอดสำรองจ่าย {fmtBaht(cash)} · เก็บใบเสร็จตัวจริงไว้ยื่นเบิก</p>}
      </div>
    </div>
  )
}

function AddExpenseModal({ open, onClose, booking }: { open: boolean; onClose: () => void; booking: Booking }) {
  const toast = useToast()
  const [kind, setKind] = useState<ExpenseKind>('toll')
  const [method, setMethod] = useState<FuelPay>('company_card')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [slip, setSlip] = useState<ExpenseLog['slip']>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const amt = num(amount)
  const ready = !!amt && amt > 0 && (kind !== 'other' || !!note.trim()) && (method !== 'reimburse' || !!slip)

  const reset = () => {
    setAmount('')
    setNote('')
    setSlip(null)
    setError(null)
  }
  const close = () => {
    if (busy) return
    reset()
    onClose()
  }
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await bookingService.addExpense(booking.id, { kind, method, amount: amt ?? 0, note, slip })
      toast(`บันทึกค่า${EXPENSE_KIND_LABEL[kind]} ${fmtBaht(amt ?? 0)} แล้ว`)
      reset()
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="บันทึกค่าใช้จ่ายระหว่างทาง"
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>ยกเลิก</Button>
          <Button onClick={() => void save()} loading={busy} disabled={!ready}>บันทึก</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-sm font-medium">ประเภท</p>
          <Segmented<ExpenseKind> value={kind} onChange={setKind} className="w-full" options={(Object.keys(EXPENSE_KIND_LABEL) as ExpenseKind[]).map((k) => ({ value: k, label: EXPENSE_KIND_LABEL[k] }))} />
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">วิธีจ่าย</p>
          <Segmented<FuelPay>
            value={method}
            onChange={setMethod}
            className="w-full"
            options={[
              { value: 'company_card', label: kind === 'toll' ? 'Easy Pass / บัตรบริษัท' : 'บัตรบริษัท' },
              { value: 'reimburse', label: 'สำรองจ่าย' },
            ]}
          />
        </div>
        <Field label={<>ยอดเงิน (บาท) <span className="font-normal text-red-600">*</span></>}>
          <div className="relative">
            <Input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className="num h-14 pl-9 text-[22px] font-semibold" autoFocus />
            <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-lg text-muted">฿</span>
          </div>
        </Field>
        <Field label={kind === 'other' ? <>รายละเอียด <span className="font-normal text-red-600">*</span></> : 'สถานที่'} optional={kind !== 'other'}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder={kind === 'toll' ? 'เช่น ด่านดินแดง' : kind === 'parking' ? 'เช่น ลานจอดสยามพารากอน' : 'เช่น ค่าล้างรถ'} />
        </Field>
        <PhotoInput value={slip} onChange={setSlip} purpose="document" label="รูปใบเสร็จ" optional={method !== 'reimburse'} icon={Receipt} placeholder="ถ่ายใบเสร็จ" />
        {method === 'reimburse' && <p className="-mt-2 text-[12px] leading-snug text-amber-800">สำรองจ่าย: แนบรูปใบเสร็จ และเก็บตัวจริงไว้ยื่นเบิกกับฝ่ายบัญชี</p>}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </Modal>
  )
}

function RemoveExpenseModal({ log, booking, onClose }: { log: ExpenseLog | null; booking: Booking; onClose: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const remove = async () => {
    if (!log) return
    setBusy(true)
    setError(null)
    try {
      await bookingService.removeExpense(booking.id, log.id)
      toast('ลบรายการแล้ว')
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open={!!log}
      onClose={() => !busy && onClose()}
      title="ลบรายการนี้?"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>ไม่ลบ</Button>
          <Button variant="danger" onClick={() => void remove()} loading={busy}>ลบรายการ</Button>
        </>
      }
    >
      {log && (
        <p className="text-sm">
          <span className="num font-semibold">{fmtBaht(log.amount)}</span> · {EXPENSE_KIND_LABEL[log.kind]} · {FUEL_PAY_LABEL[log.method]}
          <span className="mt-1 block text-muted">ลบได้เฉพาะก่อนคืนรถ ใช้เมื่อบันทึกผิด</span>
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </Modal>
  )
}
