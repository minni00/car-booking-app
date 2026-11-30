import type { Role } from '../types'

/**
 * สิทธิ์ 3 ระดับ
 * - system_admin (ผู้ดูแล): ผู้สร้าง/เจ้าของระบบ ทำได้ทุกอย่าง — ตั้งค่ากติกา และตั้งสิทธิ์ผู้อื่นได้คนเดียว
 * - admin (แอดมิน): จัดการข้อมูลที่ผู้ใช้ส่ง (รถ การใช้รถ ใบสั่ง ซ่อมบำรุง สาขา รายชื่อพนักงาน) — ตั้งค่า/ตั้งสิทธิ์ไม่ได้
 * - user (พนักงาน): ผู้ใช้ทั่วไป
 */
export const ROLE_LABEL: Record<Role, string> = { system_admin: 'ผู้ดูแล', admin: 'แอดมิน', user: 'พนักงาน' }

/** เข้า Admin Console ได้ (แอดมิน + ผู้ดูแล) */
export const isStaffRole = (role?: Role | null) => role === 'admin' || role === 'system_admin'

/** ผู้ดูแล — ตั้งค่ากติกา และเปลี่ยนสิทธิ์ผู้ใช้ */
export const isSystemAdminRole = (role?: Role | null) => role === 'system_admin'
