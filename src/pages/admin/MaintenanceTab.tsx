import { AlertTriangle, CircleAlert, Pencil, Plus, Wrench } from 'lucide-react'
import { useState } from 'react'
import { AttachmentInput, AttachmentThumb, AttachmentViewer } from '../../components/Attachments'
import { errorMessage, useToast } from '../../components/Toast'
import { Badge, Button, Card, CardHeader, ErrorText, Field, Input, Loading, Modal, Plate, Select, Stat, Textarea } from '../../components/ui'
import { fmtDate, fmtDateTime, toDateKey } from '../../lib/date'
import { downloadCSV } from '../../lib/download'
import { cn, fmtBaht, fmtKm } from '../../lib/format'
import { useQuery } from '../../lib/useQuery'
import { carService } from '../../services/carService'
import { MAINTENANCE_TYPE_LABEL, maintenanceService, serviceIntervalOf, type MaintenanceAlert, type MaintenanceInput } from '../../services/maintenanceService'
import { settingsService } from '../../services/settingsService'
import type { Car, MaintenanceRecord, MaintenanceType } from '../../types'
import { useBranchScope } from './branchScope'
import { CloseForMaintenanceModal } from './CloseForMaintenanceModal'
import { DeleteButton, ExportButton, ExportPreviewModal, MobileActions, MobileCard, ServiceDueBox, Table, Td } from './shared'
import { LoadFailed } from '../../components/LoadErrorBar'

type Editing = { record: MaintenanceRecord | null; preset?: Partial<MaintenanceInput> }

