import { config } from '../config'
import { addMinutes, fmtRange, fmtTime, overlaps, parseDateKey } from '../lib/date'
import type { AccidentInfo, Attachment, Booking, Destination, ExpenseKind, ExpenseLog, FuelLog, FuelPay, GeoPoint, RoadIssue, TripIssue } from '../types'
import { auditService } from './auditService'
import { db, newId, type ListQuery } from './dataSource'
import { requireBookingParty } from './guard'
import { notificationService, notifySafely } from './notificationService'
import { ACTIVE_STATUSES, isInUse, noShowSince, OVERDUE_DEFAULTS, planNoShows, runOverdueSweep, type OverdueAdapter } from './overdueRules'
import { settingsService } from './settingsService'

export { ACTIVE_STATUSES }

/** การจองที่ยังกันเวลารถอยู่ (ไม่ดึงประวัติ) — ทั้งหมด หรือเฉพาะรถคันเดียว */
const listActive = (carId?: string) => db.list('bookings', { status: ACTIVE_STATUSES, carId })

/**
 * โหมด api: ให้ Scheduled Task ฝั่งเซิร์ฟเวอร์ (jobs/overdue-sweep.ts ทุก 5 นาที) ตรวจ No-Show/เกินเวลาที่เดียว
 * ไม่ให้ทุกเครื่องที่เปิดแอปยิงตรวจซ้ำทุกนาที (ลดคำขอ/ค่าอ่านฐานข้อมูล และกันแจ้งเตือนซ้ำจากหลายเครื่อง)
 * โหมด mock: ไม่มีเซิร์ฟเวอร์ → ตรวจในแอปเหมือนเดิม
 */
export const SWEEP_IN_APP = config.dataSource !== 'api'

export interface BookingInput {
  carId: string
  bookedById: string
  driverId: string
  purpose: string
  passengers: number
  start: string
  end: string
  pickupPin?: GeoPoint | null
  destination?: Destination | null
}

export interface BusyBlock {
  bookingId: string
  start: number
  end: number
  /** ช่วงรวม buffer ก่อน/หลัง */
  blockedStart: number
  blockedEnd: number
  status: Booking['status']
  driverId: string
}

export interface StartTripInput {
  mileage: number
  gps?: GeoPoint | null
  photos: Attachment[]
  odometerPhoto?: Attachment | null
  issue?: TripIssue | null
  note?: string
}

/** ตรวจรูปเลขไมล์ (บังคับ) และการแจ้งปัญหา (ถ้าแจ้ง ต้องมีรายละเอียดและรูป) */
function validateTripEvidence(input: { odometerPhoto?: Attachment | null; issue?: TripIssue | null }): void {
  if (!input.odometerPhoto) throw new Error('กรุณาถ่ายรูปหน้าปัดเลขไมล์')
  if (input.issue) {
    if (!input.issue.note.trim()) throw new Error('กรุณาระบุรายละเอียดปัญหา/รอยที่พบ')
    if (!input.issue.photos.length) throw new Error('กรุณาแนบรูปปัญหา/รอยที่พบอย่างน้อย 1 รูป')
  }
}

const cleanIssue = (issue?: TripIssue | null): TripIssue | null => (issue ? { note: issue.note.trim(), photos: issue.photos } : null)

export interface FuelInput {
  method: FuelPay
  amount: number
  liters?: number
  mileage: number
  odometerPhoto: Attachment | null
  slip: Attachment | null
}

export interface ExpenseInput {
  kind: ExpenseKind
  method: FuelPay
  amount: number
  note?: string
  slip: Attachment | null
}

export interface ReturnCarInput {
  mileage: number
  parkingSpot: string
  keyLocation: string
  gps?: GeoPoint | null
  photos: Attachment[]
  odometerPhoto?: Attachment | null
  issue?: TripIssue | null
  note?: string
}

/**
 * เวลาสิ้นสุดที่มีผล
 * - กำลังใช้รถ: นับถึงตอนนี้ถ้าเลยเวลาคืน
 * - เกินกำหนดคืน: กันเพิ่มจากตอนนี้อีก holdMinutes เพื่อไม่ให้แสดงว่ารถว่าง/จองทับได้
 */
function effectiveEnd(b: Booking, now = Date.now()): number {
  const end = new Date(b.end).getTime()
  if (b.status === 'overdue') return Math.max(end, now + OVERDUE_DEFAULTS.holdMinutes * 60_000)
  return b.status === 'in_progress' ? Math.max(end, now) : end
}

