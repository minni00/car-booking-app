import { Building2, CarFront, ClipboardList, FileClock, Menu, PanelLeftClose, PanelLeftOpen, Receipt, Settings2, Users, Wrench, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SCROLL_AREA_ID } from '../../components/AppShell'
import { LinkButton } from '../../components/ui'
import { useAuth } from '../../context/AuthContext'
import { cn } from '../../lib/format'
import { navigate, useLocation } from '../../router'
import { AuditTab } from './AuditTab'
import { BranchesTab } from './BranchesTab'
import { BranchPicker, BranchScopeProvider } from './branchScope'
import { CarsTab } from './CarsTab'
import { MaintenanceTab } from './MaintenanceTab'
import { SettingsTab } from './SettingsTab'
import { TicketsTab } from './TicketsTab'
import { UsageTab } from './UsageTab'
import { UsersTab } from './UsersTab'

type Tab = { key: string; label: string; short: string; icon: LucideIcon }

const ALL_TABS: Tab[] = [
  { key: 'cars', label: 'ข้อมูลรถ & สถานะ', short: 'รถ', icon: CarFront },
  { key: 'usage', label: 'บันทึกการใช้รถ', short: 'การใช้รถ', icon: ClipboardList },
  { key: 'tickets', label: 'ใบสั่ง & Export Excel', short: 'ใบสั่ง', icon: Receipt },
  { key: 'users', label: 'รายชื่อ & สิทธิ์แอดมิน', short: 'รายชื่อ', icon: Users },
  { key: 'maintenance', label: 'ซ่อมบำรุง & พ.ร.บ.', short: 'ซ่อม', icon: Wrench },
  { key: 'branches', label: 'สาขา', short: 'สาขา', icon: Building2 },
  { key: 'settings', label: 'ตั้งค่า Buffer / กติกา', short: 'ตั้งค่า', icon: Settings2 },
  { key: 'audit', label: 'ประวัติการแก้ไข', short: 'ประวัติ', icon: FileClock },
]

/** แท็บที่กรองข้อมูลตามสาขาที่เลือก */
const BRANCH_SCOPED = new Set(['cars', 'usage', 'tickets', 'maintenance'])

/** iPad / แท็บเล็ต: จำว่าผู้ใช้ย่อหรือขยายเมนูด้านข้างไว้ */
const SIDEBAR_KEY = 'fleetgo.admin.sidebar'

/**
 * เมนูแอดมินชุดเดียว ใช้ทั้งเมนูด้านข้าง (iPad / คอม) และ Drawer (มือถือ)
 * compact = iPad ย่อเมนู: เหลือไอคอน (มีผลเฉพาะจอต่ำกว่า lg — คอมแสดงชื่อเสมอ)
 */
function AdminNav({ tabs, active, onPick, compact = false }: { tabs: Tab[]; active: string; onPick: (key: string) => void; compact?: boolean }) {
  return (
    <nav className="flex flex-col gap-0.5" aria-label="เมนูแอดมิน">
      {tabs.map((t) => {
        const on = active === t.key
        return (
          <button
            key={t.key}
            type="button"
            aria-current={on ? 'page' : undefined}
            aria-label={compact ? t.label : undefined}
            title={compact ? t.label : undefined}
            onClick={() => onPick(t.key)}
            className={cn(
              'flex h-11 items-center gap-3 rounded-xl px-3 text-left text-[14px] transition-colors',
              compact && 'max-lg:justify-center max-lg:px-0',
              on ? 'bg-brand-soft font-semibold text-brand' : 'text-ink/75 hover:bg-paper hover:text-ink',
            )}
          >
            <t.icon className="size-[18px] shrink-0" strokeWidth={on ? 2 : 1.7} />
            <span className={cn('min-w-0 truncate leading-[1.6]', compact && 'max-lg:sr-only')}>{t.label}</span>
          </button>
        )
      })}
    </nav>
  )
}

