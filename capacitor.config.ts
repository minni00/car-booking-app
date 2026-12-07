import type { CapacitorConfig } from '@capacitor/cli'
import { existsSync, readFileSync } from 'node:fs'

/**
 * FleetGo — แอป Android (android/) และ iOS (ios/) ใช้โค้ดเว็บชุดเดียวกัน + ค่าตั้งนี้ร่วมกัน
 * มี 2 โหมด (เลือกอัตโนมัติ)
 *
 * • โหมดทดสอบ (ยังไม่ได้ใส่ลิงก์เว็บ): แอปใช้ไฟล์เว็บที่แพ็กมาในตัวแอป + เก็บข้อมูลทดสอบแยกในแต่ละเครื่อง
 *   ใช้งานได้ทันทีไม่ต้องมีเซิร์ฟเวอร์ — แก้โค้ดแล้วต้อง build แอปใหม่
 * • โหมด Auto-Update Web Shell (ใส่ลิงก์เว็บแล้ว): แอปโหลดหน้าเว็บจาก server.url ทุกครั้งที่เปิด
 *   ทุกเครื่อง (เว็บ / Android / iOS) ใช้ข้อมูลชุดเดียวกัน · deploy เว็บใหม่ = ผู้ใช้ได้เวอร์ชันใหม่ทันที ไม่ต้องติดตั้งแอปซ้ำ
 *
 * ตั้งลิงก์เว็บได้ 2 แบบ (เลือกอย่างใดอย่างหนึ่ง):
 *   1) ใส่ VITE_WEB_URL=https://... ใน .env.production (ใช้ร่วมกับหน้า Fallback ใน index.html)
 *   2) แก้ค่า WEB_URL_PLACEHOLDER ด้านล่างโดยตรง
 * หลังแก้ ให้รัน: npm run android:sync และ npm run ios:sync (iOS ต้อง build ต่อบน Mac ด้วย Xcode)
 */
const WEB_URL_PLACEHOLDER = 'https://ใส่ลิงก์เว็บ_HTTPS_ของคุณตรงนี้'

function readEnv(name: string): string | undefined {
  if (process.env[name]) return process.env[name]
  for (const file of ['.env.production.local', '.env.production', '.env.local', '.env']) {
    if (!existsSync(file)) continue
    const line = readFileSync(file, 'utf8').split(/\r?\n/).find((l) => l.trim().startsWith(`${name}=`))
    const value = line?.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')
    if (value) return value
  }
  return undefined
}

const webUrl = readEnv('VITE_WEB_URL') ?? WEB_URL_PLACEHOLDER
/** ใส่ลิงก์ HTTPS จริงแล้วหรือยัง (ยังเป็นข้อความตัวอย่าง = โหมดทดสอบ) */
const useRemote = webUrl !== WEB_URL_PLACEHOLDER && /^https:\/\/[\w.-]+/.test(webUrl)

const config: CapacitorConfig = {
  appId: 'com.company.fleetgo',
  appName: 'FleetGo MCS',
  webDir: 'dist',
  server: useRemote
    ? {
        url: webUrl,
        cleartext: false,
        androidScheme: 'https',
        // หน้าล็อกอิน Microsoft (Entra ID) ต้องเปิดในแอป — ไม่งั้นจะเด้งไปเบราว์เซอร์แล้วกลับเข้าแอปไม่ได้
        // ถ้าบริษัทใช้ระบบยืนยันตัวตนอื่นร่วมด้วย (เช่น ADFS) ให้เพิ่มโดเมนนั้นที่นี่
        allowNavigation: ['login.microsoftonline.com', 'login.microsoft.com', 'login.live.com'],
        // โหลดเว็บจากเซิร์ฟเวอร์ไม่สำเร็จ (ไม่มีอินเทอร์เน็ต/เซิร์ฟเวอร์ล่ม) → แสดงหน้า Fallback จากไฟล์ในเครื่อง (dist/index.html)
        errorPath: 'index.html',
      }
    : {
        // โหมดทดสอบ: เปิดไฟล์ในแอปที่ https://localhost (Android) / capacitor://localhost (iOS)
        cleartext: false,
        androidScheme: 'https',
      },
  plugins: {
    // ฉีดตัวแปร --safe-area-inset-* ให้ CSS (pt-safe / pb-safe) บน Android แบบ edge-to-edge (iOS ใช้ env() อยู่แล้ว)
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
  },
}

export default config
