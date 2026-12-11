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
  /** เลขใบขับขี่ / วันหมดอายุ (YYYY-MM-DD) — ไม่บังคับ ใช้แจ้งเตือนก่อนหมดอายุ */
  licenseNo?: string
  licenseExpiry?: string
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
/** ประเภทเกียร์: auto = อัตโนมัติ (ออโต้) · manual = ธรรมดา */
export type Transmission = 'auto' | 'manual'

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
  /** ประเภทเกียร์ — ไม่มีค่า = ยังไม่ระบุ (รถที่เพิ่มก่อนมีช่องนี้) */
  transmission?: Transmission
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
  /** รอบเช็กระยะเฉพาะคันนี้ (กม.) — ไม่มีค่า = ใช้รอบหลักในหน้าตั้งค่า (Settings.serviceIntervalKm) */
  serviceIntervalKm?: number | null
  /** สาขาที่รถสังกัด — null/ไม่มี = ยังไม่ระบุสาขา */
  branchId?: string | null
  /** ปิดซ่อมเพื่อทำอะไร (แอดมินเลือกตอนปิด) — เปิดจองแล้วล้างเป็น null · รถที่ปิดก่อนมีช่องนี้ = ไม่มีค่า */
  maintenanceReason?: string | null
  /** คาดว่าพร้อมใช้วันไหน YYYY-MM-DD (ไม่บังคับ) */
  maintenanceUntil?: string | null
  /** เวลาที่แอดมินลบรถ — เก็บแถวไว้ให้ประวัติ/รายงานเดิมยังแสดงทะเบียนได้ · ไม่แสดงในรายการรถและจองไม่ได้ */
  removedAt?: string | null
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
/** วิธีจ่ายค่าน้ำมันต่อครั้ง */
export type FuelPay = Exclude<FuelMethod, 'none'>

/** การเติมน้ำมัน/ชาร์จไฟ 1 ครั้ง (บันทึกได้ตลอดระหว่างใช้รถ) */
export interface FuelLog {
  id: string
  at: string // ISO
  method: FuelPay
  /** ยอดเงิน (บาท) */
  amount: number
  /** ลิตร หรือ kWh (รถไฟฟ้า) */
  liters?: number
  /** เลขไมล์ตอนเติม (บังคับ · รายการเก่าอาจไม่มี) */
  mileage?: number
  /** ผู้ขับกดยืนยันเลขไมล์ที่สูงกว่าปกติเอง */
  mileageConfirmed?: boolean
  /** รูปหน้าปัดเลขไมล์ตอนเติม */
  odometerPhoto?: Attachment | null
  /** รูปใบเสร็จ/สลิป */
  slip: Attachment | null
}

/** ค่าใช้จ่ายระหว่างทางอื่นนอกจากน้ำมัน */
export type ExpenseKind = 'toll' | 'parking' | 'other'

