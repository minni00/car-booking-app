import { useState } from 'react'
import { fmtBaht, fmtKm } from '../../lib/format'
import { downloadCSV } from '../../lib/download'
import { expenseTotal } from '../../lib/expense'
import { fuelTotal } from '../../lib/fuel'
import { overdueMs } from '../../services/overdueRules'
import type { Booking, Ticket, User } from '../../types'
import { ExportButton, ExportPreviewModal, MobileCard, MobileMeta, Table, Td } from './shared'

interface DeptRow {
  dept: string
  people: Set<string>
  trips: number
  km: number
  fuel: number
  toll: number
  parking: number
  other: number
  /** ยอดสำรองจ่ายรวม (น้ำมัน + ทางด่วน/ที่จอด/อื่น ๆ) = ยอดที่ต้องคืนเงินพนักงาน */
  reimburse: number
  late: number
  noShow: number
  cancelled: number
  tickets: number
  ticketAmount: number
}

const distance = (b: Booking) => (b.startMileage != null && b.endMileage != null ? Math.max(0, b.endMileage - b.startMileage) : 0)

/**
 * สรุปตามแผนก (ฝ่ายบัญชี/ผู้บริหาร) — นับจากผู้ขับขี่ของแต่ละการจองในช่วงวันที่ที่เลือก
 * ค่าใช้จ่ายรวมเฉพาะรายการที่คืนรถแล้ว · ใบสั่งนับตามผู้ขับที่ระบบจับคู่
 */
