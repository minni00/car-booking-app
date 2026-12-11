import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { heldFile, holdUpload } from '../services/pendingUploads'

/**
 * ร่างฟอร์มเริ่มใช้รถ / คืนรถ เก็บในเครื่อง (IndexedDB) ระหว่างกรอก
 * กันข้อมูลหายเมื่อ: มือถือรีโหลดแอปตอนเปิดกล้อง (เครื่องแรมน้อย), สลับแอป, เผลอกดย้อนกลับ, ปิดแอป
 * รูปที่ยังไม่อัปโหลด (ลิงก์ blob:) เก็บตัวไฟล์ไว้ด้วย แล้วสร้างลิงก์ใหม่ตอนเปิดกลับมา
 * ลบร่างเมื่อบันทึกสำเร็จ · ร่างเก่ากว่า 2 วันลบทิ้ง
 */
const DB = 'fleetgo-drafts'
const STORE = 'trip'
const MAX_AGE = 2 * 24 * 60 * 60_000

export type DraftStep = 'start' | 'return'
const keyOf = (bookingId: string, step: DraftStep) => `${bookingId}:${step}`

let dbPromise: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    dbPromise.catch(() => (dbPromise = null))
  }
  return dbPromise
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

interface Stored {
  savedAt: number
  value: unknown
}
interface HeldBlob {
  __heldBlob: Blob
  name: string
}

/** ลิงก์รูปชั่วคราว → ตัวไฟล์ (เก็บลง IndexedDB ได้) */
function pack(v: unknown): unknown {
  if (typeof v === 'string') {
    const f = heldFile(v)
    return f ? ({ __heldBlob: f.blob, name: f.name } satisfies HeldBlob) : v
  }
  if (Array.isArray(v)) return v.map(pack)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x)]))
  return v
}

/** ตัวไฟล์ → ลิงก์รูปชั่วคราวใหม่ (อัปโหลดจริงตอนกดบันทึกเหมือนเดิม) */
function unpack(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(unpack)
  if (v && typeof v === 'object') {
    if ('__heldBlob' in v) {
      const h = v as HeldBlob
      return holdUpload(h.__heldBlob, h.name)
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)]))
  }
  return v
}

export async function loadDraft<T>(bookingId: string, step: DraftStep): Promise<T | null> {
  try {
    const d = await run<Stored | undefined>('readonly', (s) => s.get(keyOf(bookingId, step)))
    if (!d) return null
    if (Date.now() - d.savedAt > MAX_AGE) {
      void clearDraft(bookingId, step)
      return null
    }
    return unpack(d.value) as T
  } catch {
    return null
  }
}

export async function hasDraft(bookingId: string, step: DraftStep): Promise<boolean> {
  try {
    const d = await run<Stored | undefined>('readonly', (s) => s.get(keyOf(bookingId, step)))
    return !!d && Date.now() - d.savedAt <= MAX_AGE
  } catch {
    return false
  }
}

async function saveDraft(bookingId: string, step: DraftStep, value: unknown): Promise<void> {
  try {
    await run('readwrite', (s) => s.put({ savedAt: Date.now(), value: pack(value) } satisfies Stored, keyOf(bookingId, step)))
  } catch {
    // เก็บร่างไม่ได้ (เช่น พื้นที่เต็ม / โหมดส่วนตัว) — ฟอร์มยังใช้งานได้ตามปกติ
  }
}

export async function clearDraft(bookingId: string, step: DraftStep): Promise<void> {
  try {
    await run('readwrite', (s) => s.delete(keyOf(bookingId, step)))
  } catch {
    // ไม่มีร่าง
  }
}

/**
 * เก็บร่างฟอร์มอัตโนมัติ
 * - เปิดหน้า: ถ้ามีร่างเดิม เรียก restore(ร่าง) ให้ใส่ค่ากลับเข้าฟอร์ม
 * - ทุกครั้งที่ค่าเปลี่ยน (หลังโหลดร่างแล้ว): เก็บลงเครื่องภายใน 0.4 วินาที
 * คืนค่า restored = true เมื่อกู้ร่างเดิมกลับมา (ใช้แสดงข้อความบอกผู้ใช้)
 */
export function useTripDraft<T>(bookingId: string, step: DraftStep, value: T, restore: (draft: T) => void): { restored: boolean } {
  const [ready, setReady] = useState(false)
  const [restored, setRestored] = useState(false)
  const restoreRef = useRef(restore)
  useLayoutEffect(() => {
    restoreRef.current = restore
  })
  const json = JSON.stringify(value)
  // ค่าเริ่มต้นของฟอร์ม — ยังไม่ได้กรอกอะไร = ไม่ต้องเก็บร่าง (แค่เปิดดูหน้าไม่ถือว่ากำลังกรอก)
  const [initialJson] = useState(json)

  useEffect(() => {
    let alive = true
    void loadDraft<T>(bookingId, step).then((d) => {
      if (!alive) return
      if (d) {
        restoreRef.current(d)
        setRestored(true)
      }
      setReady(true)
    })
    return () => {
      alive = false
    }
  }, [bookingId, step])

  useEffect(() => {
    if (!ready) return
    const t = setTimeout(() => void (json === initialJson ? clearDraft(bookingId, step) : saveDraft(bookingId, step, value)), 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- เทียบด้วย json (ค่าเปลี่ยนจริง)
  }, [ready, bookingId, step, json, initialJson])

  return { restored }
}