export interface ExpenseLog {
  id: string
  at: string // ISO
  kind: ExpenseKind
  method: FuelPay
  amount: number
  /** เช่น ด่านดินแดง, ลานจอดสยามพารากอน */
  note?: string
  /** รูปใบเสร็จ/สลิป — บังคับเมื่อสำรองจ่าย */
  slip: Attachment | null
}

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
  /** ผู้ขับกดยืนยันเลขไมล์ที่สูงกว่าปกติเอง (แอดมินได้รับแจ้งให้ตรวจ) */
  startMileageConfirmed?: boolean
  endMileageConfirmed?: boolean
  startPhotos?: Attachment[]
  endPhotos?: Attachment[]
  returnParkingSpot?: string
  returnKeyLocation?: string
  /** การเติมน้ำมันระหว่างใช้รถ (หลายครั้ง) — รายการเก่าใช้ fuelMethod/fuelAmount/fuelSlip (ครั้งเดียว) */
  fuelLogs?: FuelLog[]
  /** แบบเก่า: บันทึกครั้งเดียวตอนคืนรถ · รายการใหม่ = 'none' เมื่อไม่ได้เติมเลย */
  fuelMethod?: FuelMethod
  fuelAmount?: number
  fuelSlip?: Attachment | null
  /** ค่าทางด่วน / ที่จอดรถ / อื่น ๆ ระหว่างใช้รถ */
  expenses?: ExpenseLog[]
  extensions?: ExtensionRequest[]
  /** รูปหน้าปัดเลขไมล์ (บังคับ) */
  startOdometerPhoto?: Attachment | null
  endOdometerPhoto?: Attachment | null
  /** แจ้งปัญหา/รอยบนรถ (ไม่บังคับ) */
  startIssue?: TripIssue | null
  endIssue?: TripIssue | null
  /** แจ้งรถเสีย/มีปัญหา หรืออุบัติเหตุ ระหว่างใช้รถ */
  roadIssues?: RoadIssue[]
  /** หมายเหตุตอนเริ่มใช้รถ (ไม่บังคับ) */
  startNote?: string | null
  /** หมายเหตุตอนคืนรถ — บังคับเมื่อคืนเกินกำหนด (เหตุผลที่คืนช้า) */
  endNote?: string | null

  // --- เกินกำหนดคืนรถ ---
  /** เวลาคืนตามกำหนด ณ ตอนที่เริ่มเกิน (ISO) */
  overdueSince?: string | null
  /** นาทีที่คืนเกินกำหนด (บันทึกตอนคืนรถ) */
  overdueMinutes?: number | null
  /**
   * เลื่อนเวลาคืน (end) ชดเชยเวลาที่ต้องรอรถ เพราะผู้ใช้คิวก่อนหน้าคืนรถหลังเวลาเริ่มของคิวนี้
   * บันทึกตอนเริ่มใช้รถ · fromEnd = เวลาคืนก่อนเลื่อน · prevBookingId = คิวที่คืนรถช้า
   */
  waitShift?: { minutes: number; fromEnd: string; prevBookingId: string } | null
  alerts?: TripAlerts

  // --- ยกเลิก ---
  /** เหตุผลที่ยกเลิก (รายการเก่าอาจไม่มี) */
  cancelReason?: string | null
  cancelledById?: string | null
  cancelledAt?: string | null
}

/** ข้อมูลเพิ่มเติมเมื่อแจ้งอุบัติเหตุ */
export interface AccidentInfo {
  /** มีผู้บาดเจ็บหรือไม่ */
  injured: boolean
  /** ทะเบียน/ชื่อคู่กรณี (ไม่มีคู่กรณี = ว่าง) */
  otherParty?: string
  /** เลขรับแจ้ง/เลขเคลมจากบริษัทประกัน (ยังไม่มีก็ได้) */
  claimNo?: string
  /** ตำแหน่งที่เกิดเหตุ (ดึง GPS ให้อัตโนมัติถ้าได้) */
  gps?: GeoPoint | null
}

/** การแจ้งระหว่างใช้รถ — รายการเก่าไม่มี kind = รถเสีย/มีปัญหา */
export type RoadIssue = TripIssue & { at: string; kind?: 'problem' | 'accident'; accident?: AccidentInfo }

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
  /** พนักงานบันทึกเอง (ระหว่างใช้รถ / ตอนคืน / หลังคืน) — ไม่มีค่า = แอดมินบันทึก */
  reportedById?: string | null
  /** แอดมินที่เพิ่มใบสั่งในหน้า Admin Console (ใบสั่งเก่าก่อนมีฟิลด์นี้ = ไม่มีค่า ดูได้จากประวัติการแก้ไข) */
  createdById?: string | null
  /** ผู้ขับกดรับทราบใบสั่ง (ใบที่ผู้ขับบันทึกเอง = รับทราบตอนบันทึก) */
  acknowledgedAt?: string | null
  /** ผู้ขับแจ้งว่าไม่ใช่ตนขับ — รอแอดมินตรวจสอบ */
  disputeReason?: string | null
  disputedAt?: string | null
  /** หมายเหตุจากผู้บันทึก */
  note?: string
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
  /** เตือนก่อนถึงเวลารับรถกี่นาที (ค่าเริ่มต้น 30) */
  pickupReminderMinutes?: number
  /** เตือนก่อนถึงเวลาคืนรถกี่นาที (ค่าเริ่มต้น 30) */
  returnReminderMinutes?: number
  /** แจ้งผู้ขับและแอดมินเมื่อใช้รถเกินเวลาครบกี่นาที (ค่าเริ่มต้น 15) */
  overdueNotifyMinutes?: number
  /** เตือนซ้ำทุกกี่นาทีเมื่อยังไม่คืนรถ (ค่าเริ่มต้น 30) */
  overdueRepeatMinutes?: number
  /** ผู้ติดต่อฝ่ายยานพาหนะ (ชื่อ/หน่วยงาน) — แสดงคู่กับเบอร์ด้านล่าง */
  fleetContactName?: string
  /** เบอร์ติดต่อฝ่ายยานพาหนะ: ปุ่มโทรในหน้าระหว่างใช้รถ แจ้งรถเสีย/อุบัติเหตุ และหน้าคู่มือ */
  fleetContactPhone?: string
}

