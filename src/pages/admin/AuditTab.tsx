import { Download, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button, Input, Loading, Select } from '../../components/ui'
import { addDays, fmtDate, fmtDateTime, fmtTime, toDateKey } from '../../lib/date'
import { downloadCSV } from '../../lib/download'
import { cn } from '../../lib/format'
import { useAuth } from '../../context/AuthContext'
import { useQuery } from '../../lib/useQuery'
import { AUDIT_ACTION_LABEL, AUDIT_ENTITY_LABEL, auditService } from '../../services/auditService'
import { ROLE_LABEL } from '../../services/roles'
import { userService } from '../../services/userService'
import type { AuditAction, AuditEntity, AuditLog } from '../../types'
import { ExportPreviewModal } from './shared'
import { LoadFailed } from '../../components/LoadErrorBar'

type Range = '7' | '30' | '90' | 'all'
const PAGE = 30
const CHANGES_SHOWN = 2

const ACTION_DOT: Record<AuditAction, string> = {
  create: 'bg-emerald-500',
  update: 'bg-brand',
  delete: 'bg-red-500',
  cancel: 'bg-red-500',
  change_car: 'bg-amber-500',
  status: 'bg-amber-500',
  role: 'bg-violet-500',
  revoke: 'bg-red-500',
}

/** ประวัติการแก้ไข — ใครทำอะไร เมื่อไร (อ่านอย่างเดียว) · แอดมินไม่เห็นรายการที่เกี่ยวกับบัญชีผู้ดูแล (เหมือนแท็บรายชื่อ) */
export function AuditTab() {
  const { isSystemAdmin } = useAuth()
  const [range, setRange] = useState<Range>('30')
  const [entity, setEntity] = useState<AuditEntity | 'all'>('all')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [exportOpen, setExportOpen] = useState(false)

  const { data, loading, error: loadError } = useQuery(async () => {
    const [all, users] = await Promise.all([auditService.list(range === 'all' ? undefined : { createdAfter: addDays(new Date(), -Number(range)).toISOString() }), isSystemAdmin ? Promise.resolve([]) : userService.list()])
    // ไม่แสดงการออกจากระบบ (รวมรายการเก่าที่บันทึกไว้แล้ว)
    const logs = all.filter((r) => r.entity !== 'device' && r.action !== 'revoke')
    if (isSystemAdmin) return logs
    // แอดมิน: ซ่อนการแก้ไขบัญชีผู้ดูแล (บัญชีที่เป็นผู้ดูแลอยู่ หรือการตั้ง/ถอดสิทธิ์ผู้ดูแล)
    const sysIds = new Set(users.filter((u) => u.role === 'system_admin').map((u) => u.id))
    const sysLabel = ROLE_LABEL.system_admin
    return logs.filter((r) => r.entity !== 'user' || !(sysIds.has(r.entityId) || r.changes.some((c) => c.field === 'role' && (c.from === sysLabel || c.to === sysLabel))))
  }, [range, isSystemAdmin])

  const searched = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (data ?? []).filter((r) => !needle || `${r.actorName} ${r.label} ${r.note ?? ''}`.toLowerCase().includes(needle))
  }, [data, q])
  const rows = entity === 'all' ? searched : searched.filter((r) => r.entity === entity)

  if (!data) return loadError && !loading ? <LoadFailed message={loadError} /> : <Loading />

  // ชิปเฉพาะประเภทที่มีรายการ (พร้อมจำนวน) — ไม่ต้องไล่ดูประเภทที่ว่าง
  const counts = new Map<AuditEntity, number>()
  for (const r of searched) counts.set(r.entity, (counts.get(r.entity) ?? 0) + 1)
  const chips = (Object.keys(AUDIT_ENTITY_LABEL) as AuditEntity[]).filter((k) => counts.has(k) || k === entity)

  const shown = rows.slice(0, limit)
  const groups: Array<[string, AuditLog[]]> = []
  for (const r of shown) {
    const key = toDateKey(r.createdAt)
    const last = groups[groups.length - 1]
    if (last && last[0] === key) last[1].push(r)
    else groups.push([key, [r]])
  }
  const dayLabel = (key: string, iso: string) => (key === toDateKey() ? 'วันนี้' : key === toDateKey(addDays(new Date(), -1)) ? 'เมื่อวาน' : fmtDate(iso))

  const exportFilename = `fleetgo-audit-${toDateKey()}.csv`
  const exportHeaders = ['วันเวลา', 'ผู้ทำ', 'สิทธิ์', 'การกระทำ', 'ประเภท', 'รายการ', 'การเปลี่ยนแปลง', 'หมายเหตุ']
  const exportRows = rows.map((r) => [fmtDateTime(r.createdAt), r.actorName, r.actorRole ? ROLE_LABEL[r.actorRole] : '', AUDIT_ACTION_LABEL[r.action], AUDIT_ENTITY_LABEL[r.entity], r.label, r.changes.map((c) => `${c.label}: ${c.from} → ${c.to}`).join(' | '), r.note ?? ''])

  return (
    <div>
      {/* ค้นหา + ช่วงเวลา + ส่งออก ในแถวเดียว */}
      <div className="flex items-center gap-2 max-[359px]:flex-wrap">
        <span className="relative min-w-0 flex-1 max-[359px]:basis-full xl:max-w-md xl:flex-none xl:basis-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <Input type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE) }} placeholder="ค้นหา" aria-label="ค้นหาประวัติ" className="pl-9" />
        </span>
        <div className="w-32 shrink-0 max-[359px]:flex-1 md:w-36 xl:mr-auto">
          <Select value={range} onChange={(e) => { setRange(e.target.value as Range); setLimit(PAGE) }} aria-label="ช่วงเวลา">
            <option value="7">7 วัน</option>
            <option value="30">30 วัน</option>
            <option value="90">90 วัน</option>
            <option value="all">ทั้งหมด</option>
          </Select>
        </div>
        <Button variant="secondary" icon={Download} onClick={() => setExportOpen(true)} disabled={!rows.length} aria-label="Export Excel" className="shrink-0 max-md:w-11 max-md:gap-0 max-md:px-0">
          <span className="max-md:sr-only">Export Excel</span>
        </Button>
      </div>

      {/* ประเภท: ชิปขึ้นบรรทัดใหม่เมื่อเต็มความกว้าง ไม่ล้นจอ */}
      {chips.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5 sm:gap-2" role="tablist" aria-label="ประเภท">
          <Chip active={entity === 'all'} onClick={() => { setEntity('all'); setLimit(PAGE) }} label="ทั้งหมด" count={searched.length} />
          {chips.map((k) => (
            <Chip key={k} active={entity === k} onClick={() => { setEntity(k); setLimit(PAGE) }} label={AUDIT_ENTITY_LABEL[k]} count={counts.get(k) ?? 0} />
          ))}
        </div>
      )}

      {!rows.length ? (
        <p className="mt-6 rounded-2xl border border-dashed border-line px-5 py-10 text-center text-sm text-muted">{data.length ? 'ไม่พบรายการที่ค้นหา' : 'ยังไม่มีประวัติการแก้ไขในช่วงนี้'}</p>
      ) : (
        <div className="mt-5 space-y-5">
          {/* คอม: ตาราง อ่านเรียงคอลัมน์ได้เร็ว */}
          <div className="hidden overflow-hidden rounded-2xl border border-line bg-white xl:block">
            <table className="w-full table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[92px]" />
                <col className="w-[150px]" />
                <col className="w-[24%]" />
                <col />
                <col className="w-[190px]" />
              </colgroup>
              <thead className="bg-paper/70 text-xs text-muted">
                <tr>
                  {['เวลา', 'การกระทำ', 'รายการ', 'การเปลี่ยนแปลง', 'ผู้ทำ'].map((h) => <th key={h} className="px-4 py-3 font-medium whitespace-nowrap">{h}</th>)}
                </tr>
              </thead>
              {groups.map(([day, items]) => (
                <tbody key={day} className="divide-y divide-line border-t border-line [&>tr:not(:first-child)]:transition-colors [&>tr:not(:first-child):hover]:bg-paper">
                  <tr>
                    <th colSpan={5} scope="colgroup" className="bg-paper/40 px-4 py-2 text-[12.5px] font-medium text-muted">{dayLabel(day, items[0].createdAt)}</th>
                  </tr>
                  {items.map((r) => <AuditTableRow key={r.id} log={r} />)}
                </tbody>
              ))}
            </table>
          </div>

          {groups.map(([day, items]) => (
            <section key={day} className="xl:hidden">
              <h3 className="mb-2 px-1 text-[12.5px] font-medium text-muted">{dayLabel(day, items[0].createdAt)}</h3>
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
                {items.map((r) => <AuditRow key={r.id} log={r} />)}
              </ul>
            </section>
          ))}
          {rows.length > limit && (
            <Button variant="secondary" block onClick={() => setLimit(limit + PAGE)}>
              แสดงเพิ่ม ({rows.length - limit})
            </Button>
          )}
          <p className="pb-2 text-center text-[12px] text-muted">บันทึกอัตโนมัติ · แก้ไขหรือลบไม่ได้</p>
        </div>
      )}

      <ExportPreviewModal open={exportOpen} onClose={() => setExportOpen(false)} filename={exportFilename} headers={exportHeaders} rows={exportRows} onConfirm={() => downloadCSV(exportFilename, exportHeaders, exportRows)} />
    </div>
  )
}

