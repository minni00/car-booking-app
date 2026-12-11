import { AlarmClock, Gauge, Phone, Save, Timer, TimerOff } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { TestDataReset } from '../../components/AppDownload'
import { BookingRules } from '../../components/BookingRules'
import { config } from '../../config'
import { errorMessage, useToast } from '../../components/Toast'
import { Button, Card, CardHeader, Field, Input, Loading, Segmented } from '../../components/ui'
import { pad, toDateKey } from '../../lib/date'
import { cn } from '../../lib/format'
import { downloadCSV } from '../../lib/download'
import { useQuery } from '../../lib/useQuery'
import { fleetContact, SETTING_LIMITS, settingsService } from '../../services/settingsService'
import { userService } from '../../services/userService'
import { alertMinutes } from '../../services/overdueRules'
import type { Settings } from '../../types'
import { ExportButton, ExportPreviewModal } from './shared'
import { LoadFailed } from '../../components/LoadErrorBar'

/** เวลาที่บวก/ลบนาทีจาก 12:00 (ใช้แสดงตัวอย่าง) */
const after12 = (min: number) => {
  const t = (((12 * 60 + min) % 1440) + 1440) % 1440
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`
}

export function SettingsTab() {
  const toast = useToast()
  const { data, loading, error: loadError } = useQuery(() => settingsService.get())
  const { data: users } = useQuery(() => userService.list())
  const [buffer, setBuffer] = useState<Settings['bufferMinutes']>(0)
  const [noShow, setNoShow] = useState<Settings['noShowMinutes']>(30)
  const [pickup, setPickup] = useState(30)
  const [ret, setRet] = useState(30)
  const [overdue, setOverdue] = useState(15)
  const [serviceKm, setServiceKm] = useState(10000)
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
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
    setServiceKm(data.serviceIntervalKm)
    setContactName(data.fleetContactName ?? '')
    setContactPhone(data.fleetContactPhone ?? '')
  }, [data])

  if (!data) return loadError && !loading ? <LoadFailed message={loadError} /> : <Loading />
  const bufferValid = inRange(buffer, SETTING_LIMITS.buffer)
  const noShowValid = inRange(noShow, SETTING_LIMITS.noShow)
  const saved = alertMinutes(data)
  const pickupValid = inRange(pickup, SETTING_LIMITS.pickupReminder)
  const retValid = inRange(ret, SETTING_LIMITS.returnReminder)
  const overdueValid = inRange(overdue, SETTING_LIMITS.overdueNotify)
  const serviceValid = inRange(serviceKm, SETTING_LIMITS.serviceInterval)
  const contactValid = !contactPhone.trim() || /^[0-9+\-\s]{3,20}$/.test(contactPhone.trim())
  const contactDirty = contactName.trim() !== (data.fleetContactName ?? '') || contactPhone.trim() !== (data.fleetContactPhone ?? '')
  const dirty = buffer !== data.bufferMinutes || noShow !== data.noShowMinutes || pickup !== saved.pickup || ret !== saved.return || overdue !== saved.overdue || serviceKm !== data.serviceIntervalKm || contactDirty
  const allValid = bufferValid && noShowValid && pickupValid && retValid && overdueValid && serviceValid && contactValid
  // เบอร์ที่พนักงานเห็นตอนนี้ (ยังไม่ตั้ง = ใช้เบอร์แอดมินในรายชื่อ)
  const effective = users ? fleetContact({ ...data, fleetContactName: contactName, fleetContactPhone: contactValid ? contactPhone : '' }, users) : null
  const exportFilename = `fleetgo-settings-${toDateKey()}.csv`
  const exportHeaders = ['รหัสการตั้งค่า', 'Buffer Time (นาที)', 'ตัดสิทธิ์ No-Show (นาที)', 'เวลาเริ่มวัน', 'เวลาสิ้นสุดวัน', 'รอบเช็กระยะ (กม.)', 'เตือนก่อนรับรถ (นาที)', 'เตือนก่อนคืนรถ (นาที)', 'แจ้งเมื่อใช้รถเกินเวลา (นาที)', 'ผู้ติดต่อฝ่ายยานพาหนะ', 'เบอร์ติดต่อฝ่ายยานพาหนะ']
  const exportRows = [[data.id, data.bufferMinutes, data.noShowMinutes, data.dayStartHour, data.dayEndHour, data.serviceIntervalKm, saved.pickup, saved.return, saved.overdue, data.fleetContactName ?? '', data.fleetContactPhone ?? '']]
  const confirmExport = () => downloadCSV(exportFilename, exportHeaders, exportRows)

  const save = async () => {
    setBusy(true)
    try {
      await settingsService.update({ bufferMinutes: buffer, noShowMinutes: noShow, pickupReminderMinutes: pickup, returnReminderMinutes: ret, overdueNotifyMinutes: overdue, serviceIntervalKm: serviceKm, fleetContactName: contactName, fleetContactPhone: contactPhone }, data)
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
        <Card>
          <CardHeader icon={Gauge} title="รอบเช็กระยะ" subtitle="รอบหลักของรถทุกคัน · รถที่ตั้งรอบเฉพาะไว้ในข้อมูลรถ ใช้ค่าของคันนั้นแทน" />
          <div className="p-5">
            <KmField value={serviceKm} onChange={setServiceKm} presets={[5000, 10000, 15000, 20000]} limits={SETTING_LIMITS.serviceInterval} />
            {serviceValid && (
              <p className="mt-3 text-sm text-muted">
                ตัวอย่าง: เช็กระยะล่าสุดที่ 40,000 กม. → ครบครั้งถัดไปที่ <span className="num font-medium text-ink">{(40000 + serviceKm).toLocaleString('th-TH')}</span> กม. · เตือนล่วงหน้าเมื่อเหลือไม่ถึง 1,000 กม.
              </p>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader icon={Phone} title="ช่องทางติดต่อฝ่ายยานพาหนะ" subtitle="ปุ่มโทรที่พนักงานเห็นตอนใช้รถ แจ้งรถเสีย/อุบัติเหตุ และในหน้าคู่มือ" />
          <div className="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="ชื่อ / หน่วยงาน" optional>
                <Input value={contactName} onChange={(e) => setContactName(e.target.value)} maxLength={60} placeholder="เช่น ฝ่ายบริหารยานพาหนะ" />
              </Field>
              <Field label="เบอร์โทร" hint={contactValid ? undefined : <span className="text-red-600">ใส่ได้เฉพาะตัวเลข - + และเว้นวรรค</span>}>
                <Input type="tel" inputMode="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} maxLength={20} placeholder="เช่น 02-123-4567" className="num" />
              </Field>
            </div>
            <dl className="divide-y divide-line rounded-xl bg-paper px-4 text-[13px] leading-snug">
              <div className="flex gap-3 py-3">
                <dt className="w-24 shrink-0 text-muted">พนักงานจะเห็น</dt>
                <dd className="min-w-0">
                  {effective ? (
                    <>
                      <span className="font-medium text-ink">{effective.name}</span> · <span className="num">{effective.phone}</span>
                      {effective.source === 'admin' && <span className="mt-0.5 block text-amber-700">ยังไม่ได้ตั้งเบอร์ ระบบใช้เบอร์ของแอดมินในรายชื่อแทน</span>}
                    </>
                  ) : (
                    <span className="text-amber-700">ไม่มีเบอร์ให้โทร (ยังไม่ตั้ง และแอดมินในรายชื่อไม่มีเบอร์)</span>
                  )}
                </dd>
              </div>
              <div className="flex gap-3 py-3">
                <dt className="w-24 shrink-0 text-muted">เบอร์ประกัน</dt>
                <dd className="min-w-0">ดึงจากข้อมูลรถแต่ละคัน แก้ได้ที่แท็บข้อมูลรถ → แก้ไข → ประกันภัย</dd>
              </div>
              <div className="flex gap-3 py-3">
                <dt className="w-24 shrink-0 text-muted">1669</dt>
                <dd className="min-w-0">เบอร์ฉุกเฉินการแพทย์ของประเทศ แสดงเมื่อแจ้งอุบัติเหตุ</dd>
              </div>
            </dl>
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

/** รอบเช็กระยะ: ปุ่มค่าที่ใช้บ่อย + ช่องพิมพ์เอง (กม.) */
function KmField({ value, onChange, presets, limits }: { value: number; onChange: (v: number) => void; presets: number[]; limits: { min: number; max: number } }) {
  const [text, setText] = useState(String(value))
  useEffect(() => {
    setText((t) => (Number(t) === value && t.trim() !== '' ? t : String(value)))
  }, [value])
  const invalid = !inRange(value, limits)
  return (
    <div>
      <Segmented<number> value={value} onChange={onChange} className="w-full" options={presets.map((v) => ({ value: v, label: `${v.toLocaleString('th-TH')}` }))} />
      <label className="mt-3 flex items-center gap-3">
        <span className="shrink-0 text-sm text-muted">หรือกำหนดเอง</span>
        <span className="relative w-40">
          <Input
            type="number"
            inputMode="numeric"
            min={limits.min}
            max={limits.max}
            step={1000}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              onChange(e.target.value.trim() === '' ? Number.NaN : Number(e.target.value))
            }}
            aria-invalid={invalid}
            className={cn('num pr-12', invalid && 'border-red-400 focus:border-red-500 focus:ring-red-500/10')}
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">กม.</span>
        </span>
      </label>
      {invalid && <p className="mt-1.5 text-[13px] text-red-600">กรุณาใส่จำนวนเต็ม {limits.min.toLocaleString('th-TH')}–{limits.max.toLocaleString('th-TH')} กม.</p>}
    </div>
  )
}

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
