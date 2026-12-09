import { fmtDate, fmtDateTime, fmtRange } from '../lib/date'
import type { AuditAction, AuditChange, AuditEntity, AuditLog, Role, Session } from '../types'
import { db, newId, type ListQuery } from './dataSource'
import { ROLE_LABEL } from './roles'

/**
 * ประวัติการแก้ไข (Audit log) — ใครทำอะไร กับข้อมูลไหน เมื่อไร พร้อมค่าเดิม → ค่าใหม่
 * - เก็บเฉพาะการเปลี่ยนแปลงที่คนกด (ไม่รวมงานอัตโนมัติ เช่น เตือนเวลา/ตัดสิทธิ์ No-Show)
 * - บันทึกชื่อและสิทธิ์ผู้ทำ ณ ตอนนั้นไว้ในแถว (ลบผู้ใช้ภายหลังก็ยังอ่านย้อนหลังได้)
 * - เพิ่ม/อ่านได้อย่างเดียว ไม่มีการแก้หรือลบผ่านแอป
 * - บันทึกไม่สำเร็จจะไม่ทำให้การทำงานหลักล้ม
 * เชื่อม API จริงแล้ว ควรให้เซิร์ฟเวอร์ใส่ผู้ทำ/เวลาเองจาก token เพื่อกันการปลอมจากเครื่องลูก
 */

const SESSION_KEY = 'fleetgo.session'

export const AUDIT_ENTITY_LABEL: Record<AuditEntity, string> = {
  booking: 'การจอง',
  car: 'รถ',
  branch: 'สาขา',
  user: 'ผู้ใช้',
  settings: 'การตั้งค่า',
  ticket: 'ใบสั่ง',
  maintenance: 'ซ่อมบำรุง',
  device: 'อุปกรณ์',
}

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  create: 'เพิ่ม',
  update: 'แก้ไข',
  delete: 'ลบ',
  cancel: 'ยกเลิกการจอง',
  change_car: 'เปลี่ยนรถ',
  status: 'เปลี่ยนสถานะ',
  role: 'เปลี่ยนสิทธิ์',
  revoke: 'สั่งออกจากระบบ',
}