function Chip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick} className={cn('flex h-8 items-center gap-1 rounded-full border px-2.5 text-[12.5px] whitespace-nowrap transition-colors sm:h-9 sm:gap-1.5 sm:px-3.5 sm:text-[13px]', active ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink active:bg-paper md:hover:border-ink/30')}>
      {label}
      <span className={cn('num text-[11.5px] sm:text-[12px]', active ? 'text-white/75' : 'text-muted')}>{count}</span>
    </button>
  )
}

/** เพิ่ม/ลบ/สั่งออก: ชื่อรายการพอ ไม่ต้องไล่ทุกช่อง */
const changesOf = (r: AuditLog) => (r.action === 'create' || r.action === 'delete' || r.action === 'revoke' ? [] : r.changes)
const verbOf = (r: AuditLog) => AUDIT_ACTION_LABEL[r.action] + (r.action === 'create' || r.action === 'update' || r.action === 'delete' ? AUDIT_ENTITY_LABEL[r.entity] : '')

function ChangeList({ changes, className }: { changes: AuditLog['changes']; className?: string }) {
  return (
    <ul className={cn('space-y-0.5 text-[13px] leading-snug', className)}>
      {changes.map((c) => (
        <li key={c.field} className="break-words">
          <span className="text-muted">{c.label}</span>{' '}
          <span className="text-muted line-through decoration-ink/25">{c.from}</span>
          <span className="mx-1 text-muted">→</span>
          <span className="font-medium">{c.to}</span>
        </li>
      ))}
    </ul>
  )
}

