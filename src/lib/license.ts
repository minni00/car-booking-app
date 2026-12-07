import type { User } from '../types'
import { daysUntil, fmtDate } from './date'

/** แจ้งเตือนใบขับขี่ล่วงหน้า (วัน) */
export const LICENSE_WARN_DAYS = 30

export type LicenseState = { kind: 'none' } | { kind: 'ok' | 'soon' | 'expired'; days: number; expiry: string }

export function licenseState(user?: Pick<User, 'licenseExpiry'> | null): LicenseState {
  if (!user?.licenseExpiry) return { kind: 'none' }
  const days = daysUntil(user.licenseExpiry)
  return { kind: days < 0 ? 'expired' : days <= LICENSE_WARN_DAYS ? 'soon' : 'ok', days, expiry: user.licenseExpiry }
}

/** ข้อความสั้น เช่น "หมดอายุ 3 พ.ค. 2570" / "อีก 12 วัน" / "หมดอายุแล้ว" */
export function licenseText(s: LicenseState): string {
  if (s.kind === 'none') return 'ยังไม่ได้ระบุ'
  if (s.kind === 'expired') return `หมดอายุแล้ว (${fmtDate(s.expiry)})`
  if (s.kind === 'soon') return s.days === 0 ? 'หมดอายุวันนี้' : `ใกล้หมดอายุ · อีก ${s.days} วัน (${fmtDate(s.expiry)})`
  return `หมดอายุ ${fmtDate(s.expiry)}`
}