/** มือถือ: เมนูเลื่อนออกจากด้านซ้าย · กดพื้นหลัง / ปุ่มปิด / Esc เพื่อปิด */
function AdminDrawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    // หมุนจอหรือขยายหน้าต่างจนเป็นจอ iPad/คอม (Drawer ถูกซ่อน) → ปิดให้ ไม่ค้างล็อกการเลื่อนหน้า
    const onResize = () => root.current && getComputedStyle(root.current).display === 'none' && onClose()
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panel.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
      document.body.style.overflow = prev
      opener?.focus()
    }
  }, [open, onClose])

  return (
    <div ref={root} id="admin-drawer" className={cn('fixed inset-0 z-50 sm:hidden', !open && 'pointer-events-none')} inert={!open} aria-hidden={!open}>
      <div className={cn('absolute inset-0 bg-ink/30 transition-opacity duration-200', open ? 'opacity-100' : 'opacity-0')} onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="เมนูแอดมิน"
        tabIndex={-1}
        className={cn(
          'absolute inset-y-0 left-0 flex w-[min(82vw,300px)] flex-col bg-white pt-safe pb-safe shadow-[8px_0_32px_rgba(11,31,58,0.16)] transition-transform duration-200 ease-out outline-none',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <p className="text-[17px] font-semibold tracking-[-0.01em]">Admin Console</p>
          <button type="button" onClick={onClose} className="-mr-2 grid size-11 place-items-center rounded-xl text-muted hover:bg-paper hover:text-ink" aria-label="ปิดเมนู">
            <X className="size-5" strokeWidth={1.75} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">{children}</div>
      </div>
    </div>
  )
}

/** Admin Console — route /admin เฉพาะแอดมิน / ผู้ดูแล (เห็นทุกแท็บรวมตั้งค่า) */
export default function AdminPage() {
  // แอดมินและผู้ดูแลเห็นทุกแท็บเหมือนกัน — ต่างกันแค่ข้อมูลของบัญชีผู้ดูแล (ซ่อนจากแอดมินในแท็บรายชื่อ/ประวัติ)
  const { isAdmin } = useAuth()
  const { search } = useLocation()
  const TABS = ALL_TABS
  const tab = TABS.some((t) => t.key === search.get('tab')) ? (search.get('tab') as string) : 'cars'
  const current = TABS.find((t) => t.key === tab) ?? TABS[0]
  const [drawerOpen, setDrawerOpen] = useState(false)
  // iPad เริ่มแบบย่อ (เหลือไอคอน) ให้เนื้อหากว้าง — กดขยายแล้วจำไว้
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== 'expanded'
    } catch {
      return true
    }
  })

  // มือถือ (แบบ Facebook): หัวข้อพ้นจอแล้ว แถบเมนูเลื่อนตามนิ้ว — เลื่อนขึ้นค่อย ๆ โผล่ · เลื่อนลงค่อย ๆ หลบ · ปล่อยนิ้วแล้วดีดให้โผล่เต็มหรือหลบเต็ม
  const headerRef = useRef<HTMLElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const [peek, setPeek] = useState(false)
  useEffect(() => {
    const el = document.getElementById(SCROLL_AREA_ID)
    const bar = barRef.current
    if (!el || !bar) return
    const H = bar.offsetHeight || 48
    let last = el.scrollTop
    let hide = H // 0 = โผล่เต็ม · H = หลบเต็ม
    let settle = 0
    let dir = 0 // ทิศล่าสุด: ลบ = เลื่อนขึ้น
    const apply = (animate: boolean) => {
      bar.style.transition = animate ? 'transform 180ms ease-out, opacity 180ms ease-out' : 'none'
      bar.style.transform = `translateY(${-hide}px)`
      // จางตามระยะที่หลบ — หลบเต็มแล้วมองไม่เห็นเลย (ไม่เหลือเงา/ขอบค้างใต้หัวแอป)
      bar.style.opacity = String(1 - hide / H)
      bar.style.pointerEvents = hide >= H ? 'none' : ''
      setPeek(hide < H)
    }
    const onScroll = () => {
      const y = el.scrollTop
      const d = y - last
      last = y
      window.clearTimeout(settle)
      // เห็นหัวข้อจริง (ปุ่มเมนูหลัก) แม้แค่ขอบ → แถบหายทันที ไม่ขึ้นซ้อนกันสองชุด
      const header = headerRef.current
      if (!header || header.getBoundingClientRect().bottom > el.getBoundingClientRect().top) {
        if (hide !== H) { hide = H; apply(false) }
        return
      }
      if (d) dir = d
      const next = Math.min(H, Math.max(0, hide + d))
      if (next !== hide) { hide = next; apply(false) }
      settle = window.setTimeout(() => {
        // เลื่อนขึ้นนิดเดียว (≥10px) ก็โผล่เต็ม · เลื่อนลงเกิน 10px ก็หลบเต็ม
        const snap = dir < 0 ? (H - hide >= 10 ? 0 : H) : hide > 10 ? H : 0
        if (snap !== hide) { hide = snap; apply(true) }
      }, 140)
    }
    apply(false)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.clearTimeout(settle)
      el.removeEventListener('scroll', onScroll)
    }
  }, [])

  const toggleSidebar = () => {
    const next = !collapsed
    setCollapsed(next)
    try {
      localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded')
    } catch {
      // เก็บไม่ได้ก็ใช้ค่าในหน้านี้ไป
    }
  }

  const pick = (key: string) => {
    navigate(`/admin?tab=${key}`, { replace: true })
    setDrawerOpen(false)
  }

  if (!isAdmin) {
    return (
      <div className="max-w-md border-l-2 border-ink py-2 pl-5">
        <p className="text-xl font-semibold">เฉพาะแอดมินเท่านั้น</p>
        <p className="mt-1 text-sm text-muted">บัญชีของคุณไม่มีสิทธิ์เข้าถึง Admin Console</p>
        <LinkButton to="/" variant="secondary" className="mt-5">
          กลับหน้าแรก
        </LinkButton>
      </div>
    )
  }

  return (
    <BranchScopeProvider>
      {/* มือถือ: แถบเมนูลอย (ไม่กินพื้นที่ — สูง 0 วางบนสุดของหน้า จึงติดขอบบนตลอด ไม่ลอยกลางจอ) */}
      <div className="sticky top-0 z-30 -mx-4 h-0 sm:hidden">
        <div
          ref={barRef}
          inert={!peek}
          aria-hidden={!peek}
          className="flex h-12 items-center border-b border-line/70 bg-white px-2 shadow-[0_4px_16px_rgba(11,31,58,0.06)] will-change-transform"
        >
          <button type="button" onClick={() => setDrawerOpen(true)} className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 text-left active:bg-paper" aria-label="เปิดเมนูแอดมิน" aria-controls="admin-drawer">
            <Menu className="size-5 shrink-0" strokeWidth={1.75} />
            <span className="min-w-0 truncate text-[15px] leading-[1.6] font-semibold">{current.label}</span>
          </button>
        </div>
      </div>

      {/* หัวข้อ: มือถือเล็กลง (24px) / iPad+ ใช้ขนาดเดียวกับ PageHeader */}
      <header ref={headerRef} className="mb-4 flex flex-col gap-3 md:mb-8 md:flex-row md:items-end md:justify-between md:gap-6">
        <div className="flex min-w-0 items-center gap-2">
          {/* มือถือ: ปุ่มเปิดเมนู */}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="-ml-2.5 grid size-11 shrink-0 place-items-center rounded-xl text-ink hover:bg-paper sm:hidden"
            aria-label="เปิดเมนูแอดมิน"
            aria-expanded={drawerOpen}
            aria-controls="admin-drawer"
          >
            <Menu className="size-6" strokeWidth={1.75} />
          </button>
          <div className="min-w-0">
            <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.02em] md:text-[44px] md:leading-[1.1] md:tracking-[-0.025em]">Admin Console</h1>
            {/* มือถือ: ไม่มีแถบเมนูแล้ว บอกว่ากำลังอยู่เมนูไหน */}
            <p className="mt-0.5 flex items-center gap-1.5 text-[14px] text-muted sm:hidden">
              <current.icon className="size-4 shrink-0" strokeWidth={1.8} />
              <span className="min-w-0 truncate leading-[1.6]">{current.label}</span>
            </p>
            <p className="mt-2 hidden text-[15px] text-muted md:block">จัดการรถ สาขา ใบสั่ง ผู้ใช้ ซ่อมบำรุง และกติกาการจอง</p>
          </div>
        </div>
        {BRANCH_SCOPED.has(tab) && <BranchPicker className="w-full md:w-64 md:shrink-0" />}
      </header>

      <AdminDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        <AdminNav tabs={TABS} active={tab} onPick={pick} />
      </AdminDrawer>

      {/* iPad: เมนูด้านข้างย่อ/ขยายได้ · คอม (≥1024px): เมนูด้านซ้ายแสดงชื่อเสมอ + เนื้อหาด้านขวา */}
      <div className="sm:flex sm:items-start sm:gap-5 md:gap-6 lg:grid lg:grid-cols-[208px_minmax(0,1fr)] lg:gap-8 2xl:grid-cols-[232px_minmax(0,1fr)] 2xl:gap-12">
        <aside className={cn('sticky top-8 hidden shrink-0 transition-[width] duration-200 sm:block lg:w-auto', collapsed ? 'w-11' : 'w-[200px]')}>
          <button
            type="button"
            onClick={toggleSidebar}
            className={cn('mb-1 flex h-11 w-full items-center gap-3 rounded-xl px-3 text-[13px] text-muted transition-colors hover:bg-paper hover:text-ink lg:hidden', collapsed && 'justify-center px-0')}
            aria-label={collapsed ? 'ขยายเมนู' : 'ย่อเมนู'}
            aria-expanded={!collapsed}
            title={collapsed ? 'ขยายเมนู' : 'ย่อเมนู'}
          >
            {collapsed ? <PanelLeftOpen className="size-[18px] shrink-0" strokeWidth={1.7} /> : <PanelLeftClose className="size-[18px] shrink-0" strokeWidth={1.7} />}
            {!collapsed && <span className="leading-[1.6]">ย่อเมนู</span>}
          </button>
          <AdminNav tabs={TABS} active={tab} onPick={pick} compact={collapsed} />
        </aside>
        <div className="min-w-0 flex-1">
          {/* แท็บสาขามีหัวข้อ "สาขาทั้งหมด" ของตัวเองแล้ว — ไม่แสดงชื่อแท็บซ้ำ */}
          {tab !== 'branches' && <h2 className="mb-5 hidden text-[20px] font-semibold tracking-[-0.01em] sm:block">{current.label}</h2>}
          {tab === 'cars' && <CarsTab />}
          {tab === 'usage' && <UsageTab />}
          {tab === 'tickets' && <TicketsTab />}
          {tab === 'users' && <UsersTab />}
          {tab === 'maintenance' && <MaintenanceTab />}
          {tab === 'branches' && <BranchesTab />}
          {tab === 'settings' && <SettingsTab />}
          {tab === 'audit' && <AuditTab />}
        </div>
      </div>
    </BranchScopeProvider>
  )
}
