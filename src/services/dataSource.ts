import { config } from '../config'
import { createSeed, DEMO_ADMIN_ID, DEMO_STAFF_ID, DEMO_STAFF_USER, overdueDemoBookings, LEGACY_BRANCH_IDS, SEED_CAR_BRANCH, SEED_CAR_GEAR, SEED_TRIP_DETAILS, SEED_CAR_PHOTOS, seedBranches, stockPhoto, type Seed } from '../data/mockData'
import { emitChange } from './events'
import { resolvePendingUploads } from './pendingUploads'

/**
 * ===========================================================
 *  DATA SOURCE — จุดสลับ MockData ↔ REST API (Azure) จุดเดียว
 * ===========================================================
 *  Service ทุกตัวเรียกผ่าน `db` เท่านั้น ไม่แตะ localStorage/fetch ตรง
 *  - VITE_DATA_SOURCE=mock → LocalDataSource (localStorage)
 *  - VITE_DATA_SOURCE=api  → HttpDataSource (REST: GET/POST/PATCH/DELETE /{collection})
 */

export type Collections = { [K in keyof Seed]: Seed[K][number] }
export type CollectionName = keyof Collections
type Row<K extends CollectionName> = Collections[K]

/**
 * ตัวกรองตอนดึงรายการ — ให้ฐานข้อมูลกรองแทนการดึงทั้งตาราง (ลดค่า egress / ค่าอ่านฐานข้อมูล)
 * - ฟิลด์อื่น ๆ: เท่ากับค่า (array = ค่าใดค่าหนึ่ง) เช่น { status: ['upcoming', 'in_progress'], carId: 'car-01' }
 * - endAfter: เฉพาะแถวที่ end หรือ actualEnd ≥ เวลานี้ (ISO)
 * - createdAfter: เฉพาะแถวที่ createdAt ≥ เวลานี้ (ISO) — เช่น แจ้งเตือนย้อนหลัง 30 วัน
 * - startAfter / startBefore: แถวที่ start หรือ actualStart ≥ / < เวลานี้ (ISO) — รายงานตามช่วงวันที่ (ผลอาจกว้างกว่าช่วงเล็กน้อย หน้าจอกรองละเอียดอีกชั้น)
 * HTTP: GET /bookings?status=upcoming,in_progress&carId=car-01&endAfter=2026-12-01T00:00:00.000Z
 */
export type ListQuery = { endAfter?: string; createdAfter?: string; startAfter?: string; startBefore?: string } & Record<string, string | string[] | undefined>

function matches(row: object, query?: ListQuery): boolean {
  if (!query) return true
  const r = row as Record<string, unknown>
  for (const [key, want] of Object.entries(query)) {
    if (want === undefined) continue
    if (key === 'endAfter') {
      const s = want as string
      if (!((typeof r.end === 'string' && r.end >= s) || (typeof r.actualEnd === 'string' && r.actualEnd >= s))) return false
    } else if (key === 'startAfter' || key === 'startBefore') {
      const s = want as string
      const ok = (v: unknown) => typeof v === 'string' && (key === 'startAfter' ? v >= s : v < s)
      if (!ok(r.start) && !ok(r.actualStart)) return false
    } else if (key === 'createdAfter') {
      if (!(typeof r.createdAt === 'string' && r.createdAt >= (want as string))) return false
    } else if (Array.isArray(want) ? !want.includes(r[key] as string) : r[key] !== want) return false
  }
  return true
}

