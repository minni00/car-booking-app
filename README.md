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
4. ไฟล์แนบ: แก้ `fileService.upload()` ใน `src/services/fileService.ts` ให้อัปโหลดขึ้น Azure Blob Storage ผ่าน SAS URL แล้วเก็บ URL แทน Data URL
5. ควรย้าย business logic ที่สำคัญ (ตรวจคิวชน, No-Show, จับคู่ใบสั่ง) ไปทำซ้ำฝั่ง server ด้วย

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
