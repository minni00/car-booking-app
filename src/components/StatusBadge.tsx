import { fmtOverdue, type PickupState } from '../services/overdueRules'
import type { Booking, Car } from '../types'
import { Badge } from './ui'

const BOOKING: Record<Booking['status'], { label: string; tone: 'blue' | 'green' | 'neutral' | 'red' | 'amber' | 'dark' }> = {
  upcoming: { label: 'รอใช้รถ', tone: 'blue' },
  in_progress: { label: 'กำลังใช้รถ', tone: 'dark' },
  overdue: { label: 'เกินกำหนดคืนรถ', tone: 'red' },
  completed: { label: 'คืนรถแล้ว', tone: 'green' },
  cancelled: { label: 'ยกเลิก', tone: 'neutral' },
  no_show: { label: 'ไม่มารับรถ', tone: 'red' },
}

/** ถึงเวลารับรถแล้วแต่ยังไม่เริ่มใช้ (แสดงผลอย่างเดียว ข้อมูลยังเป็น upcoming) */
export const PICKUP_LABEL = { due: 'ถึงเวลารับรถ', waiting: 'รอรถคืน', queue: 'รอคิวก่อนหน้า' } as const

/** ป้ายสถานะ: ถึงเวลารับรถ / รอรถคืน (คนก่อนยังไม่คืน) / รอคิวก่อนหน้า (รถคืนแล้ว คิวก่อนหน้ายังไม่รับ) */
export function pickupLabel(p: PickupState): string {
  if (p.kind === 'due') return PICKUP_LABEL.due
  return p.reason === 'queue' ? PICKUP_LABEL.queue : PICKUP_LABEL.waiting
}

/** ข้อความประกอบ: "เริ่มใช้รถภายใน 18 นาที" / "ไม่ถูกตัดสิทธิ์ระหว่างรอ" */
export function pickupNote(p: PickupState): string {
  if (p.kind === 'waiting') return p.reason === 'queue' ? 'รถคืนแล้ว รอคิวก่อนหน้ารับรถ · ไม่ถูกตัดสิทธิ์ระหว่างรอ' : 'คนก่อนหน้ายังไม่คืนรถ · ไม่ถูกตัดสิทธิ์ระหว่างรอ'
  return p.msLeft > 0 ? `เริ่มใช้รถภายใน ${fmtOverdue(p.msLeft + 60_000 - 1)}` : 'กำลังปล่อยคิว'
}

export function BookingStatusBadge({ status, pickup }: { status: Booking['status']; pickup?: PickupState | null }) {
  if (status === 'upcoming' && pickup) return <Badge tone="amber">{pickupLabel(pickup)}</Badge>
  const s = BOOKING[status]
  return <Badge tone={s.tone}>{s.label}</Badge>
}

export function CarStatusBadge({ car, inUse, overdue, pickupDue }: { car: Car; inUse?: boolean; overdue?: boolean; pickupDue?: boolean }) {
  if (car.status === 'maintenance') return <Badge tone="amber">ซ่อมบำรุง</Badge>
  if (overdue) return <Badge tone="red">เกินกำหนดคืน</Badge>
  // มีคนจองช่วงนี้ ถึงเวลารับรถแล้วแต่ยังไม่มารับ (รถยังจอดอยู่)
  if (pickupDue) return <Badge tone="amber">{PICKUP_LABEL.due}</Badge>
  if (inUse) return <Badge tone="dark">กำลังใช้งาน</Badge>
  return <Badge tone="green">ว่าง</Badge>
}

/** ชื่อสถานะการจอง (ใช้ในรายงาน/ไฟล์ส่งออก) */
export const BOOKING_STATUS_LABEL = Object.fromEntries(Object.entries(BOOKING).map(([k, v]) => [k, v.label])) as Record<Booking['status'], string>
