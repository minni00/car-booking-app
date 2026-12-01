// ---------- Domain types (ตรงกับตารางในฐานข้อมูลจริงภายหลัง) ----------

/** system_admin = ผู้ดูแล (ผู้สร้าง), admin = แอดมิน (จัดการข้อมูล), user = พนักงาน */
export type Role = 'user' | 'admin' | 'system_admin'

export interface User {
  id: string
  email: string
  name: string
  department: string
  phone: string
  role: Role
  entraOid?: string
  createdAt: string
  lastLoginAt?: string
}

export interface Device {
  id: string
  userId: string
  name: string
  platform: string
  lastActiveAt: string
  createdAt: string
}

/** ไฟล์แนบ: ตอนนี้เก็บ Data URL, ภายหลังเปลี่ยนเป็น URL ของ Azure Blob Storage */
export interface Attachment {
  id: string
  name: string
  type: string
  size: number
  url: string
  /** รูปเล็ก (ด้านยาว ~400px) สำหรับหน้ารายการ — ไม่มี = ใช้ `url` แทน */
  thumbUrl?: string
  uploadedAt: string
}

export interface GeoPoint {
  lat: number
  lng: number
  label?: string
}

/** ปลายทาง — พิมพ์ชื่อสถานที่ (ไม่มีพิกัด) หรือรายการเก่าที่ปักหมุดบนแผนที่ (มีพิกัด) */
export type Destination = GeoPoint | { label: string; lat?: undefined; lng?: undefined }

export const hasCoords = (p?: { lat?: number; lng?: number } | null): p is GeoPoint => typeof p?.lat === 'number' && typeof p?.lng === 'number'

/** สาขา/สถานที่ตั้งรถ */
export interface Branch {
  id: string
  /** รหัสสั้น เช่น HQ, BN */
  code: string
  name: string
  address: string
  phone: string
  createdAt: string
}

export type CarStatus = 'available' | 'maintenance'
export type FuelType = 'เบนซิน' | 'ดีเซล' | 'ไฮบริด' | 'ไฟฟ้า'

export interface Insurance {
  company: string
  policyNo: string
  type: string
  phone: string
  expiry: string // YYYY-MM-DD
}

export interface Car {
  id: string
  plate: string
  province: string
  brand: string
  model: string
  color: string
  seats: number
  fuel: FuelType
  mileage: number
  status: CarStatus
  /** ชั้น/เสาจอดล่าสุด */
  parkingSpot: string
  /** จุดรับกุญแจล่าสุด (ส่งต่อจากคนก่อน) */
  keyLocation: string
  image?: Attachment | null
  insurance: Insurance
  actExpiry: string // พ.ร.บ. YYYY-MM-DD
  lastServiceMileage: number
  /** สาขาที่รถสังกัด — null/ไม่มี = ยังไม่ระบุสาขา */
  branchId?: string | null
}

/** overdue = เกินกำหนดคืนรถ (ยังใช้รถอยู่) — ระบบเปลี่ยนให้อัตโนมัติจาก in_progress เมื่อเลยเวลาคืน */
export type BookingStatus = 'upcoming' | 'in_progress' | 'overdue' | 'completed' | 'cancelled' | 'no_show'

/** ตราประทับการแจ้งเตือนที่ส่งแล้ว (กันส่งซ้ำ) — เวลาเป็น ISO */
export interface TripAlerts {
  /** เตือนใกล้ถึงเวลาคืน (ต่อเวลาคืน 1 ค่า — ถ้าขยายเวลาจะเตือนใหม่) */
  dueSoonAt?: string
  dueSoonFor?: string
  /** เตือนเกินกำหนดครั้งแรก / ครั้งล่าสุด / จำนวนครั้ง */
  overdueAt?: string
  lastOverdueAt?: string
  overdueCount?: number
  /** (บนการจองคิวถัดไป) แจ้งว่ารถคันนี้ยังไม่ถูกคืน — จากการจองไหน */
  delayWarnedAt?: string
  delayWarnedFor?: string
  /** เตือนก่อนเวลารับรถ / ถึงเวลารับรถ (ต่อเวลาเริ่ม 1 ค่า — ถ้าแก้เวลาจะเตือนใหม่) */
  pickupSoonFor?: string
  pickupNowFor?: string
  /** เตือนถึงกำหนดคืนรถ (ต่อเวลาคืน 1 ค่า) */
  dueFor?: string
}
export type FuelMethod = 'none' | 'company_card' | 'reimburse'

