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
2. API ต้องมี collection: `users`, `branches`, `devices`, `cars`, `bookings`, `tickets`, `maintenance`, `settings`, `notifications` (โครงสร้างตาม `src/types.ts`)
3. Bearer token มาจาก Entra ID อัตโนมัติ เปลี่ยน scope ได้ที่ `API_SCOPES` ใน `src/services/authService.ts`
4. ไฟล์แนบ: แอปอัปโหลดตรงขึ้น Azure Blob Storage ให้แล้ว — API ต้องมี `POST /files/upload-url` (body `{ name, type, size }`) คืน `{ uploadUrl, url }` โดย `uploadUrl` เป็น SAS สิทธิ์เขียนไฟล์เดียว อายุสั้น · เก็บใน container `uploads` ชื่อไฟล์สุ่ม · รูปย่ออัตโนมัติตามชนิด (เลขไมล์ 90KB · สภาพรถ 110KB · รอย/ความเสียหาย 150KB · ใบเสร็จ/เอกสาร 180KB · รูปรถ 140KB + รูปเล็ก 24KB — ดู `PROFILES` ใน `src/services/fileService.ts`) · PDF เกิน 1 MB ย่ออัตโนมัติให้ ≤ 1 MB โดยยังอ่านชัด (~110–150 dpi สูงสุด 2 MB) · แอปอัปโหลด**ตอนกดบันทึกเท่านั้น** (รูปที่ถ่ายใหม่/ลบ/ไม่ได้บันทึก ไม่ถูกอัปโหลด)
5. ควรย้าย business logic ที่สำคัญ (ตรวจคิวชน, จับคู่ใบสั่ง) ไปทำซ้ำฝั่ง server ด้วย · No-Show และเกินเวลาตรวจที่ `jobs/overdue-sweep.ts` ที่เดียวแล้ว (โหมด api แอปไม่ตรวจเอง)

#### ตัวกรองที่ API ต้องรองรับ (ลดค่าใช้จ่าย — แอปไม่ดึงทั้งตาราง)

`GET /{collection}?field=value` กรองตามค่าเท่ากัน · ค่าคั่นด้วยจุลภาค = ค่าใดค่าหนึ่ง · `endAfter=ISO` = แถวที่ `end` หรือ `actualEnd` ≥ เวลานั้น · `startAfter=ISO` / `startBefore=ISO` = แถวที่ `start` หรือ `actualStart` ≥ / < เวลานั้น

| คำขอที่แอปใช้ | ใช้ที่ |
| --- | --- |
| `/bookings?status=upcoming,in_progress,overdue` (± `&carId=`) | หน้าแรก, เลือกรถ, ตารางว่าง, ตรวจคิวชน, Scheduled Task |
| `/bookings?bookedById=` และ `/bookings?driverId=` | หน้าการจองของฉัน (รวมประวัติ) |
| `/bookings?bookedById=&status=upcoming,in_progress,overdue` (และ `driverId=`) | หน้าแรก (สิ่งที่ต้องทำ), แจ้งเตือนบนเครื่อง |
| `/bookings?status=completed&endAfter=` | ตรวจ No-Show |
| `/bookings?endAfter=` | แท็บรถของแอดมิน (นับรายการวันนี้) |
| `/bookings?startAfter=&startBefore=` | รายงานการใช้รถ + ส่งออก Excel (เฉพาะช่วงวันที่ที่เลือก) |
| `/bookings?carId=&startAfter=&startBefore=` | จับคู่ผู้ขับกับใบสั่ง (รถคันเดียว ย้อนหลัง 31 วัน) |
| `/bookings?id=a,b,c` | หน้าใบสั่ง (เฉพาะรายการที่จับคู่ไว้), ชื่อผู้ใช้รถในกระดิ่ง |
| `/tickets?matchedDriverId=` (± `&status=notified`) | ใบสั่งของฉัน, หน้าแรก |
| `/tickets?status=pending` | หน้าแรก/โปรไฟล์ของแอดมิน (ใบสั่งรอแจ้ง) |
| `/notifications?recipient=&createdAfter=` | กระดิ่งแจ้งเตือน (ย้อนหลัง 30 วัน รีเฟรชทุก 2 นาทีตอนเปิดหน้าจอ) |
| `/auditLogs?createdAfter=` | ประวัติการแก้ไข (ค่าเริ่มต้น 30 วัน — เลือก "ทั้งหมด" จึงโหลดทั้งตาราง) · `POST /auditLogs` เพิ่มอย่างเดียว ห้ามแก้/ลบ |
| `POST /notifications` | แอปและ Scheduled Task เขียนแจ้งเตือน 1 แถวต่อผู้รับ |

