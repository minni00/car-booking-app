import { CalendarCheck, CarFront, House, UserRound, type LucideIcon } from 'lucide-react'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useAuth } from '../context/AuthContext'
import { cn, initials } from '../lib/format'
import { Link, useLocation } from '../router'
import { LoadErrorBar } from './LoadErrorBar'
import { NotificationBell } from './NotificationBell'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  match: (path: string) => boolean
}

const NAV: NavItem[] = [
  { to: '/', label: 'หน้าแรก', icon: House, match: (p) => p === '/' },
  { to: '/fleet', label: 'จองรถ', icon: CarFront, match: (p) => p.startsWith('/fleet') || p.startsWith('/book/') },
  { to: '/bookings', label: 'การจอง', icon: CalendarCheck, match: (p) => p.startsWith('/bookings') || p.startsWith('/trip') },
  { to: '/profile', label: 'โปรไฟล์', icon: UserRound, match: (p) => p.startsWith('/profile') || p.startsWith('/help') || p.startsWith('/privacy') },
]

/** id ของพื้นที่เลื่อนเนื้อหา (router ใช้เลื่อนกลับบนสุด / คืนตำแหน่งเดิมเมื่อกดย้อนกลับ) */
export const SCROLL_AREA_ID = 'app-scroll'

/** ชื่อเมนูกว้างเท่าตัวหนาเสมอ — เมนูที่เลือก (ตัวหนา) ไม่ดันเมนูข้าง ๆ ให้ขยับ */
function NavLabel({ children }: { children: ReactNode }) {
  return (
    <span className="inline-grid">
      <span className="col-start-1 row-start-1">{children}</span>
      <span aria-hidden className="invisible col-start-1 row-start-1 h-0 font-semibold">
        {children}
      </span>
    </span>
  )
}

export function Logo({ onDark = false }: { onDark?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2" aria-label="FleetGo MCS หน้าแรก">
      <img src="/brand/logo-mark.png" alt="" width={96} height={96} className={cn('block size-8 shrink-0 rounded-[8px]')} />
      <span className={cn('text-[18px] font-semibold tracking-[-0.03em]', onDark ? 'text-white' : 'text-brand')}>
        fleetgo<span className={cn('ml-1.5 text-[13px] font-semibold tracking-[0.04em] max-[359px]:hidden', onDark ? 'text-sun' : 'text-brand/60')}>MCS</span>
      </span>
    </Link>
  )
}

