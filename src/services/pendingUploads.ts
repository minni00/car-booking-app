/**
 * ไฟล์ที่ผู้ใช้ถ่าย/เลือกแล้ว แต่ยังไม่อัปโหลด (โหมด api)
 *
 * เดิมอัปโหลดขึ้น Blob ทันทีที่ถ่าย → ถ่ายใหม่ / ลบรูป / ออกจากหน้าโดยไม่บันทึก = ไฟล์ค้างใน Azure ตลอดไป
 * ตอนนี้: ระหว่างกรอกฟอร์มใช้ลิงก์ในเครื่อง (blob:) → อัปโหลดจริงเฉพาะไฟล์ที่ยังอยู่ในข้อมูลตอนกดบันทึก
 * dataSource เรียก resolvePendingUploads() ก่อนส่ง create/update ทุกครั้ง — จุดเดียว ครอบทุกหน้าที่บันทึกไฟล์
 */
type Uploader = (blob: Blob, name: string) => Promise<string>

const pending = new Map<string, { blob: Blob; name: string }>()
/** ลิงก์ในเครื่องที่อัปโหลดแล้ว → ลิงก์จริง (กดบันทึกซ้ำหลังเกิดข้อผิดพลาด ไม่ต้องอัปโหลดซ้ำ) */
const uploaded = new Map<string, Promise<string>>()
let uploader: Uploader | null = null

export function setUploader(fn: Uploader): void {
  uploader = fn
}

/** เก็บไฟล์ไว้ในเครื่องก่อน คืนลิงก์ชั่วคราวสำหรับแสดงผล */
export function holdUpload(blob: Blob, name: string): string {
  const url = URL.createObjectURL(blob)
  pending.set(url, { blob, name })
  return url
}

/** ไฟล์ที่พักไว้ของลิงก์ชั่วคราว (ใช้เก็บร่างฟอร์มลงเครื่อง) — ไม่ใช่ลิงก์ชั่วคราว = undefined */
export function heldFile(url: string): { blob: Blob; name: string } | undefined {
  return pending.get(url)
}

function collect(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    if (pending.has(value)) out.add(value)
  } else if (Array.isArray(value)) value.forEach((v) => collect(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => collect(v, out))
}

function replace<T>(value: T, map: Map<string, string>): T {
  if (typeof value === 'string') return (map.get(value) ?? value) as T
  if (Array.isArray(value)) return value.map((v) => replace(v, map)) as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replace(v, map)])) as T
  return value
}

/** อัปโหลดเฉพาะไฟล์ที่ยังอยู่ในข้อมูลที่จะบันทึก แล้วแทนลิงก์ชั่วคราวด้วยลิงก์จริง */
export async function resolvePendingUploads<T>(data: T): Promise<T> {
  if (!pending.size) return data
  const found = new Set<string>()
  collect(data, found)
  if (!found.size) return data
  if (!uploader) throw new Error('ยังไม่พร้อมอัปโหลดไฟล์ กรุณาลองใหม่')
  const up = uploader
  const map = new Map<string, string>()
  await Promise.all(
    [...found].map(async (local) => {
      let p = uploaded.get(local)
      if (!p) {
        const { blob, name } = pending.get(local)!
        p = up(blob, name)
        uploaded.set(local, p)
        p.catch(() => uploaded.delete(local)) // ล้มเหลว → กดบันทึกใหม่ได้
      }
      map.set(local, await p)
    }),
  )
  return replace(data, map)
}
