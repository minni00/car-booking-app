import type { Role, User } from '../types'
import { rebaseEdit } from './concurrency'
import { auditService } from './auditService'
import { db, newId } from './dataSource'
import { isStaffRole, isSystemAdminRole } from './roles'

/** แอดมินจัดการพนักงานและแอดมินได้ (รวมตั้งเป็นแอดมิน) — เฉพาะผู้ดูแลที่จัดการ/ตั้ง "ผู้ดูแล" ได้ */
async function assertCanManage(actorId: string, target: { role: Role } | undefined, nextRole?: Role): Promise<void> {
  const actor = await db.get('users', actorId)
  if (!isStaffRole(actor?.role)) throw new Error('ไม่มีสิทธิ์จัดการรายชื่อ')
  if (isSystemAdminRole(actor?.role)) return
  if (target?.role === 'system_admin') throw new Error('แก้ไขหรือลบผู้ดูแลได้เฉพาะผู้ดูแล')
  if (nextRole === 'system_admin') throw new Error('ตั้งเป็นผู้ดูแลได้เฉพาะผู้ดูแล')
}

/** ห้ามเปลี่ยนสิทธิ์ของตัวเอง — กันแตะพลาดแล้วหลุดจากหน้าแอดมินทันที (ให้แอดมิน/ผู้ดูแลคนอื่นเปลี่ยนให้) */
function assertNotSelfRoleChange(actorId: string, targetId: string, currentRole: Role | undefined, nextRole: Role | undefined): void {
  if (actorId === targetId && nextRole && nextRole !== currentRole) throw new Error('เปลี่ยนสิทธิ์ของตัวเองไม่ได้ ให้แอดมินหรือผู้ดูแลคนอื่นเปลี่ยนให้')
}

export type UserInput = Pick<User, 'name' | 'email' | 'department' | 'phone' | 'role'> & Partial<Pick<User, 'licenseNo' | 'licenseExpiry'>>

/** ข้อมูลที่พนักงานแก้เองได้ในหน้าโปรไฟล์ */
export type OwnProfileInput = Pick<User, 'phone'> & Partial<Pick<User, 'licenseNo' | 'licenseExpiry'>>

const cleanLicense = <T extends Partial<Pick<User, 'licenseNo' | 'licenseExpiry'>>>(p: T): T => {
  if (p.licenseExpiry !== undefined && p.licenseExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(p.licenseExpiry)) throw new Error('วันหมดอายุใบขับขี่ไม่ถูกต้อง')
  return { ...p, ...(p.licenseNo !== undefined ? { licenseNo: p.licenseNo.trim().slice(0, 30) } : {}) }
}

export interface EntraProfile {
  oid: string
  email: string
  name: string
  department?: string
}

async function findByEmail(email: string): Promise<User | undefined> {
  const users = await db.list('users')
  return users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase())
}

