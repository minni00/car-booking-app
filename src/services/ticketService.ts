import type { Booking, Ticket } from '../types'
import { auditService } from './auditService'
import { db, newId, type ListQuery } from './dataSource'
import { requireStaff } from './guard'
import { notificationService, notifySafely } from './notificationService'

export type TicketInput = Omit<Ticket, 'id' | 'createdAt' | 'matchedBookingId' | 'matchedDriverId'>

export interface TicketMatch {
  bookingId: string | null
  driverId: string | null
  /** รายการที่จับคู่ได้ (ให้หน้าจอแสดงได้โดยไม่ต้องโหลดประวัติทั้งหมด) */
  booking?: Booking
}

/**
 * จับคู่ผู้ขับอัตโนมัติ: หารายการของรถคันนั้นที่เวลาเกิดเหตุอยู่ระหว่าง actual_start – actual_end
 * (รายการที่ยังไม่คืนรถ นับ actual_end = ตอนนี้)
 * ดึงเฉพาะรถคันนั้นที่เริ่มใช้ภายใน 31 วันก่อนเกิดเหตุ — ไม่โหลดประวัติทั้งหมด (ทริปหนึ่งไม่ยาวเกิน 31 วัน)
 */
async function matchDriver(carId: string, occurredAt: string): Promise<TicketMatch> {
  const t = new Date(occurredAt).getTime()
  if (!carId || Number.isNaN(t)) return { bookingId: null, driverId: null }
  const bookings = await db.list('bookings', { carId, startAfter: new Date(t - 31 * 86_400_000).toISOString(), startBefore: new Date(t + 1).toISOString() })
  const hit = bookings.find((b) => {
    if (b.carId !== carId || !b.actualStart) return false
    const s = new Date(b.actualStart).getTime()
    const e = b.actualEnd ? new Date(b.actualEnd).getTime() : Date.now()
    return t >= s && t <= e
  })
  return { bookingId: hit?.id ?? null, driverId: hit?.driverId ?? null, ...(hit ? { booking: hit } : {}) }
}

function validate(input: TicketInput) {
  if (!input.carId) throw new Error('กรุณาเลือกรถ')
  if (!input.violation.trim()) throw new Error('กรุณาระบุข้อหา')
  if (!(input.amount >= 0)) throw new Error('จำนวนเงินไม่ถูกต้อง')
}

export const ticketService = {
  matchDriver,

  /** query เช่น { status: 'pending' } / { matchedDriverId } — ไม่ดึงใบสั่งทั้งบริษัทเมื่อไม่จำเป็น */
  async list(query?: ListQuery): Promise<Ticket[]> {
    const all = await db.list('tickets', query)
    return all.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
  },

  async listForDriver(userId: string): Promise<Ticket[]> {
    return ticketService.list({ matchedDriverId: userId })
  },

  async create(input: TicketInput): Promise<Ticket> {
    await requireStaff()
    validate(input)
    const m = await matchDriver(input.carId, input.occurredAt)
    const ticket = await db.create('tickets', {
      ...input,
      id: newId('tk'),
      matchedBookingId: m.bookingId,
      matchedDriverId: m.driverId,
      createdAt: new Date().toISOString(),
    })
    await auditService.record('ticket', 'create', { id: ticket.id, after: ticket })
    // แจ้งผู้ขับในแอปทันที (จับคู่ไม่ได้ = ไม่แจ้ง) — แจ้งไม่สำเร็จไม่ทำให้บันทึกใบสั่งล้มเหลว
    await notifySafely(() => notificationService.ticketIssued(ticket))
    return ticket
  },

  async update(id: string, input: TicketInput): Promise<Ticket> {
    await requireStaff()
    validate(input)
    const m = await matchDriver(input.carId, input.occurredAt)
    const before = await db.get('tickets', id)
    const ticket = await db.update('tickets', id, { ...input, matchedBookingId: m.bookingId, matchedDriverId: m.driverId })
    await auditService.record('ticket', 'update', { id, before, after: ticket })
    return ticket
  },

  async remove(id: string): Promise<void> {
    await requireStaff()
    const before = await db.get('tickets', id)
    await db.remove('tickets', id)
    await auditService.record('ticket', 'delete', { id, before })
  },
}

export const TICKET_STATUS_LABEL: Record<Ticket['status'], string> = {
  pending: 'รอแจ้งผู้ขับ',
  notified: 'แจ้งผู้ขับแล้ว',
  paid: 'ชำระแล้ว',
}
