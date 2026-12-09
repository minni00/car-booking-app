import { FileSpreadsheet, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { errorMessage, useToast } from '../../components/Toast'
import { Button, ErrorText, Modal } from '../../components/ui'
import { cn, fmtKm } from '../../lib/format'

/**
 * ตารางข้อมูลแอดมิน
 * - คอมพิวเตอร์ (xl ≥1280px): ตารางเต็มความกว้าง ไม่มีเลื่อนแนวนอน
 * - มือถือ / iPad / จอเล็ก (<1280px): แสดง `mobile` เป็นรายการการ์ด (iPad 2 คอลัมน์)
 *   ถ้าไม่ส่ง `mobile` มา จะใช้ตารางเลื่อนแนวนอนแทน
 */
export function Table({ head, children, empty, mobile }: { head: ReactNode[]; children: ReactNode; empty?: boolean; mobile?: ReactNode }) {
  return (
    <>
      {mobile != null && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:hidden">
          {mobile}
          {empty && <p className="rounded-2xl border border-line bg-white px-4 py-10 text-center text-muted md:col-span-2">ไม่มีข้อมูล</p>}
        </div>
      )}
      <div className={cn('overflow-x-auto rounded-2xl border border-line bg-white', mobile != null && 'hidden xl:block')}>
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-paper/70 text-xs text-muted [&_th:last-child]:sticky [&_th:last-child]:right-0 [&_th:last-child]:bg-[#f7f8fa]">
            <tr>
              {head.map((h, i) => (
                <th key={i} className="px-4 py-3 font-medium whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          {/* hover พื้นอ่อนทุกแถว (ใช้ร่วมทุกแท็บ) */}
          <tbody className="divide-y divide-line [&>tr]:transition-colors [&>tr:hover]:bg-paper [&>tr>td:last-child]:sticky [&>tr>td:last-child]:right-0 [&>tr>td:last-child]:bg-white [&>tr:hover>td:last-child]:bg-paper">
            {children}
            {empty && (
              <tr>
                <td colSpan={head.length} className="px-4 py-10 text-center text-muted">
                  ไม่มีข้อมูล
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn('px-4 py-3 align-middle', className)}>{children}</td>
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">{children}</div>
}

export function ExportPreviewModal({ open, onClose, filename, headers, rows, onConfirm }: { open: boolean; onClose: () => void; filename: string; headers: string[]; rows: unknown[][]; onConfirm: () => void }) {
  const previewRows = rows.slice(0, 10)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="ตัวอย่างข้อมูลก่อนส่งออก"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>กลับไปแก้ไข</Button>
          <Button icon={FileSpreadsheet} onClick={() => { onConfirm(); onClose() }}>ยืนยันและดาวน์โหลด</Button>
        </>
      }
    >
      <p className="text-sm text-muted">
        ไฟล์ <span className="font-medium text-ink">{filename}</span> · แสดงตัวอย่าง {previewRows.length} จาก {rows.length} รายการ
      </p>
      <div className="mt-4 max-h-[55dvh] overflow-auto rounded-xl border border-line">
        <table className="min-w-max text-left text-xs">
          <thead className="sticky top-0 bg-paper text-muted">
            <tr>
              {headers.map((header, i) => <th key={i} className="px-3 py-2 font-medium whitespace-nowrap">{header}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {previewRows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {headers.map((_, colIndex) => (
                  <td key={colIndex} className="max-w-64 px-3 py-2 whitespace-pre-wrap break-words">
                    {String(row[colIndex] ?? '') || '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > previewRows.length && <p className="mt-2 text-xs text-muted">ยืนยันแล้วจะดาวน์โหลดข้อมูลทั้งหมด {rows.length} รายการ</p>}
    </Modal>
  )
}

/**
 * คำนวณเช็กระยะให้เห็นทันทีตอนแอดมินกรอก — เกณฑ์เดียวกับการแจ้งเตือน (maintenanceService.alerts)
 * ครบครั้งถัดไป = ไมล์เช็กล่าสุด + รอบเช็กระยะ · เหลือ ≤ 1,000 กม. = ใกล้ถึง · ถึงแล้ว = เลยกำหนด
 */
export function ServiceDueBox({ mileage, lastServiceMileage, intervalKm, title = 'เช็กระยะครั้งถัดไป', className }: { mileage: number; lastServiceMileage: number; intervalKm: number; title?: string; className?: string }) {
  const nextAt = lastServiceMileage + intervalKm
  const left = nextAt - mileage
  const level = left <= 0 ? 'overdue' : left <= 1000 ? 'soon' : 'ok'
  return (
    <div className={cn('rounded-xl px-4 py-3 text-[13px] leading-[1.6]', level === 'overdue' ? 'bg-red-50 text-red-800' : level === 'soon' ? 'bg-amber-50 text-amber-900' : 'bg-paper text-ink', className)}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">{title}</span>
        <span className="num text-[15px] font-semibold">{fmtKm(nextAt)}</span>
      </p>
      <p className="num text-[12.5px] opacity-80">{lastServiceMileage.toLocaleString('th-TH')} + รอบ {intervalKm.toLocaleString('th-TH')} กม.</p>
      <p className={cn('mt-1 font-medium', level === 'ok' && 'text-emerald-700')}>
        {level === 'overdue' ? `เลยกำหนดมา ${fmtKm(-left)}` : level === 'soon' ? `ใกล้ถึงแล้ว · อีก ${fmtKm(left)}` : `อีก ${fmtKm(left)} จากไมล์ปัจจุบัน`}
      </p>
    </div>
  )
}

/** การ์ด 1 แถวสำหรับมือถือ / iPad */
export function MobileCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-2xl border border-line bg-white px-4 py-3.5', className)}>{children}</div>
}

/**
 * คู่ป้ายกำกับ-ค่า ในการ์ดมือถือ — ป้ายเล็กซ้าย ค่าขวา บรรทัดละคู่ (ข้อความยาวขึ้นบรรทัดใหม่ได้)
 * ค่าที่ว่าง ('' / '—' / null) ไม่แสดง เพื่อไม่ให้การ์ดยาวโดยไม่จำเป็น
 */
export function MobileMeta({ items }: { items: Array<[string, ReactNode]> }) {
  const shown = items.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== '—' && v !== '-')
  if (!shown.length) return null
  return (
    <dl className="mt-2.5 space-y-1 text-[13px]">
      {shown.map(([label, value]) => (
        <div key={label} className="flex min-w-0 items-baseline gap-3">
          <dt className="w-[5.5rem] shrink-0 text-muted">{label}</dt>
          <dd className="min-w-0 flex-1 leading-snug font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** แถวปุ่มท้ายการ์ดมือถือ */
export function MobileActions({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5', className)}>{children}</div>
}

/** ปุ่ม Export Excel — มือถือเหลือไอคอน (ประหยัดที่) · จอใหญ่มีข้อความ */
export function ExportButton({ onClick, disabled, className }: { onClick: () => void; disabled?: boolean; className?: string }) {
  return (
    <Button variant="secondary" icon={FileSpreadsheet} onClick={onClick} disabled={disabled} aria-label="Export Excel" title="Export Excel" className={cn('shrink-0 max-md:w-11 max-md:gap-0 max-md:px-0', className)}>
      <span className="max-md:sr-only">Export Excel</span>
    </Button>
  )
}

/**
 * ปุ่มลบ + หน้าต่างยืนยัน (ใช้คู่กับปุ่มแก้ไขทุกแท็บ)
 * ถ้าลบไม่ได้ (เช่น ยังมีคิวจองค้าง) จะแสดงเหตุผลในหน้าต่าง ไม่ปิดเอง
 */
export function DeleteButton({ itemLabel, title = 'ลบรายการนี้?', detail, onConfirm, successMessage = 'ลบแล้ว' }: { itemLabel: ReactNode; title?: string; detail?: ReactNode; onConfirm: () => Promise<void>; successMessage?: string }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    if (busy) return
    setOpen(false)
    setError(null)
  }

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      toast(successMessage)
      setOpen(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setOpen(true)} aria-label="ลบ" className="text-red-600 hover:bg-red-50 max-md:size-9 max-md:gap-0 max-md:px-0">
        <span className="max-md:sr-only">ลบ</span>
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={title}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>ยกเลิก</Button>
            <Button variant="danger" icon={Trash2} onClick={() => void confirm()} loading={busy}>ยืนยันลบ</Button>
          </>
        }
      >
        <p className="font-medium break-words">{itemLabel}</p>
        <p className="mt-1 text-sm text-muted">{detail ?? 'ข้อมูลนี้จะถูกลบถาวร ไม่สามารถกู้คืนได้'}</p>
        {error && <div className="mt-4"><ErrorText>{error}</ErrorText></div>}
      </Modal>
    </>
  )
}
