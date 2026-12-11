import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { cn } from '../lib/format'
import { checkMileageJump, type MileageCheck } from '../services/bookingService'

/**
 * ตรวจเลขไมล์ที่กรอกเทียบกับเลขอ้างอิง
 * - สูงกว่าปกติ: ผู้ขับติ๊กยืนยันเองได้ (การยืนยันผูกกับตัวเลขนั้น — แก้ตัวเลขแล้วต้องยืนยันใหม่)
 * - เกินจริง: บันทึกไม่ได้
 * ok = ใช้ตัวเลขนี้บันทึกได้ (ไม่เกิน หรือยืนยันแล้ว) · confirmed = ส่งให้ service ว่าผู้ขับยืนยันแล้ว
 */
export function useMileageCheck(mileage: string, from: number, label: string) {
  const check: MileageCheck = mileage === '' ? { level: 'ok' } : checkMileageJump(Number(mileage), from, label)
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null)
  const confirmed = check.level === 'confirm' && confirmedFor === mileage
  return {
    check,
    ok: check.level === 'ok' || confirmed,
    confirmed,
    setConfirmed: (v: boolean) => setConfirmedFor(v ? mileage : null),
  }
}

export function MileageWarning({ check, confirmed, onConfirm }: { check: MileageCheck; confirmed: boolean; onConfirm: (v: boolean) => void }) {
  if (check.level === 'ok') return null
  if (check.level === 'block') {
    return (
      <p role="alert" className="flex gap-2 rounded-lg bg-red-50 px-3 py-2.5 text-[13px] leading-relaxed text-red-700">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
        {check.message}
      </p>
    )
  }
  return (
    <div role="alert" className={cn('rounded-xl border p-3.5 transition-colors', confirmed ? 'border-line bg-paper/60' : 'border-amber-300 bg-amber-50/70')}>
      <p className="flex gap-2 text-[13px] leading-relaxed text-amber-900">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
        {check.message}
      </p>
      <label className="mt-3 flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-brand" />
        <span>
          <span className="block text-sm font-medium">ตรวจแล้ว เลขไมล์นี้ถูกต้อง</span>
          <span className="block text-[13px] text-muted">แอดมินจะได้รับแจ้งให้ตรวจกับรูปหน้าปัด</span>
        </span>
      </label>
    </div>
  )
}
