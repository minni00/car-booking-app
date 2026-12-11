import { config } from '../config'
import { isNativeApp } from '../lib/platform'
import { DEMO_ADMIN_ID, DEMO_FRIEND_ID, DEMO_STAFF_ID, DEMO_USER_ID } from '../data/mockData'
import type { Role, Session, User } from '../types'
import { db, setTokenProvider } from './dataSource'
import { deviceService } from './deviceService'
import { userService } from './userService'

const SESSION_KEY = 'fleetgo.session'
const API_SCOPES = ['User.Read'] // TODO: เปลี่ยนเป็น api://<client-id>/access_as_user เมื่อมี REST API บน Azure

/** ปิดบัญชีทดลองในเวอร์ชันจริง — กันเรียกฟังก์ชันตรงแม้ซ่อนปุ่มแล้ว */
function assertDemo() {
  if (!config.demoLogin) throw new Error('บัญชีทดลองปิดใช้งานในเวอร์ชันนี้ กรุณาเข้าสู่ระบบด้วย Microsoft')
}

function saveSession(s: Session | null) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s))
  else localStorage.removeItem(SESSION_KEY)
}

async function startSession(user: User, provider: Session['provider']): Promise<Session> {
  // บันทึก session ก่อน register อุปกรณ์ เพื่อให้ listener ที่ตรวจ session เห็นค่าใหม่เสมอ
  const session: Session = { userId: user.id, deviceId: deviceService.currentId(), provider, signedInAt: new Date().toISOString() }
  saveSession(session)
  await deviceService.register(user.id)
  return session
}

// ---------- Microsoft Entra ID (MSAL) — โหลดเฉพาะเมื่อใช้งาน ----------
type Msal = typeof import('@azure/msal-browser')
let pcaPromise: Promise<InstanceType<Msal['PublicClientApplication']>> | null = null

function getMsal() {
  if (!pcaPromise) {
    pcaPromise = import('@azure/msal-browser').then(async ({ PublicClientApplication }) => {
      const pca = new PublicClientApplication({
        auth: {
          clientId: config.entra.clientId,
          authority: `https://login.microsoftonline.com/${config.entra.tenantId}`,
          redirectUri: window.location.origin,
        },
        // เก็บใน localStorage — แอปมือถือ/PWA ถูกปิดบ่อย sessionStorage จะหายทำให้ต้องล็อกอินใหม่ทุกครั้ง
        cache: { cacheLocation: 'localStorage' },
      })
      await pca.initialize()
      return pca
    })
  }
  return pcaPromise
}

type Pca = Awaited<ReturnType<typeof getMsal>>
type MsalAccount = NonNullable<ReturnType<Pca['getActiveAccount']>>

/** หลังยืนยันตัวตนกับ Microsoft สำเร็จ (popup บนเว็บ หรือ redirect ในแอปมือถือ) */
async function completeEntraLogin(pca: Pca, account: MsalAccount): Promise<LoginResult> {
  pca.setActiveAccount(account)
  setTokenProvider(async () => {
    const r = await pca.acquireTokenSilent({ scopes: API_SCOPES, account })
    return r.accessToken
  })
  const { user, created } = await userService.provisionOnLogin({
    oid: account.localAccountId,
    email: account.username,
    name: account.name ?? account.username,
  })
  const session = await startSession(user, 'entra')
  return { user, session, provisioned: created }
}

export interface LoginResult {
  user: User
  session: Session
  provisioned: boolean
}