export interface ExtensionRequest {
  id: string
  requestedEnd: string
  requestedAt: string
  status: 'approved' | 'rejected'
  reason?: string
}

export interface Booking {
  id: string
  carId: string
  bookedById: string
  driverId: string
  purpose: string
  passengers: number
  start: string // ISO
  end: string // ISO
  pickupPin?: GeoPoint | null
  destination?: Destination | null
  status: BookingStatus
  createdAt: string

  // --- ระหว่าง/หลังใช้รถ ---
  actualStart?: string
  actualEnd?: string
  startGps?: GeoPoint | null
  endGps?: GeoPoint | null
  startMileage?: number
  endMileage?: number
  startPhotos?: Attachment[]
  endPhotos?: Attachment[]
  returnParkingSpot?: string
  returnKeyLocation?: string
  fuelMethod?: FuelMethod
  fuelAmount?: number
  fuelSlip?: Attachment | null
  extensions?: ExtensionRequest[]
  /** รูปหน้าปัดเลขไมล์ (บังคับ) */
  startOdometerPhoto?: Attachment | null
  endOdometerPhoto?: Attachment | null
  /** แจ้งปัญหา/รอยบนรถ (ไม่บังคับ) */
  startIssue?: TripIssue | null
  endIssue?: TripIssue | null
  /** แจ้งรถเสีย/มีปัญหาระหว่างใช้รถ */
  roadIssues?: Array<TripIssue & { at: string }>
  /** หมายเหตุตอนเริ่มใช้รถ (ไม่บังคับ) */
  startNote?: string | null
  /** หมายเหตุตอนคืนรถ — บังคับเมื่อคืนเกินกำหนด (เหตุผลที่คืนช้า) */
  endNote?: string | null

  // --- เกินกำหนดคืนรถ ---
  /** เวลาคืนตามกำหนด ณ ตอนที่เริ่มเกิน (ISO) */
  overdueSince?: string | null
  /** นาทีที่คืนเกินกำหนด (บันทึกตอนคืนรถ) */
  overdueMinutes?: number | null
  alerts?: TripAlerts
}

/** ปัญหาหรือรอยที่พบบนรถ พร้อมรูปประกอบ */
export interface TripIssue {
  note: string
  photos: Attachment[]
}

export type TicketStatus = 'pending' | 'notified' | 'paid'

export interface Ticket {
  id: string
  carId: string
  occurredAt: string // ISO
  location: string
  violation: string
  amount: number
  status: TicketStatus
  matchedBookingId?: string | null
  matchedDriverId?: string | null
  attachment?: Attachment | null
  createdAt: string
}

export type MaintenanceType = 'service' | 'repair' | 'tyre' | 'act' | 'insurance' | 'other'

export interface MaintenanceRecord {
  id: string
  carId: string
  date: string // YYYY-MM-DD
  type: MaintenanceType
  description: string
  vendor: string
  cost: number
  mileage: number
  /** สำหรับ พ.ร.บ./ประกัน: วันหมดอายุใหม่ */
  nextDueDate?: string
  attachment?: Attachment | null
  createdAt: string
}

export interface Settings {
  id: 'global'
  /** นาทีกันก่อน-หลังแต่ละคิว (0–240) */
  bufferMinutes: number
  /** นาทีหลังเวลาจองที่ยังไม่เริ่มใช้รถ แล้วจะตัดสิทธิ์ (5–240) */
  noShowMinutes: number
  dayStartHour: number
  dayEndHour: number
  serviceIntervalKm: number
  /** เตือนก่อนถึงเวลาคืนรถกี่นาที (ค่าเริ่มต้น 30) */
  returnReminderMinutes?: number
  /** เตือนซ้ำทุกกี่นาทีเมื่อยังไม่คืนรถ (ค่าเริ่มต้น 30) */
  overdueRepeatMinutes?: number
}

export interface Session {
  userId: string
  deviceId: string
  provider: 'entra' | 'demo'
  signedInAt: string
}