function toSearch(query?: ListQuery): string {
  if (!query) return ''
  const p = new URLSearchParams()
  for (const [key, v] of Object.entries(query)) if (v !== undefined) p.set(key, Array.isArray(v) ? v.join(',') : v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export interface DataSource {
  list<K extends CollectionName>(collection: K, query?: ListQuery): Promise<Row<K>[]>
  get<K extends CollectionName>(collection: K, id: string): Promise<Row<K> | undefined>
  create<K extends CollectionName>(collection: K, item: Row<K>): Promise<Row<K>>
  update<K extends CollectionName>(collection: K, id: string, patch: Partial<Row<K>>): Promise<Row<K>>
  remove<K extends CollectionName>(collection: K, id: string): Promise<void>
}

// ---------------- Local (mock) ----------------
const STORAGE_KEY = 'fleetgo.db.v1'
const MIGRATION_KEY = 'fleetgo.migrations'

/**
 * Migration ของข้อมูลทดลองที่บันทึกในเครื่องอยู่แล้ว (ไม่ต้องรีเซ็ตข้อมูล)
 * - branches-v1: เพิ่มตารางสาขา และกำหนดสาขาให้รถชุดเริ่มต้น (รถที่เพิ่มเองยังไม่ระบุสาขา)
 * - branches-v2: เปลี่ยนเป็นสาขาจริงขององค์กร 7 สาขา ลบสาขาตัวอย่างเดิม และย้ายรถของสาขาที่ลบไปตามค่าเริ่มต้น
 * - trip-details-v1: เติมตำแหน่ง/รูป/การแจ้งปัญหาให้รายการตัวอย่างที่คืนรถแล้ว (เฉพาะรายการที่ยังไม่มีข้อมูลตำแหน่ง)
 * - overdue-demo-v1: เพิ่มตัวอย่างรถเกินกำหนดคืน + คิวถัดไป (ถ้ารถคันนั้นไม่มีรายการค้างอยู่)
 * - roles-v1: แบ่งสิทธิ์ 3 ระดับ — แอดมินตัวอย่างเดิม (วรรณา) เป็นผู้ดูแล และเพิ่มแอดมินตัวอย่าง (ปิยะ)
 * - car-photos-v1: ใส่รูปรถตัวอย่างให้รถชุดเริ่มต้นที่ยังไม่มีรูป และปรับสีให้ตรงรูป (ถ้ายังเป็นค่าเดิม)
 */
const MIGRATIONS = ['car-photos-v1', 'no-buffer-v1', 'branches-v1', 'branches-v2', 'trip-details-v1', 'overdue-demo-v1', 'roles-v1', 'notifications-v1', 'transmission-v1']

/** กล่องแจ้งเตือนเดิม (localStorage) — ย้ายเข้าตาราง notifications ครั้งเดียว */
const LEGACY_OUTBOX_KEY = 'fleetgo.outbox'

function migrationsDone(): string[] {
  try {
    return JSON.parse(localStorage.getItem(MIGRATION_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}

/** ข้อมูลชุดใหม่จาก createSeed() เป็นเวอร์ชันล่าสุดอยู่แล้ว → ทำเครื่องหมายว่าผ่านทุก migration */
function markAllMigrated(): void {
  localStorage.setItem(MIGRATION_KEY, JSON.stringify(MIGRATIONS))
}

function migrate(db: Seed): boolean {
  const done = migrationsDone()
  let changed = false
  if (!done.includes('car-photos-v1')) {
    for (const car of db.cars) {
      const p = SEED_CAR_PHOTOS[car.id]
      if (!p) continue
      if (!car.image) car.image = stockPhoto(p.file)
      if (car.color === p.oldColor) car.color = p.color
    }
    done.push('car-photos-v1')
    changed = true
  }
  if (!done.includes('no-buffer-v1')) {
    for (const s of db.settings) s.bufferMinutes = 0
    done.push('no-buffer-v1')
    changed = true
  }
  if (!done.includes('branches-v1')) {
    if (!db.branches?.length) db.branches = seedBranches(new Date().toISOString())
    for (const car of db.cars) if (car.branchId === undefined) car.branchId = SEED_CAR_BRANCH[car.id] ?? null
    done.push('branches-v1')
    changed = true
  }
  if (!done.includes('branches-v2')) {
    const now = new Date().toISOString()
    const norm = (s: string) => s.trim().toLowerCase()
    const legacy = new Set(LEGACY_BRANCH_IDS)
    db.branches = (db.branches ?? []).filter((b) => !legacy.has(b.id))
    for (const s of seedBranches(now)) {
      const i = db.branches.findIndex((b) => b.id === s.id)
      if (i >= 0) db.branches[i] = { ...db.branches[i], code: s.code, name: s.name, address: db.branches[i].address && s.id !== 'br-hq' ? db.branches[i].address : s.address, phone: s.id === 'br-hq' ? '' : db.branches[i].phone }
      // ข้ามถ้าแอดมินเพิ่มสาขาชื่อ/รหัสเดียวกันไว้เองแล้ว
      else if (!db.branches.some((b) => norm(b.code) === norm(s.code) || norm(b.name) === norm(s.name))) db.branches.push(s)
    }
    const ids = new Set(db.branches.map((b) => b.id))
    for (const car of db.cars) if (car.branchId && !ids.has(car.branchId)) car.branchId = SEED_CAR_BRANCH[car.id] ?? null
    done.push('branches-v2')
    changed = true
  }
  if (!done.includes('trip-details-v1')) {
    for (const b of db.bookings) {
      const extra = SEED_TRIP_DETAILS[b.id]
      if (extra && b.status === 'completed' && !b.startGps && !b.endGps) Object.assign(b, extra)
    }
    done.push('trip-details-v1')
    changed = true
  }
  if (!done.includes('overdue-demo-v1')) {
    const demo = overdueDemoBookings(new Date())
    const busy = db.bookings.some((b) => b.carId === 'car-06' && ['in_progress', 'overdue', 'upcoming'].includes(b.status))
    if (!busy && db.cars.some((c) => c.id === 'car-06')) for (const b of demo) if (!db.bookings.some((x) => x.id === b.id)) db.bookings.push(b)
    done.push('overdue-demo-v1')
    changed = true
  }
  if (!done.includes('roles-v1')) {
    const owner = db.users.find((u) => u.id === DEMO_ADMIN_ID)
    if (owner && owner.role === 'admin') owner.role = 'system_admin'
    // ต้องมีผู้ดูแลอย่างน้อย 1 คน — ถ้าไม่มีบัญชีตัวอย่าง ให้แอดมินคนแรกเป็นผู้ดูแล
    if (!db.users.some((u) => u.role === 'system_admin')) {
      const first = db.users.find((u) => u.role === 'admin')
      if (first) first.role = 'system_admin'
    }
    if (!db.users.some((u) => u.id === DEMO_STAFF_ID || u.email === 'piya@fleetgo.co.th')) db.users.push(DEMO_STAFF_USER(new Date().toISOString()))
    done.push('roles-v1')
    changed = true
  }
  if (!done.includes('notifications-v1')) {
    // notifications-v1: ย้ายแจ้งเตือนจากกล่องเดิมในเครื่อง → ตาราง notifications (1 แถวต่อผู้รับ)
    db.notifications ??= []
    try {
      const legacy = JSON.parse(localStorage.getItem(LEGACY_OUTBOX_KEY) ?? '[]') as Array<Omit<Seed['notifications'][number], 'recipient'>>
      for (const m of legacy)
        for (const r of new Set([...m.to, ...m.cc].map((e) => e.toLowerCase()))) db.notifications.push({ ...m, html: undefined, id: `${m.id}-${db.notifications.length}`, recipient: r })
      localStorage.removeItem(LEGACY_OUTBOX_KEY)
    } catch {
      // กล่องเดิมเสีย — ข้ามได้ (เป็นข้อมูลทดสอบ)
    }
    done.push('notifications-v1')
    changed = true
  }
  if (!done.includes('transmission-v1')) {
    // รถตัวอย่างได้ประเภทเกียร์ · รถที่แอดมินเพิ่มเองคงเป็น "ยังไม่ระบุ" จนกว่าจะแก้ในแท็บรถ
    for (const car of db.cars) if (car.transmission === undefined && SEED_CAR_GEAR[car.id]) car.transmission = SEED_CAR_GEAR[car.id]
    done.push('transmission-v1')
    changed = true
  }
  if (changed) localStorage.setItem(MIGRATION_KEY, JSON.stringify(done))
  return changed
}

function createLocalDataSource(): DataSource {
  let cache: Seed | null = null
  /** ข้อมูลที่แท็บนี้อ่าน/เขียนล่าสุด — ใช้ตรวจว่าแท็บอื่นบันทึกไปแล้วหรือยัง */
  let lastRaw: string | null = null

  // หลายแท็บ/หน้าต่าง (หรือ PWA + เบราว์เซอร์) ใช้ข้อมูลชุดเดียวกัน:
  // แท็บอื่นบันทึก → ทิ้งข้อมูลในหน่วยความจำ แล้วให้ทุกหน้าโหลดใหม่ (ไม่แสดงหรือเขียนทับด้วยข้อมูลชุดเก่า)
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY && e.key !== null) return
      cache = null
      emitChange('*')
    })
  }
  /** ก่อนเขียน: แท็บอื่นบันทึกไปแล้วแต่ event ยังมาไม่ถึง → อ่านใหม่ก่อน */
  const refreshIfStale = () => {
    if (cache && localStorage.getItem(STORAGE_KEY) !== lastRaw) cache = null
  }

  const load = (): Seed => {
    if (cache) return cache
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      lastRaw = raw
      if (raw) cache = JSON.parse(raw) as Seed
    } catch {
      cache = null
    }
    if (!cache) {
      cache = createSeed()
      markAllMigrated()
      persist()
    } else if (migrate(cache)) {
      persist()
    }
    return cache
  }

  const persist = () => {
    try {
      const raw = JSON.stringify(cache)
      localStorage.setItem(STORAGE_KEY, raw)
      lastRaw = raw
    } catch (err) {
      // ย้อนข้อมูลในหน่วยความจำกลับเป็นค่าที่บันทึกล่าสุด เพื่อไม่ให้หน้าจอแสดงข้อมูลที่ไม่ได้ถูกบันทึกจริง
      cache = null
      if (err instanceof DOMException && err.name === 'QuotaExceededError') {
        throw new Error('พื้นที่เก็บข้อมูลในเครื่องเต็ม (รูป/ไฟล์แนบมากเกินไป) กรุณารีเซ็ตข้อมูลทดสอบในหน้าโปรไฟล์')
      }
      throw new Error('บันทึกข้อมูลในเครื่องไม่สำเร็จ')
    }
  }

  // ตารางที่เพิ่มทีหลัง (เช่น auditLogs) ยังไม่มีในข้อมูลเครื่องเดิม → สร้างว่างให้
  const table = <K extends CollectionName>(c: K) => ((load() as Record<CollectionName, unknown[]>)[c] ??= []) as Row<K>[]
  const tick = () => new Promise<void>((r) => setTimeout(r, 0))
  const clone = <T,>(v: T): T => structuredClone(v)

  return {
    async list(c, query) {
      await tick()
      return clone(table(c).filter((r) => matches(r, query)))
    },
    async get(c, id) {
      await tick()
      const row = table(c).find((r) => r.id === id)
      return row ? clone(row) : undefined
    },
    async create(c, item) {
      await tick()
      refreshIfStale()
      table(c).push(clone(item))
      persist()
      emitChange(c)
      return clone(item)
    },
    async update(c, id, patch) {
      await tick()
      refreshIfStale()
      const rows = table(c)
      const idx = rows.findIndex((r) => r.id === id)
      if (idx < 0) throw new Error(`ไม่พบข้อมูล ${c}/${id}`)
      const prev = rows[idx]
      rows[idx] = { ...prev, ...clone(patch) }
      try {
        persist()
      } catch (err) {
        rows[idx] = prev
        throw err
      }
      emitChange(c)
      return clone(rows[idx])
    },
    async remove(c, id) {
      await tick()
      refreshIfStale()
      const rows = table(c)
      const idx = rows.findIndex((r) => r.id === id)
      if (idx >= 0) rows.splice(idx, 1)
      persist()
      emitChange(c)
    },
  }
}