export function DeptReport({ bookings, tickets, users, filename }: { bookings: Booking[]; tickets: Ticket[]; users: User[]; filename: string }) {
  const [exportOpen, setExportOpen] = useState(false)
  const deptOf = (id?: string | null) => users.find((u) => u.id === id)?.department?.trim() || 'ไม่ระบุแผนก'
  const map = new Map<string, DeptRow>()
  const row = (dept: string) => {
    let r = map.get(dept)
    if (!r) map.set(dept, (r = { dept, people: new Set(), trips: 0, km: 0, fuel: 0, toll: 0, parking: 0, other: 0, reimburse: 0, late: 0, noShow: 0, cancelled: 0, tickets: 0, ticketAmount: 0 }))
    return r
  }

  for (const b of bookings) {
    const r = row(deptOf(b.driverId))
    if (b.status === 'no_show') r.noShow++
    else if (b.status === 'cancelled') r.cancelled++
    if (b.status !== 'completed') continue
    r.people.add(b.driverId)
    r.trips++
    r.km += distance(b)
    r.fuel += fuelTotal(b)
    r.toll += expenseTotal(b, { kind: 'toll' })
    r.parking += expenseTotal(b, { kind: 'parking' })
    r.other += expenseTotal(b, { kind: 'other' })
    r.reimburse += fuelTotal(b, 'reimburse') + expenseTotal(b, { method: 'reimburse' })
    if (overdueMs(b) >= 60_000) r.late++
  }
  for (const t of tickets) {
    const r = row(deptOf(t.matchedDriverId))
    r.tickets++
    r.ticketAmount += t.amount
  }

  const rows = [...map.values()].sort((a, b) => b.fuel + b.toll + b.parking + b.other - (a.fuel + a.toll + a.parking + a.other) || b.trips - a.trips)
  const cost = (r: DeptRow) => r.fuel + r.toll + r.parking + r.other
  const total = rows.reduce(
    (t, r) => ({ trips: t.trips + r.trips, km: t.km + r.km, cost: t.cost + cost(r), reimburse: t.reimburse + r.reimburse, tickets: t.tickets + r.ticketAmount }),
    { trips: 0, km: 0, cost: 0, reimburse: 0, tickets: 0 },
  )

  const headers = ['แผนก', 'ผู้ขับ (คน)', 'เที่ยวที่คืนรถแล้ว', 'ระยะทาง (กม.)', 'ค่าน้ำมัน (บาท)', 'ค่าทางด่วน (บาท)', 'ค่าที่จอด (บาท)', 'ค่าใช้จ่ายอื่น (บาท)', 'รวมค่าใช้จ่าย (บาท)', 'สำรองจ่ายรอคืนเงิน (บาท)', 'คืนรถเกินกำหนด (ครั้ง)', 'No-Show (ครั้ง)', 'ยกเลิก (ครั้ง)', 'ใบสั่ง (ใบ)', 'ค่าปรับ (บาท)']
  const data = rows.map((r) => [r.dept, r.people.size, r.trips, r.km, r.fuel, r.toll, r.parking, r.other, cost(r), r.reimburse, r.late, r.noShow, r.cancelled, r.tickets, r.ticketAmount])

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold md:text-lg">
          สรุปตามแผนก <span className="num text-sm font-normal text-muted">{rows.length} แผนก</span>
        </h2>
        <ExportButton onClick={() => setExportOpen(true)} disabled={!rows.length} />
      </div>
      <p className="mb-4 rounded-xl bg-paper px-4 py-3 text-[13px] leading-snug text-muted">
        รวม <b className="num text-ink">{total.trips}</b> เที่ยว · <b className="num text-ink">{fmtKm(total.km)}</b> · ค่าใช้จ่าย <b className="num text-ink">{fmtBaht(total.cost)}</b>
        {total.reimburse > 0 && <> · สำรองจ่ายรอคืนเงิน <b className="num text-amber-800">{fmtBaht(total.reimburse)}</b></>}
        {total.tickets > 0 && <> · ค่าปรับ <b className="num text-ink">{fmtBaht(total.tickets)}</b></>}
      </p>

      <Table
        head={['แผนก', 'เที่ยว / ระยะทาง', 'น้ำมัน', 'ทางด่วน / ที่จอด / อื่น', 'รวม', 'สำรองจ่าย', 'เกินเวลา / No-Show', 'ใบสั่ง']}
        empty={!rows.length}
        mobile={rows.map((r) => (
          <MobileCard key={r.dept}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate font-semibold">{r.dept}</p>
              <p className="num shrink-0 font-semibold">{fmtBaht(cost(r))}</p>
            </div>
            <MobileMeta
              items={[
                ['เที่ยว', `${r.trips} เที่ยว · ${fmtKm(r.km)} · ${r.people.size} คน`],
                ['น้ำมัน', r.fuel ? fmtBaht(r.fuel) : '—'],
                ['ทางด่วน/ที่จอด', r.toll + r.parking + r.other ? fmtBaht(r.toll + r.parking + r.other) : '—'],
                ['สำรองจ่าย', r.reimburse ? fmtBaht(r.reimburse) : '—'],
                ['เกิน/No-Show', r.late || r.noShow ? `${r.late} / ${r.noShow}` : '—'],
                ['ใบสั่ง', r.tickets ? `${r.tickets} ใบ · ${fmtBaht(r.ticketAmount)}` : '—'],
              ]}
            />
          </MobileCard>
        ))}
      >
        {rows.map((r) => (
          <tr key={r.dept}>
            <Td className="font-medium">
              {r.dept}
              <span className="block text-xs font-normal text-muted">{r.people.size} คน</span>
            </Td>
            <Td className="num whitespace-nowrap">
              {r.trips} เที่ยว
              <span className="block text-xs text-muted">{fmtKm(r.km)}</span>
            </Td>
            <Td className="num whitespace-nowrap">{r.fuel ? fmtBaht(r.fuel) : '—'}</Td>
            <Td className="num whitespace-nowrap">
              {r.toll + r.parking + r.other ? fmtBaht(r.toll + r.parking + r.other) : '—'}
              {r.toll + r.parking + r.other > 0 && <span className="block text-xs text-muted">{[r.toll && `ทางด่วน ${fmtBaht(r.toll)}`, r.parking && `จอด ${fmtBaht(r.parking)}`, r.other && `อื่น ${fmtBaht(r.other)}`].filter(Boolean).join(' · ')}</span>}
            </Td>
            <Td className="num font-semibold whitespace-nowrap">{fmtBaht(cost(r))}</Td>
            <Td className="num whitespace-nowrap">{r.reimburse ? <span className="text-amber-800">{fmtBaht(r.reimburse)}</span> : '—'}</Td>
            <Td className="num whitespace-nowrap">{r.late || r.noShow ? `${r.late} / ${r.noShow}` : '—'}</Td>
            <Td className="num whitespace-nowrap">{r.tickets ? <>{r.tickets} ใบ<span className="block text-xs text-muted">{fmtBaht(r.ticketAmount)}</span></> : '—'}</Td>
          </tr>
        ))}
      </Table>
      <ExportPreviewModal open={exportOpen} onClose={() => setExportOpen(false)} filename={filename} headers={headers} rows={data} onConfirm={() => downloadCSV(filename, headers, data)} />
    </div>
  )
}