/** ตัดสิทธิ์ No-Show (กติกาใน overdueRules.planNoShows) — ดึงเฉพาะรายการ active + ที่เพิ่งคืนรถ */
async function sweepNoShows(): Promise<void> {
  const { noShowMinutes } = await settingsService.get()
  const now = Date.now()
  const active = await listActive()
  const since = noShowSince(active, noShowMinutes, now)
  if (!since) return
  const returned = await db.list('bookings', { status: 'completed', endAfter: since })
  for (const id of planNoShows([...active, ...returned], noShowMinutes, now)) {
    const cut = await db.update('bookings', id, { status: 'no_show' })
    await notifySafely(() => notificationService.noShow(cut))
  }
}

/** ตรวจการใช้รถเกินเวลา (ตรรกะกลางใน overdueRules) — ใช้ db ในแอป */
const localOverdueAdapter: OverdueAdapter = {
  listBookings: () => listActive(),
  getSettings: () => settingsService.get(),
  async updateBooking(id, patch, expectStatus) {
    const cur = await db.get('bookings', id)
    if (!cur || cur.status !== expectStatus) return false
    await db.update('bookings', id, patch)
    return true
  },
  notify: (n, b, related) => notifySafely(() => notificationService.tripAlert(n, b, related)).then(() => undefined),
}

/** กันรันซ้อนกัน (หลายหน้าจอโหลดข้อมูลพร้อมกัน) */
let sweeping: Promise<unknown> | null = null
function sweepOverdue(): Promise<unknown> {
  sweeping ??= runOverdueSweep(localOverdueAdapter).finally(() => {
    sweeping = null
  })
  return sweeping
}

/** ตรวจ No-Show + เกินเวลา ทีละรอบ — หลายหน้าโหลดพร้อมกันใช้รอบเดียวกัน (กันแจ้งเตือนซ้ำ) */
let sweepRound: Promise<void> | null = null
function sweep(): Promise<void> {
  if (!SWEEP_IN_APP) return Promise.resolve()
  sweepRound ??= (async () => {
    await sweepNoShows()
    await sweepOverdue()
  })().finally(() => {
    sweepRound = null
  })
  return sweepRound
}

async function findConflict(carId: string, start: Date, end: Date, excludeId?: string): Promise<Booking | undefined> {
  const { bufferMinutes } = await settingsService.get()
  const all = await listActive(carId)
  const buf = bufferMinutes * 60_000
  return all.find(
    (b) =>
      b.carId === carId &&
      b.id !== excludeId &&
      ACTIVE_STATUSES.includes(b.status) &&
      overlaps(start.getTime(), end.getTime(), new Date(b.start).getTime() - buf, effectiveEnd(b) + buf),
  )
}

/** ยังไม่คืนรถคันเดิม — หน้าจองแสดงปุ่มไปหน้าคืนรถ (bookingId = รายการที่ต้องคืน) */
export class UnreturnedCarError extends Error {
  readonly bookingId: string
  constructor(message: string, bookingId: string) {
    super(message)
    this.bookingId = bookingId
    this.name = 'UnreturnedCarError'
  }
}

/**
 * ผู้ขับ 1 คนใช้รถได้ทีละคัน (จองแทนเพื่อน = คนละผู้ขับ จองเวลาเดียวกันได้)
 * - ใช้รถเกินเวลาแล้วยังไม่คืน → ต้องคืนก่อนจองคันอื่น
 * - กำลังใช้รถ → จองคันอื่นได้หลังเวลาคืน
 * - จองไว้ (ยังไม่เริ่ม) → เวลาห้ามทับกัน
 */
export interface DriverClash {
  /** overdue = เกินเวลายังไม่คืน · in_use = กำลังใช้รถ · booked = จองเวลาทับไว้แล้ว */
  kind: 'overdue' | 'in_use' | 'booked'
  title: string
  detail: string
  /** ข้อความเต็ม (title · detail) ใช้ตอนบันทึกไม่ผ่าน */
  message: string
  /** ยังไม่คืนรถคันนี้ — มีเมื่อผู้ใช้เปิดหน้าคืนรถของรายการนั้นได้ */
  returnBookingId?: string
}

