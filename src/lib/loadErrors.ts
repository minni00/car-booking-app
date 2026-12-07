/**
 * การโหลดข้อมูลที่ยังล้มเหลวอยู่ (เช่น เน็ตหลุด) — แถบเตือนบนหน้าจอใช้แสดงข้อความและปุ่มลองใหม่
 * แยกจากกรณี "ไม่พบรายการ" เพื่อไม่ให้ผู้ใช้เข้าใจผิดว่ารายการหาย
 */
type Entry = { message: string; retry: () => void }

const failing = new Map<symbol, Entry>()
const listeners = new Set<() => void>()
/** จำนวนการ์ด "โหลดข้อมูลไม่สำเร็จ" ที่เปิดอยู่ — มีการ์ดแล้วไม่ต้องแสดงแถบซ้ำ */
let cards = 0
const notify = () => listeners.forEach((fn) => fn())

export const loadErrors = {
  report(key: symbol, message: string, retry: () => void) {
    failing.set(key, { message, retry })
    notify()
  },
  clear(key: symbol) {
    if (failing.delete(key)) notify()
  },
  /** ข้อความแรก (ส่วนใหญ่สาเหตุเดียวกัน เช่น ออฟไลน์) */
  current(): string | null {
    return failing.values().next().value?.message ?? null
  },
  /** ข้อความสำหรับแถบเตือน — ว่างเมื่อหน้านั้นแสดงการ์ดแทนแล้ว */
  bar(): string | null {
    return cards ? null : loadErrors.current()
  },
  /** การ์ดเปิด/ปิด — คืนฟังก์ชันสำหรับตอนปิด */
  holdCard(): () => void {
    cards++
    notify()
    return () => {
      cards--
      notify()
    }
  },
  retryAll() {
    for (const e of [...failing.values()]) e.retry()
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
}