/** ฟิลด์ที่บันทึกค่าเดิม → ใหม่ (ฟิลด์อื่น เช่น เวลาเข้าสู่ระบบล่าสุด ไม่บันทึก) */
const FIELDS: Record<AuditEntity, Record<string, string>> = {
  car: {
    plate: 'ทะเบียน', province: 'จังหวัด', brand: 'ยี่ห้อ', model: 'รุ่น', color: 'สี', seats: 'ที่นั่ง', fuel: 'เชื้อเพลิง', transmission: 'เกียร์', mileage: 'เลขไมล์',
    status: 'สถานะ', branchId: 'สาขา', parkingSpot: 'จุดจอด', keyLocation: 'จุดเก็บกุญแจ', actExpiry: 'พ.ร.บ. หมดอายุ', lastServiceMileage: 'ไมล์เช็กระยะล่าสุด', serviceIntervalKm: 'รอบเช็กระยะเฉพาะคัน (กม.)', maintenanceReason: 'ปิดซ่อมเพื่อ', maintenanceUntil: 'คาดว่าพร้อมใช้',
    'insurance.company': 'บริษัทประกัน', 'insurance.policyNo': 'เลขกรมธรรม์', 'insurance.type': 'ประเภทประกัน', 'insurance.phone': 'เบอร์ประกัน', 'insurance.expiry': 'ประกันหมดอายุ', image: 'รูปรถ',
  },
  branch: { code: 'รหัสสาขา', name: 'ชื่อสาขา', address: 'ที่อยู่', phone: 'โทรศัพท์' },
  user: { name: 'ชื่อ', email: 'อีเมล', department: 'แผนก', phone: 'เบอร์โทร', role: 'สิทธิ์', licenseNo: 'เลขใบขับขี่', licenseExpiry: 'ใบขับขี่หมดอายุ' },
  settings: {
    bufferMinutes: 'Buffer Time (นาที)', noShowMinutes: 'ตัดสิทธิ์ No-Show (นาที)', dayStartHour: 'เวลาเริ่มวัน', dayEndHour: 'เวลาสิ้นสุดวัน', serviceIntervalKm: 'รอบเช็กระยะ (กม.)',
    fleetContactName: 'ผู้ติดต่อฝ่ายยานพาหนะ', fleetContactPhone: 'เบอร์ติดต่อฝ่ายยานพาหนะ',
    pickupReminderMinutes: 'เตือนก่อนรับรถ (นาที)', returnReminderMinutes: 'เตือนก่อนคืนรถ (นาที)', overdueNotifyMinutes: 'แจ้งใช้รถเกินเวลา (นาที)', overdueRepeatMinutes: 'เตือนซ้ำทุก (นาที)',
  },
  ticket: { carId: 'รถ', occurredAt: 'วันเวลาที่ทำผิด', location: 'สถานที่', violation: 'ข้อหา', amount: 'ค่าปรับ (บาท)', status: 'สถานะ', matchedDriverId: 'ผู้ขับ', attachment: 'ไฟล์ใบสั่ง', note: 'หมายเหตุ', createdById: 'เพิ่มโดย', acknowledgedAt: 'ผู้ขับรับทราบ', disputeReason: 'เหตุผลที่ผู้ขับโต้แย้ง', disputedAt: 'วันที่โต้แย้ง' },
  maintenance: { carId: 'รถ', date: 'วันที่', type: 'ประเภท', description: 'รายละเอียด', vendor: 'ร้าน/อู่', cost: 'ค่าใช้จ่าย (บาท)', mileage: 'เลขไมล์', nextDueDate: 'วันหมดอายุใหม่', attachment: 'ไฟล์แนบ' },
  booking: { carId: 'รถ', driverId: 'ผู้ขับ', start: 'เวลาเริ่ม', end: 'เวลาสิ้นสุด', purpose: 'วัตถุประสงค์', passengers: 'ผู้โดยสาร', destination: 'ปลายทาง', status: 'สถานะ' },
  device: { name: 'อุปกรณ์', platform: 'ระบบ' },
}

const VALUE_LABEL: Record<string, Record<string, string>> = {
  'car.status': { available: 'เปิดจอง', maintenance: 'ปิดซ่อมบำรุง' },
  'car.transmission': { auto: 'ออโต้', manual: 'ธรรมดา' },
  'ticket.status': { pending: 'รอแจ้งผู้ขับ', notified: 'แจ้งผู้ขับแล้ว', paid: 'ชำระแล้ว' },
  'booking.status': { upcoming: 'รอใช้รถ', in_progress: 'กำลังใช้รถ', overdue: 'เกินกำหนดคืน', completed: 'ใช้งานเสร็จสิ้น', cancelled: 'ยกเลิก', no_show: 'No-Show' },
  'maintenance.type': { service: 'เช็กระยะ', repair: 'ซ่อม', tyre: 'ยาง', act: 'ต่อ พ.ร.บ.', insurance: 'ต่อประกัน', other: 'อื่น ๆ' },
  'user.role': ROLE_LABEL as Record<Role, string>,
}

const pick = (obj: object | null | undefined, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)

/** ค่าสำหรับเทียบ: ไฟล์แนบเทียบที่ id, ปลายทางเทียบที่ชื่อ, ว่าง/null เท่ากัน */
const norm = (v: unknown): string => {
  if (v === undefined || v === null || v === '') return ''
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('id' in o && 'url' in o) return String(o.id)
    if ('label' in o) return String(o.label ?? '')
    return JSON.stringify(v)
  }
  return String(v)
}

async function display(entity: AuditEntity, field: string, v: unknown): Promise<string> {
  if (v === undefined || v === null || v === '') return '—'
  const map = VALUE_LABEL[`${entity}.${field}`]
  if (map) return map[String(v)] ?? String(v)
  if (field === 'carId') {
    const c = await db.get('cars', String(v))
    return c ? c.plate : String(v)
  }
  if (field === 'branchId') return (await db.get('branches', String(v)))?.name ?? String(v)
  if (field === 'driverId' || field === 'matchedDriverId') return (await db.get('users', String(v)))?.name ?? String(v)
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('id' in o && 'url' in o) return 'มีไฟล์'
    if ('label' in o) return String(o.label ?? '—')
    return JSON.stringify(v)
  }
  if (typeof v === 'number') return v.toLocaleString('th-TH')
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return fmtDateTime(v)
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v)
  const s = String(v)
  return s.length > 80 ? `${s.slice(0, 80)}…` : s
}

