import { useState } from 'react'
import { useCurrentUser } from '../../context/AuthContext'
import { errorMessage, useToast } from '../../components/Toast'
import { ErrorText, Button, LinkButton, Modal, Plate } from '../../components/ui'
import { fmtRange } from '../../lib/date'
import { useQuery } from '../../lib/useQuery'
import { Link } from '../../router'
import { bookingService, changeBookingCar } from '../../services/bookingService'
import { carName } from '../../services/carService'
import type { Booking, Car } from '../../types'

/**
 * แอดมิน / ผู้จอง (self): เปลี่ยนรถให้การจองที่ยังไม่เริ่มใช้รถ — ผู้จองเห็นเฉพาะรถในสาขาเดียวกัน
 * แสดงเฉพาะรถที่เปิดจอง ที่นั่งพอ และไม่มีคิวชนในช่วงเวลาเดียวกัน — บันทึกผ่าน changeBookingCar (ตรวจซ้ำ + แจ้งผู้จองในแอป)
 * ผู้จอง: อยากเปลี่ยนวัน/เวลาด้วย → ไปหน้าแก้ไขการจอง (เลือกวัน เวลา รถได้ครบ) · ไม่มีรถว่าง = ทางไปต่อหลัก
 */
export function ChangeCarModal({ booking, cars, onClose, self = false }: { booking: Booking; cars: Car[]; onClose: () => void; self?: boolean }) {
  const toast = useToast()
  const user = useCurrentUser()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const current = cars.find((c) => c.id === booking.carId)
  const editLink = `/book/${booking.carId}?edit=${booking.id}`

  const { data: options } = useQuery(async () => {
    const candidates = cars.filter((c) => c.id !== booking.carId && c.status === 'available' && c.seats >= booking.passengers && (!self || !current?.branchId || c.branchId === current.branchId))
    const checked = await Promise.all(candidates.map(async (c) => ({ car: c, conflict: await bookingService.findConflict(c.id, new Date(booking.start), new Date(booking.end), booking.id) })))
    return checked.filter((o) => !o.conflict).map((o) => o.car)
  }, [booking.id])

  const pick = async (car: Car) => {
    setBusy(car.id)
    setError(null)
    try {
      await changeBookingCar(booking.id, car.id, user.id)
      toast(self ? `เปลี่ยนเป็น ${car.plate} แล้ว · ไปรับรถคันใหม่ที่ ${car.parkingSpot}` : `เปลี่ยนเป็น ${car.plate} แล้ว · แจ้งผู้จองในแอปแล้ว`)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title="เปลี่ยนรถ" size="lg">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-paper px-4 py-3 text-sm">
        <span className="text-muted">รถคันเดิม</span>
        {current && <Plate plate={current.plate} size="sm" />}
        <span className="font-medium">{current ? carName(current) : '—'}</span>
        <span className="num text-muted">
          · {fmtRange(booking.start, booking.end)} · ผู้โดยสาร {booking.passengers} คน
        </span>
      </div>
      <p className="mb-3 text-[13px] text-muted">แสดงเฉพาะรถที่ว่างในช่วงเวลานี้และที่นั่งพอ{self && ' ในสาขาเดียวกัน'}</p>
      {!options ? (
        <p className="py-6 text-center text-sm text-muted">กำลังตรวจรถว่าง…</p>
      ) : options.length ? (
        <ul className="space-y-2">
          {options.map((c) => (
            <li key={c.id} className="flex items-center gap-3 rounded-xl border border-line p-3">
              <Plate plate={c.plate} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{carName(c)}</span>
                <span className="block text-[12px] text-muted">{c.seats} ที่นั่ง</span>
              </span>
              <Button size="sm" onClick={() => void pick(c)} loading={busy === c.id} disabled={!!busy}>
                เลือกคันนี้
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-xl bg-paper px-4 py-6 text-center">
          <p className="text-sm font-medium">ไม่มีรถคันอื่นว่างในช่วงเวลานี้</p>
          {self && (
            <>
              <p className="mt-1 text-[13px] text-muted">ลองเลื่อนวันหรือเวลา แล้วเลือกรถคันที่ว่าง</p>
              <LinkButton to={editLink} size="sm" className="mt-3">
                เปลี่ยนวันหรือเวลา
              </LinkButton>
            </>
          )}
        </div>
      )}
      {self && !!options?.length && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line pt-3 text-[13px]">
          <span className="text-muted">ต้องการเปลี่ยนวันหรือเวลาด้วย?</span>
          <Link to={editLink} className="-my-2 py-2 font-medium text-brand hover:underline">
            เปลี่ยนวันหรือเวลาด้วย
          </Link>
        </div>
      )}
      {error && (
        <div className="mt-4">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </Modal>
  )
}