แจ้งเตือนใช้ในแอปอย่างเดียว (ไม่ส่งอีเมล) — ตาราง `notifications` ควรตั้ง TTL ลบอัตโนมัติ 90 วัน (Cosmos DB ตั้ง Default TTL ที่ container ได้ฟรี) และสร้าง index ที่ `recipient`, `createdAt`

ให้สร้าง index ที่ `status`, `carId`, `bookedById`, `driverId`, `start`, `actualStart`, `end` · ตาราง tickets: `matchedDriverId`, `status` และเปิด gzip/brotli ที่ API

#### ความปลอดภัยที่ API ต้องบังคับเอง (ตัวกรองในแอปไม่ใช่การป้องกัน)

แอปกรองข้อมูลซ้ำในเครื่องเพื่อความถูกต้องของหน้าจอเท่านั้น — ใครมี token ก็เรียก API ตรงได้ เซิร์ฟเวอร์จึงต้องตรวจเองทุกคำขอ:

1. ตรวจ Entra token ทุกคำขอ (issuer = tenant บริษัท, audience = API) แล้วหาผู้ใช้จาก `oid`/อีเมลใน token — ห้ามเชื่อ `userId` ที่แอปส่งมา
2. สิทธิ์ตามบทบาท: พนักงานแก้ได้เฉพาะการจองที่ตัวเองจองหรือเป็นผู้ขับ · ตาราง users / cars / branches / settings / tickets / maintenance เขียนได้เฉพาะแอดมิน · เปลี่ยนสิทธิ์ผู้ใช้เฉพาะผู้ดูแล
3. `/notifications` อ่านได้เฉพาะแถวที่ `recipient` = อีเมลใน token · `/auditLogs` อ่านได้เฉพาะแอดมิน และให้เซิร์ฟเวอร์ใส่ผู้ทำ/เวลาเอง
4. `/bookings` ที่ไม่ระบุตัวกรอง (ทั้งตาราง) และ `?startAfter=` (รายงาน) ให้เฉพาะแอดมิน
5. `/files/upload-url`: รับเฉพาะ `image/webp`, `image/jpeg`, `application/pdf` ขนาด ≤ 2 MB · SAS เขียนไฟล์เดียว อายุ 5 นาที · ตั้งชื่อไฟล์สุ่มฝั่งเซิร์ฟเวอร์ — กันคนใช้พื้นที่ Blob ของบริษัทเก็บไฟล์อื่น
6. จำกัดจำนวนคำขอต่อผู้ใช้ (เช่น 120 ครั้ง/นาที) — กันบั๊กหรือสคริปต์ยิงถี่จนบิลพุ่ง

#### แนวทางคุมค่าใช้จ่าย Azure

