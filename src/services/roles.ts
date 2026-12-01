import type { Role } from '../types'

/**
 * สิทธิ์ 3 ระดับ
 * - system_admin (ผู้ดูแล): ผู้สร้าง/เจ้าของระบบ ทำได้ทุกอย่าง — จัดการ/ตั้งสิทธิ์ "ผู้ดูแล" ได้คนเดียว
 * - admin (แอดมิน): จัดการข้อมูลทุกเมนู รวมตั้งค่ากติกา และตั้งสิทธิ์ แอดมิน/พนักงาน — จัดการ "ผู้ดูแล" ไม่ได้
 * - user (พนักงาน): ผู้ใช้ทั่วไป
 */
export const ROLE_LABEL: Record<Role, string> = { system_admin: 'ผู้ดูแล', admin: 'แอดมิน', user: 'พนักงาน' }

/** เข้า Admin Console ได้ (แอดมิน + ผู้ดูแล) */
export const isStaffRole = (role?: Role | null) => role === 'admin' || role === 'system_admin'

/** ผู้ดูแล — จัดการและตั้งสิทธิ์ "ผู้ดูแล" */
export const isSystemAdminRole = (role?: Role | null) => role === 'system_admin'