/** แถวตาราง (คอม) */
function AuditTableRow({ log: r }: { log: AuditLog }) {
  const [open, setOpen] = useState(false)
  const all = changesOf(r)
  const shown = open ? all : all.slice(0, 3)
  const more = all.length - 3
  return (
    <tr className="align-top">
      <td className="num px-4 py-3 whitespace-nowrap text-muted">{fmtTime(r.createdAt)}</td>
      <td className="px-4 py-3">
        <span className="flex items-center gap-2">
          <span className={cn('size-2 shrink-0 rounded-full', ACTION_DOT[r.action])} aria-hidden />
          <span className="truncate">{verbOf(r)}</span>
        </span>
      </td>
      <td className="px-4 py-3 font-semibold break-words">{r.label}</td>
      <td className="px-4 py-3">
        {shown.length > 0 ? <ChangeList changes={shown} /> : !r.note && <span className="text-muted">—</span>}
        {more > 0 && (
          <button type="button" onClick={() => setOpen(!open)} className="mt-1 -ml-1 rounded px-1 py-0.5 text-[12.5px] font-medium text-brand hover:underline">
            {open ? 'ย่อ' : `+ อีก ${more} ช่อง`}
          </button>
        )}
        {r.note && <p className={cn('text-[13px] break-words text-ink/80', shown.length > 0 && 'mt-1')}>“{r.note}”</p>}
      </td>
      <td className="px-4 py-3">
        <p className="truncate">{r.actorName}</p>
        {r.actorRole && <p className="truncate text-xs text-muted">{ROLE_LABEL[r.actorRole]}</p>}
      </td>
    </tr>
  )
}

/** 1 รายการ: ทำอะไรกับอะไร (หัวเรื่อง) → ค่าที่เปลี่ยน → ใคร · เวลา */
function AuditRow({ log: r }: { log: AuditLog }) {
  const [open, setOpen] = useState(false)
  const all = changesOf(r)
  const changes = open ? all : all.slice(0, CHANGES_SHOWN)
  const more = all.length - CHANGES_SHOWN
  const verb = verbOf(r)

  return (
    <li className="flex gap-3 px-4 py-3.5 md:px-5">
      <span className={cn('mt-[7px] size-2 shrink-0 rounded-full', ACTION_DOT[r.action])} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[14.5px] leading-snug break-words">
          <span className="text-muted">{verb}</span> <span className="font-semibold">{r.label}</span>
        </p>
        {changes.length > 0 && <ChangeList changes={changes} className="mt-1.5" />}
        {more > 0 && (
          <button type="button" onClick={() => setOpen(!open)} className="mt-1 -ml-1 rounded px-1 py-0.5 text-[12.5px] font-medium text-brand">
            {open ? 'ย่อ' : `+ อีก ${more} ช่อง`}
          </button>
        )}
        {r.note && <p className="mt-1 text-[13px] break-words text-ink/80">“{r.note}”</p>}
        <p className="mt-1.5 truncate text-[12px] text-muted">
          {r.actorName}
          {r.actorRole && ` · ${ROLE_LABEL[r.actorRole]}`} · <span className="num">{fmtTime(r.createdAt)}</span>
        </p>
      </div>
    </li>
  )
}
