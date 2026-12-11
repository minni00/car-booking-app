import { Pencil, Search, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { errorMessage, useToast } from '../../components/Toast'
import { Badge, Button, ErrorText, Field, Input, Loading, Modal, Segmented, Select } from '../../components/ui'
import { useAuth, useCurrentUser } from '../../context/AuthContext'
import { fmtDateTime, toDateKey } from '../../lib/date'
import { downloadCSV } from '../../lib/download'
import { initials } from '../../lib/format'
import { licenseState } from '../../lib/license'
import { fmtDate } from '../../lib/date'
import { useQuery } from '../../lib/useQuery'
import { ROLE_LABEL } from '../../services/roles'
import { userService, type UserInput } from '../../services/userService'
import type { Role, User } from '../../types'
import { DeleteButton, ExportButton, ExportPreviewModal, MobileActions, MobileCard, Table, Td } from './shared'
import { LoadFailed } from '../../components/LoadErrorBar'

export function UsersTab() {
  const me = useCurrentUser()
  // แอดมินจัดการพนักงาน/แอดมินได้ (ตั้งเป็นแอดมินได้) — ผู้ดูแลเท่านั้นที่จัดการหรือตั้ง "ผู้ดูแล"
  const { isSystemAdmin } = useAuth()
  const canEdit = (u: User) => isSystemAdmin || u.role !== 'system_admin'
  const roleOptions = (isSystemAdmin ? ROLE_CHOICES : ROLE_CHOICES.filter((o) => o.value !== 'system_admin'))
  const toast = useToast()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<User | 'new' | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [pendingRole, setPendingRole] = useState<{ user: User; role: Role } | null>(null)
  const [roleBusy, setRoleBusy] = useState(false)
  const { data, loading, error: loadError } = useQuery(() => userService.list())

  if (!data) return loadError && !loading ? <LoadFailed message={loadError} /> : <Loading />

  const term = q.trim().toLowerCase()
  // แอดมินทั่วไปไม่เห็นรายชื่อผู้ดูแล
  const visible = isSystemAdmin ? data : data.filter((u) => u.role !== 'system_admin')
  const users = visible.filter((u) => !term || `${u.name} ${u.email} ${u.department}`.toLowerCase().includes(term))
  const exportFilename = `fleetgo-users-${toDateKey()}.csv`
  const exportHeaders = ['รหัสผู้ใช้', 'ชื่อ-นามสกุล', 'อีเมล', 'แผนก', 'โทรศัพท์', 'สิทธิ์', 'เลขใบขับขี่', 'ใบขับขี่หมดอายุ', 'Entra ID', 'สร้างบัญชี', 'ล็อกอินล่าสุด']
  const exportRows = users.map((u) => [
    u.id,
    u.name,
    u.email,
    u.department,
    u.phone,
    ROLE_LABEL[u.role],
    u.licenseNo ?? '',
    u.licenseExpiry ? fmtDate(u.licenseExpiry) : '',
    u.entraOid ?? '',
    fmtDateTime(u.createdAt),
    u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : '',
  ])
  const confirmExport = () => downloadCSV(exportFilename, exportHeaders, exportRows)

  // เปลี่ยนสิทธิ์ต้องยืนยันก่อน — กันแตะพลาดในตาราง (มือถือ/แท็บเล็ตปุ่มอยู่ติดกัน)
  const setRole = (u: User, role: Role) => {
    if (u.role !== role) setPendingRole({ user: u, role })
  }
  const confirmRole = async () => {
    if (!pendingRole) return
    const { user: u, role } = pendingRole
    setRoleBusy(true)
    try {
      await userService.setRole(u.id, role, me.id)
      toast(`${u.name} → ${ROLE_LABEL[role]}`)
      setPendingRole(null)
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setRoleBusy(false)
    }
  }
  // สิทธิ์ของตัวเอง: แสดงอย่างเดียว (เปลี่ยนเองไม่ได้)
  const roleControl = (u: User) =>
    canEdit(u) && u.id !== me.id ? <Segmented size="sm" value={u.role} onChange={(r) => setRole(u, r)} options={roleOptions} /> : <RoleBadge role={u.role} />

  return (
    <div>
      {/* ค้นหา + ส่งออก + เพิ่ม ในแถวเดียว (มือถือปุ่มเหลือไอคอน) */}
      <div className="mb-3 flex items-center gap-2 md:mb-4">
        <div className="relative min-w-0 flex-1 sm:max-w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่อ อีเมล แผนก" aria-label="ค้นหารายชื่อ" className="pl-9 max-[359px]:pr-2" />
        </div>
        <div className="ml-auto flex shrink-0 gap-2">
          <ExportButton onClick={() => setExportOpen(true)} disabled={!users.length} />
          <Button icon={UserPlus} onClick={() => setEditing('new')} aria-label="เพิ่มรายชื่อ" className="max-md:w-11 max-md:gap-0 max-md:px-0">
            <span className="max-md:sr-only">เพิ่มรายชื่อ / แอดมิน</span>
          </Button>
        </div>
      </div>
      <p className="mb-3 text-[13px] text-muted md:text-sm">
        ทั้งหมด {visible.length} คน · {isSystemAdmin && <>ผู้ดูแล {visible.filter((u) => u.role === 'system_admin').length} · </>}แอดมิน {visible.filter((u) => u.role === 'admin').length}
        <span className="max-md:hidden"> · พนักงานใหม่ที่ล็อกอิน Entra ครั้งแรกจะเป็นสิทธิ์พนักงานเสมอ{isSystemAdmin ? '' : ' · ตั้งเป็นผู้ดูแลได้เฉพาะผู้ดูแล'}</span>
      </p>

      <Table
        head={['ชื่อ / อีเมล', 'แผนก / โทรศัพท์', 'สิทธิ์', 'ล็อกอินล่าสุด', '']}
        empty={!users.length}
        mobile={users.map((u) => (
          <MobileCard key={u.id}>
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-[13px] font-semibold text-white">{initials(u.name)}</span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 leading-snug font-semibold">
                  {u.name}
                  {u.id === me.id && <Badge>คุณ</Badge>}
                  {u.entraOid && <Badge tone="blue">Entra</Badge>}
                  <LicenseBadge user={u} />
                </p>
                <p className="truncate text-[13px] text-muted">{u.email}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-muted">
                  <span>{u.department || 'ไม่ระบุแผนก'}</span>
                  {u.phone && <>· <a href={`tel:${u.phone}`} className="num -my-2 inline-block py-2 font-medium text-brand">{u.phone}</a></>}
                </p>
                {u.lastLoginAt && <p className="text-[12px] text-muted">ล็อกอินล่าสุด <span className="num">{fmtDateTime(u.lastLoginAt)}</span></p>}
              </div>
            </div>
            <MobileActions>
              {roleControl(u)}
              {canEdit(u) && <div className="flex items-center gap-1"><Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing(u)} aria-label="แก้ไข" className="max-[379px]:size-9 max-[379px]:gap-0 max-[379px]:px-0"><span className="max-[379px]:sr-only">แก้ไข</span></Button>{u.id !== me.id && <DeleteButton itemLabel={`${u.name} · ${u.email}`} title="ลบรายชื่อนี้?" detail="ผู้ใช้จะถูกลบออกจากระบบและออกจากระบบทุกอุปกรณ์ ประวัติการใช้รถเดิมยังเก็บไว้ ไม่สามารถกู้คืนได้" successMessage="ลบรายชื่อแล้ว" onConfirm={() => userService.remove(u.id, me.id)} />}</div>}
            </MobileActions>
          </MobileCard>
        ))}
      >
        {users.map((u) => (
          <tr key={u.id}>
            <Td>
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-xs font-semibold text-white">{initials(u.name)}</span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5">
                    <span className="font-medium whitespace-nowrap">{u.name}</span>
                    {u.id === me.id && <Badge>คุณ</Badge>}
                    {u.entraOid && <Badge tone="blue">Entra</Badge>}
                    <LicenseBadge user={u} />
                  </p>
                  <p className="truncate text-xs text-muted">{u.email}</p>
                </div>
              </div>
            </Td>
            <Td className="whitespace-nowrap">
              {u.department || '—'}
              <span className="num block text-xs text-muted">{u.phone || '—'}</span>
            </Td>
            <Td>
              {roleControl(u)}
            </Td>
            <Td className="whitespace-nowrap text-muted">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'ยังไม่เคย'}</Td>
            <Td>
              {canEdit(u) && <div className="flex items-center gap-1"><Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing(u)}>แก้ไข</Button>{u.id !== me.id && <DeleteButton itemLabel={`${u.name} · ${u.email}`} title="ลบรายชื่อนี้?" detail="ผู้ใช้จะถูกลบออกจากระบบและออกจากระบบทุกอุปกรณ์ ประวัติการใช้รถเดิมยังเก็บไว้ ไม่สามารถกู้คืนได้" successMessage="ลบรายชื่อแล้ว" onConfirm={() => userService.remove(u.id, me.id)} />}</div>}
            </Td>
          </tr>
        ))}
      </Table>

      <ExportPreviewModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        filename={exportFilename}
        headers={exportHeaders}
        rows={exportRows}
        onConfirm={confirmExport}
      />
      <Modal
        open={!!pendingRole}
        onClose={() => !roleBusy && setPendingRole(null)}
        title="เปลี่ยนสิทธิ์ผู้ใช้?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingRole(null)} disabled={roleBusy}>ไม่เปลี่ยน</Button>
            <Button onClick={() => void confirmRole()} loading={roleBusy}>ยืนยันเปลี่ยนสิทธิ์</Button>
          </>
        }
      >
        {pendingRole && (
          <div className="space-y-3 text-[15px]">
            <p>
              <span className="font-semibold">{pendingRole.user.name}</span>
              <span className="text-muted"> · {pendingRole.user.email}</span>
            </p>
            <p className="flex flex-wrap items-center gap-2">
              <RoleBadge role={pendingRole.user.role} />
              <span className="text-muted">→</span>
              <RoleBadge role={pendingRole.role} />
            </p>
            <p className="text-sm text-muted">{ROLE_CHANGE_NOTE[pendingRole.role]}</p>
          </div>
        )}
      </Modal>
      {editing && <UserFormModal key={editing === 'new' ? 'new' : editing.id} user={editing === 'new' ? null : editing} actorId={me.id} canSetSystemAdmin={isSystemAdmin} onClose={() => setEditing(null)} />}
    </div>
  )
}