// ---------------- HTTP (REST / Azure) ----------------
let tokenProvider: () => Promise<string | null> = async () => null

/** authService ตั้งค่าให้ส่ง Bearer token (Entra access token) ไปกับทุก request */
/** token ปัจจุบัน (ใช้กับ API อื่นนอกจากตารางข้อมูล เช่น ส่งอีเมล) */
export const getAuthToken = () => tokenProvider()

export function setTokenProvider(fn: () => Promise<string | null>): void {
  tokenProvider = fn
}

/**
 * ตารางที่เปลี่ยนไม่บ่อย — แคชผลการอ่านไว้สั้น ๆ (หลายหน้าจอ/คอมโพเนนต์ขอพร้อมกันใช้ผลเดียว)
 * การจองไม่แคช เพราะต้องสดเสมอ (ตรวจคิวชน) — ใช้แค่รวมคำขอที่ซ้ำกันขณะกำลังโหลด
 */
const CACHE_TTL_MS: Partial<Record<CollectionName, number>> = { cars: 60_000, users: 60_000, branches: 300_000, settings: 300_000 }

/** ข้อผิดพลาดจาก API — message เป็นภาษาคนพร้อมแสดงผู้ใช้ · status 0 = เชื่อมต่อไม่ได้ */
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** ข้อความจากเซิร์ฟเวอร์ที่ใช้แสดงผู้ใช้ได้ ({ message } หรือข้อความสั้น ๆ ที่ไม่ใช่ HTML) */
function serverMessage(body: string): string | null {
  try {
    const j = JSON.parse(body) as { message?: unknown; error?: unknown }
    const m = j.message ?? j.error
    if (typeof m === 'string' && m.trim()) return m.trim()
  } catch {
    // ไม่ใช่ JSON
  }
  const t = body.trim()
  return t && t.length <= 200 && !t.startsWith('<') && !t.startsWith('{') ? t : null
}