/** ตรวจว่าผู้ขับมีรถที่ยังไม่คืน/จองเวลาทับอยู่ไหม · viewerId = คนที่ทำรายการ (ใช้ตัดสินว่าแสดงปุ่มไปหน้าคืนรถได้ไหม) */
async function findDriverClash(
  input: Pick<BookingInput, 'driverId' | 'bookedById' | 'start' | 'end'>,
  excludeId?: string,
  viewerId = input.bookedById,
): Promise<DriverClash | null> {
  const start = new Date(input.start)
  const end = new Date(input.end)
  const mine = (await db.list('bookings', { status: ACTIVE_STATUSES, driverId: input.driverId })).filter(
    (b) => b.driverId === input.driverId && b.id !== excludeId && ACTIVE_STATUSES.includes(b.status),
  )
  const clash = mine.find((b) => b.status === 'overdue') ?? mine.find((b) => overlaps(start.getTime(), end.getTime(), new Date(b.start).getTime(), effectiveEnd(b)))
  if (!clash) return null
  const plate = (await db.get('cars', clash.carId))?.plate ?? ''
  const self = input.driverId === input.bookedById
  // ชื่อคนต้องเว้นวรรคก่อนข้อความ · "คุณ" ไม่เว้น
  const who = self ? 'คุณ' : `${(await db.get('users', input.driverId))?.name ?? 'ผู้ขับ'} `
  const make = (kind: DriverClash['kind'], title: string, detail: string): DriverClash => ({
    kind,
    title,
    detail,
    message: `${title} · ${detail}`,
    // ปุ่มไปหน้าคืนรถ เฉพาะรถที่ใช้อยู่ และคนที่เปิดหน้านั้นได้ (ผู้จอง/ผู้ขับของรายการนั้น)
    returnBookingId: isInUse(clash) && [clash.bookedById, clash.driverId].includes(viewerId) ? clash.id : undefined,
  })
  if (clash.status === 'overdue') {
    return make('overdue', `${who}ยังไม่ได้คืนรถ ${plate}`, `เกินกำหนดคืนแล้ว ต้องคืนรถคันนี้ก่อนจึงจะจอง${self ? 'ใหม่' : 'ให้'}ได้`)
  }
  if (clash.status === 'in_progress') {
    return make('in_use', `${who}กำลังใช้รถ ${plate} ถึง ${fmtTime(clash.end)} น.`, self ? 'เลือกเวลาหลังคืนรถ หรือคืนรถก่อน' : 'เลือกเวลาหลังคืนรถ')
  }
  return make('booked', `${who}จองรถช่วงนี้ไว้แล้ว`, `${plate} · ${fmtRange(clash.start, clash.end)} น. เลือกเวลาอื่น`)
}

async function checkDriverClash(input: BookingInput, excludeId?: string): Promise<void> {
  const clash = await findDriverClash(input, excludeId)
  if (!clash) return
  throw clash.returnBookingId ? new UnreturnedCarError(clash.message, clash.returnBookingId) : new Error(clash.message)
}

async function validate(input: BookingInput, excludeId?: string): Promise<void> {
  const start = new Date(input.start)
  const end = new Date(input.end)
  if (!input.purpose.trim()) throw new Error('กรุณาระบุวัตถุประสงค์การใช้รถ')
  if (end <= start) throw new Error('เวลาคืนรถต้องหลังเวลารับรถ')
  if (start.getTime() < Date.now() - 5 * 60_000) throw new Error('ไม่สามารถจองย้อนหลังได้')
  // เวลาเปิดจอง (หน้าตั้งค่า) — หน้าจอให้เลือกเฉพาะช่วงนี้อยู่แล้ว ตรวจซ้ำกันเรียกฟังก์ชันตรง
  const { dayStartHour, dayEndHour } = await settingsService.get()
  const dayStart = new Date(start)
  dayStart.setHours(0, 0, 0, 0)
  const startMin = (start.getTime() - dayStart.getTime()) / 60_000
  const endMin = (end.getTime() - dayStart.getTime()) / 60_000
  if (startMin < dayStartHour * 60 || endMin > dayEndHour * 60) {
    throw new Error(`จองได้ระหว่าง ${String(dayStartHour).padStart(2, '0')}:00–${String(dayEndHour).padStart(2, '0')}:00 ภายในวันเดียวกัน`)
  }
  const car = await db.get('cars', input.carId)
  if (!car || car.removedAt) throw new Error('ไม่พบรถคันนี้')
  if (car.status !== 'available') throw new Error('รถคันนี้ปิดซ่อมบำรุงอยู่ ไม่เปิดให้จอง')
  if (input.passengers > car.seats) throw new Error(`รถคันนี้รองรับได้ ${car.seats} ที่นั่ง`)
  const conflict = await findConflict(input.carId, start, end, excludeId)
  if (conflict) throw new Error('ช่วงเวลานี้ชนกับการจองอื่น กรุณาเลือกเวลาใหม่')
  await checkDriverClash(input, excludeId)
}