- ฐานข้อมูลใช้แบบราคาคงที่ (Azure SQL S0 / PostgreSQL B1ms) — แบบ serverless จะไม่ได้หยุดพัก เพราะ Scheduled Task ปลุกทุก 5 นาที
- รวม API + mail-server + Scheduled Task ไว้ใน App Service เดียว หรือ Azure Functions (Consumption) — ไม่ต้องแยกหลายเครื่อง
- Blob Storage (ใช้พื้นที่มากที่สุด ~0.5GB/เดือน): **เก็บรูปไว้ตลอด ไม่ลบอัตโนมัติ** ชั้น Hot (รูปเล็ก ย้ายไป Cool/Cold ไม่คุ้มค่าย้ายต่อไฟล์) · soft delete 7 วัน · ปิด versioning · การดึง: หน้ารายการโหลดเฉพาะรูปเล็กเมื่อเลื่อนถึง รูปเต็มโหลดเมื่อกดเปิดเท่านั้น
- **สคริปต์ตั้งค่าสำเร็จรูป:** [`infra/setup-azure.sh`](infra/setup-azure.sh) — Blob (soft delete/CORS), Cosmos Free Tier 1000 RU/s + ดัชนีเฉพาะฟิลด์ที่ค้นหา ([`infra/cosmos/`](infra/cosmos/)) + TTL แจ้งเตือน 90 วัน, เพดาน log 0.15GB/วัน
- Application Insights: ตั้ง sampling และ daily cap กันค่า log เกิน
- **ลดข้อมูลขาออก (egress):**
  - สร้างทุกบริการ (API / ฐานข้อมูล / Blob) ใน region เดียวกัน — ส่งข้อมูลภายใน region ฟรี
  - เปิด gzip/brotli ที่ API (JSON เล็กลง 5–10 เท่า)
  - ลิงก์รูป (`url`) ต้องคงที่ ห้ามสร้าง SAS ใหม่ทุกครั้งที่อ่าน — แอปตั้ง `Cache-Control: max-age=1 ปี` ให้รูปตอนอัปโหลด เครื่องผู้ใช้จึงเปิดซ้ำได้โดยไม่โหลดใหม่
  - Blob CORS: อนุญาต `PUT` จากโดเมนเว็บ และ header `x-ms-blob-type`, `x-ms-blob-cache-control`, `content-type`

## ใช้งานจริง: ลิงก์เว็บ · Android · iOS

โค้ดใน `src/` ชุดเดียวใช้ได้ทุกช่องทาง ทุกช่องทางเชื่อมเซิร์ฟเวอร์และฐานข้อมูลเดียวกัน จองจาก iPhone แล้วแอดมินที่ใช้ Android หรือเว็บก็เห็นทันที

```
 เว็บ / PWA ─┐
 แอป Android ─┼─→ ลิงก์เว็บ (Azure Static Web Apps) ─→ API ─→ ฐานข้อมูล + Blob Storage
 แอป iOS     ─┘
```

`android/` กับ `ios/` เป็นแค่โปรเจกต์ห่อแอป (Capacitor) ค่าตั้งที่ใช้ร่วมกันอยู่ใน `capacitor.config.ts`

### ขั้นที่ 1 · Deploy เว็บบน Azure (ได้ลิงก์เว็บ)

1. สร้าง Azure Static Web Apps แล้ว deploy โฟลเดอร์ `dist` (`npm run build`) — `public/staticwebapp.config.json` ตั้ง SPA fallback (deep link เช่น `/admin`, `/trip/xxx`), cache และชนิดไฟล์ `.apk` ไว้แล้ว
2. จะได้ลิงก์ เช่น `https://<ชื่อ>.azurestaticapps.net` หรือผูกโดเมนบริษัทก็ได้
3. ทำ API + ฐานข้อมูลตามหัวข้อ "สลับไปใช้ REST API + Azure" แล้วตั้ง `VITE_DATA_SOURCE=api` — ถ้ายังเป็น `mock` ข้อมูลจะอยู่ในแต่ละเครื่อง ไม่ซิงก์กัน

### ขั้นที่ 2 · ตั้งค่าลิงก์เว็บและล็อกอิน Microsoft

1. สร้างไฟล์ `.env.production` แล้วใส่ `VITE_WEB_URL=https://<ลิงก์เว็บ>` และค่าอื่นจาก `.env.example`
2. Entra admin center → App registrations → Authentication → แพลตฟอร์ม **Single-page application** เพิ่ม Redirect URI = ลิงก์เว็บ (และ `http://localhost:5173` ไว้พัฒนา)
3. แอป Android / iOS ใช้ลิงก์เว็บเดียวกัน **ไม่ต้องเพิ่ม Redirect URI แยก**

| ช่องทาง | วิธีล็อกอิน Microsoft |
| --- | --- |
| เว็บ / PWA | หน้าต่าง popup |
| แอป Android / iOS | เปิดหน้า Microsoft ในแอปแล้วกลับมา (redirect) — โดเมนที่อนุญาตอยู่ใน `allowNavigation` ของ `capacitor.config.ts` ถ้าบริษัทใช้ ADFS หรือระบบยืนยันตัวตนอื่นร่วมด้วย ให้เพิ่มโดเมนนั้น |

