import { useCallback, useSyncExternalStore } from 'react'

/**
 * รถที่ใช้บ่อย (ปักหมุด) — เก็บในเครื่องต่อผู้ใช้ ไม่ต้องบันทึกขึ้นเซิร์ฟเวอร์
 * ใช้เรียงรถที่ปักหมุดไว้บนสุดในหน้าเลือกรถ / หน้าแรก
 */
const KEY = (userId: string) => `fleetgo.favCars.${userId}`
const EVENT = 'fleetgo:fav'
const EMPTY: string[] = []
const cache = new Map<string, { raw: string | null; ids: string[] }>()

function read(userId: string): string[] {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(KEY(userId))
  } catch {
    return EMPTY
  }
  const hit = cache.get(userId)
  if (hit && hit.raw === raw) return hit.ids
  let ids: string[] = EMPTY
  try {
    const v = raw ? JSON.parse(raw) : []
    ids = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : EMPTY
  } catch {
    ids = EMPTY
  }
  cache.set(userId, { raw, ids })
  return ids
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}

export function useFavoriteCars(userId: string): { ids: string[]; isFav: (carId: string) => boolean; toggle: (carId: string) => void } {
  const ids = useSyncExternalStore(subscribe, () => read(userId), () => EMPTY)
  const toggle = useCallback(
    (carId: string) => {
      const cur = read(userId)
      const next = cur.includes(carId) ? cur.filter((x) => x !== carId) : [carId, ...cur]
      try {
        localStorage.setItem(KEY(userId), JSON.stringify(next))
      } catch {
        // เครื่องเต็ม/ปิด storage — ไม่ปักหมุด
      }
      window.dispatchEvent(new Event(EVENT))
    },
    [userId],
  )
  return { ids, isFav: (carId) => ids.includes(carId), toggle }
}

/** เรียงรถที่ปักหมุดไว้ก่อน (ลำดับเดิมในกลุ่มเดียวกัน) */
export function favFirst<T extends { id: string }>(list: T[], ids: string[]): T[] {
  if (!ids.length) return list
  const fav = new Set(ids)
  return [...list.filter((c) => fav.has(c.id)), ...list.filter((c) => !fav.has(c.id))]
}
