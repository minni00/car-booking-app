# FleetGo — ระบบจองรถและบันทึกการใช้รถองค์กร

React 19 + TypeScript + Vite + Tailwind CSS v4 · lucide-react · Leaflet (OpenStreetMap) · MSAL (Microsoft Entra ID)

## เริ่มใช้งาน

```bash
npm install
cp .env.example .env   # ถ้ายังไม่มี Entra ID ข้ามได้ ใช้ปุ่มทดลองในหน้า Login
npm run dev
```

- **ทดลองเป็นพนักงาน / แอดมิน**: ปุ่มในหน้า Login
- **ทดสอบ JIT Provisioning**: ปุ่ม "จำลองพนักงานใหม่ล็อกอินครั้งแรก"
- **รีเซ็ตข้อมูลทดลอง**: หน้าโปรไฟล์ > ระบบ

## สถาปัตยกรรม 3 ชั้น

```
UI (src/pages, src/components)
   │  เรียกผ่าน service เท่านั้น
   ▼
Service / Repository (src/services/*Service.ts)   ← business logic: Buffer, No-Show, จับคู่ใบสั่ง, เตือน พ.ร.บ.
   │  เรียกผ่าน `db` เท่านั้น
   ▼
DataSource (src/services/dataSource.ts)           ← จุดสลับจุดเดียว
   ├─ LocalDataSource → MockData (src/data/mockData.ts) + localStorage
   └─ HttpDataSource  → REST API: GET/POST/PATCH/DELETE {VITE_API_BASE_URL}/{collection}
```

### สลับไปใช้ REST API + Azure

1. ตั้ง `VITE_DATA_SOURCE=api` และ `VITE_API_BASE_URL` ใน `.env`
2. API ต้องมี collection: `users`, `branches`, `devices`, `cars`, `bookings`, `tickets`, `maintenance`, `settings` (โครงสร้างตาม `src/types.ts`)
3. Bearer token มาจาก Entra ID อัตโนมัติ เปลี่ยน scope ได้ที่ `API_SCOPES` ใน `src/services/authService.ts`
4. ไฟล์แนบ: แอปอัปโหลดตรงขึ้น Azure Blob Storage ให้แล้ว — API ต้องมี `POST /files/upload-url` (body `{ name, type, size }`) คืน `{ uploadUrl, url }` โดย `uploadUrl` เป็น SAS สิทธิ์เขียนไฟล์เดียว อายุสั้น
5. ควรย้าย business logic ที่สำคัญ (ตรวจคิวชน, จับคู่ใบสั่ง) ไปทำซ้ำฝั่ง server ด้วย · No-Show และเกินเวลาตรวจที่ `jobs/overdue-sweep.ts` ที่เดียวแล้ว (โหมด api แอปไม่ตรวจเอง)

#### ตัวกรองที่ API ต้องรองรับ (ลดค่าใช้จ่าย — แอปไม่ดึงทั้งตาราง)

`GET /{collection}?field=value` กรองตามค่าเท่ากัน · ค่าคั่นด้วยจุลภาค = ค่าใดค่าหนึ่ง · `endAfter=ISO` = แถวที่ `end` หรือ `actualEnd` ≥ เวลานั้น

| คำขอที่แอปใช้ | ใช้ที่ |
| --- | --- |
| `/bookings?status=upcoming,in_progress,overdue` (± `&carId=`) | หน้าแรก, เลือกรถ, ตารางว่าง, ตรวจคิวชน, Scheduled Task |
| `/bookings?bookedById=` และ `/bookings?driverId=` | การจองของฉัน, กระดิ่ง |
| `/bookings?status=completed&endAfter=` | ตรวจ No-Show |
| `/bookings?endAfter=` | แท็บรถของแอดมิน (นับรายการวันนี้) |
| `/bookings` (ทั้งหมด) | เฉพาะรายงานการใช้รถ / ใบสั่งของแอดมิน |

ให้สร้าง index ที่ `status`, `carId`, `bookedById`, `driverId`, `end` และเปิด gzip/brotli ที่ API

#### แนวทางคุมค่าใช้จ่าย Azure

- ฐานข้อมูลใช้แบบราคาคงที่ (Azure SQL S0 / PostgreSQL B1ms) — แบบ serverless จะไม่ได้หยุดพัก เพราะ Scheduled Task ปลุกทุก 5 นาที
- รวม API + mail-server + Scheduled Task ไว้ใน App Service เดียว หรือ Azure Functions (Consumption) — ไม่ต้องแยกหลายเครื่อง
- Blob Storage: ตั้ง Lifecycle ให้ย้ายรูปเก่ากว่า 90 วันไป Cool และลบตามนโยบาย PDPA
- Application Insights: ตั้ง sampling และ daily cap กันค่า log เกิน

### Deploy บน Azure Static Web Apps

`public/staticwebapp.config.json` ตั้งค่า SPA fallback ให้แล้ว (รองรับ deep link เช่น `/admin`)

## โครงสร้างโฟลเดอร์

| โฟลเดอร์ | หน้าที่ |
| --- | --- |
| `src/pages` | หน้าจอพนักงาน: Home, Fleet, Booking, Confirmed, My Bookings, Trip (3 ขั้นตอน), Profile |
| `src/pages/admin` | Admin Console 5 แท็บ (route `/admin` เฉพาะ `role === "admin"`) |
| `src/components` | UI กลาง, AppShell (Top Navbar / Bottom Tab Bar), แผนที่, ตารางว่าง, ไฟล์แนบ |
| `src/services` | Service / Repository layer + DataSource |
| `src/lib` | ฟังก์ชันวันที่, CSV (UTF-8 BOM), .ics, useQuery |

