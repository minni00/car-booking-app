/** กำลังรันอยู่ในแอป Android/iOS ที่แพ็กด้วย Capacitor หรือไม่ */
export function isNativeApp(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  return !!cap?.isNativePlatform?.()
}

/** เปิดอยู่บน iPhone / iPad หรือไม่ (iPadOS รุ่นใหม่รายงานตัวเองเป็น Mac ที่มีจอสัมผัส) */
export function isIOSDevice(): boolean {
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

/** ลิงก์ดาวน์โหลดไฟล์ติดตั้งแอป Android */
export const APK_URL = '/downloads/FleetGo.apk'