ล็อกอินค้างไว้ได้แม้ปิดแอป (MSAL เก็บใน localStorage) · แอปโหมดทดสอบ (ไม่มีลิงก์เว็บ) ให้ใช้ปุ่มทดลองในหน้า Login แทน

### ขั้นที่ 3 · แอป Android

```bash
npm run android:sync   # build เว็บ + คัดลอกเข้าแอป
npm run android:open   # เปิด Android Studio
```

- build ไฟล์ทดสอบจาก command line: `cd android && ./gradlew assembleDebug` → `android/app/build/outputs/apk/debug/app-debug.apk` แล้วคัดลอกไปที่ `public/downloads/FleetGo.apk` (ปุ่มดาวน์โหลดในหน้าโปรไฟล์)
- เครื่องที่ชื่อผู้ใช้ Windows มีภาษาไทย: ตั้ง `GRADLE_USER_HOME=C:\gradle-home` และ `JAVA_HOME` เป็น JDK ของ Android Studio (`C:\Program Files\Android\Android Studio\jbr`) ก่อนรัน — Java 21 ที่ปลั๊กอินต้องใช้ Gradle ดาวน์โหลดเองอัตโนมัติ (`android/settings.gradle`)
- ใช้ในบริษัท: แจก .apk จากเว็บ (ผู้ใช้ต้องอนุญาต "ติดตั้งจากแหล่งที่ไม่รู้จัก") หรือ Managed Google Play / Intune
- Play Store: build แบบ Signed Bundle (.aab) ใน Android Studio · ค่าสมัคร $25 ครั้งเดียว · **เก็บไฟล์ keystore ให้ดี** หายแล้วอัปเดตแอปเดิมไม่ได้

### ขั้นที่ 4 · แอป iOS

**ต้องมี:** Apple Developer Program ($99/ปี — สมัครแบบองค์กรใช้เลข D-U-N-S ของบริษัท ใช้เวลาตรวจสอบ 1–2 สัปดาห์) และเครื่อง Mac ที่มี Xcode (หรือบริการ build บน cloud เช่น Codemagic, Xcode Cloud, GitHub Actions macOS)

```bash
npm ci
npm run ios:open       # build เว็บ + คัดลอกเข้าแอป + เปิด Xcode
```

1. Xcode → Signing & Capabilities → เลือก Team ของบริษัท
2. ใส่ไอคอน 1024×1024 ที่ `App/Assets.xcassets/AppIcon` (ตอนนี้ยังเป็นไอคอนเริ่มต้นของ Capacitor)
3. Product → Archive → Distribute App → App Store Connect
4. ที่ App Store Connect กรอกชื่อ รูปหน้าจอ ลิงก์นโยบายความเป็นส่วนตัว (หน้า PDPA `/privacy`) และ Privacy Labels
5. ทดสอบผ่าน **TestFlight** ก่อน แล้วขอแจกแบบ **Unlisted App** (ค้นหาใน App Store ไม่เจอ ต้องมีลิงก์) หรือ Custom App ผ่าน Apple Business Manager

ข้อควรรู้ก่อนส่งตรวจ: ต้องตั้งลิงก์เว็บจริงก่อน build · เตรียมบัญชีทดสอบให้ผู้ตรวจของ Apple ล็อกอินได้ · แอปที่ห่อเว็บมีโอกาสถูกปฏิเสธตามกฎข้อ 4.2 การแจกแบบ Unlisted / Custom App ผ่านง่ายกว่า

สิทธิ์ที่ขอ (GPS / กล้อง / รูปภาพ) และข้อความอธิบายอยู่ใน `ios/App/App/Info.plist` · Android อยู่ใน `android/app/src/main/AndroidManifest.xml`

### iPhone ที่ยังไม่มีแอป: เพิ่มลงหน้าจอโฮม (PWA)

เปิดลิงก์เว็บใน Safari → แชร์ → เพิ่มไปยังหน้าจอโฮม — ได้ไอคอนแบบแอป ใช้กล้องและ GPS ได้ ไม่ต้องสมัคร Apple Developer (แจ้งเตือนเด้งได้จำกัดกว่าแอปจริง) · บน iPhone หน้าโปรไฟล์จะแสดงวิธีนี้แทนปุ่มดาวน์โหลด .apk

