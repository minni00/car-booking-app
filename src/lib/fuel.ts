import type { Booking, Car, FuelLog, FuelPay } from '../types'
/** ยอดเงิน: มีสตางค์แสดง 2 ตำแหน่ง เช่น ฿450.50 · จำนวนเต็มไม่มีทศนิยม เช่น ฿1,200 */
export const fmtMoney = (n: number) => `฿${n.toLocaleString('th-TH', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`

/** วิธีจ่ายค่าน้ำมัน */
export const FUEL_PAY_LABEL: Record<FuelPay, string> = { company_card: 'บัตรบริษัท', reimburse: 'สำรองจ่าย' }

/** รถไฟฟ้า → ใช้คำว่า "ชาร์จไฟ" และหน่วย kWh */
export const isEv = (car?: Pick<Car, 'fuel'> | null) => car?.fuel === 'ไฟฟ้า'
export const fuelWord = (car?: Pick<Car, 'fuel'> | null) => (isEv(car) ? 'ชาร์จไฟ' : 'เติมน้ำมัน')
export const fuelUnit = (car?: Pick<Car, 'fuel'> | null) => (isEv(car) ? 'kWh' : 'ลิตร')

/** รายการเติมน้ำมันทั้งหมดของการจอง (รวมข้อมูลแบบเก่าที่บันทึกครั้งเดียวตอนคืนรถ) */
export function fuelLogs(b: Booking): FuelLog[] {
  if (b.fuelLogs?.length) return b.fuelLogs
  if (b.fuelMethod && b.fuelMethod !== 'none' && b.fuelAmount) {
    return [{ id: `${b.id}-fuel`, at: b.actualEnd ?? b.end, method: b.fuelMethod, amount: b.fuelAmount, slip: b.fuelSlip ?? null }]
  }
  return []
}

export const sumFuel = (logs: FuelLog[], method?: FuelPay) => logs.filter((f) => !method || f.method === method).reduce((s, f) => s + f.amount, 0)
export const fuelTotal = (b: Booking, method?: FuelPay) => sumFuel(fuelLogs(b), method)

/** วิธีจ่ายของทุกรายการ เช่น "บัตรบริษัท" / "บัตรบริษัท + สำรองจ่าย" */
export function fuelMethods(logs: FuelLog[]): string {
  return [...new Set(logs.map((f) => f.method))].map((m) => FUEL_PAY_LABEL[m]).join(' + ')
}

/**
 * สรุปสั้น: "—" (ยังไม่คืนรถ) · "ไม่ได้เติม" · "บัตรบริษัท · ฿1,200" · "2 ครั้ง · บัตรบริษัท + สำรองจ่าย · ฿2,100"
 */
export function fuelSummary(b: Booking): string {
  const logs = fuelLogs(b)
  if (!logs.length) return b.fuelMethod === 'none' ? 'ไม่ได้เติม' : '—'
  return [logs.length > 1 && `${logs.length} ครั้ง`, fuelMethods(logs), fmtMoney(sumFuel(logs))].filter(Boolean).join(' · ')
}
