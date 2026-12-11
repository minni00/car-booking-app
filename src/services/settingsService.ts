import type { Settings, User } from '../types'
import { rebaseEdit } from './concurrency'
import { auditService } from './auditService'
import { db } from './dataSource'
import { requireStaff } from './guard'
import { isStaffRole } from './roles'

const DEFAULTS: Settings = { id: 'global', bufferMinutes: 0, noShowMinutes: 30, dayStartHour: 7, dayEndHour: 21, serviceIntervalKm: 10000, pickupReminderMinutes: 30, returnReminderMinutes: 30, overdueNotifyMinutes: 15, overdueRepeatMinutes: 30 }

/** ช่วงค่าที่แอดมินพิมพ์เองได้ (นาที) */
export const SETTING_LIMITS = {
  buffer: { min: 0, max: 240 },
  noShow: { min: 5, max: 240 },
  pickupReminder: { min: 5, max: 120 },
  returnReminder: { min: 5, max: 120 },
  overdueNotify: { min: 5, max: 120 },
  overdueRepeat: { min: 10, max: 240 },
  /** รอบเช็กระยะ (กม.) — ใช้ทั้งรอบหลักและรอบเฉพาะรายคัน */
  serviceInterval: { min: 1000, max: 100000 },
} as const

/** ตรวจรอบเช็กระยะ: จำนวนเต็ม 1,000–100,000 กม. */
export function checkServiceInterval(v: number | null | undefined, label = 'รอบเช็กระยะ'): void {
  if (v === undefined || v === null) return
  const { min, max } = SETTING_LIMITS.serviceInterval
  if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${label}ต้องเป็นจำนวนเต็ม ${min.toLocaleString('th-TH')}–${max.toLocaleString('th-TH')} กม.`)
}

/** เบอร์ติดต่อฝ่ายยานพาหนะที่พนักงานเห็น + ที่มาของเบอร์ */
export interface FleetContact {
  name: string
  phone: string
  /** settings = แอดมินตั้งในหน้าตั้งค่า · admin = ยังไม่ตั้ง ใช้เบอร์ของแอดมินในรายชื่อแทน */
  source: 'settings' | 'admin'
}

/**
 * ที่มาของเบอร์ติดต่อฝ่ายยานพาหนะ (ลำดับ)
 * 1. หน้าตั้งค่า → ช่องทางติดต่อฝ่ายยานพาหนะ
 * 2. ยังไม่ตั้ง → แอดมิน/ผู้ดูแลคนแรกในรายชื่อที่มีเบอร์โทร
 */
export function fleetContact(s: Settings, users: User[]): FleetContact | null {
  const phone = s.fleetContactPhone?.trim()
  if (phone) return { name: s.fleetContactName?.trim() || 'ฝ่ายยานพาหนะ', phone, source: 'settings' }
  const admin = users.find((u) => isStaffRole(u.role) && u.phone?.trim())
  return admin ? { name: admin.name, phone: admin.phone.trim(), source: 'admin' } : null
}

export const settingsService = {
  async get(): Promise<Settings> {
    const s = await db.get('settings', 'global')
    // ข้อมูลเดิมที่ยังไม่มีค่าใหม่ → ใช้ค่าเริ่มต้น
    return s ? { ...DEFAULTS, ...s } : DEFAULTS
  },
  async update(patch: Partial<Omit<Settings, 'id'>>, base?: object): Promise<Settings> {
    await requireStaff()
    patch = rebaseEdit(patch, base, await settingsService.get(), 'การตั้งค่า')
    const check = (v: number | undefined, label: string, min: number, max: number) => {
      if (v === undefined) return
      if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${label}ต้องเป็นจำนวนเต็ม ${min}–${max} นาที`)
    }
    check(patch.bufferMinutes, 'Buffer Time ', SETTING_LIMITS.buffer.min, SETTING_LIMITS.buffer.max)
    check(patch.noShowMinutes, 'เวลาตัดสิทธิ์ No-Show ', SETTING_LIMITS.noShow.min, SETTING_LIMITS.noShow.max)
    check(patch.pickupReminderMinutes, 'เวลาเตือนก่อนรับรถ ', SETTING_LIMITS.pickupReminder.min, SETTING_LIMITS.pickupReminder.max)
    check(patch.overdueNotifyMinutes, 'เวลาแจ้งใช้รถเกินเวลา ', SETTING_LIMITS.overdueNotify.min, SETTING_LIMITS.overdueNotify.max)
    check(patch.returnReminderMinutes, 'เวลาเตือนก่อนคืนรถ ', SETTING_LIMITS.returnReminder.min, SETTING_LIMITS.returnReminder.max)
    check(patch.overdueRepeatMinutes, 'ช่วงเตือนซ้ำ ', SETTING_LIMITS.overdueRepeat.min, SETTING_LIMITS.overdueRepeat.max)
    checkServiceInterval(patch.serviceIntervalKm)
    if (patch.fleetContactPhone !== undefined) {
      patch = { ...patch, fleetContactPhone: patch.fleetContactPhone.trim() }
      if (patch.fleetContactPhone && !/^[0-9+\-\s]{3,20}$/.test(patch.fleetContactPhone)) throw new Error('เบอร์ติดต่อฝ่ายยานพาหนะไม่ถูกต้อง')
    }
    if (patch.fleetContactName !== undefined) patch = { ...patch, fleetContactName: patch.fleetContactName.trim().slice(0, 60) }
    const existing = await db.get('settings', 'global')
    const saved = existing ? await db.update('settings', 'global', patch) : await db.create('settings', { ...DEFAULTS, ...patch })
    await auditService.record('settings', 'update', { id: 'global', before: existing ?? DEFAULTS, after: saved })
    return saved
  },
}