export const bookingService = {
  findConflict,

  /** ตรวจล่วงหน้าตอนเลือกเวลา (กติกาเดียวกับตอนบันทึก) */
  findDriverClash,

  /** ตรวจ No-Show + เกินกำหนดคืนรถ (เรียกเองได้ เช่น ตัวจับเวลาในแอป) */
  sweep,

  /** ทุกรายการรวมประวัติ — ใช้เฉพาะหน้าที่ต้องดูประวัติจริง (รายงาน/ใบสั่งของแอดมิน) · หน้าอื่นใช้ listActive / listForUser */
  async list(query?: ListQuery): Promise<Booking[]> {
    await sweep()
    const all = await db.list('bookings', query)
    return all.sort((a, b) => a.start.localeCompare(b.start))
  },

  /** เฉพาะรายการที่ยังกันเวลารถ (รอใช้ / กำลังใช้ / เกินกำหนด) — ขนาดคงที่ ไม่โตตามประวัติ */
  async listActive(carId?: string): Promise<Booking[]> {
    await sweep()
    const all = await listActive(carId)
    return all.sort((a, b) => a.start.localeCompare(b.start))
  },

  /**
   * ข้อมูลประกอบสถานะ "ถึงเวลารับรถ / รอรถคืน" (overdueRules.pickupState) ของคิวที่เลยเวลาเริ่มแล้ว
   * ดึงเฉพาะรายการ active + ที่เพิ่งคืนรถ (เหมือนการตัดสิทธิ์ No-Show) · ไม่มีคิวที่ถึงเวลา = ไม่ดึงอะไร
   */
  async pickupContext(mine: Booking[]): Promise<Booking[]> {
    const now = Date.now()
    const started = mine.filter((b) => b.status === 'upcoming' && new Date(b.start).getTime() <= now).map((b) => b.start)
    if (!started.length) return []
    const since = started.sort()[0]
    const [active, returned] = await Promise.all([listActive(), db.list('bookings', { status: 'completed', endAfter: since })])
    return [...active, ...returned]
  },

  async get(id: string): Promise<Booking | undefined> {
    await sweep()
    return db.get('bookings', id)
  },

  /**
   * การจองของผู้ใช้ — รายการที่จองเอง + รายการที่คนอื่นจองให้ (ผู้ใช้เป็นผู้ขับ)
   * activeOnly: เฉพาะที่ยังไม่จบ — ใช้กับส่วนที่โหลดทุกครั้งที่เปิดแอป (ไม่ลากประวัติทั้งหมดที่โตทุกปี)
   */
  async listForUser(userId: string, opts: { activeOnly?: boolean } = {}): Promise<Booking[]> {
    await sweep()
    const status = opts.activeOnly ? ACTIVE_STATUSES : undefined
    const [booked, driving] = await Promise.all([db.list('bookings', { bookedById: userId, status }), db.list('bookings', { driverId: userId, status })])
    const byId = new Map([...booked, ...driving].map((b) => [b.id, b]))
    return [...byId.values()].sort((a, b) => a.start.localeCompare(b.start))
  },

  /** รายการถัดไป: กำลังใช้อยู่ก่อน แล้วค่อยเป็นคิวที่ใกล้ที่สุด */
  async nextTripFor(userId: string): Promise<Booking | undefined> {
    const mine = await bookingService.listForUser(userId)
    return mine.find((b) => isInUse(b)) ?? mine.find((b) => b.status === 'upcoming')
  },

  /** ช่วงที่ไม่ว่างของรถในวันที่เลือก (รวม Buffer) */
  async busyBlocks(carId: string, dateKey: string, excludeId?: string): Promise<BusyBlock[]> {
    const [{ bufferMinutes }, active] = await Promise.all([settingsService.get(), bookingService.listActive(carId)])
    return busyBlocksOf(active, carId, dateKey, bufferMinutes, excludeId)
  },

  async create(input: BookingInput): Promise<Booking> {
    await validate(input)
    const booking = await db.create('bookings', {
      ...input,
      purpose: input.purpose.trim(),
      id: newId('bk'),
      status: 'upcoming',
      createdAt: new Date().toISOString(),
    })
    // อีเมลยืนยันการจองถึงผู้จอง (ส่งไม่สำเร็จไม่กระทบการจอง)
    await notifySafely(() => notificationService.bookingConfirmed(booking))
    return booking
  },

  async update(id: string, input: BookingInput, editedById?: string): Promise<Booking> {
    const existing = await db.get('bookings', id)
    if (!existing) throw new Error('ไม่พบการจอง')
    if (existing.status !== 'upcoming') throw new Error('แก้ไขได้เฉพาะการจองที่ยังไม่เริ่มใช้รถ')
    await requireBookingParty(existing, 'แก้ไขการจอง')
    await validate(input, id)
    const updated = await db.update('bookings', id, { ...input, purpose: input.purpose.trim() })
    await auditService.record('booking', 'update', { id, before: existing, after: updated })
    await notifySafely(() => notificationService.bookingUpdated(updated, existing, editedById))
    return updated
  },

  /** ยกเลิก (ผู้จองหรือผู้ขับที่ถูกจองให้) → แจ้งทั้งสองฝ่ายในแอป */
  async cancel(id: string, cancelledById?: string, reason?: string): Promise<Booking> {
    const existing = await db.get('bookings', id)
    if (existing?.status !== 'upcoming') throw new Error('ยกเลิกได้เฉพาะการจองที่ยังไม่เริ่มใช้รถ')
    await requireBookingParty(existing, 'ยกเลิกการจอง')
    const cancelled = await db.update('bookings', id, { status: 'cancelled', cancelReason: reason?.trim() || null, cancelledById: cancelledById ?? null, cancelledAt: new Date().toISOString() })
    await auditService.record('booking', 'cancel', { id, before: existing, after: cancelled, note: cancelled.cancelReason })
    await notifySafely(() => notificationService.bookingCancelled(cancelled, cancelledById))
    return cancelled
  },

  /** ขั้นที่ 1: เริ่มใช้รถ */
  async startTrip(id: string, input: StartTripInput): Promise<Booking> {
    const b = await db.get('bookings', id)
    if (!b || b.status !== 'upcoming') throw new Error('การจองนี้ไม่อยู่ในสถานะรอใช้รถ')
    const car = await db.get('cars', b.carId)
    if (!car) throw new Error('ไม่พบรถ')
    if (car.status !== 'available') throw new Error('รถคันนี้ถูกปิดซ่อมบำรุง กรุณาติดต่อแอดมิน')
    if (!input.gps) throw new Error('กรุณากดบันทึกตำแหน่งจุดขึ้นรถ')
    const earliest = addMinutes(b.start, -60).getTime()
    if (!config.testMode && Date.now() < earliest) throw new Error('เริ่มใช้รถได้ก่อนเวลาจองไม่เกิน 60 นาที')
    const inUse = (await listActive(b.carId)).find((x) => x.carId === b.carId && isInUse(x))
    if (inUse) throw new Error('รถคันนี้ยังไม่ถูกคืนจากผู้ใช้ก่อนหน้า')
    if (!Number.isFinite(input.mileage) || input.mileage < car.mileage) {
      throw new Error(`เลขไมล์เริ่มต้นต้องไม่น้อยกว่าเลขไมล์ล่าสุด (${car.mileage.toLocaleString('th-TH')} กม.)`)
    }
    validateTripEvidence(input)
    const started = await db.update('bookings', id, {
      status: 'in_progress',
      actualStart: new Date().toISOString(),
      startMileage: input.mileage,
      startGps: input.gps ?? null,
      startPhotos: input.photos,
      startOdometerPhoto: input.odometerPhoto ?? null,
      startIssue: cleanIssue(input.issue),
      startNote: input.note?.trim() || null,
      extensions: [],
    })
    const issue = started.startIssue
    if (issue) await notifySafely(() => notificationService.issueReported(started, 'start', issue))
    return started
  },

  /** ระหว่างใช้รถ: แจ้งรถเสีย/มีปัญหา หรืออุบัติเหตุ → แจ้งแอดมินทันที */
  async reportProblem(id: string, issue: TripIssue & { kind?: RoadIssue['kind']; accident?: AccidentInfo }): Promise<Booking> {
    const b = await db.get('bookings', id)
    if (!b || !isInUse(b)) throw new Error('แจ้งปัญหาได้เฉพาะรายการที่กำลังใช้งาน')
    const accident = issue.kind === 'accident'
    if (!issue.note.trim()) throw new Error(accident ? 'กรุณาเล่าเหตุการณ์โดยย่อ' : 'กรุณาระบุอาการหรือปัญหาที่พบ')
    if (accident && !issue.photos.length) throw new Error('กรุณาถ่ายรูปที่เกิดเหตุอย่างน้อย 1 รูป')
    const entry: RoadIssue = {
      note: issue.note.trim(),
      photos: issue.photos,
      at: new Date().toISOString(),
      kind: accident ? 'accident' : 'problem',
      ...(accident && issue.accident ? { accident: { injured: issue.accident.injured, otherParty: issue.accident.otherParty?.trim() || undefined, claimNo: issue.accident.claimNo?.trim() || undefined, gps: issue.accident.gps ?? null } } : {}),
    }
    const updated = await db.update('bookings', id, { roadIssues: [...(b.roadIssues ?? []), entry] })
    await notifySafely(() => notificationService.carProblem(updated, entry))
    return updated
  },

  /** บันทึกการเติมน้ำมัน/ชาร์จไฟระหว่างใช้รถ (เพิ่มได้หลายครั้งจนกว่าจะคืนรถ) */
  async addFuel(id: string, input: FuelInput): Promise<Booking> {
    const b = await db.get('bookings', id)
    if (!b || !isInUse(b)) throw new Error('บันทึกได้เฉพาะรายการที่กำลังใช้รถ')
    if (input.method !== 'company_card' && input.method !== 'reimburse') throw new Error('กรุณาเลือกวิธีจ่าย')
    if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error('กรุณาระบุยอดเงิน')
    if (input.amount > 100_000) throw new Error('ยอดเงินสูงผิดปกติ กรุณาตรวจสอบอีกครั้ง')
    if (input.liters != null && (!Number.isFinite(input.liters) || input.liters <= 0 || input.liters > 500)) throw new Error('จำนวนลิตรไม่ถูกต้อง')
    // เลขไมล์ต้องไม่น้อยกว่าตอนเริ่ม และไม่น้อยกว่าครั้งที่เติมก่อนหน้า
    const minMileage = Math.max(b.startMileage ?? 0, ...(b.fuelLogs ?? []).map((f) => f.mileage ?? 0))
    if (!Number.isFinite(input.mileage) || input.mileage <= 0) throw new Error('กรุณาระบุเลขไมล์ตอนเติม')
    if (input.mileage < minMileage) throw new Error(`เลขไมล์ตอนเติมต้องไม่น้อยกว่า ${minMileage.toLocaleString('th-TH')} กม.`)
    if (!input.odometerPhoto) throw new Error('กรุณาถ่ายรูปหน้าปัดเลขไมล์')
    if (!input.slip) throw new Error('กรุณาถ่ายรูปใบเสร็จหรือสลิป')
    const entry: FuelLog = {
      id: newId('fuel'),
      at: new Date().toISOString(),
      method: input.method,
      amount: Math.round(input.amount * 100) / 100,
      ...(input.liters != null ? { liters: Math.round(input.liters * 100) / 100 } : {}),
      mileage: Math.round(input.mileage),
      odometerPhoto: input.odometerPhoto,
      slip: input.slip,
    }
    return db.update('bookings', id, { fuelLogs: [...(b.fuelLogs ?? []), entry] })
  },

  /** ลบรายการเติมน้ำมันที่บันทึกผิด (ก่อนคืนรถเท่านั้น) */
  async removeFuel(id: string, fuelId: string): Promise<Booking> {
    const b = await db.get('bookings', id)
    if (!b || !isInUse(b)) throw new Error('แก้ไขได้เฉพาะก่อนคืนรถ')
    return db.update('bookings', id, { fuelLogs: (b.fuelLogs ?? []).filter((f) => f.id !== fuelId) })
  },

  /** บันทึกค่าทางด่วน/ที่จอดรถ/อื่น ๆ ระหว่างใช้รถ (หลายครั้งได้) — สำรองจ่ายต้องมีรูปใบเสร็จ */
  async addExpense(id: string, input: ExpenseInput): Promise<Booking> {
    const b = await db.get('bookings', id)
    if (!b || !isInUse(b)) throw new Error('บันทึกได้เฉพาะรายการที่กำลังใช้รถ')
    if (!['toll', 'parking', 'other'].includes(input.kind)) throw new Error('กรุณาเลือกประเภทค่าใช้จ่าย')
    if (input.method !== 'company_card' && input.method !== 'reimburse') throw new Error('กรุณาเลือกวิธีจ่าย')
    if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error('กรุณาระบุยอดเงิน')
    if (input.amount > 50_000) throw new Error('ยอดเงินสูงผิดปกติ กรุณาตรวจสอบอีกครั้ง')
    if (input.kind === 'other' && !input.note?.trim()) throw new Error('กรุณาระบุรายละเอียดค่าใช้จ่าย')
    if (input.method === 'reimburse' && !input.slip) throw new Error('สำรองจ่ายต้องแนบรูปใบเสร็จ')
    const entry: ExpenseLog = {
      id: newId('exp'),
      at: new Date().toISOString(),
      kind: input.kind,
      method: input.method,
      amount: Math.round(input.amount * 100) / 100,
      ...(input.note?.trim() ? { note: input.note.trim().slice(0, 120) } : {}),
      slip: input.slip,
    }
    return db.update('bookings', id, { expenses: [...(b.expenses ?? []), entry] })
  },

  /** ลบค่าใช้จ่ายที่บันทึกผิด (ก่อนคืนรถเท่านั้น) */
  async removeExpense(id: string, expenseId: string): Promise<Booking> {
    const b = await db.get('bookings', id)
    if (!b || !isInUse(b)) throw new Error('แก้ไขได้เฉพาะก่อนคืนรถ')
    return db.update('bookings', id, { expenses: (b.expenses ?? []).filter((e) => e.id !== expenseId) })
  },

  /** ขั้นที่ 2: ขอขยายเวลาคืนรถ (อนุมัติอัตโนมัติถ้าไม่ชนคิวถัดไป) */
  async requestExtension(id: string, minutes: number): Promise<{ booking: Booking; approved: boolean }> {
    const b = await db.get('bookings', id)
    if (!b || !isInUse(b)) throw new Error('ขยายเวลาได้เฉพาะรายการที่กำลังใช้งาน')
    const base = new Date(Math.max(new Date(b.end).getTime(), Date.now()))
    const newEnd = addMinutes(base, minutes)
    const conflict = await findConflict(b.carId, new Date(b.end), newEnd, b.id)
    const approved = !conflict
    const ext = {
      id: newId('ext'),
      requestedEnd: newEnd.toISOString(),
      requestedAt: new Date().toISOString(),
      status: approved ? ('approved' as const) : ('rejected' as const),
      reason: approved ? undefined : 'มีคิวจองถัดไป',
    }
    const booking = await db.update('bookings', id, {
      end: approved ? newEnd.toISOString() : b.end,
      extensions: [...(b.extensions ?? []), ext],
      // ขยายเวลาสำเร็จระหว่างเกินกำหนด → กลับเป็นกำลังใช้รถ (เก็บเวลาที่เคยเกินไว้ใน alerts.overdueAt)
      ...(approved && b.status === 'overdue' ? { status: 'in_progress' as const, overdueSince: null, alerts: { ...b.alerts, lastOverdueAt: undefined, overdueCount: 0 } } : {}),
    })
    // อีเมลแจ้งอนุมัติขยายเวลาถึงผู้จอง
    return { booking, approved }
  },

  /** ขั้นที่ 3: คืนรถ → อัปเดตเลขไมล์/จุดจอด/จุดกุญแจของรถ ส่งต่อคนถัดไป */
  async returnCar(id: string, input: ReturnCarInput): Promise<Booking> {
    const b = await db.get('bookings', id)
    if (!b || !isInUse(b)) throw new Error('รายการนี้ไม่ได้อยู่ระหว่างใช้งาน')
    if (!input.gps) throw new Error('กรุณากดบันทึกตำแหน่งจุดคืนรถ')
    const startMileage = b.startMileage ?? 0
    if (!Number.isFinite(input.mileage) || input.mileage < startMileage) {
      throw new Error(`เลขไมล์คืนรถต้องไม่น้อยกว่าเลขไมล์เริ่มต้น (${startMileage.toLocaleString('th-TH')} กม.)`)
    }
    const fuelMileage = Math.max(0, ...(b.fuelLogs ?? []).map((f) => f.mileage ?? 0))
    if (input.mileage < fuelMileage) throw new Error(`เลขไมล์คืนรถต้องไม่น้อยกว่าเลขไมล์ตอนเติมน้ำมันล่าสุด (${fuelMileage.toLocaleString('th-TH')} กม.)`)
    if (!input.parkingSpot.trim() || !input.keyLocation.trim()) throw new Error('กรุณาระบุชั้น/เสาจอด และจุดคืนกุญแจ')
    validateTripEvidence(input)

    const actualEnd = new Date()
    const late = Math.max(0, Math.floor((actualEnd.getTime() - new Date(b.end).getTime()) / 60_000))
    // คืนเกินกำหนด → ต้องระบุเหตุผลในหมายเหตุ
    if (actualEnd.getTime() > new Date(b.end).getTime() && !input.note?.trim()) throw new Error('คืนรถเกินเวลากำหนด กรุณาระบุเหตุผลในหมายเหตุ')
    const updated = await db.update('bookings', id, {
      status: 'completed',
      actualEnd: actualEnd.toISOString(),
      // บันทึกการคืนเกินกำหนด: เวลาคืนตามกำหนดคือ end, เกินกี่นาที
      overdueMinutes: late,
      overdueSince: late > 0 ? (b.overdueSince ?? b.end) : null,
      endMileage: input.mileage,
      returnParkingSpot: input.parkingSpot.trim(),
      returnKeyLocation: input.keyLocation.trim(),
      // รายการเติมน้ำมันบันทึกระหว่างทางแล้ว (fuelLogs) · ไม่ได้เติมเลย = 'none'
      ...(b.fuelLogs?.length ? {} : { fuelMethod: 'none' as const }),
      endGps: input.gps ?? null,
      endPhotos: input.photos,
      endOdometerPhoto: input.odometerPhoto ?? null,
      endIssue: cleanIssue(input.issue),
      endNote: input.note?.trim() || null,
    })
    await db.update('cars', b.carId, {
      mileage: input.mileage,
      parkingSpot: input.parkingSpot.trim(),
      keyLocation: input.keyLocation.trim(),
    })
    const issue = updated.endIssue
    if (issue) await notifySafely(() => notificationService.issueReported(updated, 'return', issue))
    return updated
  },
}