const ROLE_CHOICES: Array<{ value: Role; label: string }> = [
  { value: 'system_admin', label: 'ผู้ดูแล' },
  { value: 'admin', label: 'แอดมิน' },
  { value: 'user', label: 'พนักงาน' },
]

const ROLE_CHANGE_NOTE: Record<Role, string> = {
  user: 'จะเข้า Admin Console ไม่ได้อีก มีผลทันทีในเครื่องที่ล็อกอินอยู่',
  admin: 'จะจัดการรถ ใบสั่ง รายชื่อ และการตั้งค่าได้ทั้งหมด มีผลทันที',
  system_admin: 'จะจัดการได้ทุกเมนู รวมถึงตั้งหรือลดสิทธิ์ผู้ดูแลคนอื่น มีผลทันที',
}

/** ใบขับขี่หมดอายุ / ใกล้หมด (ปกติ/ไม่ระบุ = ไม่แสดง) */
function LicenseBadge({ user }: { user: User }) {
  const s = licenseState(user)
  if (s.kind === 'expired') return <Badge tone="red" className="text-red-700">ใบขับขี่หมดอายุ</Badge>
  if (s.kind === 'soon') return <Badge tone="amber" className="text-amber-800">ใบขับขี่ใกล้หมด</Badge>
  return null
}

