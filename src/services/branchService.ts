import type { Branch, Car } from '../types'
import { rebaseEdit } from './concurrency'
import { provinceCode } from '../lib/provinces'
import { auditService } from './auditService'
import { db, newId } from './dataSource'
import { requireStaff } from './guard'

export type BranchInput = Omit<Branch, 'id' | 'createdAt'>

const norm = (s: string) => s.trim().toLowerCase()

async function validate(input: BranchInput, id?: string): Promise<void> {
  if (!input.name.trim()) throw new Error('กรุณากรอกชื่อสาขา')
  const branches = await db.list('branches')
  const others = branches.filter((b) => b.id !== id)
  if (others.some((b) => norm(b.code) === norm(input.code))) throw new Error('รหัสสาขานี้มีในระบบแล้ว')
  if (others.some((b) => norm(b.name) === norm(input.name))) throw new Error('ชื่อสาขานี้มีในระบบแล้ว')
}

/**
 * รหัสสาขาอัตโนมัติ (เมื่อไม่ได้กรอก): ตัวย่อจังหวัดจากชื่อสาขา/ที่อยู่ เช่น สาขาลำปาง → LPG
 * จังหวัดนั้นมีสาขาแล้ว → ต่อเลข CBI2, CBI3 · หาจังหวัดไม่เจอ → เลขรัน B01, B02
 */
export function autoBranchCode(input: Pick<BranchInput, 'name' | 'address'>, branches: Branch[], id?: string): string {
  const taken = new Set(branches.filter((b) => b.id !== id).map((b) => norm(b.code)))
  const base = provinceCode(input.name, input.address)
  if (base) {
    if (!taken.has(norm(base))) return base
    for (let n = 2; ; n++) if (!taken.has(norm(`${base}${n}`))) return `${base}${n}`
  }
  for (let n = 1; ; n++) {
    const code = `B${String(n).padStart(2, '0')}`
    if (!taken.has(norm(code))) return code
  }
}

/** ไม่ได้กรอกรหัส → ตั้งให้อัตโนมัติ */
async function withCode(input: BranchInput, id?: string): Promise<BranchInput> {
  if (input.code.trim()) return input
  return { ...input, code: autoBranchCode(input, await db.list('branches'), id) }
}

const clean = (input: BranchInput): BranchInput => ({ code: input.code.trim().toUpperCase(), name: input.name.trim(), address: input.address.trim(), phone: input.phone.trim() })

export const branchService = {
  async list(): Promise<Branch[]> {
    const rows = await db.list('branches')
    // สำนักงานใหญ่ก่อน แล้วตามลำดับที่เพิ่ม
    return rows.map((b, i) => ({ b, i })).sort((x, y) => Number(y.b.code === 'HQ') - Number(x.b.code === 'HQ') || x.b.createdAt.localeCompare(y.b.createdAt) || x.i - y.i).map((x) => x.b)
  },

  async create(raw: BranchInput): Promise<Branch> {
    await requireStaff()
    const input = await withCode(raw)
    await validate(input)
    const branch = await db.create('branches', { ...clean(input), id: newId('br'), createdAt: new Date().toISOString() })
    await auditService.record('branch', 'create', { id: branch.id, after: branch })
    return branch
  },

  async update(id: string, raw: BranchInput, base?: object): Promise<Branch> {
    await requireStaff()
    raw = rebaseEdit(raw, base, await db.get('branches', id), 'ข้อมูลสาขา')
    const input = await withCode(raw, id)
    await validate(input, id)
    const before = await db.get('branches', id)
    const branch = await db.update('branches', id, clean(input))
    await auditService.record('branch', 'update', { id, before, after: branch })
    return branch
  },

  /** ลบสาขา — ไม่ให้ลบถ้ายังมีรถสังกัดอยู่ */
  async remove(id: string): Promise<void> {
    await requireStaff()
    const cars = await db.list('cars')
    const n = cars.filter((c) => c.branchId === id && !c.removedAt).length
    if (n) throw new Error(`ลบไม่ได้: ยังมีรถสังกัดสาขานี้ ${n} คัน กรุณาย้ายรถไปสาขาอื่นก่อน`)
    const before = await db.get('branches', id)
    await db.remove('branches', id)
    await auditService.record('branch', 'delete', { id, before })
  },
}

export const branchLabel = (branches: Branch[], car: Pick<Car, 'branchId'>) => branches.find((b) => b.id === car.branchId)?.name ?? 'ไม่ระบุสาขา'
