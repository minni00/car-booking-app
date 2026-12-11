import { Fuel, Plus, PlugZap, Receipt, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { fmtTime } from '../lib/date'
import { cn, fmtKm } from '../lib/format'
import { fmtMoney as fmtBaht, FUEL_PAY_LABEL, fuelUnit, fuelWord, isEv, sumFuel } from '../lib/fuel'
import { bookingService } from '../services/bookingService'
import type { Booking, Car, FuelLog, FuelPay } from '../types'
import { AttachmentThumb, AttachmentViewer, PhotoInput } from './Attachments'
import { MileageWarning, useMileageCheck } from './MileageCheck'
import { errorMessage, useToast } from './Toast'
import { Button, Card, CardHeader, ErrorText, Field, Input, Modal, Segmented } from './ui'

const LAST_PAY_KEY = 'fleetgo.fuel.lastPay'

function lastPay(): FuelPay {
  try {
    return localStorage.getItem(LAST_PAY_KEY) === 'reimburse' ? 'reimburse' : 'company_card'
  } catch {
    return 'company_card'
  }
}

/** ช่องตัวเลข: ว่าง = undefined */
const num = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(/,/g, '')))

/**
 * เติมน้ำมัน / ชาร์จไฟ ระหว่างใช้รถ — บันทึกได้หลายครั้ง พร้อมรูปใบเสร็จ
 * card = การ์ดในหน้าระหว่างขับขี่ · inline = อยู่ในขั้นตอนคืนรถ
 */
export function FuelLogPanel({ booking, car, variant = 'card' }: { booking: Booking; car: Car; variant?: 'card' | 'inline' }) {
  const logs = booking.fuelLogs ?? []
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<FuelLog | null>(null)
  const word = fuelWord(car)
  const Icon = isEv(car) ? PlugZap : Fuel

  const body = (
    <>
      {logs.length > 0 ? (
        <>
          <ul className="divide-y divide-line">
            {logs.map((f) => (
              <FuelRow key={f.id} log={f} car={car} onRemove={() => setRemoving(f)} />
            ))}
          </ul>
          <FuelTotal logs={logs} />
        </>
      ) : variant === 'inline' ? (
        <p className="rounded-xl bg-paper px-4 py-3 text-sm text-muted">ไม่ได้{word}ระหว่างทาง · ถ้า{word}แล้วยังไม่ได้บันทึก กดเพิ่มด้านล่าง</p>
      ) : null}

      <button
        type="button"
        onClick={() => setAdding(true)}
        className={cn(
          'flex w-full items-center justify-center gap-2 rounded-xl border border-dashed font-medium text-brand transition-colors hover:bg-brand-soft/60',
          logs.length || variant === 'inline' ? 'mt-3 h-11 border-brand/30 text-sm' : 'h-14 border-brand/40 text-[15px]',
        )}
      >
        <Plus className="size-4" strokeWidth={2.2} /> บันทึกการ{word}
      </button>

      <AddFuelModal open={adding} onClose={() => setAdding(false)} booking={booking} car={car} />
      <RemoveFuelModal log={removing} booking={booking} onClose={() => setRemoving(null)} />
    </>
  )

  if (variant === 'inline') return <div>{body}</div>
  return (
    <Card>
      <CardHeader icon={Icon} title={`${word}ระหว่างทาง`} subtitle={logs.length ? `บันทึกแล้ว ${logs.length} ครั้ง` : 'บันทึกทุกครั้งที่เติม พร้อมรูปใบเสร็จ'} />
      <div className="p-5 pt-3">{body}</div>
    </Card>
  )
}

