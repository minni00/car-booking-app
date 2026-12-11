import { checkServiceInterval } from './settingsService'
import { rebaseEdit } from './concurrency'
import { fmtDateShort, parseDateKey } from '../lib/date'
import type { Car, CarStatus, Transmission } from '../types'
import { auditService } from './auditService'
import { db, newId } from './dataSource'
import { requireStaff } from './guard'
import { notificationService, notifySafely } from './notificationService'

export type CarInput = Omit<Car, 'id'>

export const TRANSMISSION_LABEL: Record<Transmission, string> = { auto: 'เกียร์ออโต้', manual: 'เกียร์ธรรมดา' }

/** จุดจอด + จุดรับกุญแจ เขียนต่อกันบรรทัดเดียว (ไม่แยกประเภท) — ไม่มีทั้งคู่ = '' (ผู้เรียกแสดง "ยังไม่ระบุจุดจอด") */
export const carSpot = (car: Pick<Car, 'parkingSpot' | 'keyLocation'>): string => [car.parkingSpot, car.keyLocation].map((t) => t?.trim()).filter(Boolean).join(' · ')

/** ข้อความประเภทเกียร์ของรถ — ยังไม่ระบุ = '' (ไม่แสดง) */
export const gearLabel = (car: Pick<Car, 'transmission'>): string => (car.transmission ? TRANSMISSION_LABEL[car.transmission] : '')

/** ตัวเลือกเหตุผลตอนปิดซ่อม (มี "อื่น ๆ" ให้พิมพ์เองเพิ่มที่หน้าจอ) */
export const MAINTENANCE_REASONS = ['เช็กระยะ', 'ซ่อมเครื่อง / ช่วงล่าง', 'ยาง / แบตเตอรี่', 'เคลมอุบัติเหตุ']

/** "เช็กระยะ · คาดว่าพร้อม ศ. 12 ธ.ค." — ไม่มีข้อมูล = '' */
export const maintenanceNote = (car: Pick<Car, 'status' | 'maintenanceReason' | 'maintenanceUntil'>): string =>
  car.status !== 'maintenance' ? '' : [car.maintenanceReason?.trim(), car.maintenanceUntil ? `คาดว่าพร้อมใช้ ${fmtDateShort(parseDateKey(car.maintenanceUntil)).replace(/ /g, '\u00A0')}` : ''].filter(Boolean).join(' · ')

const normalizePlate = (p: string) => p.replace(/\s/g, '')

export const carService = {
  /** รถที่ใช้งานอยู่ (ไม่รวมคันที่ลบแล้ว) */
  async list(): Promise<Car[]> {
    return (await carService.listAll()).filter((c) => !c.removedAt)
  },

  /** รวมคันที่ลบแล้ว — ใช้กับหน้าประวัติ/รายงาน ให้รายการเก่ายังแสดงทะเบียนได้ */
  async listAll(): Promise<Car[]> {
    const cars = await db.list('cars')
    return cars.sort((a, b) => a.plate.localeCompare(b.plate, 'th'))
  },

  get: (id: string) => db.get('cars', id),

  async create(input: CarInput): Promise<Car> {
    await requireStaff()
    if (!input.plate.trim()) throw new Error('กรุณากรอกทะเบียนรถ')
    checkServiceInterval(input.serviceIntervalKm)
    const cars = await db.list('cars')
    if (cars.some((c) => !c.removedAt && normalizePlate(c.plate) === normalizePlate(input.plate))) throw new Error('ทะเบียนนี้มีในระบบแล้ว')
    const car = await db.create('cars', { ...input, id: newId('car') })
    await auditService.record('car', 'create', { id: car.id, after: car })
    return car
  },

  /** base = ข้อมูลตอนเปิดฟอร์ม → ไม่เขียนทับช่องที่คนอื่นเพิ่งแก้ (concurrency.ts) */
  async update(id: string, patch: Partial<CarInput>, base?: object): Promise<Car> {
    await requireStaff()
    patch = rebaseEdit(patch, base, await db.get('cars', id), 'ข้อมูลรถคัน')
    checkServiceInterval(patch.serviceIntervalKm)
    if (patch.plate !== undefined) {
      const cars = await db.list('cars')
      if (cars.some((c) => c.id !== id && !c.removedAt && normalizePlate(c.plate) === normalizePlate(patch.plate ?? ''))) throw new Error('ทะเบียนนี้มีในระบบแล้ว')
    }
    const before = await db.get('cars', id)
    const car = await db.update('cars', id, patch)
    await auditService.record('car', 'update', { id, before, after: car })
    return car
  },

  /**
   * ลบรถ — ไม่ให้ลบถ้ายังมีคิวรอใช้รถหรือกำลังใช้งาน
   * เก็บแถวไว้ (ตั้ง removedAt + ปิดจอง) ไม่ลบจริง เพื่อให้ประวัติการใช้รถ ใบสั่ง และรายงานเดิมยังแสดงทะเบียนรถได้
   */
  async remove(id: string): Promise<void> {
    await requireStaff()
    const bookings = await db.list('bookings', { status: ['upcoming', 'in_progress', 'overdue'] })
    const active = bookings.filter((b) => b.carId === id && (b.status === 'upcoming' || b.status === 'in_progress' || b.status === 'overdue'))
    if (active.length) throw new Error(`ลบไม่ได้: รถคันนี้ยังมีคิวจอง/กำลังใช้งาน ${active.length} รายการ กรุณายกเลิกหรือรอคืนรถก่อน`)
    const before = await db.get('cars', id)
    if (!before || before.removedAt) return
    await db.update('cars', id, { removedAt: new Date().toISOString(), status: 'maintenance' })
    await auditService.record('car', 'delete', { id, before })
  },

  /** เปิด/ปิดจอง — ปิดซ่อมแล้วแจ้งผู้จองคิวที่ยังไม่เริ่ม (รถที่จองไม่พร้อมใช้งาน) และแอดมิน */
  async setStatus(id: string, status: CarStatus, info?: { reason: string; until?: string | null }): Promise<Car> {
    await requireStaff()
    const reason = info?.reason.trim() ?? ''
    if (status === 'maintenance' && !reason) throw new Error('กรุณาเลือกว่าปิดซ่อมเพื่อทำอะไร')
    const before = await db.get('cars', id)
    // ปิดซ่อม: เก็บเหตุผล + วันที่คาดว่าพร้อม · เปิดจอง: ล้างทิ้ง
    const car = await db.update('cars', id, status === 'maintenance' ? { status, maintenanceReason: reason, maintenanceUntil: info?.until || null } : { status, maintenanceReason: null, maintenanceUntil: null })
    await auditService.record('car', 'status', { id, before, after: car })
    if (status === 'maintenance' && before?.status !== 'maintenance') {
      const affected = (await db.list('bookings', { carId: id, status: 'upcoming' })).filter((b) => b.carId === id && b.status === 'upcoming').sort((a, b) => a.start.localeCompare(b.start))
      await notifySafely(() => notificationService.carUnavailable(car, affected))
    }
    return car
  },
}

export const carName = (car: Pick<Car, 'brand' | 'model'>) => `${car.brand} ${car.model}`
