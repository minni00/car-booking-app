import { CarFront, Wrench } from 'lucide-react'
import { useState } from 'react'
import { cn } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { ChangeCarModal } from '../pages/admin/ChangeCarModal'
import { carService, maintenanceNote } from '../services/carService'
import type { Booking, Car } from '../types'
import { Button, LinkButton } from './ui'

/**
 * คิวที่ยังไม่เริ่ม แต่แอดมินปิดซ่อมรถคันนั้นแล้ว → เริ่มใช้รถไม่ได้ (bookingService.startTrip ก็ปฏิเสธ)
 * บอกเหตุผล/วันที่คาดว่าพร้อม + ทางเลือก: เปลี่ยนรถ (เฉพาะคันที่ว่างช่วงเวลาเดียวกัน) หรือยกเลิก
 */
export function CarUnavailableNotice({ booking, car, onCancel, className }: { booking: Booking; car: Car; onCancel?: () => void; className?: string }) {
  const [changing, setChanging] = useState(false)
  const { data: cars } = useQuery(() => carService.list(), [booking.id])
  if (booking.status !== 'upcoming' || car.status !== 'maintenance') return null
  const note = maintenanceNote(car)

  return (
    <div role="alert" className={cn('rounded-2xl border border-red-200 bg-red-50 p-4 text-ink', className)}>
      <div className="flex gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-red-100 text-red-700">
          <Wrench className="size-[18px]" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-snug font-semibold text-red-800">รถที่คุณจองไว้ต้องเข้าซ่อมบำรุง</p>
          {note && <p className="mt-0.5 text-[13px] leading-relaxed font-medium text-ink/80">สาเหตุ: {note}</p>}
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">จึงไม่สามารถใช้ตามเวลาที่จองได้ กรุณาเลือกรถคันอื่นที่ว่างในช่วงเวลาเดียวกัน หรือยกเลิกการจองหากไม่ต้องการใช้แล้ว</p>
        </div>
      </div>
      {/* จอแคบ (<390px): ปุ่มเรียงลงคนละแถว */}
      <div className="mt-3 grid grid-cols-2 gap-2 max-[389px]:grid-cols-1">
        <Button size="sm" icon={CarFront} onClick={() => setChanging(true)} disabled={!cars}>
          เลือกรถคันอื่น
        </Button>
        {onCancel ? (
          <Button size="sm" variant="secondary" onClick={onCancel} className="text-red-700">ยกเลิกการจอง</Button>
        ) : (
          <LinkButton to="/bookings" size="sm" variant="secondary">ไปหน้าการจองของฉัน</LinkButton>
        )}
      </div>
      {changing && cars && <ChangeCarModal booking={booking} cars={cars} onClose={() => setChanging(false)} self />}
    </div>
  )
}