## ตรวจการใช้รถเกินเวลา (Overdue)

**สถานะ:** `upcoming → in_progress → overdue (อัตโนมัติเมื่อเลยเวลาคืน) → completed`
ตรรกะอยู่ที่เดียว: `src/services/overdueRules.ts` (ไม่มี I/O) — ใช้ทั้งในแอปและ Scheduled Task

| เหตุการณ์ | ระบบทำอะไร | ผู้รับแจ้ง |
|---|---|---|
| ก่อนถึงเวลาคืน X นาที (ตั้งค่าได้ ค่าเริ่มต้น 30) | แจ้งเตือน 1 ครั้งต่อเวลาคืน (ขยายเวลาแล้วเตือนใหม่) | ผู้จอง + ผู้ขับ |
| เลยเวลาคืนและยังไม่คืนรถ | เปลี่ยนสถานะเป็น `overdue` + บันทึก `overdueSince` | ผู้จอง + ผู้ขับ + แอดมิน |
| ยังไม่คืน | เตือนซ้ำทุก Y นาที (ค่าเริ่มต้น 30) สูงสุด 8 ครั้ง | ผู้จอง + ผู้ขับ + แอดมิน |
| มีคิวถัดไปของรถคันเดียวกันภายใน 2 ชม. | แจ้ง 1 ครั้ง | ผู้จองคิวถัดไป + แอดมิน |
| คืนรถ | `completed` + `actualEnd` + `overdueMinutes` | — |
| ขยายเวลาสำเร็จระหว่างเกินกำหนด | กลับเป็น `in_progress` (ขยายไม่ได้ถ้าชนคิวที่ยืนยันแล้ว) | อีเมลอนุมัติเดิม |

กันซ้ำด้วยตราประทับใน `booking.alerts` และอัปเดตแบบมีเงื่อนไข (`expectStatus`) — รันซ้ำกี่ครั้งก็ไม่เปลี่ยนสถานะ/ไม่ส่งซ้ำ
เวลาในฐานข้อมูลเป็น ISO (UTC) · ข้อความแจ้งเตือนแสดงเวลา `Asia/Bangkok` เสมอ

### Scheduled Task (ต้องตั้งค่าเมื่อมี API จริง)
แอปตรวจให้ทุกครั้งที่มีคนเปิดแอป/ทุก 1 นาทีระหว่างเปิด แต่ต้องมีงานฝั่งเซิร์ฟเวอร์เพื่อให้ทำงานแม้ทุกคนปิดแอป:

```bash
npm run job:build                         # คอมไพล์ jobs/overdue-sweep.ts → jobs/dist
API_BASE_URL=https://<api>/api API_TOKEN=<token> WEB_URL=https://<web> npm run job:overdue
```
ตั้งให้รันทุก 5 นาที เช่น Azure Functions (Timer trigger `0 */5 * * * *`, แพ็กเกจ Consumption — ฟรี 1 ล้านครั้ง/เดือน) เรียก `runOnce()` จาก `jobs/dist/jobs/overdue-sweep.js`

API ต้องรองรับ: `GET /bookings`, `GET /bookings/{id}`, `PATCH /bookings/{id}` (แนะนำให้ตรวจ `?expectStatus=` ในธุรกรรมเดียว), `GET /users`, `GET /cars`, `GET /settings/global`, `POST /notifications/email`
และฟิลด์ใหม่ในตาราง bookings: `status` ค่า `overdue`, `overdueSince`, `overdueMinutes`, `alerts` (JSON) · ตาราง settings: `returnReminderMinutes`, `overdueRepeatMinutes`

## ส่งอีเมลจริง (Microsoft 365)

> ตอนนี้**ปิดอีเมลไว้** แจ้งผ่านแอปอย่างเดียว (กระดิ่งแจ้งเตือน + แจ้งเตือนเด้งบนเครื่อง) — เปิดภายหลังด้วย `VITE_EMAIL_ENABLED=true` (แอป) และ `MAIL_ENABLED=true` (งานตรวจเกินเวลา)

แอปส่งอีเมลถึงอีเมลที่กรอกในรายชื่อพนักงาน ผ่านเซิร์ฟเวอร์ส่งเมลตัวเล็ก [jobs/mail-server.ts](jobs/mail-server.ts) (Microsoft Graph · `Mail.Send`) — รหัสลับอยู่ฝั่งเซิร์ฟเวอร์เท่านั้น

1. ให้ IT สร้าง App registration ใน Entra พร้อมสิทธิ์ Application `Mail.Send` (Grant admin consent) และ Client secret
2. คัดลอก `.env.server.example` → `.env.server` แล้วกรอก Tenant, Client ID, Secret, กล่องเมลผู้ส่ง, โดเมนผู้รับที่อนุญาต และเว็บที่อนุญาต
3. รัน `npm run job:build && npm run mail:server` (ทดสอบโดยไม่ส่งจริง: `MAIL_DRY_RUN=true`)
4. ตั้ง `VITE_MAIL_API_URL` ใน `.env` เป็นลิงก์เซิร์ฟเวอร์ (เช่น `http://localhost:8787`) แล้ว build/รันแอปใหม่
5. งานตรวจเกินเวลา (`jobs/overdue-sweep.ts`) ใช้เซิร์ฟเวอร์เดียวกันได้ด้วย `MAIL_API_URL`

ส่งได้เฉพาะผู้รับในโดเมนที่อนุญาต · ไม่ตั้ง `VITE_MAIL_API_URL` = เก็บในกล่องอีเมลทดสอบในเครื่องเหมือนเดิม
