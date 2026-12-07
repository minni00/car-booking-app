import { CarFront, Hourglass, Mail } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useCurrentUser } from '../context/AuthContext'
import { fmtTime } from '../lib/date'
import { cn } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { ChangeCarModal } from '../pages/admin/ChangeCarModal'
import { bookingService } from '../services/bookingService'
import { carService } from '../services/carService'
import { carInUseBefore, fmtOverdue, overdueMs, WAIT_NOTICE_MS, waitingOn } from '../services/overdueRules'
import { settingsService } from '../services/settingsService'
import { userService } from '../services/userService'
import type { Booking } from '../types'
import { Button } from './ui'

/**
 * แจ้งผู้รอคิวเรื่องผู้ใช้ก่อนหน้า
 * - กำลังใช้อยู่ (ยังไม่เกินเวลา) → "มีคนใช้รถคันนี้อยู่ก่อนหน้า" แจ้งให้ทราบ
 * - เกินเวลาคืนแล้ว → "รถยังไม่ถูกคืน" เลือก "รอรถคันนี้" หรือ "เปลี่ยนรถ"
 * ระหว่างรอไม่ถูกตัดสิทธิ์ No-Show (ดู sweepNoShows) · แสดงกับทุกคิวที่รอรถคันนั้น เมื่อใกล้เวลารับรถ 60 นาที
 */

const waitKey = (id: string) => `fleetgo.wait.${id}`

export function CarWaitNotice({ booking, className }: { booking: Booking; className?: string }) {
  // ตรวจเฉพาะคิวที่ใกล้เวลารับรถ เพื่อไม่ต้องโหลดข้อมูลให้ทุกรายการ
  const [now] = useState(Date.now)
  if (booking.status !== 'upcoming' || now < new Date(booking.start).getTime() - WAIT_NOTICE_MS) return null
  return <Notice booking={booking} className={className} />
}

function Notice({ booking, className }: { booking: Booking; className?: string }) {
  const user = useCurrentUser()
  const [changing, setChanging] = useState(false)
  const [waiting, setWaiting] = useState(() => {
    try {
      return localStorage.getItem(waitKey(booking.id)) === '1'
    } catch {
      return false
    }
  })

  const { data, reload } = useQuery(async () => {
    const [all, cars, settings, users] = await Promise.all([bookingService.listActive(booking.carId), carService.list(), settingsService.get(), userService.list()])
    return { all, cars, users, noShow: settings.noShowMinutes }
  }, [booking.id])

  // ตรวจใหม่ทุก 1 นาทีเฉพาะตอนหน้าจอเปิดอยู่ (ดึงเฉพาะรถคันนี้) — คนก่อนหน้าเลยเวลาคืน → เปลี่ยนจาก "มีคนใช้อยู่" เป็น "รถยังไม่ถูกคืน"
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), 60_000)
    return () => clearInterval(t)
  }, [reload])

  const prev = data && carInUseBefore(booking, data.all)
  if (!data || !prev) return null
  const blocker = waitingOn(booking, data.all)
  // ผู้ที่ใช้รถอยู่ (ผู้ขับ) — แสดงชื่อ และเบอร์โทรเมื่อเกินเวลา เพื่อติดต่อสอบถามได้
  const driver = data.users.find((u) => u.id === prev.driverId)
  const name = driver?.name ?? 'พนักงาน'

  // คนก่อนหน้ากำลังใช้รถ (ยังอยู่ในเวลา) → แจ้งให้ทราบเฉย ๆ
  if (!blocker) {
    return (
      <div role="status" className={cn('flex gap-3 rounded-2xl border border-brand/15 bg-brand-soft p-4 text-ink', className)}>
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-brand">
          <CarFront className="size-[18px]" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-snug font-semibold">มีคนใช้รถคันนี้อยู่ก่อนหน้า</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-ink/75">
            <span className="font-medium text-ink">{name}</span> กำลังใช้อยู่ · กำหนดคืน <span className="num font-medium text-ink">{fmtTime(prev.end)}</span> น.
          </p>
        </div>
      </div>
    )
  }

  const canChange = booking.bookedById === user.id || booking.driverId === user.id
  const wait = () => {
    setWaiting(true)
    try {
      localStorage.setItem(waitKey(booking.id), '1')
    } catch {
      // จำตัวเลือกไม่ได้ — แสดงแบบเต็มอีกครั้งเมื่อเปิดใหม่
    }
  }

  return (
    <div role="status" className={cn('rounded-2xl border border-amber-200 bg-amber-50 p-4 text-ink', className)}>
      <div className="flex gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700">
          <Hourglass className="size-[18px]" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-snug font-semibold">{waiting ? 'กำลังรอรถคืน' : 'รถยังไม่ถูกคืน'}</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-ink/75">
            <span className="font-medium text-ink">{name}</span> ยังใช้อยู่ · เกินเวลาคืน <span className="num font-medium text-ink">{fmtOverdue(overdueMs(blocker))}</span>
          </p>
          <p className="text-[12px] leading-relaxed text-muted">ระหว่างรอไม่ถูกตัดสิทธิ์ · รถคืนแล้ว เริ่มใช้รถภายใน {data.noShow} นาที</p>
          {driver?.email && (
            // กว้างไม่เกินกล่อง · อีเมลยาวขึ้นบรรทัดใหม่หน้า @ (แสดงครบ ไม่ล้นกล่อง) · จอแคบขยายไปใต้ไอคอน (ml-12 = ไอคอน 36px + ช่องไฟ 12px)
            <a href={`mailto:${driver.email}`} className="mt-2 inline-flex max-w-full items-start max-[389px]:-ml-12 max-[389px]:max-w-[calc(100%+3rem)] gap-1.5 rounded-2xl bg-white px-3.5 py-2 text-[13px] leading-snug font-semibold text-brand ring-1 ring-brand/15 hover:bg-brand-soft">
              <Mail className="mt-[2px] size-3.5 shrink-0" strokeWidth={2.2} />
              <span className="min-w-0">
                <span className="whitespace-nowrap">อีเมล</span> <span className="[overflow-wrap:anywhere]">{driver.email.split('@')[0]}<wbr />{driver.email.includes('@') && `@${driver.email.split('@').slice(1).join('@')}`}</span>
              </span>
            </a>
          )}
        </div>
      </div>

      {canChange &&
        (waiting ? (
          <button type="button" onClick={() => setChanging(true)} className="mt-2 ml-12 text-[13px] font-semibold text-brand hover:underline">
            เปลี่ยนเป็นรถคันอื่น
          </button>
        ) : (
          // จอแคบ (<390px): ปุ่มเรียงลงคนละแถว เต็มความกว้างกล่อง ไม่บีบข้อความ
          <div className="mt-3 grid grid-cols-2 gap-2 max-[389px]:grid-cols-1">
            <Button size="sm" variant="secondary" onClick={wait}>
              รอรถคันนี้
            </Button>
            <Button size="sm" icon={CarFront} onClick={() => setChanging(true)}>
              เปลี่ยนรถ
            </Button>
          </div>
        ))}

      {changing && <ChangeCarModal booking={booking} cars={data.cars} onClose={() => setChanging(false)} self />}
    </div>
  )
}
