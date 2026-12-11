import type { Booking, Ticket } from '../types'
import { rebaseEdit } from './concurrency'
import { auditService } from './auditService'
import { db, newId, type ListQuery } from './dataSource'
import { fmtDateShort, fmtTime } from '../lib/date'
import { requireBookingParty, requireStaff, sessionUser } from './guard'
import { notificationService, notifySafely } from './notificationService'

export type TicketInput = Omit<Ticket, 'id' | 'createdAt' | 'createdById' | 'matchedBookingId' | 'matchedDriverId' | 'acknowledgedAt' | 'disputeReason' | 'disputedAt'>

/** พนักงานบันทึกใบสั่งเอง — รถ/ผู้ขับมาจากการจอง ไม่ต้องกรอก */
export type TicketReport = Pick<Ticket, 'occurredAt' | 'location' | 'violation' | 'amount' | 'attachment' | 'note'>

/** ข้อหาที่พบบ่อย (มี "อื่น ๆ" ให้พิมพ์เองที่หน้าจอ) */
export const COMMON_VIOLATIONS = ['ขับรถเร็วเกินกำหนด', 'ฝ่าสัญญาณไฟแดง', 'จอดในที่ห้ามจอด', 'ไม่คาดเข็มขัดนิรภัย', 'ใช้โทรศัพท์ขณะขับรถ']

/** เหตุผลที่ผู้ขับโต้แย้งบ่อย (มี "อื่น ๆ" ให้พิมพ์เอง) */
export const DISPUTE_REASONS = ['ไม่ได้ใช้รถคันนี้ในเวลานั้น', 'คืนรถก่อนเวลาในใบสั่งแล้ว', 'ทะเบียนรถไม่ตรงกับที่ใช้']

/** ใบสั่งที่ผู้ขับยังต้องกดรับทราบ: จับคู่ผู้ขับแล้ว · ยังไม่ชำระ · ยังไม่รับทราบ/ไม่ได้โต้แย้ง · ไม่ได้บันทึกเอง */
export function needsAck(t: Ticket): boolean {
  return !!t.matchedDriverId && t.status !== 'paid' && !t.acknowledgedAt && !t.disputedAt && t.reportedById !== t.matchedDriverId
}

