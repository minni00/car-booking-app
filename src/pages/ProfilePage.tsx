import { ArrowUpRight, ChevronRight, CircleHelp, Pencil } from 'lucide-react'
import { useState } from 'react'
import { Badge, Button, ErrorText, Field, InfoRow, Input, Modal, SectionTitle } from '../components/ui'
import { errorMessage, useToast } from '../components/Toast'
import { licenseState, licenseText } from '../lib/license'
import { userService } from '../services/userService'
import type { User } from '../types'
import { config } from '../config'
import { useAuth, useCurrentUser } from '../context/AuthContext'
import { fmtDateTime } from '../lib/date'
import { initials } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { Link, navigate } from '../router'
import { carService } from '../services/carService'
import { TestDataReset } from '../components/AppDownload'
import { EmailInbox } from '../components/EmailInbox'
import { maintenanceService } from '../services/maintenanceService'
import { ROLE_LABEL } from '../services/roles'
import { settingsService } from '../services/settingsService'
import { ticketService } from '../services/ticketService'

export function ProfilePage() {
  const user = useCurrentUser()
  const { session, isAdmin, logout } = useAuth()
  const [editing, setEditing] = useState(false)
  const lic = licenseState(user)

  const { data } = useQuery(async () => {
    if (!isAdmin) return { adminStats: null }
    const [cars, settings, tickets] = await Promise.all([carService.list(), settingsService.get(), ticketService.list({ status: 'pending' })])
    return {
      adminStats: {
        alerts: maintenanceService.alerts(cars, settings).length,
        maintenance: cars.filter((c) => c.status === 'maintenance').length,
        pendingTickets: tickets.filter((t) => t.status === 'pending').length,
      },
    }
  }, [user.id, isAdmin])

  const doLogout = async () => {
    await logout()
    navigate('/', { replace: true })
  }

  return (
    <div>
      {/* ส่วนหัวโปรไฟล์ */}
      <header className="flex flex-wrap items-end justify-between gap-6 border-b border-line pb-6 md:pb-8">
        <div className="flex min-w-0 items-center gap-4 md:gap-5">
          <span className="grid size-14 shrink-0 place-items-center rounded-full bg-paper text-lg font-semibold ring-1 ring-line md:size-20 md:text-2xl">{initials(user.name)}</span>
          <div className="min-w-0">
            <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.025em] md:text-[40px]">{user.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span>{user.email}</span>
              {isAdmin ? <Badge tone="blue">{ROLE_LABEL[user.role]}</Badge> : <Badge>พนักงาน</Badge>}
            </p>
          </div>
        </div>
        {/* มือถือ: ปุ่มออกจากระบบอยู่ท้ายหน้า (แบบแอปทั่วไป) กันกดโดนโดยไม่ตั้งใจ */}
        <Button variant="secondary" onClick={() => void doLogout()} className="max-md:hidden">
          ออกจากระบบ
        </Button>
      </header>

      <div className="grid grid-cols-1 gap-x-12 gap-y-8 pt-6 md:gap-y-10 md:pt-8 lg:grid-cols-12">
        <div className="space-y-8 md:space-y-10 lg:col-span-5">
          <section>
            <div className="flex items-center justify-between gap-3">
              <SectionTitle>ข้อมูลบัญชี</SectionTitle>
              <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(true)} className="-mt-2 text-brand">แก้ไข</Button>
            </div>
            <div className="divide-y divide-line border-y border-line">
              <InfoRow label="แผนก" value={user.department || '-'} />
              <InfoRow label="โทรศัพท์" value={user.phone ? <span className="num">{user.phone}</span> : '-'} />
              <InfoRow
                label="ใบขับขี่"
                value={
                  <span className={lic.kind === 'expired' ? 'text-red-600' : lic.kind === 'soon' ? 'text-amber-700' : lic.kind === 'none' ? 'text-muted' : undefined}>
                    {user.licenseNo && <span className="num">{user.licenseNo} · </span>}
                    {licenseText(lic)}
                  </span>
                }
              />
              <InfoRow label="เข้าสู่ระบบด้วย" value={session?.provider === 'entra' ? 'Microsoft Entra ID' : 'บัญชีทดลอง'} />
              <InfoRow label="ล็อกอินล่าสุด" value={user.lastLoginAt ? <span className="num">{fmtDateTime(user.lastLoginAt)}</span> : '-'} />
            </div>
          </section>

          {isAdmin && (
            <section>
              <SectionTitle>เมนูแอดมินด่วน</SectionTitle>
              <nav className="divide-y divide-line border-y border-line">
                <QuickLink to="/admin?tab=cars" label="ข้อมูลรถ & สถานะ" count={data?.adminStats?.maintenance} countLabel="ซ่อม" />
                <QuickLink to="/admin?tab=usage" label="บันทึกการใช้รถ & รายงาน" />
                <QuickLink to="/admin?tab=tickets" label="ใบสั่ง & Export Excel" count={data?.adminStats?.pendingTickets} countLabel="รอแจ้ง" />
                <QuickLink to="/admin?tab=users" label="รายชื่อ & สิทธิ์แอดมิน" />
                <QuickLink to="/admin?tab=maintenance" label="ซ่อมบำรุง & พ.ร.บ." count={data?.adminStats?.alerts} countLabel="เตือน" />
                <QuickLink to="/admin?tab=settings" label="ตั้งค่า Buffer / กติกา" />
              </nav>
            </section>
          )}
        </div>

        <div className="space-y-8 md:space-y-10 lg:col-span-7">
          {config.emailEnabled && (
            <section>
              <SectionTitle>อีเมลแจ้งเตือน</SectionTitle>
              <EmailInbox email={user.email} />
            </section>
          )}

          {/* ข้อมูลเชิงเทคนิค: แอดมินและผู้ดูแลเห็นเหมือนกัน · ข้อมูลทดสอบ: เฉพาะตอนยังไม่เชื่อมฐานข้อมูลจริง */}
          {(isAdmin || config.dataSource === 'mock') && (
            <section>
              <SectionTitle>{isAdmin ? 'ระบบ' : 'ข้อมูลทดสอบ'}</SectionTitle>
              {isAdmin && (
                <div className="divide-y divide-line border-y border-line">
                  <InfoRow label="แหล่งข้อมูล" value={config.dataSource === 'api' ? `REST API · ${config.apiBaseUrl}` : 'MockData ในเครื่อง'} />
                  <InfoRow label="Entra ID" value={config.entra.enabled ? 'ตั้งค่าแล้ว' : 'ยังไม่ตั้งค่า (.env)'} />
                  <InfoRow label="ไฟล์แนบ" value="Data URL · เตรียมย้ายไป Azure Blob" />
                </div>
              )}
              {config.dataSource === 'mock' && <TestDataReset className={isAdmin ? 'mt-4' : undefined} />}
            </section>
          )}

          <nav className="divide-y divide-line border-y border-line">
            <Link to="/help" className="flex items-center gap-2.5 py-3.5 text-sm font-medium transition-colors hover:text-brand">
              <CircleHelp className="size-4 text-muted" strokeWidth={1.8} />
              <span className="flex-1">คู่มือการใช้งาน & คำถามที่พบบ่อย</span>
              <ChevronRight className="size-4 text-muted" />
            </Link>
            <Link to="/privacy" className="flex items-center justify-between py-3.5 text-sm font-medium transition-colors hover:text-brand">
              นโยบายความเป็นส่วนตัว (PDPA)
              <ChevronRight className="size-4 text-muted" />
            </Link>
          </nav>
          <Button variant="secondary" block onClick={() => void doLogout()} className="text-red-600 md:hidden">
            ออกจากระบบ
          </Button>
        </div>
      </div>
      {editing && <OwnProfileModal user={user} onClose={() => setEditing(false)} />}
    </div>
  )
}

