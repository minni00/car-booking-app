/**
 * กันแก้ข้อมูลทับกัน (หลายคน/หลายหน้าต่างเปิดฟอร์มเดียวกัน)
 *
 * base = ข้อมูลตอนเปิดฟอร์ม · input = ค่าในฟอร์มตอนกดบันทึก · current = ข้อมูลล่าสุดในระบบ
 * - ช่องที่ผู้ใช้ไม่ได้แก้ → ใช้ค่าล่าสุดในระบบ (ไม่เขียนทับสิ่งที่คนอื่นเพิ่งแก้)
 * - ช่องที่ผู้ใช้แก้ แต่คนอื่นแก้ช่องเดียวกันไปเป็นค่าอื่นแล้ว → ไม่บันทึก แจ้งให้เปิดใหม่
 *
 * เวอร์ชัน API: ฝั่งเซิร์ฟเวอร์ควรตรวจเลขเวอร์ชัน/updatedAt ซ้ำอีกชั้น (ตรงนี้อ่านแล้วเทียบ ไม่ใช่ transaction)
 */
export class EditConflictError extends Error {
  readonly fields: string[]
  constructor(message: string, fields: string[]) {
    super(message)
    this.name = 'EditConflictError'
    this.fields = fields
  }
}

/** ค่าว่างแบบต่าง ๆ ('' / null / undefined / object ที่ทุกช่องว่าง) นับเป็นค่าเดียวกัน — ฟอร์มมักแปลงค่าว่างต่างจากที่เก็บ */
function normalize(v: unknown): unknown {
  if (v === undefined || v === null || v === '') return null
  if (Array.isArray(v)) return v.map(normalize)
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v as object).sort()) {
      const n = normalize((v as Record<string, unknown>)[k])
      if (n !== null) out[k] = n
    }
    return Object.keys(out).length ? out : null
  }
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim()
  return v
}

export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b))

/** รวมการแก้ของผู้ใช้เข้ากับข้อมูลล่าสุด · base/current ไม่มี = ไม่ตรวจ (ส่ง input เดิมกลับ) */
export function rebaseEdit<I extends object>(input: I, base: object | null | undefined, current: object | null | undefined, what: string): I {
  if (!base || !current) return input
  const b = base as Record<string, unknown>
  const c = current as Record<string, unknown>
  const out = { ...input } as Record<string, unknown>
  const conflicts: string[] = []
  for (const k of Object.keys(input)) {
    const mine = out[k]
    if (sameValue(mine, b[k])) {
      // ไม่ได้แก้ช่องนี้ → ใช้ค่าล่าสุด (ถ้ามีในระบบ)
      if (k in c) out[k] = c[k]
    } else if (!sameValue(c[k], b[k]) && !sameValue(c[k], mine)) {
      conflicts.push(k)
    }
  }
  if (conflicts.length) {
    throw new EditConflictError(`${what}นี้ถูกแก้ไขโดยผู้อื่นระหว่างที่คุณเปิดหน้านี้ จึงยังไม่บันทึก กรุณาปิดแล้วเปิดใหม่เพื่อดูข้อมูลล่าสุด`, conflicts)
  }
  return out as I
}