/** ผู้ขับของใบสั่งนี้เท่านั้น */
async function requireTicketDriver(id: string, action: string) {
  const [user, ticket] = await Promise.all([sessionUser(), db.get('tickets', id)])
  if (!ticket) throw new Error('ไม่พบใบสั่ง')
  if (!user || user.id !== ticket.matchedDriverId) throw new Error(`${action}ได้เฉพาะผู้ขับของใบสั่งนี้`)
  return { user, ticket }
}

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

  /** query เช่น { status: 'pending' } / { matchedDriverId } — ไม่ดึงใบสั่งทั้งบริษัทเมื่อไม่จำเป็น · เรียงตามเวลาที่บันทึก ล่าสุดก่อน */
  async list(query?: ListQuery): Promise<Ticket[]> {
    const all = await db.list('tickets', query)
    return all.sort((a, b) => (b.createdAt ?? b.occurredAt).localeCompare(a.createdAt ?? a.occurredAt))
  },

  async listForDriver(userId: string): Promise<Ticket[]> {
    return ticketService.list({ matchedDriverId: userId })
  },

  async create(input: TicketInput): Promise<Ticket> {
    const admin = await requireStaff()
    validate(input)
    if (!input.attachment) throw new Error('กรุณาแนบรูปใบสั่ง')
    const m = await matchDriver(input.carId, input.occurredAt)
    const ticket = await db.create('tickets', {
      ...input,
      id: newId('tk'),
      matchedBookingId: m.bookingId,
      matchedDriverId: m.driverId,
      createdById: admin.id,
      createdAt: new Date().toISOString(),
    })
    await auditService.record('ticket', 'create', { id: ticket.id, after: ticket })
    // แจ้งผู้ขับในแอปทันที (จับคู่ไม่ได้ = ไม่แจ้ง) — แจ้งไม่สำเร็จไม่ทำให้บันทึกใบสั่งล้มเหลว
    await notifySafely(() => notificationService.ticketIssued(ticket))
    return ticket
  },

  /**
   * พนักงาน (ผู้ขับ/ผู้จอง) บันทึกใบสั่งเอง — ระหว่างใช้รถ ตอนคืน หรือหลังคืนรถ
   * เวลาที่โดนต้องอยู่ในช่วงใช้รถจริง · ผูกกับการจองนี้ทันที (ไม่ต้องจับคู่) · แจ้งแอดมิน + แจ้งผู้ขับถ้าคนบันทึกไม่ใช่ผู้ขับ
   */
  async report(bookingId: string, input: TicketReport): Promise<Ticket> {
    const booking = await db.get('bookings', bookingId)
    if (!booking) throw new Error('ไม่พบรายการใช้รถ')
    const user = await requireBookingParty(booking, 'บันทึกใบสั่ง')
    if (!booking.actualStart) throw new Error('บันทึกใบสั่งได้หลังเริ่มใช้รถแล้ว')
    if (!input.violation.trim()) throw new Error('กรุณาระบุข้อหา')
    if (!(input.amount > 0)) throw new Error('กรุณากรอกค่าปรับ')
    if (!input.attachment) throw new Error('กรุณาแนบรูปใบสั่ง')
    const t = new Date(input.occurredAt).getTime()
    const s = new Date(booking.actualStart).getTime()
    const e = booking.actualEnd ? new Date(booking.actualEnd).getTime() : Date.now()
    // เผื่อ 1 นาที (เวลาในใบสั่งระบุถึงนาที)
    if (Number.isNaN(t) || t < s - 60_000 || t > e + 60_000) {
      const range = `${fmtDateShort(booking.actualStart)} ${fmtTime(booking.actualStart)}–${booking.actualEnd ? fmtTime(booking.actualEnd) : 'ตอนนี้'}`
      throw new Error(`เวลาที่โดนใบสั่งต้องอยู่ในช่วงที่ใช้รถ (${range})`)
    }
    // กันบันทึกซ้ำ: การจองเดียวกัน · นาทีเดียวกัน · ข้อหาเดียวกัน
    const existing = await db.list('tickets', { matchedBookingId: booking.id })
    const minute = Math.floor(t / 60_000)
    if (existing.some((x) => x.matchedBookingId === booking.id && Math.floor(new Date(x.occurredAt).getTime() / 60_000) === minute && x.violation.trim() === input.violation.trim())) throw new Error('บันทึกใบสั่งนี้ไว้แล้ว')
    const ticket = await db.create('tickets', {
      carId: booking.carId,
      occurredAt: new Date(t).toISOString(),
      location: input.location.trim(),
      violation: input.violation.trim(),
      amount: input.amount,
      attachment: input.attachment,
      note: input.note?.trim() || undefined,
      // ผู้ขับรู้เรื่องแล้ว (บันทึกเอง/คนในทริปบันทึก) → ไม่ต้องรอแอดมินแจ้ง
      status: 'notified',
      id: newId('tk'),
      matchedBookingId: booking.id,
      matchedDriverId: booking.driverId,
      reportedById: user.id,
      // ผู้ขับบันทึกเอง = รับทราบแล้ว · ผู้จองบันทึกแทน = ผู้ขับต้องกดรับทราบเอง
      acknowledgedAt: user.id === booking.driverId ? new Date().toISOString() : null,
      createdAt: new Date().toISOString(),
    })
    await auditService.record('ticket', 'create', { id: ticket.id, after: ticket, note: 'พนักงานบันทึกเอง' })
    await notifySafely(() => notificationService.ticketReported(ticket, user.id))
    if (user.id !== booking.driverId) await notifySafely(() => notificationService.ticketIssued(ticket))
    return ticket
  },

  async update(id: string, input: TicketInput, base?: object): Promise<Ticket> {
    await requireStaff()
    input = rebaseEdit(input, base, await db.get('tickets', id), 'ใบสั่ง')
    validate(input)
    const m = await matchDriver(input.carId, input.occurredAt)
    const before = await db.get('tickets', id)
    // เปลี่ยนผู้ขับ (แก้เวลา/ทะเบียน) → ผู้ขับคนใหม่ต้องรับทราบใหม่ และล้างการโต้แย้งเดิม
    const driverChanged = (before?.matchedDriverId ?? null) !== m.driverId
    const ticket = await db.update('tickets', id, { ...input, matchedBookingId: m.bookingId, matchedDriverId: m.driverId, ...(driverChanged ? { acknowledgedAt: null, disputeReason: null, disputedAt: null } : {}) })
    await auditService.record('ticket', 'update', { id, before, after: ticket })
    if (driverChanged) await notifySafely(() => notificationService.ticketIssued(ticket))
    return ticket
  },

  /** ผู้ขับรับทราบใบสั่ง — ใบที่ยังรอแจ้งผู้ขับ = ผู้ขับรู้แล้ว (แจ้งผู้ขับแล้ว) */
  async acknowledge(id: string): Promise<Ticket> {
    const { ticket: before } = await requireTicketDriver(id, 'รับทราบใบสั่ง')
    const ticket = await db.update('tickets', id, { acknowledgedAt: new Date().toISOString(), disputeReason: null, disputedAt: null, ...(before.status === 'pending' ? { status: 'notified' as const } : {}) })
    await auditService.record('ticket', 'update', { id, before, after: ticket, note: 'ผู้ขับรับทราบใบสั่ง' })
    return ticket
  },

  /** ผู้ขับแจ้งว่าไม่ใช่ตนขับ (ต้องระบุเหตุผล) → แจ้งแอดมินตรวจสอบ */
  async dispute(id: string, reason: string): Promise<Ticket> {
    const { ticket: before } = await requireTicketDriver(id, 'โต้แย้งใบสั่ง')
    if (!reason.trim()) throw new Error('กรุณาระบุเหตุผล')
    const ticket = await db.update('tickets', id, { disputeReason: reason.trim(), disputedAt: new Date().toISOString(), acknowledgedAt: null })
    await auditService.record('ticket', 'update', { id, before, after: ticket, note: 'ผู้ขับโต้แย้งใบสั่ง' })
    await notifySafely(() => notificationService.ticketDisputed(ticket))
    return ticket
  },

  /** แอดมินตรวจแล้วยืนยันผู้ขับเดิม → ล้างการโต้แย้ง และแจ้งผู้ขับให้รับทราบอีกครั้ง */
  async resolveDispute(id: string): Promise<Ticket> {
    await requireStaff()
    const before = await db.get('tickets', id)
    if (!before) throw new Error('ไม่พบใบสั่ง')
    const ticket = await db.update('tickets', id, { disputeReason: null, disputedAt: null })
    await auditService.record('ticket', 'update', { id, before, after: ticket, note: 'แอดมินยืนยันผู้ขับเดิม' })
    await notifySafely(() => notificationService.ticketIssued(ticket))
    return ticket
  },

  async remove(id: string): Promise<void> {
    await requireStaff()
    const before = await db.get('tickets', id)
    await db.remove('tickets', id)
    await auditService.record('ticket', 'delete', { id, before })
  },
}

/** ชื่อสถานะของใบสั่ง 1 ใบ — ใช้ชื่อเดียวกับฝั่งแอดมิน (รวมใบที่พนักงานบันทึกเอง) */
export const ticketStatusLabel = (t: Pick<Ticket, 'status' | 'reportedById'>): string => TICKET_STATUS_LABEL[t.status]

export const TICKET_STATUS_LABEL: Record<Ticket['status'], string> = {
  pending: 'รอแจ้งผู้ขับ',
  notified: 'แจ้งผู้ขับแล้ว',
  paid: 'ชำระแล้ว',
}
