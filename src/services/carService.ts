import type { Car, CarStatus } from '../types'
import { auditService } from './auditService'
import { db, newId } from './dataSource'
import { requireStaff } from './guard'
import { notificationService, notifySafely } from './notificationService'

export type CarInput = Omit<Car, 'id'>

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
    const cars = await db.list('cars')
    if (cars.some((c) => !c.removedAt && normalizePlate(c.plate) === normalizePlate(input.plate))) throw new Error('ทะเบียนนี้มีในระบบแล้ว')
    const car = await db.create('cars', { ...input, id: newId('car') })
    await auditService.record('car', 'create', { id: car.id, after: car })
    return car
  },

  async update(id: string, patch: Partial<CarInput>): Promise<Car> {
    await requireStaff()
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
  async setStatus(id: string, status: CarStatus): Promise<Car> {
    await requireStaff()
    const before = await db.get('cars', id)
    const car = await db.update('cars', id, { status })
    await auditService.record('car', 'status', { id, before, after: car })
    if (status === 'maintenance' && before?.status !== 'maintenance') {
      const affected = (await db.list('bookings', { carId: id, status: 'upcoming' })).filter((b) => b.carId === id && b.status === 'upcoming').sort((a, b) => a.start.localeCompare(b.start))
      await notifySafely(() => notificationService.carUnavailable(car, affected))
    }
    return car
  },
}

export const carName = (car: Pick<Car, 'brand' | 'model'>) => `${car.brand} ${car.model}`
