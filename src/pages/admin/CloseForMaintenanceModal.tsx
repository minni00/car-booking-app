import { Bell } from 'lucide-react'
import { useState } from 'react'
import { errorMessage, useToast } from '../../components/Toast'
import { Button, ErrorText, Field, Input, Modal, Plate } from '../../components/ui'
import { toDateKey } from '../../lib/date'
import { cn } from '../../lib/format'
import { carName, carService, MAINTENANCE_REASONS } from '../../services/carService'
import type { Car } from '../../types'

const OTHER = 'อื่น ๆ'

/** ค่าที่กรอก: ตัวเลือกที่กด + ข้อความ "อื่น ๆ" + วันที่คาดว่าพร้อม */
export type MaintenanceDraft = { choice: string | null; other: string; until: string }
export const emptyMaintenanceDraft = (choice: string | null = null): MaintenanceDraft => ({ choice, other: '', until: '' })
/** เหตุผลที่จะบันทึก ('' = ยังไม่ได้เลือก) */
export const draftReason = (d: MaintenanceDraft) => (d.choice === OTHER ? d.other.trim() : (d.choice ?? ''))

/** ช่องกรอก "ปิดซ่อมเพื่อทำอะไร" + "คาดว่าพร้อมใช้" — ใช้ทั้งหน้าต่างปิดซ่อม และฟอร์มแก้ไขข้อมูลรถ */
export function MaintenanceReasonFields({ value, onChange }: { value: MaintenanceDraft; onChange: (v: MaintenanceDraft) => void }) {
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-medium">ปิดซ่อมเพื่อทำอะไร</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ปิดซ่อมเพื่อทำอะไร">
          {[...MAINTENANCE_REASONS, OTHER].map((r) => (
            <button key={r} type="button" role="radio" aria-checked={value.choice === r} onClick={() => onChange({ ...value, choice: r })} className={cn('min-h-10 rounded-full border px-3.5 text-[13.5px] transition-colors', value.choice === r ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink active:bg-paper md:hover:border-ink/30')}>
              {r}
            </button>
          ))}
        </div>
        {value.choice === OTHER && <Input autoFocus value={value.other} onChange={(e) => onChange({ ...value, other: e.target.value })} maxLength={80} placeholder="เช่น ติดฟิล์มใหม่, เปลี่ยนกระจก" className="mt-3" />}
      </div>
      <Field label={<>คาดว่าพร้อมใช้ <span className="font-normal text-muted">(ไม่บังคับ)</span></>} className="sm:max-w-[240px]">
        <Input type="date" value={value.until} min={toDateKey()} onChange={(e) => onChange({ ...value, until: e.target.value })} />
      </Field>
    </div>
  )
}

/** แอดมินปิดซ่อม: ต้องบอกว่าปิดเพื่อทำอะไร (+ วันที่คาดว่าพร้อม) → แสดงในหน้าจองรถ และแจ้งผู้จองคิวที่ได้รับผลกระทบ */
export function CloseForMaintenanceModal({ car, preset, onClose }: { car: Car; preset?: string; onClose: () => void }) {
  const toast = useToast()
  const [draft, setDraft] = useState<MaintenanceDraft>(() => emptyMaintenanceDraft(preset ?? null))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reason = draftReason(draft)

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await carService.setStatus(car.id, 'maintenance', { reason, until: draft.until || null })
      toast(`${car.plate} ปิดซ่อมบำรุงแล้ว`)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title="ปิดซ่อมบำรุง"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button onClick={() => void confirm()} loading={busy} disabled={!reason}>ปิดซ่อม</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl bg-paper px-4 py-3 text-sm">
          <Plate plate={car.plate} size="sm" />
          <span className="font-medium">{carName(car)}</span>
        </div>
        <MaintenanceReasonFields value={draft} onChange={setDraft} />
        <p className="flex items-start gap-2 text-[13px] text-muted">
          <Bell className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <span>พนักงานจะเห็นเหตุผลนี้ในหน้าจองรถ และถ้ามีคนจองรถคันนี้ไว้ ระบบจะแจ้งเตือนในแอปพร้อมเหตุผลให้เปลี่ยนรถ</span>
        </p>
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </Modal>
  )
}
