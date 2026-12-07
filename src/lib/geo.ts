import type { GeoPoint } from '../types'

/** พิกัดทศนิยม 6 ตำแหน่ง (~0.1 ม.) — ละเอียดกว่า GPS มือถือ (±5–20 ม.) อยู่แล้ว ไม่ต้องเก็บ 15 หลัก */
export const roundCoord = (v: number) => Math.round(v * 1e6) / 1e6

export function getCurrentPosition(): Promise<GeoPoint> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('อุปกรณ์นี้ไม่รองรับ GPS'))
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: roundCoord(pos.coords.latitude), lng: roundCoord(pos.coords.longitude), label: `GPS ±${Math.round(pos.coords.accuracy)} ม.` }),
      (err) => reject(new Error(err.code === err.PERMISSION_DENIED ? 'ไม่ได้รับอนุญาตให้เข้าถึงตำแหน่ง' : 'ดึงตำแหน่ง GPS ไม่สำเร็จ')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    )
  })
}
