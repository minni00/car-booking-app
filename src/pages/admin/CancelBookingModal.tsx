import { Bell } from 'lucide-react'
import { useState } from 'react'
import { useCurrentUser } from '../../context/AuthContext'
import { errorMessage, useToast } from '../../components/Toast'
import { Button, ErrorText, Input, Modal, Plate } from '../../components/ui'
import { fmtRange } from '../../lib/date'
import { cn } from '../../lib/format'
import { bookingService } from '../../services/bookingService'
import { carName } from '../../services/carService'
import type { Booking, Car, User } from '../../types'

/** เหตุผลฝั่งแอดมิน — ส่งไปกับแจ้งเตือนให้ผู้จองเห็นว่าทำไมถูกยกเลิก */
const ADMIN_CANCEL_REASONS = ['รถไม่พร้อมใช้งาน / ต้องเข้าซ่อม', 'บริษัทต้องใช้รถคันนี้', 'การจองซ้ำหรือข้อมูลไม่ถูกต้อง']
const OTHER = 'อื่น ๆ'

/**
 * แอดมินยกเลิกการจองที่ยังไม่เริ่มใช้รถ — ใช้ bookingService.cancel เดิม (ตรวจสิทธิ์ · บันทึกประวัติ · แจ้งผู้จองและผู้ขับในแอป)
 */
export function CancelBookingModal({ booking, car, booker, driver, onClose }: { booking: Booking; car?: Car; booker?: User; driver?: User; onClose: () => void }) {
  const toast = useToast()
  const user = useCurrentUser()
  const [reason, setReason] = useState<string | null>(null)
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reasonText = reason === OTHER ? other.trim() : (reason ?? '')
  // แจ้งผู้จอง (คนกรอกข้อมูล) · ถ้าจองแทนคนอื่น แจ้งผู้ขับด้วย
  const notified = [booker, driver?.id !== booker?.id ? driver : undefined].filter((u): u is User => !!u)

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await bookingService.cancel(booking.id, user.id, reasonText)
      toast(`ยกเลิกการจองแล้ว · ส่งแจ้งเตือนถึง ${notified.map((u) => u.name).join(' และ ') || 'ผู้จอง'} แล้ว`)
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
      onClose={() => !busy && onClose()}
      title="ยกเลิกการจองนี้?"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>ไม่ยกเลิก</Button>
          <Button variant="danger" onClick={() => void confirm()} loading={busy} disabled={!reasonText}>ยืนยันยกเลิก</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-paper px-4 py-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {car && <Plate plate={car.plate} size="sm" />}
            <span className="font-medium">{car ? carName(car) : '—'}</span>
          </div>
          <p className="num mt-1.5 font-medium">{fmtRange(booking.start, booking.end)} น.</p>
          <p className="mt-0.5 text-muted">
            ผู้ขับ {driver?.name ?? '—'}
            {booker && booker.id !== driver?.id && <> · จองโดย {booker.name}</>}
          </p>
          <p className="mt-0.5 line-clamp-2 break-words text-muted">{booking.purpose}</p>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium">เหตุผลที่ยกเลิก</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="เหตุผลที่ยกเลิก">
            {[...ADMIN_CANCEL_REASONS, OTHER].map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)} className={cn('min-h-10 rounded-full border px-3.5 text-[13.5px] transition-colors', reason === r ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink active:bg-paper md:hover:border-ink/30')}>
                {r}
              </button>
            ))}
          </div>
          {reason === OTHER && <Input autoFocus value={other} onChange={(e) => setOther(e.target.value)} maxLength={120} placeholder="ระบุเหตุผล (ผู้จองจะเห็นข้อความนี้)" className="mt-3" />}
        </div>

        <p className="flex items-start gap-2 text-[13px] text-muted">
          <Bell className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <span>
            ระบบจะแจ้งเตือนในแอปไปที่ <span className="font-medium text-ink">{notified.map((u) => u.name).join(' และ ') || 'ผู้จอง'}</span> พร้อมเหตุผล และปล่อยคิวให้คนอื่นจองได้ทันที
          </span>
        </p>
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </Modal>
  )
}