async function diff(entity: AuditEntity, before?: object | null, after?: object | null): Promise<AuditChange[]> {
  const out: AuditChange[] = []
  for (const [field, label] of Object.entries(FIELDS[entity])) {
    const a = pick(before, field)
    const b = pick(after, field)
    if (norm(a) === norm(b)) continue
    out.push({ field, label, from: before ? await display(entity, field, a) : '—', to: after ? await display(entity, field, b) : '—' })
  }
  return out
}

function currentActorId(): string | null {
  try {
    return (JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null)?.userId ?? null
  } catch {
    return null
  }
}

/** ชื่อรายการที่อ่านเข้าใจได้ เช่น "1กข 1234" / "CMI · สาขาเชียงใหม่" */
export async function auditLabel(entity: AuditEntity, row: Record<string, unknown> | null | undefined): Promise<string> {
  if (!row) return AUDIT_ENTITY_LABEL[entity]
  const plate = async (carId: unknown) => (carId ? (await db.get('cars', String(carId)))?.plate ?? '' : '')
  switch (entity) {
    case 'car':
      return `${row.plate ?? ''}`.trim() || 'รถ'
    case 'branch':
      return [row.code, row.name].filter(Boolean).join(' · ')
    case 'user':
      return String(row.name ?? row.email ?? 'ผู้ใช้')
    case 'settings':
      return 'กติกาการจอง / การแจ้งเตือน'
    case 'ticket':
      return [row.violation, await plate(row.carId)].filter(Boolean).join(' · ')
    case 'maintenance':
      return [VALUE_LABEL['maintenance.type'][String(row.type)] ?? row.type, await plate(row.carId)].filter(Boolean).join(' · ')
    case 'booking':
      return [await plate(row.carId), typeof row.start === 'string' && typeof row.end === 'string' ? fmtRange(row.start, row.end) : ''].filter(Boolean).join(' · ')
    case 'device': {
      const owner = row.userId ? (await db.get('users', String(row.userId)))?.name : undefined
      return [row.name, owner].filter(Boolean).join(' · ')
    }
  }
}

export const auditService = {
  /**
   * บันทึก 1 รายการ — update ที่ไม่มีฟิลด์เปลี่ยนจะไม่บันทึก
   * before/after = ข้อมูลทั้งแถวก่อน/หลัง (เพิ่ม = ไม่มี before, ลบ = ไม่มี after)
   */
  async record(entity: AuditEntity, action: AuditAction, opts: { id: string; before?: object | null; after?: object | null; note?: string | null }): Promise<void> {
    try {
      const changes = action === 'delete' ? [] : await diff(entity, opts.before, opts.after)
      if (action === 'update' && !changes.length) return
      const actorId = currentActorId()
      const actor = actorId ? await db.get('users', actorId) : undefined
      const row: AuditLog = {
        id: newId('au'),
        createdAt: new Date().toISOString(),
        actorId: actor?.id ?? null,
        actorName: actor?.name ?? 'ระบบ',
        actorRole: actor?.role ?? null,
        entity,
        entityId: opts.id,
        action,
        label: await auditLabel(entity, (opts.after ?? opts.before) as Record<string, unknown> | null),
        changes,
        note: opts.note?.trim() || null,
      }
      await db.create('auditLogs', row)
    } catch (err) {
      console.warn('[audit] บันทึกประวัติไม่สำเร็จ', err)
    }
  },

  /** ล่าสุดก่อน · query เช่น { createdAfter } เพื่อไม่ดึงทั้งตาราง */
  async list(query?: ListQuery): Promise<AuditLog[]> {
    const rows = await db.list('auditLogs', query)
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },
}
