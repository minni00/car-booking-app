import type { Car, CarStatus } from '../types'
import { auditService } from './auditService'
import { db, newId } from './dataSource'
import { notificationService, notifySafely } from './notificationService'

export type CarInput = Omit<Car, 'id'>

const normalizePlate = (p: string) => p.replace(/\s/g, '')

export const carService = {
  async list(): Promise<Car[]> {
    const cars = await db.list('cars')
    return cars.sort((a, b) => a.plate.localeCompare(b.plate, 'th'))
  },

  get: (id: string) => db.get('cars', id),

  async create(input: CarInput): Promise<Car> {
    if (!input.plate.trim()) throw new Error('กรุณากรอกทะเบียนรถ')
    const cars = await db.list('cars')
    if (cars.some((c) => normalizePlate(c.plate) === normalizePlate(input.plate))) throw new Error('ทะเบียนนี้มีในระบบแล้ว')
    const car = await db.create('cars', { ...input, id: newId('car') })
    await auditService.record('car', 'create', { id: car.id, after: car })
    return car
  },

  async update(id: string, patch: Partial<CarInput>): Promise<Car> {
    if (patch.plate !== undefined) {
      const cars = await db.list('cars')
      if (cars.some((c) => c.id !== id && normalizePlate(c.plate) === normalizePlate(patch.plate ?? ''))) throw new Error('ทะเบียนนี้มีในระบบแล้ว')
    }
    const before = await db.get('cars', id)
    const car = await db.update('cars', id, patch)
    await auditService.record('car', 'update', { id, before, after: car })
    return car
  },

  /** ลบรถ — ไม่ให้ลบถ้ายังมีคิวรอใช้รถหรือกำลังใช้งาน (ประวัติการใช้รถ/ใบสั่งเดิมยังเก็บไว้) */
  async remove(id: string): Promise<void> {
    const bookings = await db.list('bookings', { status: ['upcoming', 'in_progress', 'overdue'] })
    const active = bookings.filter((b) => b.carId === id && (b.status === 'upcoming' || b.status === 'in_progress' || b.status === 'overdue'))
    if (active.length) throw new Error(`ลบไม่ได้: รถคันนี้ยังมีคิวจอง/กำลังใช้งาน ${active.length} รายการ กรุณายกเลิกหรือรอคืนรถก่อน`)
    const before = await db.get('cars', id)
    await db.remove('cars', id)
    await auditService.record('car', 'delete', { id, before })
  },

  /** เปิด/ปิดจอง — ปิดซ่อมแล้วแจ้งผู้จองคิวที่ยังไม่เริ่ม (รถที่จองไม่พร้อมใช้งาน) และแอดมิน */
  async setStatus(id: string, status: CarStatus): Promise<Car> {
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
