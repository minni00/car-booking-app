const env = import.meta.env

const isPlaceholder = (v?: string) => !v || /^0{8}-/.test(v)

/** โหมดข้อมูลทดลอง (เก็บในเครื่อง) — เวอร์ชันจริงใช้ VITE_DATA_SOURCE=api */
const isMock = env.VITE_DATA_SOURCE !== 'api'
/** 'true' / 'false' บังคับค่า · ไม่ตั้ง = ตามโหมดข้อมูล (ทดลอง = เปิด, จริง = ปิด) */
const flag = (v: string | undefined, fallback: boolean) => (v === 'true' ? true : v === 'false' ? false : fallback)

export const config = {
  /** จุดสลับแหล่งข้อมูลจุดเดียว: 'mock' (localStorage) หรือ 'api' (REST) */
  dataSource: env.VITE_DATA_SOURCE === 'api' ? 'api' : 'mock',
  apiBaseUrl: env.VITE_API_BASE_URL ?? '',
  /** ส่งอีเมลแจ้งเตือน — ปิดไว้ก่อน แจ้งผ่านแอปอย่างเดียว (กระดิ่ง + แจ้งเตือนเด้ง) · เปิดด้วย VITE_EMAIL_ENABLED=true */
  emailEnabled: env.VITE_EMAIL_ENABLED === 'true',
  /** เซิร์ฟเวอร์ส่งอีเมล (jobs/mail-server.ts) — ตั้งค่าแล้วจะส่งเมลจริงแม้ข้อมูลยังเป็นโหมด mock · ไม่ตั้ง = ใช้ apiBaseUrl (โหมด api) หรือเก็บในกล่องอีเมลทดสอบ */
  mailApiUrl: ((env.VITE_MAIL_API_URL as string | undefined) ?? '').replace(/\/$/, ''),
  /** ลิงก์เว็บจริง (ใช้ในลิงก์ของอีเมล) — ไม่ตั้ง = ใช้โดเมนที่เปิดอยู่ */
  webUrl: ((env.VITE_WEB_URL as string | undefined) ?? '').replace(/\/$/, ''),
  entra: {
    clientId: env.VITE_ENTRA_CLIENT_ID ?? '',
    tenantId: env.VITE_ENTRA_TENANT_ID ?? '',
    enabled: !isPlaceholder(env.VITE_ENTRA_CLIENT_ID) && !isPlaceholder(env.VITE_ENTRA_TENANT_ID),
  },
  /** ปุ่มบัญชีทดลองในหน้าเข้าสู่ระบบ — เฉพาะโหมดข้อมูลทดลอง (ปิดได้ด้วย VITE_DEMO_LOGIN=false) · ข้อมูลจริงปิดเสมอ */
  demoLogin: isMock && flag(env.VITE_DEMO_LOGIN, true),
  /** โหมดทดสอบ: เริ่มใช้รถก่อนเวลาจองได้ไม่จำกัด (ปกติไม่เกิน 60 นาที) — เฉพาะโหมดข้อมูลทดลอง · ข้อมูลจริงปิดเสมอ */
  testMode: isMock && flag(env.VITE_TEST_MODE, true),
} as const