function FuelRow({ log: f, car, onRemove }: { log: FuelLog; car?: Pick<Car, 'fuel'>; onRemove?: () => void }) {
  const unit = fuelUnit(car)
  const meta = [`${fmtTime(f.at)} น.`, f.liters != null && `${f.liters.toLocaleString('th-TH')} ${unit}`, f.mileage != null && `ไมล์ ${fmtKm(f.mileage)}${f.mileageConfirmed ? ' (ผู้ขับยืนยัน)' : ''}`].filter(Boolean).join(' · ')
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="flex shrink-0 gap-1.5">
        {f.slip ? (
          <AttachmentViewer attachment={f.slip} title={`ใบเสร็จ ${fmtBaht(f.amount)}`}>
            <AttachmentThumb attachment={f.slip} className="size-11 border border-line" />
          </AttachmentViewer>
        ) : (
          <span className="grid size-11 place-items-center rounded-lg bg-paper text-muted">
            <Fuel className="size-5" strokeWidth={1.75} />
          </span>
        )}
        {f.odometerPhoto && (
          <AttachmentViewer attachment={f.odometerPhoto} title={`เลขไมล์ตอนเติม${f.mileage != null ? ` ${fmtKm(f.mileage)}` : ''}`}>
            <AttachmentThumb attachment={f.odometerPhoto} className="size-11 border border-line" />
          </AttachmentViewer>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="num text-[16px] font-semibold">{fmtBaht(f.amount)}</span>
          <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', f.method === 'reimburse' ? 'bg-amber-50 text-amber-800' : 'bg-brand-soft text-brand')}>{FUEL_PAY_LABEL[f.method]}</span>
        </p>
        <p className="num mt-0.5 text-[12px] leading-snug text-muted">{meta}</p>
      </div>
      {onRemove && (
        <button type="button" onClick={onRemove} className="-mr-2 grid size-10 shrink-0 place-items-center rounded-full text-ink/40 transition-colors hover:bg-red-50 hover:text-red-600" aria-label={`ลบรายการ ${fmtBaht(f.amount)}`}>
          <Trash2 className="size-[18px]" strokeWidth={1.8} />
        </button>
      )}
    </li>
  )
}

/** ยอดรวม + แยกตามวิธีจ่าย (สำรองจ่าย = ยอดที่ต้องยื่นเบิก) */
function FuelTotal({ logs }: { logs: FuelLog[] }) {
  const card = sumFuel(logs, 'company_card')
  const cash = sumFuel(logs, 'reimburse')
  return (
    <div className="mt-1 rounded-xl bg-paper px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-muted">รวม {logs.length} ครั้ง</span>
        <span className="num text-lg font-semibold">{fmtBaht(card + cash)}</span>
      </div>
      {card > 0 && cash > 0 && (
        <p className="num mt-0.5 text-right text-[12px] text-muted">
          บัตรบริษัท {fmtBaht(card)} · สำรองจ่าย {fmtBaht(cash)}
        </p>
      )}
      {cash > 0 && <p className="mt-1.5 text-[12px] leading-snug text-amber-800">ยอดสำรองจ่าย {fmtBaht(cash)} · เก็บใบเสร็จตัวจริงไว้ยื่นเบิก</p>}
    </div>
  )
}

function AddFuelModal({ open, onClose, booking, car }: { open: boolean; onClose: () => void; booking: Booking; car: Car }) {
  const toast = useToast()
  const [method, setMethod] = useState<FuelPay>(lastPay)
  const [amount, setAmount] = useState('')
  const [liters, setLiters] = useState('')
  const [mileage, setMileage] = useState('')
  const [odometerPhoto, setOdometerPhoto] = useState<FuelLog['slip']>(null)
  const [slip, setSlip] = useState<FuelLog['slip']>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const word = fuelWord(car)
  const unit = fuelUnit(car)
  // ไมล์ต่ำสุดที่ใส่ได้: ตอนเริ่ม หรือครั้งที่เติมล่าสุด
  const startMileage = Math.max(booking.startMileage ?? car.mileage, ...(booking.fuelLogs ?? []).map((f) => f.mileage ?? 0))
  const mil = num(mileage)
  const mileageLow = mil != null && mil < startMileage
  const jump = useMileageCheck(mileage, startMileage, 'เลขไมล์ตอนเติม')

  const amt = num(amount)
  const lit = num(liters)
  const perUnit = amt && lit ? amt / lit : null
  const ready = !!amt && amt > 0 && mil != null && !mileageLow && jump.ok && !!odometerPhoto && !!slip

  const reset = () => {
    setAmount('')
    setLiters('')
    setMileage('')
    setOdometerPhoto(null)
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
      await bookingService.addFuel(booking.id, { method, amount: amt ?? 0, liters: lit, mileage: mil ?? 0, mileageConfirmed: jump.confirmed, odometerPhoto, slip })
      try {
        localStorage.setItem(LAST_PAY_KEY, method)
      } catch {
        // ไม่จำวิธีจ่าย
      }
      toast(`บันทึกการ${word} ${fmtBaht(amt ?? 0)} แล้ว`)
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
      title={`บันทึกการ${word}`}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>ยกเลิก</Button>
          <Button onClick={() => void save()} loading={busy} disabled={!ready}>บันทึก</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-sm font-medium">วิธีจ่าย</p>
          <Segmented<FuelPay>
            value={method}
            onChange={setMethod}
            className="w-full"
            options={[
              { value: 'company_card', label: 'บัตรบริษัท' },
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

        <div className="grid grid-cols-2 gap-3">
          <Field label={<>เลขไมล์ตอนเติม <span className="font-normal text-red-600">*</span></>} hint={mileageLow ? undefined : `ไม่น้อยกว่า ${fmtKm(startMileage)}`}>
            <Input type="number" inputMode="numeric" min={startMileage} value={mileage} onChange={(e) => setMileage(e.target.value)} placeholder="กม." aria-invalid={mileageLow} className={cn('num', mileageLow && 'border-red-400')} />
          </Field>
          <Field label={`จำนวน${unit === 'kWh' ? 'ไฟ' : 'ลิตร'}`} optional>
            <div className="relative">
              <Input type="number" inputMode="decimal" min={0} step="0.01" value={liters} onChange={(e) => setLiters(e.target.value)} placeholder="0" className="num pr-12" />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">{unit}</span>
            </div>
          </Field>
        </div>
        {mileageLow && <p className="-mt-2 text-[12px] text-red-600">เลขไมล์ต้องไม่น้อยกว่า {fmtKm(startMileage)}</p>}
        <MileageWarning check={jump.check} confirmed={jump.confirmed} onConfirm={jump.setConfirmed} />
        {perUnit != null && Number.isFinite(perUnit) && (
          <p className="num -mt-2 text-[12px] text-muted">
            เฉลี่ย {fmtBaht(Math.round(perUnit * 100) / 100)} / {unit}
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <PhotoInput value={odometerPhoto} onChange={setOdometerPhoto} label="รูปเลขไมล์" placeholder="ถ่ายหน้าปัด" />
          <PhotoInput value={slip} onChange={setSlip} purpose="document" label="รูปใบเสร็จ" icon={Receipt} placeholder="ถ่ายใบเสร็จ" />
        </div>
        {method === 'reimburse' && <p className="-mt-2 text-[12px] leading-snug text-amber-800">สำรองจ่าย: เก็บใบเสร็จตัวจริงไว้ยื่นเบิกกับฝ่ายบัญชี</p>}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </Modal>
  )
}

function RemoveFuelModal({ log, booking, onClose }: { log: FuelLog | null; booking: Booking; onClose: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const remove = async () => {
    if (!log) return
    setBusy(true)
    setError(null)
    try {
      await bookingService.removeFuel(booking.id, log.id)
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
          <span className="num font-semibold">{fmtBaht(log.amount)}</span> · {FUEL_PAY_LABEL[log.method]} · <span className="num">{fmtTime(log.at)} น.</span>
          <span className="mt-1 block text-muted">ลบได้เฉพาะก่อนคืนรถ ใช้เมื่อบันทึกผิด</span>
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </Modal>
  )
}

/** รายการเติมน้ำมันแบบอ่านอย่างเดียว (หน้าสรุป/แอดมิน) */
export function FuelLogList({ logs, car }: { logs: FuelLog[]; car?: Pick<Car, 'fuel'> }) {
  if (!logs.length) return null
  return (
    <div>
      <ul className="divide-y divide-line">
        {logs.map((f) => (
          <FuelRow key={f.id} log={f} car={car} />
        ))}
      </ul>
      <FuelTotal logs={logs} />
    </div>
  )
}