/** แอดมิน / ผู้จอง: เปลี่ยนรถให้การจองที่ยังไม่เริ่ม (เช่น รถคันเดิมยังไม่ถูกคืน) — ตรวจคิวชนของรถคันใหม่ก่อน */
export async function changeBookingCar(id: string, carId: string, changedById?: string): Promise<Booking> {
  const b = await db.get('bookings', id)
  if (!b || b.status !== 'upcoming') throw new Error('เปลี่ยนรถได้เฉพาะการจองที่ยังไม่เริ่มใช้รถ')
  if (b.carId === carId) throw new Error('เป็นรถคันเดิมอยู่แล้ว')
  await requireBookingParty(b, 'เปลี่ยนรถ')
  const car = await db.get('cars', carId)
  if (!car || car.removedAt) throw new Error('ไม่พบรถคันนี้')
  if (car.status !== 'available') throw new Error('รถคันนี้ปิดซ่อมบำรุงอยู่')
  if (b.passengers > car.seats) throw new Error(`รถคันนี้รองรับได้ ${car.seats} ที่นั่ง`)
  const conflict = await findConflict(carId, new Date(b.start), new Date(b.end), b.id)
  if (conflict) throw new Error('รถคันนี้มีคิวชนในช่วงเวลาเดียวกัน')
  const updated = await db.update('bookings', id, { carId, alerts: { ...b.alerts, delayWarnedAt: undefined, delayWarnedFor: undefined } })
  await auditService.record('booking', 'change_car', { id, before: b, after: updated })
  await notifySafely(() => notificationService.carChanged(updated, b.carId, changedById))
  return updated
}

/** ช่วงที่ไม่ว่างของรถในวันที่เลือก จากรายการที่โหลดไว้แล้ว — หน้าแรกคำนวณทุกคันจากการดึงครั้งเดียว */
export function busyBlocksOf(bookings: Booking[], carId: string, dateKey: string, bufferMinutes: number, excludeId?: string): BusyBlock[] {
  const buf = bufferMinutes * 60_000
  const dayStart = parseDateKey(dateKey).getTime()
  const dayEnd = dayStart + 86_400_000
  return bookings
    .filter((b) => b.carId === carId && b.id !== excludeId && ACTIVE_STATUSES.includes(b.status))
    .map((b) => {
      const start = new Date(b.start).getTime()
      const end = effectiveEnd(b)
      return { bookingId: b.id, start, end, blockedStart: start - buf, blockedEnd: end + buf, status: b.status, driverId: b.driverId }
    })
    .filter((b) => overlaps(b.blockedStart, b.blockedEnd, dayStart, dayEnd))
}

export const distanceOf = (b: Booking) =>
  b.startMileage != null && b.endMileage != null ? Math.max(0, b.endMileage - b.startMileage) : null