export function MaintenanceTab() {
  const { scopeCars, scopeByCar } = useBranchScope()
  const [editing, setEditing] = useState<Editing | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  // ปิดซ่อมจากการแจ้งเตือนเช็กระยะ → เปิดหน้าต่างถามเหตุผล (เลือก "เช็กระยะ" ไว้ให้)
  const [closing, setClosing] = useState<Car | null>(null)
  const { data, loading, error: loadError } = useQuery(async () => {
    const [records, cars, settings] = await Promise.all([maintenanceService.list(), carService.listAll(), settingsService.get()])
    return { records, cars, settings, alerts: maintenanceService.alerts(cars.filter((c) => !c.removedAt), settings) }
  })

  if (!data) return loadError && !loading ? <LoadFailed message={loadError} /> : <Loading />
  const { settings } = data
  const cars = scopeCars(data.cars)
  const records = scopeByCar(data.records, cars)
  const alerts = scopeByCar(data.alerts, cars)
  const carOf = (id: string) => cars.find((c) => c.id === id)
  const year = new Date().getFullYear()
  const yearCost = records.filter((r) => r.date.startsWith(String(year))).reduce((s, r) => s + r.cost, 0)
  const exportFilename = `fleetgo-maintenance-${toDateKey()}.csv`
  const exportHeaders = ['รหัสรายการ', 'วันที่', 'ทะเบียนรถ', 'ประเภท', 'รายละเอียด', 'อู่ / ผู้ให้บริการ', 'ค่าใช้จ่าย (บาท)', 'เลขไมล์', 'หมดอายุใหม่', 'ไฟล์แนบ', 'สร้างรายการเมื่อ']
  const exportRows = records.map((r) => [
    r.id,
    r.date,
    carOf(r.carId)?.plate ?? '',
    MAINTENANCE_TYPE_LABEL[r.type],
    r.description,
    r.vendor,
    r.cost,
    r.mileage,
    r.nextDueDate ?? '',
    r.attachment?.name ?? '',
    fmtDateTime(r.createdAt),
  ])
  const confirmExport = () => downloadCSV(exportFilename, exportHeaders, exportRows)

  const quickFix = (a: MaintenanceAlert) => {
    const car = carOf(a.carId)
    const type: MaintenanceType = a.kind === 'service' ? 'service' : a.kind
    setEditing({ record: null, preset: { carId: a.carId, type, mileage: car?.mileage ?? 0, description: a.kind === 'service' ? `เช็กระยะ ${(((car?.lastServiceMileage ?? 0) + (car ? serviceIntervalOf(car, settings) : settings.serviceIntervalKm))).toLocaleString('th-TH')} กม.` : MAINTENANCE_TYPE_LABEL[type] } })
  }

  const setMaintenance = (car: Car) => setClosing(car)

  return (
    <div className="space-y-5 md:space-y-6">
      {closing && <CloseForMaintenanceModal car={closing} preset="เช็กระยะ" onClose={() => setClosing(null)} />}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
        <Stat label={`ค่าใช้จ่ายปี ${year + 543}`} value={fmtBaht(yearCost)} />
        <Stat label="รายการซ่อมทั้งหมด" value={records.length} />
        <Stat label="เลยกำหนด" value={alerts.filter((a) => a.level === 'overdue').length} icon={CircleAlert} tone="red" />
        <Stat label="ใกล้ถึงกำหนด" value={alerts.filter((a) => a.level === 'soon').length} icon={AlertTriangle} tone="amber" />
      </div>

      <Card>
        <CardHeader icon={AlertTriangle} title="การแจ้งเตือน" subtitle={`เช็กระยะตามรอบของแต่ละคัน (รอบหลัก ${settings.serviceIntervalKm.toLocaleString('th-TH')} กม.) · พ.ร.บ./ประกัน ล่วงหน้า 30 วัน`} />
        {alerts.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">ไม่มีรายการที่ต้องดำเนินการ</p>
        ) : (
          <ul className="divide-y divide-line md:grid md:grid-cols-2 md:gap-x-8 md:gap-y-6 md:divide-y-0 md:p-5 xl:grid-cols-3">
            {alerts.map((a, i) => {
              const car = carOf(a.carId)
              return (
                <li key={`${a.carId}-${a.kind}-${i}`} className={cn('flex flex-col border-l-[3px] py-3 pr-4 pl-3.5 md:border-l-2 md:py-1 md:pr-0 md:pl-4', a.level === 'overdue' ? 'border-red-500' : 'border-amber-500')}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className={cn('text-[14.5px] leading-snug font-semibold md:text-base', a.level === 'overdue' ? 'text-red-700' : 'text-ink')}>{a.title}</p>
                      <p className="text-[13px] text-muted md:text-sm">{a.detail}</p>
                    </div>
                    {car && <Plate plate={car.plate} size="sm" />}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 md:mt-3">
                    <Button size="sm" variant="secondary" icon={Plus} onClick={() => quickFix(a)}>บันทึกรายการ</Button>
                    {car && a.kind === 'service' && car.status === 'available' && (
                      <Button size="sm" variant="ghost" icon={Wrench} onClick={() => setMaintenance(car)}>ปิดซ่อม</Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      <div>
        <div className="mb-3 flex items-center justify-between gap-3 md:mb-4">
          <h2 className="text-[17px] font-semibold md:text-lg">ประวัติซ่อมบำรุง <span className="num text-sm font-normal text-muted">{records.length}</span></h2>
          <div className="flex shrink-0 gap-2">
            <ExportButton onClick={() => setExportOpen(true)} disabled={!records.length} />
            <Button icon={Plus} onClick={() => setEditing({ record: null })}><span className="md:hidden">บันทึกซ่อม</span><span className="max-md:hidden">บันทึกซ่อมใหม่</span></Button>
          </div>
        </div>
        <Table
          head={['วันที่', 'รถ', 'ประเภท', 'รายละเอียด', 'อู่ / ผู้ให้บริการ', 'เลขไมล์', 'ค่าใช้จ่าย', 'ไฟล์', '']}
          empty={!records.length}
          mobile={records.map((r) => {
            const car = carOf(r.carId)
            return (
              <MobileCard key={r.id}>
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 leading-snug font-semibold">{r.description}</p>
                  <p className="num shrink-0 font-semibold">{fmtBaht(r.cost)}</p>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
                  <Badge>{MAINTENANCE_TYPE_LABEL[r.type]}</Badge>
                  {car && <Plate plate={car.plate} size="sm" />}
                  <span className="num">{fmtDate(r.date)} · {fmtKm(r.mileage)}</span>
                </div>
                {(r.vendor || r.nextDueDate) && (
                  <p className="mt-1 text-[12.5px] text-muted">
                    {r.vendor}
                    {r.vendor && r.nextDueDate && ' · '}
                    {r.nextDueDate && <>หมดอายุใหม่ <span className="num">{fmtDate(r.nextDueDate)}</span></>}
                  </p>
                )}
                <MobileActions>
                  {r.attachment ? (
                    <AttachmentViewer attachment={r.attachment} className="gap-2 text-[13px] font-medium text-brand">
                      <AttachmentThumb attachment={r.attachment} className="size-8" /> ดูไฟล์แนบ
                    </AttachmentViewer>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-1"><Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing({ record: r })}>แก้ไข</Button><DeleteButton itemLabel={`${MAINTENANCE_TYPE_LABEL[r.type]} · ${carOf(r.carId)?.plate ?? ''} · ${r.description}`} title="ลบรายการซ่อมนี้?" detail="ข้อมูลเลขไมล์เช็กระยะหรือวันหมดอายุที่อัปเดตในรถไปแล้วจะไม่ถูกย้อนกลับ ไม่สามารถกู้คืนได้" successMessage="ลบรายการซ่อมแล้ว" onConfirm={() => maintenanceService.remove(r.id)} /></div>
                </MobileActions>
              </MobileCard>
            )
          })}
        >
          {records.map((r) => {
            const car = carOf(r.carId)
            return (
              <tr key={r.id}>
                <Td className="whitespace-nowrap">{fmtDate(r.date)}</Td>
                <Td>{car && <Plate plate={car.plate} size="sm" />}</Td>
                <Td><Badge>{MAINTENANCE_TYPE_LABEL[r.type]}</Badge></Td>
                <Td className="max-w-64">
                  <p>{r.description}</p>
                  {r.nextDueDate && <p className="text-xs text-muted">หมดอายุใหม่ {fmtDate(r.nextDueDate)}</p>}
                </Td>
                <Td className="min-w-[110px] text-muted">{r.vendor || '—'}</Td>
                <Td className="whitespace-nowrap">{fmtKm(r.mileage)}</Td>
                <Td className="font-medium whitespace-nowrap">{fmtBaht(r.cost)}</Td>
                <Td>
                  {r.attachment ? (
                    <AttachmentViewer attachment={r.attachment}>
                      <AttachmentThumb attachment={r.attachment} className="size-9" />
                    </AttachmentViewer>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </Td>
                <Td>
                  <div className="flex items-center gap-1"><Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing({ record: r })}>แก้ไข</Button><DeleteButton itemLabel={`${MAINTENANCE_TYPE_LABEL[r.type]} · ${carOf(r.carId)?.plate ?? ''} · ${r.description}`} title="ลบรายการซ่อมนี้?" detail="ข้อมูลเลขไมล์เช็กระยะหรือวันหมดอายุที่อัปเดตในรถไปแล้วจะไม่ถูกย้อนกลับ ไม่สามารถกู้คืนได้" successMessage="ลบรายการซ่อมแล้ว" onConfirm={() => maintenanceService.remove(r.id)} /></div>
                </Td>
              </tr>
            )
          })}
        </Table>
      </div>

      <ExportPreviewModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        filename={exportFilename}
        headers={exportHeaders}
        rows={exportRows}
        onConfirm={confirmExport}
      />
      {editing && <MaintenanceFormModal key={editing.record?.id ?? 'new'} editing={editing} cars={cars.filter((c) => !c.removedAt || c.id === editing.record?.carId)} intervalKm={settings.serviceIntervalKm} onClose={() => setEditing(null)} />}
    </div>
  )
}

function MaintenanceFormModal({ editing, cars, intervalKm, onClose }: { editing: Editing; cars: Car[]; intervalKm: number; onClose: () => void }) {
  const toast = useToast()
  const r = editing.record
  const [form, setForm] = useState<MaintenanceInput>(() =>
    r
      ? { carId: r.carId, date: r.date, type: r.type, description: r.description, vendor: r.vendor, cost: r.cost, mileage: r.mileage, nextDueDate: r.nextDueDate, attachment: r.attachment ?? null }
      : { carId: cars[0]?.id ?? '', date: toDateKey(), type: 'service', description: '', vendor: '', cost: 0, mileage: cars[0]?.mileage ?? 0, attachment: null, ...editing.preset },
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof MaintenanceInput>(k: K, v: MaintenanceInput[K]) => setForm((f) => ({ ...f, [k]: v }))
  const needsDue = form.type === 'act' || form.type === 'insurance'
  const car = cars.find((c) => c.id === form.carId)
  // เช็กระยะ: เริ่มรอบใหม่เมื่อไมล์ที่กรอก > ไมล์เช็กล่าสุดของรถ (เกณฑ์เดียวกับ maintenanceService)
  // แก้ไขรายการเช็กระยะที่เป็นรอบปัจจุบันของรถ (ไมล์ไม่เปลี่ยน) = แสดงรอบถัดไปตามเดิม
  const currentCycle = form.type === 'service' && !!car && !!r && r.type === 'service' && r.mileage === car.lastServiceMileage && form.mileage === r.mileage
  const resetsCycle = (form.type === 'service' && !!car && form.mileage > car.lastServiceMileage) || currentCycle

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const input = { ...form, nextDueDate: needsDue ? form.nextDueDate : undefined }
      if (r) await maintenanceService.update(r.id, input, r)
      else await maintenanceService.create(input)
      toast(r ? 'บันทึกการแก้ไขแล้ว' : 'บันทึกซ่อมบำรุงแล้ว')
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
      onClose={onClose}
      title={r ? 'แก้ไขรายการซ่อม' : 'บันทึกซ่อมใหม่'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button onClick={() => void save()} loading={busy}>บันทึก</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="รถ">
            <Select
              value={form.carId}
              onChange={(e) => {
                const car = cars.find((c) => c.id === e.target.value)
                setForm((f) => ({ ...f, carId: e.target.value, mileage: r ? f.mileage : (car?.mileage ?? f.mileage) }))
              }}
            >
              {cars.map((c) => <option key={c.id} value={c.id}>{c.plate} · {c.brand} {c.model}</option>)}
            </Select>
          </Field>
          <Field label="ประเภท">
            <Select value={form.type} onChange={(e) => set('type', e.target.value as MaintenanceType)}>
              {(Object.keys(MAINTENANCE_TYPE_LABEL) as MaintenanceType[]).map((t) => <option key={t} value={t}>{MAINTENANCE_TYPE_LABEL[t]}</option>)}
            </Select>
          </Field>
          <Field label="วันที่"><Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} /></Field>
          <Field label="เลขไมล์ (กม.)" hint={car ? `ไมล์ปัจจุบันของรถ ${fmtKm(car.mileage)}${form.type === 'service' ? ` · เช็กล่าสุด ${fmtKm(car.lastServiceMileage)}` : ''}` : undefined}>
            <Input type="number" min={0} value={form.mileage} onChange={(e) => set('mileage', Number(e.target.value))} />
          </Field>
        </div>
        {form.type === 'service' && car && (
          resetsCycle ? (
            <div className="space-y-2">
              <ServiceDueBox mileage={Math.max(car.mileage, form.mileage)} lastServiceMileage={form.mileage} intervalKm={car.serviceIntervalKm || intervalKm} title={currentCycle ? 'เช็กระยะครั้งถัดไป' : 'หลังบันทึก · เช็กระยะครั้งถัดไป'} />
              {form.mileage > car.mileage && <p className="text-xs text-muted">เลขไมล์ที่กรอกมากกว่าไมล์ปัจจุบันของรถ ระบบจะอัปเดตไมล์รถเป็น {fmtKm(form.mileage)} ด้วย</p>}
            </div>
          ) : (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
              เลขไมล์ไม่เกินไมล์เช็กระยะล่าสุดของรถ ({fmtKm(car.lastServiceMileage)}) · บันทึกได้ แต่ระบบจะไม่เริ่มนับรอบเช็กระยะใหม่
            </p>
          )
        )}
        {needsDue && (
          <Field label={form.type === 'act' ? 'วันหมดอายุ พ.ร.บ. ใหม่' : 'วันหมดอายุกรมธรรม์ใหม่'} hint="ระบบจะอัปเดตวันหมดอายุในข้อมูลรถให้อัตโนมัติ">
            <Input type="date" value={form.nextDueDate ?? ''} onChange={(e) => set('nextDueDate', e.target.value)} />
          </Field>
        )}
        <Field label="รายละเอียด"><Textarea value={form.description} onChange={(e) => set('description', e.target.value)} rows={2} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="อู่ / ผู้ให้บริการ"><Input value={form.vendor} onChange={(e) => set('vendor', e.target.value)} /></Field>
          <Field label="ค่าใช้จ่าย (บาท)"><Input type="number" min={0} value={form.cost} onChange={(e) => set('cost', Number(e.target.value))} /></Field>
        </div>
        <AttachmentInput label="แนบรูปใบเสร็จ / กรมธรรม์ PDF" value={form.attachment} onChange={(v) => set('attachment', v)} />
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  )
}