function apiErrorOf(status: number, body: string): ApiError {
  const msg = serverMessage(body)
  if (status === 401) return new ApiError(status, 'เซสชันหมดอายุ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่')
  if (status === 403) return new ApiError(status, msg ?? 'คุณไม่มีสิทธิ์ทำรายการนี้')
  if (status === 404) return new ApiError(status, 'ไม่พบข้อมูลนี้ อาจถูกลบไปแล้ว')
  if (status === 409 || status === 412) return new ApiError(status, msg ?? 'ข้อมูลนี้เพิ่งถูกแก้ไขโดยผู้อื่น กรุณาโหลดใหม่แล้วลองอีกครั้ง')
  if (status === 413) return new ApiError(status, 'ไฟล์ใหญ่เกินไป กรุณาเลือกไฟล์ที่เล็กลง')
  if (status === 429) return new ApiError(status, 'มีคำขอมากเกินไป รอสักครู่แล้วลองใหม่')
  if (status >= 500) return new ApiError(status, 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง')
  return new ApiError(status, msg ?? `ทำรายการไม่สำเร็จ (รหัส ${status})`)
}

function createHttpDataSource(baseUrl: string): DataSource {
  const inflight = new Map<string, Promise<unknown>>()
  const cache = new Map<string, { at: number; value: unknown }>()

  /** GET: รวมคำขอ URL เดียวกันที่ยังโหลดไม่เสร็จ + แคชตามตาราง */
  const read = <T,>(c: CollectionName, path: string): Promise<T> => {
    const ttl = CACHE_TTL_MS[c] ?? 0
    const hit = cache.get(path)
    if (hit && Date.now() - hit.at < ttl) return Promise.resolve(structuredClone(hit.value) as T)
    let p = inflight.get(path) as Promise<T> | undefined
    if (!p) {
      p = request<T>(path)
        .then((value) => {
          if (ttl) cache.set(path, { at: Date.now(), value })
          return value
        })
        .finally(() => inflight.delete(path))
      inflight.set(path, p)
    }
    return p.then((v) => structuredClone(v))
  }

  /** เขียนแล้วล้างแคชของตารางนั้น */
  const invalidate = (c: CollectionName) => {
    for (const key of cache.keys()) if (key === `/${c}` || key.startsWith(`/${c}/`) || key.startsWith(`/${c}?`)) cache.delete(key)
  }

  const request = async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const token = await tokenProvider()
    let res: Response
    try {
      res = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...init.headers,
        },
      })
    } catch (err) {
      console.warn('[api] เชื่อมต่อไม่ได้', path, err)
      throw new ApiError(0, navigator.onLine === false ? 'ไม่มีการเชื่อมต่ออินเทอร์เน็ต ตรวจสอบเน็ตแล้วลองใหม่' : 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่')
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      console.warn(`[api] ${init.method ?? 'GET'} ${path} → ${res.status}`, body)
      throw apiErrorOf(res.status, body)
    }
    return (res.status === 204 ? undefined : await res.json()) as T
  }

  return {
    // กรองซ้ำในแอปด้วย — ถ้า API ยังไม่รองรับตัวกรอง ผลลัพธ์ก็ยังถูกต้อง (เช่น การจองของฉันไม่ปนของคนอื่น)
    list: async (c, query) => (await read<Row<typeof c>[]>(c, `/${c}${toSearch(query)}`)).filter((r) => matches(r, query)),
    async get(c, id) {
      try {
        return await read(c, `/${c}/${encodeURIComponent(id)}`)
      } catch (err) {
        // ไม่พบจริงเท่านั้นที่คืน undefined — เน็ตหลุด/เซิร์ฟเวอร์ล่มต้องแจ้งเป็นข้อผิดพลาด ไม่ใช่ "ไม่พบรายการ"
        if (err instanceof ApiError && err.status === 404) return undefined
        throw err
      }
    },
    async create(c, item) {
      // ไฟล์ที่แนบในข้อมูลนี้อัปโหลดตอนบันทึกเท่านั้น (ไม่มีไฟล์ค้างจากการถ่ายใหม่/ยกเลิก)
      const row = await request<Row<typeof c>>(`/${c}`, { method: 'POST', body: JSON.stringify(await resolvePendingUploads(item)) })
      invalidate(c)
      emitChange(c)
      return row
    },
    async update(c, id, patch) {
      const row = await request<Row<typeof c>>(`/${c}/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(await resolvePendingUploads(patch)) })
      invalidate(c)
      emitChange(c)
      return row
    },
    async remove(c, id) {
      await request<void>(`/${c}/${encodeURIComponent(id)}`, { method: 'DELETE' })
      invalidate(c)
      emitChange(c)
    },
  }
}

export const db: DataSource =
  config.dataSource === 'api' ? createHttpDataSource(config.apiBaseUrl) : createLocalDataSource()

/** รีเซ็ตข้อมูลทดลอง (เฉพาะโหมด mock) — ลบรถ การจอง รายการใช้รถ ใบสั่ง ผู้ใช้ และไฟล์แนบ แล้วสร้างชุดเริ่มต้นใหม่ */
export function resetMockData(): void {
  localStorage.removeItem(STORAGE_KEY)
  localStorage.removeItem(MIGRATION_KEY)
  localStorage.removeItem('fleetgo.outbox')
  location.reload()
}

/** ขนาดข้อมูลทดสอบที่บันทึกในเครื่อง (ไบต์, UTF-16) — localStorage ส่วนใหญ่จำกัดราว 5 MB */
export function localDataSize(): number {
  try {
    return (localStorage.getItem(STORAGE_KEY)?.length ?? 0) * 2
  } catch {
    return 0
  }
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
}