export const userService = {
  async list(): Promise<User[]> {
    const users = await db.list('users')
    return users.sort((a, b) => a.name.localeCompare(b.name, 'th'))
  },

  get: (id: string) => db.get('users', id),

  findByEmail,

  async create(input: UserInput, actorId: string): Promise<User> {
    await assertCanManage(actorId, undefined, input.role)
    if (!input.name.trim() || !input.email.trim()) throw new Error('กรุณากรอกชื่อและอีเมล')
    if (await findByEmail(input.email)) throw new Error('อีเมลนี้มีอยู่ในระบบแล้ว')
    const user = await db.create('users', { ...cleanLicense(input), email: input.email.trim().toLowerCase(), id: newId('u'), createdAt: new Date().toISOString() })
    await auditService.record('user', 'create', { id: user.id, after: user })
    return user
  },

  async update(id: string, patch: Partial<UserInput>, actorId: string, base?: object): Promise<User> {
    const target = await db.get('users', id)
    patch = rebaseEdit(patch, base, target, 'ข้อมูลผู้ใช้')
    await assertCanManage(actorId, target, patch.role !== target?.role ? patch.role : undefined)
    assertNotSelfRoleChange(actorId, id, target?.role, patch.role)
    if (patch.email) {
      const dup = await findByEmail(patch.email)
      if (dup && dup.id !== id) throw new Error('อีเมลนี้มีอยู่ในระบบแล้ว')
      patch = { ...patch, email: patch.email.trim().toLowerCase() }
    }
    if (patch.role && patch.role !== 'system_admin') await ensureAnotherAdmin(id)
    const user = await db.update('users', id, cleanLicense(patch))
    await auditService.record('user', 'update', { id, before: target, after: user })
    return user
  },

  /** พนักงานแก้ข้อมูลของตัวเอง: เบอร์โทร และใบขับขี่ (ชื่อ/อีเมล/แผนก/สิทธิ์ แก้ได้เฉพาะแอดมิน) */
  async updateOwnProfile(id: string, input: OwnProfileInput): Promise<User> {
    const target = await db.get('users', id)
    if (!target) throw new Error('ไม่พบบัญชีผู้ใช้')
    const phone = input.phone.trim()
    if (phone && !/^[0-9+\-\s]{6,20}$/.test(phone)) throw new Error('เบอร์โทรไม่ถูกต้อง')
    const user = await db.update('users', id, cleanLicense({ phone, licenseNo: input.licenseNo ?? '', licenseExpiry: input.licenseExpiry ?? '' }))
    await auditService.record('user', 'update', { id, before: target, after: user })
    return user
  },

  /**
   * ลบรายชื่อ — ห้ามลบตัวเอง ห้ามลบแอดมินคนสุดท้าย และห้ามลบถ้ายังมีคิวรอใช้รถ/กำลังใช้รถ
   * ลบอุปกรณ์ที่ล็อกอินของผู้ใช้นั้นด้วย (ประวัติการใช้รถเดิมยังเก็บไว้)
   */
  async remove(id: string, currentUserId: string): Promise<void> {
    if (id === currentUserId) throw new Error('ลบบัญชีของตัวเองไม่ได้')
    const user = await db.get('users', id)
    if (!user) return
    await assertCanManage(currentUserId, user)
    await ensureAnotherAdmin(id)
    const bookings = await db.list('bookings', { status: ['upcoming', 'in_progress', 'overdue'] })
    const active = bookings.filter((b) => (b.driverId === id || b.bookedById === id) && (b.status === 'upcoming' || b.status === 'in_progress' || b.status === 'overdue'))
    if (active.length) throw new Error(`ลบไม่ได้: ผู้ใช้นี้ยังมีคิวจอง/กำลังใช้รถ ${active.length} รายการ กรุณายกเลิกหรือรอคืนรถก่อน`)
    const devices = await db.list('devices', { userId: id })
    for (const d of devices.filter((x) => x.userId === id)) await db.remove('devices', d.id)
    await db.remove('users', id)
    await auditService.record('user', 'delete', { id, before: user })
  },

  /** เปลี่ยนสิทธิ์ — แอดมินตั้ง แอดมิน/พนักงาน ได้ · ตั้งหรือลดสิทธิ์ ผู้ดูแล ได้เฉพาะผู้ดูแล */
  async setRole(id: string, role: Role, actorId: string): Promise<User> {
    const before = await db.get('users', id)
    await assertCanManage(actorId, before, role)
    assertNotSelfRoleChange(actorId, id, before?.role, role)
    if (role !== 'system_admin') await ensureAnotherAdmin(id)
    const user = await db.update('users', id, { role })
    await auditService.record('user', 'role', { id, before, after: user })
    return user
  },

  /**
   * JIT Provisioning: พนักงานล็อกอิน Entra ID ครั้งแรก → สร้างแถวในตาราง users อัตโนมัติ (role: "user")
   * ถ้ามีอยู่แล้ว (จับคู่ด้วย oid หรืออีเมล) → อัปเดตเวลาล็อกอินล่าสุด
   */
  async provisionOnLogin(profile: EntraProfile): Promise<{ user: User; created: boolean }> {
    const now = new Date().toISOString()
    const users = await db.list('users')
    const existing =
      users.find((u) => u.entraOid && u.entraOid === profile.oid) ??
      users.find((u) => u.email.toLowerCase() === profile.email.toLowerCase())
    if (existing) {
      const user = await db.update('users', existing.id, { lastLoginAt: now, entraOid: existing.entraOid ?? profile.oid })
      return { user, created: false }
    }
    const user = await db.create('users', {
      id: newId('u'),
      entraOid: profile.oid,
      email: profile.email.toLowerCase(),
      name: profile.name,
      department: profile.department ?? 'ยังไม่ระบุแผนก',
      phone: '',
      role: 'user',
      createdAt: now,
      lastLoginAt: now,
    })
    return { user, created: true }
  },
}

/** ต้องเหลือผู้ดูแลอย่างน้อย 1 คนเสมอ (ก่อนลดสิทธิ์ / ลบ ผู้ดูแล) */
async function ensureAnotherAdmin(id: string): Promise<void> {
  const target = await db.get('users', id)
  if (target?.role !== 'system_admin') return
  const owners = (await db.list('users')).filter((u) => u.role === 'system_admin')
  if (owners.length <= 1) throw new Error('ต้องมีผู้ดูแลอย่างน้อย 1 คน')
}
