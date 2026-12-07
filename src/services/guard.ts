import type { Session, User } from '../types'
import { db } from './dataSource'
import { isStaffRole } from './roles'

const SESSION_KEY = 'fleetgo.session'

/**
 * ตรวจสิทธิ์ในฟังก์ชัน — กันเรียกฟังก์ชันแอดมินตรงโดยไม่ผ่านหน้าจอ
 * เป็นด่านในแอปเท่านั้น เวอร์ชันจริง API ต้องตรวจสิทธิ์จาก token ซ้ำอีกชั้น
 */
export async function sessionUser(): Promise<User | undefined> {
  let id: string | null = null
  try {
    id = (JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null)?.userId ?? null
  } catch {
    id = null
  }
  return id ? db.get('users', id) : undefined
}

/** เฉพาะแอดมิน / ผู้ดูแล */
export async function requireStaff(): Promise<User> {
  const user = await sessionUser()
  if (!user || !isStaffRole(user.role)) throw new Error('รายการนี้ทำได้เฉพาะแอดมิน')
  return user
}

/** ผู้จอง ผู้ขับ หรือแอดมิน */
export async function requireBookingParty(b: { bookedById: string; driverId: string }, action: string): Promise<User> {
  const user = await sessionUser()
  if (!user || (user.id !== b.bookedById && user.id !== b.driverId && !isStaffRole(user.role))) throw new Error(`${action}ได้เฉพาะผู้จอง ผู้ขับ หรือแอดมิน`)
  return user
}