function RoleBadge({ role }: { role: Role }) {
  return <Badge tone={role === 'user' ? 'neutral' : 'blue'}>{ROLE_LABEL[role]}</Badge>
}

function UserFormModal({ user, actorId, canSetSystemAdmin, onClose }: { user: User | null; actorId: string; canSetSystemAdmin: boolean; onClose: () => void }) {
  const toast = useToast()
  const [form, setForm] = useState<UserInput>(
    user ? { name: user.name, email: user.email, department: user.department, phone: user.phone, role: user.role, licenseNo: user.licenseNo ?? '', licenseExpiry: user.licenseExpiry ?? '' } : { name: '', email: '', department: '', phone: '', role: 'user', licenseNo: '', licenseExpiry: '' },
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isSelf = user?.id === actorId
  const set = <K extends keyof UserInput>(k: K, v: UserInput[K]) => setForm((f) => ({ ...f, [k]: v }))

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      if (user) await userService.update(user.id, form, actorId, user)
      else await userService.create(form, actorId)
      toast(user ? 'บันทึกข้อมูลแล้ว' : 'เพิ่มรายชื่อแล้ว')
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
      title={user ? 'แก้ไขรายชื่อ' : 'เพิ่มรายชื่อ / แอดมิน'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button onClick={() => void save()} loading={busy}>บันทึก</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="ชื่อ-นามสกุล"><Input value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="อีเมลองค์กร" hint="ใช้จับคู่กับบัญชี Microsoft Entra ID ตอนล็อกอิน"><Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="name@company.co.th" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="แผนก"><Input value={form.department} onChange={(e) => set('department', e.target.value)} /></Field>
          <Field label="โทรศัพท์"><Input value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="เลขใบขับขี่" optional><Input value={form.licenseNo ?? ''} onChange={(e) => set('licenseNo', e.target.value)} maxLength={30} /></Field>
          <Field label="ใบขับขี่หมดอายุ" optional><Input type="date" value={form.licenseExpiry ?? ''} onChange={(e) => set('licenseExpiry', e.target.value)} /></Field>
        </div>
        <Field label="สิทธิ์" hint={isSelf ? 'เปลี่ยนสิทธิ์ของตัวเองไม่ได้ ให้แอดมินหรือผู้ดูแลคนอื่นเปลี่ยนให้' : canSetSystemAdmin ? undefined : 'ตั้งเป็นผู้ดูแลได้เฉพาะผู้ดูแล'}>
          <Select value={form.role} onChange={(e) => set('role', e.target.value as Role)} disabled={isSelf}>
            <option value="user">พนักงาน</option>
            <option value="admin">แอดมิน</option>
            {canSetSystemAdmin && <option value="system_admin">ผู้ดูแล</option>}
          </Select>
        </Field>
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  )
}