/** แก้ข้อมูลของตัวเอง: เบอร์โทร + ใบขับขี่ (ชื่อ/แผนก/สิทธิ์ มาจากองค์กร แก้ได้เฉพาะแอดมิน) */
function OwnProfileModal({ user, onClose }: { user: User; onClose: () => void }) {
  const toast = useToast()
  const [phone, setPhone] = useState(user.phone ?? '')
  const [licenseNo, setLicenseNo] = useState(user.licenseNo ?? '')
  const [licenseExpiry, setLicenseExpiry] = useState(user.licenseExpiry ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await userService.updateOwnProfile(user.id, { phone, licenseNo, licenseExpiry })
      toast('บันทึกข้อมูลแล้ว')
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
      title="แก้ไขข้อมูลส่วนตัว"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button onClick={() => void save()} loading={busy}>บันทึก</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="เบอร์โทร" hint="ผู้ใช้คิวถัดไปและแอดมินใช้ติดต่อเมื่อรถคืนช้า">
          <Input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="08x-xxx-xxxx" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="เลขใบขับขี่" optional>
            <Input value={licenseNo} onChange={(e) => setLicenseNo(e.target.value)} maxLength={30} placeholder="เช่น 64001234" />
          </Field>
          <Field label="วันหมดอายุ" optional>
            <Input type="date" value={licenseExpiry} onChange={(e) => setLicenseExpiry(e.target.value)} />
          </Field>
        </div>
        <p className="text-[12px] leading-snug text-muted">ระบบจะเตือนล่วงหน้า 30 วันก่อนใบขับขี่หมดอายุ · ชื่อ แผนก และอีเมล แก้ไขได้ที่แอดมิน</p>
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  )
}

function QuickLink({ to, label, count, countLabel }: { to: string; label: string; count?: number; countLabel?: string }) {
  return (
    <Link to={to} className="group flex items-center gap-3 py-3.5 text-[15px]">
      <span className="flex-1 font-medium">{label}</span>
      {!!count && (
        <span className="flex items-center gap-1.5 text-[12px] text-red-600">
          <span className="size-1.5 rounded-full bg-red-500" />
          <span className="num">{count}</span> {countLabel}
        </span>
      )}
      <ArrowUpRight className="size-4 text-muted transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" strokeWidth={1.5} />
    </Link>
  )
}