### หลังเปิดใช้งาน: อะไรต้อง build ใหม่

| แก้อะไร | ต้องทำ |
| --- | --- |
| หน้าจอ / logic ใน `src/` | deploy เว็บอย่างเดียว — ทุกช่องทางได้เวอร์ชันใหม่ทันที |
| ลิงก์เว็บ, ไอคอน, ชื่อแอป, สิทธิ์, ปลั๊กอิน Capacitor | build แอป Android / iOS ใหม่ (iOS ต้องส่ง Apple ตรวจอีกครั้ง) |

### ก่อนส่งขึ้น Store ครั้งแรก

รหัสแอป (`appId` ใน `capacitor.config.ts`, `applicationId` ใน `android/app/build.gradle`, Bundle Identifier ใน Xcode) ตอนนี้เป็นค่าตัวอย่าง `com.company.fleetgo` — ควรเปลี่ยนเป็นชื่อตามโดเมนบริษัทก่อน ส่งขึ้น Store แล้วเปลี่ยนไม่ได้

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
| ก่อนถึงเวลาคืน X นาที (ตั้งค่าได้ ค่าเริ่มต้น 30) | แจ้งเตือน 1 ครั้งต่อเวลาคืน (ขยายเวลาแล้วเตือนใหม่) | ผู้ขับ (ไม่มีผู้ขับ = ผู้จอง) |
| เลยเวลาคืน | เปลี่ยนสถานะเป็น `overdue` + บันทึก `overdueSince` ทันที (ยังไม่แจ้ง) | — |
| เกินกำหนดครบ Z นาที (ตั้งค่าได้ ค่าเริ่มต้น 15) | แจ้ง **1 ครั้ง** ไม่เตือนซ้ำ (ติดตามต่อที่หน้าแอดมิน) | ผู้ขับ (ไม่มีผู้ขับ = ผู้จอง) + แอดมิน |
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
และฟิลด์ใหม่ในตาราง bookings: `status` ค่า `overdue`, `overdueSince`, `overdueMinutes`, `alerts` (JSON) · ตาราง settings: `returnReminderMinutes`, `overdueNotifyMinutes`

## ส่งอีเมลจริง (Microsoft 365)

> ตอนนี้**ปิดอีเมลไว้** แจ้งผ่านแอปอย่างเดียว (กระดิ่งแจ้งเตือน + แจ้งเตือนเด้งบนเครื่อง) — เปิดภายหลังด้วย `VITE_EMAIL_ENABLED=true` (แอป) และ `MAIL_ENABLED=true` (งานตรวจเกินเวลา)

แอปส่งอีเมลถึงอีเมลที่กรอกในรายชื่อพนักงาน ผ่านเซิร์ฟเวอร์ส่งเมลตัวเล็ก [jobs/mail-server.ts](jobs/mail-server.ts) (Microsoft Graph · `Mail.Send`) — รหัสลับอยู่ฝั่งเซิร์ฟเวอร์เท่านั้น

1. ให้ IT สร้าง App registration ใน Entra พร้อมสิทธิ์ Application `Mail.Send` (Grant admin consent) และ Client secret
2. คัดลอก `.env.server.example` → `.env.server` แล้วกรอก Tenant, Client ID, Secret, กล่องเมลผู้ส่ง, โดเมนผู้รับที่อนุญาต และเว็บที่อนุญาต
3. รัน `npm run job:build && npm run mail:server` (ทดสอบโดยไม่ส่งจริง: `MAIL_DRY_RUN=true`)
4. ตั้ง `VITE_MAIL_API_URL` ใน `.env` เป็นลิงก์เซิร์ฟเวอร์ (เช่น `http://localhost:8787`) แล้ว build/รันแอปใหม่
5. งานตรวจเกินเวลา (`jobs/overdue-sweep.ts`) ใช้เซิร์ฟเวอร์เดียวกันได้ด้วย `MAIL_API_URL`

ส่งได้เฉพาะผู้รับในโดเมนที่อนุญาต · ไม่ตั้ง `VITE_MAIL_API_URL` = เก็บในกล่องอีเมลทดสอบในเครื่องเหมือนเดิม
