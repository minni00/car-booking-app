import { isNativeApp } from './platform'

/**
 * ปุ่มย้อนกลับของ Android (แอป Capacitor) — ลำดับการทำงาน:
 * 1) มีหน้าต่าง/รูปเต็มจอเปิดอยู่ → ปิดอันบนสุด (ส่ง Esc ซึ่ง Modal / Lightbox / เมนูแอดมิน รองรับอยู่แล้ว)
 * 2) หน้าที่มีขั้นตอนย่อย (เช่น ขั้นคืนรถ) ลงทะเบียนไว้ → ย้อนขั้นตอนนั้นก่อน
 * 3) ไม่ใช่หน้าแรก → ย้อนกลับหน้าก่อน
 * 4) หน้าแรก → พับแอปไว้ (ไม่ปิดแอป เปิดกลับมาแล้วอยู่หน้าเดิม)
 */
const handlers: Array<() => void> = []

/** ให้ปุ่มย้อนกลับเรียก fn ก่อนย้อนหน้า — คืนฟังก์ชันยกเลิก (ใช้ใน useEffect) */
export function onBackButton(fn: () => void): () => void {
  handlers.push(fn)
  return () => {
    const i = handlers.lastIndexOf(fn)
    if (i >= 0) handlers.splice(i, 1)
  }
}

function openDialog(): Element | undefined {
  return [...document.querySelectorAll('[aria-modal="true"]')].filter((el) => !el.closest('[aria-hidden="true"], [inert]')).pop()
}

let installed = false
export function installBackButton(): void {
  if (installed || !isNativeApp()) return
  installed = true
  void import('@capacitor/app').then(({ App }) =>
    App.addListener('backButton', () => {
      if (openDialog()) {
        // ส่งจาก body (ไม่ใช่ document) เพื่อให้รูปเต็มจอที่ดัก Esc แบบ capture หยุดไม่ให้หน้าต่างข้างหลังปิดตามไปด้วย
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return
      }
      const top = handlers[handlers.length - 1]
      if (top) return top()
      if (window.location.pathname !== '/' && window.history.length > 1) window.history.back()
      else void App.minimizeApp()
    }),
  )
}