export const authService = {
  getSession(): Session | null {
    try {
      const raw = localStorage.getItem(SESSION_KEY)
      return raw ? (JSON.parse(raw) as Session) : null
    } catch {
      return null
    }
  },

  /** ตรวจว่า session ยังใช้ได้ (อุปกรณ์อาจถูกสั่งออกจากระบบระยะไกล) */
  async resolveUser(): Promise<{ user: User; session: Session } | null> {
    const session = authService.getSession()
    if (!session) return null
    // session ทดลองที่ค้างจากเวอร์ชันทดลอง ใช้ในเวอร์ชันจริงไม่ได้
    if (session.provider === 'demo' && !config.demoLogin) {
      saveSession(null)
      return null
    }
    const [user, active] = await Promise.all([db.get('users', session.userId), deviceService.isActive(session.deviceId, session.userId)])
    if (!user || !active) {
      saveSession(null)
      return null
    }
    if (session.provider === 'entra' && config.entra.enabled) {
      // คืนค่า token provider หลังรีเฟรชหน้า
      setTokenProvider(async () => {
        const pca = await getMsal()
        const account = pca.getActiveAccount() ?? pca.getAllAccounts()[0]
        if (!account) return null
        const r = await pca.acquireTokenSilent({ scopes: API_SCOPES, account })
        return r.accessToken
      })
    }
    return { user, session }
  },

  /**
   * ล็อกอินด้วย Microsoft Entra ID
   * ชีวมาตร (Windows Hello / Face ID / Touch ID / Passkey) จัดการโดยหน้า Entra ตามนโยบาย Passwordless ขององค์กร
   */
  async loginWithEntra(): Promise<LoginResult> {
    if (!config.entra.enabled) {
      throw new Error('ยังไม่ได้ตั้งค่า Entra ID — คัดลอก .env.example เป็น .env แล้วใส่ VITE_ENTRA_CLIENT_ID / VITE_ENTRA_TENANT_ID')
    }
    const pca = await getMsal()
    // แอป Android / iOS เปิดหน้าต่าง popup ไม่ได้ → ไปหน้าล็อกอิน Microsoft ในแอปแล้วกลับมา (ทำต่อที่ resumeEntraRedirect)
    if (isNativeApp()) {
      await pca.loginRedirect({ scopes: API_SCOPES, prompt: 'select_account' })
      return new Promise<never>(() => undefined) // หน้ากำลังเปลี่ยนไปหน้าล็อกอิน
    }
    const result = await pca.loginPopup({ scopes: API_SCOPES, prompt: 'select_account' })
    return completeEntraLogin(pca, result.account)
  },

  /**
   * ทำการล็อกอินต่อหลังกลับมาจากหน้า Microsoft (แอปมือถือ) — เรียกตอนเปิดแอป
   * โหลด MSAL เฉพาะเมื่อลิงก์มีผลตอบกลับจากหน้าล็อกอิน เพื่อไม่ให้เปิดแอปช้าลง
   */
  async resumeEntraRedirect(): Promise<LoginResult | null> {
    if (!config.entra.enabled || !/[#?&](code|error)=/.test(window.location.href)) return null
    const pca = await getMsal()
    const result = await pca.handleRedirectPromise()
    return result?.account ? completeEntraLogin(pca, result.account) : null
  },

  /** ปุ่มทดลอง: สลับล็อกอินเป็นพนักงาน / แอดมิน / ผู้ดูแล */
  async loginDemo(role: Role): Promise<LoginResult> {
    assertDemo()
    // ใช้บัญชีตัวอย่างประจำสิทธิ์ก่อน — ถ้าบัญชีนั้นถูกสลับสิทธิ์ไปแล้ว ใช้บัญชีอื่นที่มีสิทธิ์นั้นอยู่จริง
    const preferred = role === 'system_admin' ? DEMO_ADMIN_ID : role === 'admin' ? DEMO_STAFF_ID : DEMO_USER_ID
    const users = await db.list('users')
    const found = users.find((u) => u.id === preferred && u.role === role) ?? users.find((u) => u.role === role)
    if (!found) throw new Error('ไม่พบบัญชีทดลองของสิทธิ์นี้ กรุณารีเซ็ตข้อมูลทดลอง')
    const user = await db.update('users', found.id, { lastLoginAt: new Date().toISOString() })
    const session = await startSession(user, 'demo')
    return { user, session, provisioned: false }
  },

  /** ทดลองเป็นเพื่อนร่วมงานที่ถูกจองรถให้ (ธนกร) — เห็นรายการ "สมชาย จองให้คุณ" และกดเริ่มใช้รถเองได้ */
  async loginDemoFriend(): Promise<LoginResult> {
    assertDemo()
    const found = await db.get('users', DEMO_FRIEND_ID)
    if (!found) throw new Error('ไม่พบบัญชีทดลองนี้ กรุณารีเซ็ตข้อมูลทดลอง')
    const user = await db.update('users', found.id, { lastLoginAt: new Date().toISOString() })
    const session = await startSession(user, 'demo')
    return { user, session, provisioned: false }
  },

  /** จำลองพนักงานใหม่ล็อกอิน Entra ครั้งแรก เพื่อทดสอบ JIT Provisioning */
  async loginDemoNewEmployee(): Promise<LoginResult> {
    assertDemo()
    const n = Math.floor(1000 + Math.random() * 9000)
    const { user, created } = await userService.provisionOnLogin({
      oid: crypto.randomUUID(),
      email: `new.employee${n}@fleetgo.co.th`,
      name: `พนักงานใหม่ ${n}`,
    })
    const session = await startSession(user, 'demo')
    return { user, session, provisioned: created }
  },

  async logout(): Promise<void> {
    const session = authService.getSession()
    saveSession(null)
    if (session) await deviceService.revoke(session.deviceId).catch(() => undefined)
    if (session?.provider === 'entra' && config.entra.enabled) {
      const pca = await getMsal()
      // ลบ token ที่เก็บไว้ในเครื่องด้วย (เครื่องที่ใช้ร่วมกัน คนถัดไปจะใช้ token เดิมต่อไม่ได้)
      // ไม่ออกจากระบบ Microsoft ทั้งเครื่อง — แอปอื่นของบริษัทในเครื่องยังล็อกอินอยู่
      await pca.clearCache().catch(() => undefined)
      pca.setActiveAccount(null)
    }
  },
}
