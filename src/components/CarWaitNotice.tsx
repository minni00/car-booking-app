import { CarFront, Hourglass, Mail } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useCurrentUser } from '../context/AuthContext'
import { fmtTime } from '../lib/date'
import { cn } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { ChangeCarModal } from '../pages/admin/ChangeCarModal'
import { bookingService } from '../services/bookingService'
import { carService } from '../services/carService'
import { carInUseBefore, fmtOverdue, overdueMs, queueAhead, WAIT_NOTICE_MS, waitingOn } from '../services/overdueRules'
import { settingsService } from '../services/settingsService'
import { userService } from '../services/userService'
import type { Booking } from '../types'
import { Button } from './ui'

/**
 * แจ้งผู้รอคิวเรื่องรถคันที่จองไว้ (แสดงกับทุกคิวของรถคันนั้น เมื่อใกล้เวลารับรถ 60 นาที)
 * สีฟ้า = แจ้งให้ทราบ ยังไม่ต้องทำอะไร · สีเหลือง = ถึงเวลาต้องตัดสินใจ (รอรถ / เปลี่ยนรถ)
 * - คิวที่ต่อจากผู้ใช้รถโดยตรง: ใช้อยู่ในเวลา → ฟ้า "มีคนใช้รถคันนี้อยู่ก่อนหน้า" · เกินเวลา → เหลือง "รถยังไม่ถูกคืน" (+ อีเมลติดต่อผู้ใช้)
 * - มีคิวอื่นรอรถก่อนเรา: ยังไม่ถึงเวลารับรถของเรา → ฟ้า "รถอาจมาช้า" · ถึงเวลาแล้ว → เหลือง "ยังรับรถไม่ได้"
 *   (รถคืนแล้วไปที่คิวแรกก่อน — ไม่บอกให้เริ่มภายใน x นาที · ไม่แสดงช่องทางติดต่อผู้ใช้รถ)
 * ระหว่างรอไม่ถูกตัดสิทธิ์ No-Show (ดู planNoShows)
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
    // now: เวลาที่ตรวจล่าสุด (ตรวจใหม่ทุก 1 นาที) — ใช้ดูว่าถึงเวลารับรถของคิวนี้แล้วหรือยัง
    return { all, cars, users, noShow: settings.noShowMinutes, now: Date.now() }
  }, [booking.id])

  // ตรวจใหม่ทุก 1 นาทีเฉพาะตอนหน้าจอเปิดอยู่ (ดึงเฉพาะรถคันนี้) — สถานะเปลี่ยนตามเวลา (เกินเวลา / คืนรถ / คิวก่อนหน้ารับรถ)
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), 60_000)
    return () => clearInterval(t)
  }, [reload])

  if (!data) return null
  const prev = carInUseBefore(booking, data.all)
  // คิวอื่นที่รอรถคันนี้ก่อนเรา (เช่น สมชายใช้อยู่ → ณภัทร 13:00 → เรา 14:00) — รถว่างแล้วจะไปที่คิวแรกก่อน
  const ahead = queueAhead(booking, data.all)
  const first = ahead[0]
  if (!prev && !first) return null

  const blocker = waitingOn(booking, data.all)
  const nameOf = (id: string) => data.users.find((u) => u.id === id)?.name ?? 'พนักงาน'
  // ผู้ที่ใช้รถอยู่ — อีเมลติดต่อแสดงเฉพาะคิวที่รอรถจากเขาโดยตรงและเขาเกินเวลา
  const driver = prev ? data.users.find((u) => u.id === prev.driverId) : undefined
  const name = driver?.name ?? 'พนักงาน'
  const due = data.now >= new Date(booking.start).getTime()
  const canChange = booking.bookedById === user.id || booking.driverId === user.id

  const queueLine = first && (
    <>
      คิวก่อนคุณ: <B>{nameOf(first.driverId)}</B> <span className="num">{fmtTime(first.start)}–{fmtTime(first.end)}</span> น.{ahead.length > 1 && ` และอีก ${ahead.length - 1} คิว`}
    </>
  )
  // ผู้ใช้รถตอนนี้: เกินเวลา / ใช้อยู่ในเวลา / คืนแล้ว (รถว่าง แต่คิวก่อนหน้ายังไม่ได้รับ)
  const userLine = !prev ? (
    <>รถคืนแล้ว · รอคิวก่อนหน้ามารับรถ</>
  ) : blocker ? (
    first ? (
      <>
        เพราะ <B>{name}</B> คืนรถเกินเวลา <B num>{fmtOverdue(overdueMs(blocker))}</B>
      </>
    ) : (
      <>
        <B>{name}</B> ยังใช้อยู่ · เกินเวลาคืน <B num>{fmtOverdue(overdueMs(blocker))}</B>
      </>
    )
  ) : (
    <>
      <B>{name}</B> กำลังใช้อยู่ · กำหนดคืน <B num>{fmtTime(prev.end)}</B> น.
    </>
  )

  // ---------- สีฟ้า: แจ้งให้ทราบ ----------
  // ผู้ใช้ก่อนหน้ายังอยู่ในเวลา · หรือยังไม่ถึงเวลารับรถของเราและมีคิวอื่นรอก่อน
  const info = (!blocker && !(first && due)) || (first && !due)
  if (info) {
    const title = blocker || !prev ? 'รถอาจมาช้า' : 'มีคนใช้รถคันนี้อยู่ก่อนหน้า'
    return (
      <div role="status" className={cn('rounded-2xl border border-brand/15 bg-brand-soft p-4 text-ink', className)}>
        <div className="flex gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-brand">
            {blocker || !prev ? <Hourglass className="size-[18px]" strokeWidth={2} /> : <CarFront className="size-[18px]" strokeWidth={2} />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] leading-snug font-semibold">{title}</p>
            {first && blocker ? (
              <>
                <Line first>{queueLine} ยังรอรถอยู่</Line>
                <Line>{userLine}</Line>
                <p className="text-[12px] leading-relaxed text-muted">ไม่ต้องทำอะไรตอนนี้ · ระบบจะแจ้งเมื่อเวลารับรถของคุณเปลี่ยน</p>
              </>
            ) : (
              <>
                <Line first>{userLine}</Line>
                {queueLine && <Line>{queueLine}</Line>}
              </>
            )}
          </div>
        </div>
        {canChange && first && (
          <button type="button" onClick={() => setChanging(true)} className="mt-2 ml-12 text-[13px] font-semibold text-brand hover:underline">
            เปลี่ยนเป็นรถคันอื่น
          </button>
        )}
        {changing && <ChangeCarModal booking={booking} cars={data.cars} onClose={() => setChanging(false)} self />}
      </div>
    )
  }

  // ---------- สีเหลือง: ถึงเวลาต้องตัดสินใจ ----------
  const wait = () => {
    setWaiting(true)
    try {
      localStorage.setItem(waitKey(booking.id), '1')
    } catch {
      // จำตัวเลือกไม่ได้ — แสดงแบบเต็มอีกครั้งเมื่อเปิดใหม่
    }
  }
  const showEmail = !first && !!blocker && !!driver?.email

  return (
    <div role="status" className={cn('rounded-2xl border border-amber-200 bg-amber-50 p-4 text-ink', className)}>
      <div className="flex gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700">
          <Hourglass className="size-[18px]" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          {first ? (
            // ถึงเวลารับรถแล้ว แต่ยังมีคิวก่อนหน้า (รถว่างแล้วไปที่คิวนั้นก่อน) — ไม่บอกให้เริ่มภายใน x นาที
            <>
              <p className="text-[15px] leading-snug font-semibold">{waiting ? 'กำลังรอรถ' : 'ยังรับรถไม่ได้'}</p>
              <Line first>
                {queueLine} {prev ? 'ยังรอรถอยู่' : 'ต้องรับรถก่อน'}
              </Line>
              <Line>{userLine}</Line>
              <p className="text-[12px] leading-relaxed text-muted">ระหว่างรอไม่ถูกตัดสิทธิ์ · ระบบจะแจ้งเมื่อถึงคิวของคุณ</p>
            </>
          ) : (
            <>
              <p className="text-[15px] leading-snug font-semibold">{waiting ? 'กำลังรอรถคืน' : 'รถยังไม่ถูกคืน'}</p>
              <Line first>{userLine}</Line>
              <p className="text-[12px] leading-relaxed text-muted">ระหว่างรอไม่ถูกตัดสิทธิ์ · รถคืนแล้ว เริ่มใช้รถภายใน {data.noShow} นาที</p>
            </>
          )}
          {showEmail && driver && (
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

/** ข้อความเน้น (ชื่อคน / เวลา) */
function B({ children, num }: { children: ReactNode; num?: boolean }) {
  return <span className={cn('font-medium text-ink', num && 'num')}>{children}</span>
}

/** บรรทัดรายละเอียดในกล่อง */
function Line({ children, first }: { children: ReactNode; first?: boolean }) {
  return <p className={cn('text-[13px] leading-relaxed text-ink/75', first && 'mt-0.5')}>{children}</p>
}
