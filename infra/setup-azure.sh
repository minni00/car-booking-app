#!/usr/bin/env bash
# ============================================================
#  ตั้งค่า Azure ให้ประหยัดที่สุด (รันครั้งเดียวตอนสร้างระบบ)
#  ต้องมี Azure CLI และ `az login` แล้ว · แก้ค่าตัวแปรด้านล่างก่อนรัน
#  ยังไม่ได้รันทดสอบกับ subscription จริง — ให้ทีม backend ตรวจทานก่อนใช้
# ============================================================
set -euo pipefail

RG=fleetgo-rg
LOCATION=southeastasia          # ทุกบริการ region เดียวกัน → ส่งข้อมูลระหว่างกันฟรี
STORAGE=fleetgofiles            # ชื่อ storage account (ตัวเล็ก/ตัวเลข ไม่ซ้ำทั้ง Azure)
COSMOS=fleetgo-db
DB=fleetgo
WEB_ORIGIN=https://fleetgo.example.com   # โดเมนเว็บแอป (ใช้ตั้ง CORS อัปโหลดรูป)
LOG_WORKSPACE=fleetgo-logs
HERE="$(cd "$(dirname "$0")" && pwd)"

az group create -n "$RG" -l "$LOCATION"

# ---------- Blob Storage (รูป) ----------
# Hot + LRS: รูปเล็ก (~24–120KB) ย้ายไป Cool/Cold ไม่คุ้ม — ค่าย้ายต่อไฟล์ ≥ เงินที่ประหยัดได้ และเปิดดูรูปแพงขึ้น
az storage account create -n "$STORAGE" -g "$RG" -l "$LOCATION" --sku Standard_LRS --kind StorageV2 \
  --access-tier Hot --min-tls-version TLS1_2 --allow-blob-public-access true
# อ่านรูปได้ด้วยลิงก์ (ชื่อไฟล์สุ่ม เดาไม่ได้ แสดงรายการไฟล์ไม่ได้) — ลิงก์คงที่ให้มือถือเก็บรูปไว้ใช้ซ้ำ
# ถ้าบริษัทต้องการให้รูปต้องล็อกอินก่อนดู ให้ API ส่งรูปผ่าน SAS อ่านแทน (เสียค่าเรียก API เพิ่ม)
az storage container create --account-name "$STORAGE" -n uploads --public-access blob --auth-mode login
# เก็บรูปไว้ตลอด (ไม่ลบอัตโนมัติ) — ~6GB/ปี ≈ ฿4/เดือนต่อปีที่สะสม
# soft delete สั้น 7 วัน (ไฟล์ที่ลบยังคิดค่าพื้นที่ช่วงนี้) · ไม่เปิด versioning (ชื่อไฟล์ไม่ซ้ำ ไม่ถูกแก้ทับ)
az storage account blob-service-properties update --account-name "$STORAGE" -g "$RG" \
  --enable-delete-retention true --delete-retention-days 7 --enable-versioning false
# แอปอัปโหลดตรงจากเบราว์เซอร์ (SAS) + ส่ง header ให้มือถือเก็บรูปไว้ใช้ซ้ำ
az storage cors add --account-name "$STORAGE" --services b --methods GET PUT OPTIONS --origins "$WEB_ORIGIN" \
  --allowed-headers x-ms-blob-type x-ms-blob-cache-control content-type --exposed-headers etag --max-age 3600

# ---------- Cosmos DB (Free Tier: 1000 RU/s + 25GB ฟรีถาวร · 1 บัญชีต่อ subscription) ----------
az cosmosdb create -n "$COSMOS" -g "$RG" --enable-free-tier true --default-consistency-level Session \
  --locations regionName="$LOCATION" failoverPriority=0 isZoneRedundant=false
# RU ใช้ร่วมทั้งฐานข้อมูล 1000 พอดีโควตาฟรี — ห้ามตั้งเกิน (ทุก 100 RU/s ที่เกิน ≈ ฿200/เดือน)
az cosmosdb sql database create -a "$COSMOS" -g "$RG" -n "$DB" --throughput 1000

container() { # name partitionKey [indexFile] [ttlSeconds]
  local args=(-a "$COSMOS" -g "$RG" -d "$DB" -n "$1" -p "$2")
  [ -n "${3:-}" ] && args+=(--idx @"$HERE/cosmos/$3")
  [ -n "${4:-}" ] && args+=(--ttl "$4")
  az cosmosdb sql container create "${args[@]}"
}
# ทำดัชนีเฉพาะฟิลด์ที่ค้นหา (infra/cosmos/*.json) → ค่าเขียนถูกลง 2–3 เท่า
container bookings /id bookings.json
container notifications /recipient notifications.json 7776000   # ลบอัตโนมัติเมื่อครบ 90 วัน
container tickets /id tickets.json
container devices /userId devices.json
container maintenance /id maintenance.json
container auditLogs /id auditLogs.json   # ประวัติการแก้ไข: เก็บถาวร (เพิ่ม/อ่านอย่างเดียว) เก็บเฉพาะฟิลด์ที่เปลี่ยน
container users /id        # ตารางเล็ก ขนาดคงที่ → ดัชนีค่าเริ่มต้นได้
container cars /id
container branches /id
container settings /id

# ---------- Log (Application Insights ใช้ workspace นี้) ----------
# เพดาน 0.15GB/วัน (~4.5GB/เดือน < โควตาฟรี 5GB) — กันบิลพุ่งเมื่อมีบั๊กเขียน log วนซ้ำ
az monitor log-analytics workspace create -g "$RG" -n "$LOG_WORKSPACE" -l "$LOCATION" --retention-time 30
az monitor log-analytics workspace update -g "$RG" -n "$LOG_WORKSPACE" --quota 0.15

cat <<'NOTE'

เสร็จแล้ว — ที่ต้องทำต่อใน Azure Portal:
  1. Cost Management → Budgets: ตั้งงบรายเดือน ฿300 แจ้งเตือนที่ 50% / 100%
  2. Cosmos DB → Cost management: เปิด "Limit total account throughput" (1000 RU/s)
  3. Function App: ใช้ Windows Consumption หรือ Flex Consumption หน่วยความจำ 512MB
     และเปิด sampling ของ Application Insights
  4. API: เปิด gzip/brotli · แก้ไขข้อมูลด้วย Cosmos Patch (ส่งเฉพาะฟิลด์ที่เปลี่ยน)
NOTE
