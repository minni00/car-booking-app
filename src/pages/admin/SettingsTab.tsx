import { AlarmClock, Save, Timer, TimerOff } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { TestDataReset } from '../../components/AppDownload'
import { BookingRules } from '../../components/BookingRules'
import { config } from '../../config'
import { errorMessage, useToast } from '../../components/Toast'
import { Button, Card, CardHeader, Input, Loading, Segmented } from '../../components/ui'
import { pad, toDateKey } from '../../lib/date'
import { cn } from '../../lib/format'
import { downloadCSV } from '../../lib/download'
import { useQuery } from '../../lib/useQuery'
import { SETTING_LIMITS, settingsService } from '../../services/settingsService'
import { alertMinutes } from '../../services/overdueRules'
import type { Settings } from '../../types'
import { ExportButton, ExportPreviewModal } from './shared'

/** เวลาที่บวก/ลบนาทีจาก 12:00 (ใช้แสดงตัวอย่าง) */
const after12 = (min: number) => {
  const t = (((12 * 60 + min) % 1440) + 1440) % 1440
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`
}

export function SettingsTab() {
  const toast = useToast()
  const { data, loading } = useQuery(() => settingsService.get())
  const [buffer, setBuffer] = useState<Settings['bufferMinutes']>(0)
  const [noShow, setNoShow] = useState<Settings['noShowMinutes']>(30)
  const [pickup, setPickup] = useState(30)
  const [ret, setRet] = useState(30)
  const [overdue, setOverdue] = useState(15)
  const [busy, setBusy] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)

  useEffect(() => {
    if (!data) return
    setBuffer(data.bufferMinutes)
    setNoShow(data.noShowMinutes)
    const m = alertMinutes(data)
    setPickup(m.pickup)
    setRet(m.return)
    setOverdue(m.overdue)
  }, [data])

  if (loading || !data) return <Loading />
  const bufferValid = inRange(buffer, SETTING_LIMITS.buffer)
  const noShowValid = inRange(noShow, SETTING_LIMITS.noShow)
  const saved = alertMinutes(data)
  const pickupValid = inRange(pickup, SETTING_LIMITS.pickupReminder)
  const retValid = inRange(ret, SETTING_LIMITS.returnReminder)
  const overdueValid = inRange(overdue, SETTING_LIMITS.overdueNotify)
  const dirty = buffer !== data.bufferMinutes || noShow !== data.noShowMinutes || pickup !== saved.pickup || ret !== saved.return || overdue !== saved.overdue
  const allValid = bufferValid && noShowValid && pickupValid && retValid && overdueValid
  const exportFilename = `fleetgo-settings-${toDateKey()}.csv`
  const exportHeaders = ['รหัสการตั้งค่า', 'Buffer Time (นาที)', 'ตัดสิทธิ์ No-Show (นาที)', 'เวลาเริ่มวัน', 'เวลาสิ้นสุดวัน', 'รอบเช็กระยะ (กม.)', 'เตือนก่อนรับรถ (นาที)', 'เตือนก่อนคืนรถ (นาที)', 'แจ้งเมื่อใช้รถเกินเวลา (นาที)']
  const exportRows = [[data.id, data.bufferMinutes, data.noShowMinutes, data.dayStartHour, data.dayEndHour, data.serviceIntervalKm, saved.pickup, saved.return, saved.overdue]]
  const confirmExport = () => downloadCSV(exportFilename, exportHeaders, exportRows)

  const save = async () => {
    setBusy(true)
    try {
      await settingsService.update({ bufferMinutes: buffer, noShowMinutes: noShow, pickupReminderMinutes: pickup, returnReminderMinutes: ret, overdueNotifyMinutes: overdue })
      toast('บันทึกการตั้งค่าแล้ว มีผลทันที')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
      <div className="space-y-5">
        <Card>
          <CardHeader icon={Timer} title="Buffer Time" subtitle="เวลากันก่อน-หลังแต่ละคิว สำหรับส่งมอบรถ/ทำความสะอาด" />
          <div className="p-5">
            <MinutesField value={buffer} onChange={setBuffer} presets={[0, 15, 30, 45]} zeroLabel="ไม่เว้น" limits={SETTING_LIMITS.buffer} />
            {bufferValid && (
              <p className="mt-3 text-sm text-muted">
                ตัวอย่าง: มีคิว 09:00–12:00 → คิวถัดไปเริ่มได้ตั้งแต่ <span className="num font-medium text-ink">{after12(buffer)}</span> น.
              </p>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader icon={TimerOff} title="ตัดสิทธิ์ No-Show" subtitle="หากไม่เริ่มใช้รถภายในเวลาที่กำหนดหลังเวลาจอง ระบบจะปล่อยคิวอัตโนมัติ" />
          <div className="p-5">
            <MinutesField value={noShow} onChange={setNoShow} presets={[15, 30, 60]} limits={SETTING_LIMITS.noShow} />
            {noShowValid && (
              <p className="mt-3 text-sm text-muted">
                ตัวอย่าง: จองไว้ 12:00 ถ้ายังไม่เริ่มใช้รถภายใน <span className="num font-medium text-ink">{after12(noShow)}</span> น. ระบบจะตัดสิทธิ์
              </p>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader icon={AlarmClock} title="แจ้งเตือนตามเวลา" subtitle="ระบบตรวจอัตโนมัติ แจ้งครั้งเดียวต่อเหตุการณ์ ไม่เตือนซ้ำ" />
          <div className="divide-y divide-line">
            <AlertField title="ก่อนเวลารับรถ" who="ผู้ขับ" value={pickup} onChange={setPickup} presets={[15, 30, 60]} limits={SETTING_LIMITS.pickupReminder} example={pickupValid && <>รับรถ 12:00 → เตือนเวลา <b className="num font-medium text-ink">{after12(-pickup)}</b> น.</>} />
            <AlertField title="ก่อนเวลาคืนรถ" who="ผู้ขับ" value={ret} onChange={setRet} presets={[15, 30, 60]} limits={SETTING_LIMITS.returnReminder} example={retValid && <>คืนรถ 12:00 → เตือนเวลา <b className="num font-medium text-ink">{after12(-ret)}</b> น.</>} />
            <AlertField title="ใช้รถเกินเวลา" who="ผู้ขับ และแอดมิน" value={overdue} onChange={setOverdue} presets={[5, 15, 30]} limits={SETTING_LIMITS.overdueNotify} example={overdueValid && <>คืนรถ 12:00 ยังไม่คืน → แจ้งเวลา <b className="num font-medium text-ink">{after12(overdue)}</b> น.</>} />
          </div>
        </Card>
        {/* มีการแก้ไข → แถบบันทึกค้างล่างจอ (มือถือ: เหนือเมนูล่าง) กดได้ทันทีไม่ต้องเลื่อนหา */}
        <div className={cn('flex gap-2', dirty && 'sticky web:bottom-4 app:bottom-[calc(4.75rem+env(safe-area-inset-bottom))] max-md:p-2.5 z-30 rounded-xl border border-line bg-white/95 p-3 shadow-[0_8px_24px_rgba(11,31,58,0.10)] backdrop-blur')}>
          <Button icon={Save} onClick={() => void save()} loading={busy} disabled={!dirty || !allValid} className="max-md:flex-1">
            {dirty ? 'บันทึกการตั้งค่า' : 'บันทึกแล้ว'}
          </Button>
          <ExportButton onClick={() => setExportOpen(true)} />
          {dirty && <span className="self-center pl-1 text-[13px] text-amber-700 max-md:hidden">มีการแก้ไขที่ยังไม่บันทึก</span>}
        </div>
      </div>

      <Card className="lg:self-start">
        <CardHeader title="ตัวอย่างกติกาที่พนักงานจะเห็น" subtitle="แสดงในหน้ายืนยันการจอง" />
        <div className="p-5">
          <BookingRules settings={{ ...data, bufferMinutes: bufferValid ? buffer : data.bufferMinutes, noShowMinutes: noShowValid ? noShow : data.noShowMinutes }} />
        </div>
      </Card>

      {/* ข้อมูลทดสอบ — ไว้ท้ายสุด · เชื่อมฐานข้อมูลจริง (VITE_DATA_SOURCE=api) แล้วระบบซ่อนให้อัตโนมัติ */}
      {config.dataSource === 'mock' && (
        <Card className="lg:col-span-2">
          <CardHeader title="ข้อมูลทดสอบ" subtitle="ข้อมูลทั้งหมดเก็บในเครื่องนี้ (localStorage) จนกว่าจะเชื่อมต่อฐานข้อมูลจริง" />
          <TestDataReset className="p-5" />
        </Card>
      )}
      <ExportPreviewModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        filename={exportFilename}
        headers={exportHeaders}
        rows={exportRows}
        onConfirm={confirmExport}
      />
    </div>
  )
}

/** เวลาแจ้งเตือน 1 รายการ: ชื่อ + ผู้รับ + ปุ่มลัด/พิมพ์เอง + ตัวอย่างเวลาจริง */
function AlertField({ title, who, example, ...field }: { title: string; who: string; example: ReactNode; value: number; onChange: (v: number) => void; presets: number[]; limits: { min: number; max: number } }) {
  return (
    <div className="p-5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="shrink-0 text-[12px] text-muted">แจ้ง {who}</p>
      </div>
      <MinutesField {...field} />
      {example && <p className="mt-3 text-sm text-muted">{example}</p>}
    </div>
  )
}

const inRange = (v: number, l: { min: number; max: number }) => Number.isInteger(v) && v >= l.min && v <= l.max

/** ปุ่มค่าที่ใช้บ่อย + ช่องพิมพ์จำนวนนาทีเอง */
function MinutesField({ value, onChange, presets, zeroLabel, limits }: { value: number; onChange: (v: number) => void; presets: number[]; zeroLabel?: string; limits: { min: number; max: number } }) {
  const [text, setText] = useState(String(value))
  // ค่าเปลี่ยนจากปุ่มลัด/โหลดข้อมูล → อัปเดตช่องพิมพ์ (ถ้าไม่ตรงกับที่พิมพ์อยู่)
  useEffect(() => {
    setText((t) => (Number(t) === value && t.trim() !== '' ? t : String(value)))
  }, [value])

  const invalid = !inRange(value, limits)

  return (
    <div>
      <Segmented<number>
        value={value}
        onChange={onChange}
        className="w-full"
        options={presets.map((v) => ({ value: v, label: v === 0 && zeroLabel ? zeroLabel : `${v} นาที` }))}
      />
      <label className="mt-3 flex items-center gap-3">
        <span className="shrink-0 text-sm text-muted">หรือกำหนดเอง</span>
        <span className="relative w-36">
          <Input
            type="number"
            inputMode="numeric"
            min={limits.min}
            max={limits.max}
            step={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              onChange(e.target.value.trim() === '' ? Number.NaN : Number(e.target.value))
            }}
            aria-invalid={invalid}
            className={cn('num pr-14', invalid && 'border-red-400 focus:border-red-500 focus:ring-red-500/10')}
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">นาที</span>
        </span>
      </label>
      {invalid && <p className="mt-1.5 text-[13px] text-red-600">กรุณาใส่จำนวนเต็ม {limits.min}–{limits.max} นาที</p>}
    </div>
  )
}