/**
 * โครงหน้าแอป (Design System เดียวกันทุกหน้า)
 * - แถบหัวพื้นขาวเต็มความกว้าง: มือถือแสดงโลโก้ + อวาตาร์, iPad/คอมพิวเตอร์แสดงเมนูด้านบน
 * - เนื้อหากว้างสุด 1440px จัดกึ่งกลางเมื่อจอใหญ่ (1920px)
 * - มือถือ: Bottom Navigation แบบแอปจริง (pill indicator ใต้ไอคอนที่เลือก) รองรับ safe-area ของ iPhone/Android
 *
 * Fixed Layout: โครงสูงเท่าจอพอดี (.app-shell) → แถบหัวสูงคงที่ ไม่เลื่อนตาม
 * เนื้อหาเลื่อนในพื้นที่ของตัวเอง (#app-scroll) เปลี่ยนหน้าแล้วเปลี่ยนเฉพาะเนื้อหาข้างใน
 * - จองที่แถบเลื่อนไว้ตลอด (scrollbar-gutter: stable) → หน้าสั้น/ยาวกว้างเท่ากัน ไม่กระตุก
 * - แถบหัวเว้นขวาเท่าแถบเลื่อน (--app-sbw) → โลโก้/เมนูตรงแนวเดียวกับเนื้อหาทุกหน้า
 * - เนื้อหาที่กว้างเกิน (ตาราง) เลื่อนแนวนอนในกล่องของตัวเอง ไม่ดันโครงหลัก
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, isAdmin } = useAuth()
  const { pathname } = useLocation()
  const adminActive = pathname.startsWith('/admin')
  const shell = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  // ความกว้างแถบเลื่อนของเครื่องนี้ (Windows ~15px · มือถือ/Mac = 0) — วัดใหม่เมื่อหน้าต่างเปลี่ยนขนาด/ซูม
  useLayoutEffect(() => {
    const el = scroller.current
    const root = shell.current
    if (!el || !root) return
    // หน้าต่างไม่เลื่อนเอง (ส่วนเกินเศษพิกเซลจากการย่อ/ขยายบน iPad) — เลื่อนเฉพาะพื้นที่เนื้อหา
    document.documentElement.classList.add('app-fixed')
    const measure = () => root.style.setProperty('--app-sbw', `${el.offsetWidth - el.clientWidth}px`)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => {
      ro.disconnect()
      document.documentElement.classList.remove('app-fixed')
    }
  }, [])

  const navLink = (active: boolean) =>
    cn(
      'relative flex h-16 items-center text-[15px] whitespace-nowrap transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:rounded-full',
      active ? 'font-semibold text-brand after:bg-brand' : 'text-muted hover:text-ink',
    )

  return (
    <div ref={shell} className="app-shell relative flex flex-col overflow-hidden bg-white">
      <header className="relative z-40 shrink-0 border-b border-line/70 bg-white/90 pt-safe pr-[var(--app-sbw,0px)] backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center gap-3 px-4 min-[360px]:gap-6 md:h-16 lg:gap-10 md:px-6 lg:px-10 2xl:px-12">
          <Logo />
          <nav className="hidden flex-1 items-center gap-5 web:flex lg:gap-8">
            {NAV.map((n) => (
              <Link key={n.to} to={n.to} className={navLink(n.match(pathname))}>
                <NavLabel>{n.label}</NavLabel>
              </Link>
            ))}
            {isAdmin && (
              <Link to="/admin" className={cn(navLink(adminActive), 'gap-2')}>
                <span className="lg:hidden"><NavLabel>Admin</NavLabel></span>
                <span className="hidden lg:inline"><NavLabel>Admin Console</NavLabel></span>
                <span className="hidden rounded-[4px] bg-sun px-1.5 py-px text-[10px] font-semibold text-ink lg:inline">ADMIN</span>
              </Link>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-1.5 min-[360px]:gap-2 web:ml-0">
            {user && <NotificationBell key={user.id} />}
            {isAdmin && (
              <Link to="/admin" className={cn("relative flex h-8 items-center rounded-full px-3 text-[13px] font-semibold after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-[''] web:hidden", adminActive ? 'bg-brand text-white' : 'bg-sun text-ink')}>
                Admin
              </Link>
            )}
            <Link to="/profile" className="flex items-center gap-2.5 rounded-full p-0.5" aria-label="โปรไฟล์">
              <span className="hidden text-right leading-tight lg:block">
                <span className="block text-[13px] font-semibold">{user?.name}</span>
                <span className="block text-[11px] text-muted">{user?.department}</span>
              </span>
              <span className="grid size-9 place-items-center rounded-full bg-brand text-[13px] font-semibold text-white">{initials(user?.name ?? '')}</span>
            </Link>
          </div>
        </div>
      </header>

      <div ref={scroller} id={SCROLL_AREA_ID} className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain [scrollbar-gutter:stable]">
        <main className="mx-auto w-full max-w-[1440px] min-w-0 px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-6 md:pt-10 web:pb-16 lg:px-10 2xl:px-12">
          <LoadErrorBar />
          {children}
        </main>
      </div>

      {/* Bottom Navigation (มือถือ / iPad / แท็บเล็ต) */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line/70 bg-white/95 pb-safe shadow-[0_-4px_16px_rgba(11,31,58,0.04)] backdrop-blur-xl web:hidden" aria-label="เมนูหลัก">
        {/* iPad / แท็บเล็ต: แถบกว้างขึ้น ไอคอน+ชื่อแถวเดียว (แบบแถบเมนู iPadOS) */}
        <div className="mx-auto grid h-[68px] max-w-md grid-cols-4 px-2 sm:h-[72px] sm:max-w-3xl sm:gap-2 sm:px-6">
          {NAV.map((n) => {
            const active = n.match(pathname)
            return (
              <Link key={n.to} to={n.to} aria-current={active ? 'page' : undefined} className={cn('flex flex-col items-center justify-center gap-1 sm:my-auto sm:h-12 sm:flex-row sm:gap-2 sm:rounded-full sm:transition-colors', active && 'sm:bg-brand-soft')}>
                <span className={cn('grid h-8 w-16 place-items-center rounded-full transition-colors duration-200 sm:h-auto sm:w-auto sm:bg-transparent', active ? 'bg-brand-soft text-brand' : 'text-muted')}>
                  <n.icon className="size-[22px]" strokeWidth={active ? 2.2 : 1.7} />
                </span>
                <span className={cn('text-[11px] leading-none sm:text-[15px]', active ? 'font-semibold text-brand' : 'text-muted')}>{n.label}</span>
              </Link>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