// ---------------- ประวัติการแก้ไข (Audit log) ----------------
export type AuditEntity = 'booking' | 'car' | 'branch' | 'user' | 'settings' | 'ticket' | 'maintenance' | 'device'
export type AuditAction = 'create' | 'update' | 'delete' | 'cancel' | 'change_car' | 'status' | 'role' | 'revoke'

/** ฟิลด์ที่เปลี่ยน — เก็บเป็นข้อความที่อ่านได้แล้ว (เช่น ชื่อสาขา ไม่ใช่ id) */
export interface AuditChange {
  field: string
  label: string
  from: string
  to: string
}

export interface AuditLog {
  id: string
  /** เวลาที่ทำ (ISO) */
  createdAt: string
  actorId: string | null
  /** ชื่อ/สิทธิ์ผู้ทำ ณ ตอนนั้น */
  actorName: string
  actorRole: Role | null
  entity: AuditEntity
  entityId: string
  action: AuditAction
  /** ชื่อรายการ เช่น ทะเบียนรถ / ชื่อสาขา */
  label: string
  changes: AuditChange[]
  /** เช่น เหตุผลที่ยกเลิก */
  note?: string | null
}

export interface Session {
  userId: string
  deviceId: string
  provider: 'entra' | 'demo'
  signedInAt: string
}

// ---------------- แจ้งเตือนในแอป ----------------
export type EmailKind =
  // ผู้จอง
  | 'booking_confirmed'
  | 'booking_updated'
  | 'booking_cancelled'
  | 'car_unavailable'
  | 'car_changed'
  | 'extension_approved'
  | 'trip_reminder'
  | 'trip_alert'
  | 'car_returned'
  /** แอดมินบันทึกใบสั่งจราจร → แจ้งผู้ขับที่ระบบจับคู่ได้ (bookingId = การจองที่จับคู่) */
  | 'ticket_issued'
  // แอดมิน / ผู้ดูแล
  | 'no_show'
  | 'car_problem'
  | 'issue_reported'
  /** ผู้ขับยืนยันเลขไมล์ที่สูงกว่าปกติเอง → แอดมินตรวจกับรูปหน้าปัด */
  | 'mileage_confirmed'
  /** พนักงานบันทึกใบสั่งเอง → แจ้งแอดมิน (bookingId = การจองที่โดนใบสั่ง) */
  | 'ticket_reported'
  | 'ticket_disputed'
  /** ซ่อมบำรุง/พ.ร.บ./ประกัน ใกล้ถึงกำหนด · เลยกำหนดแล้ว — bookingId เก็บคีย์กันส่งซ้ำ (maint:รถ:เรื่อง:อ้างอิง:ช่วง) */
  | 'maintenance_due'
  | 'maintenance_overdue'

/**
 * แจ้งเตือน 1 แถวต่อผู้รับ 1 คน (ตาราง notifications) — กระดิ่งของแต่ละคนดึงเฉพาะแถวของตัวเอง
 * ทั้งแอปและ Scheduled Task ฝั่งเซิร์ฟเวอร์เขียนลงตารางเดียวกัน จึงเห็นได้ทุกเครื่อง
 * แนะนำตั้ง TTL ของตารางให้ลบอัตโนมัติ (เช่น 90 วัน) กันข้อมูลโตไม่สิ้นสุด
 */
export interface EmailMessage {
  id: string
  /** อีเมลผู้รับของแถวนี้ (ตัวพิมพ์เล็ก) — ใช้กรอง GET /notifications?recipient= */
  recipient: string
  kind: EmailKind
  bookingId: string
  to: string[]
  cc: string[]
  subject: string
  text: string
  /** เนื้อหา HTML — มีเฉพาะเมื่อเปิดส่งอีเมล (ปิดไว้ = ไม่เก็บ ประหยัดพื้นที่) */
  html?: string
  /** sent = เซิร์ฟเวอร์รับส่งแล้ว, test = แจ้งในแอปอย่างเดียว, failed = ส่งอีเมลไม่สำเร็จ */
  status: 'sent' | 'test' | 'failed'
  error?: string
  createdAt: string
}
