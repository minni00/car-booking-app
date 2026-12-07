import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react'

/** Router ขนาดเล็กบน History API (ไม่ต้องพึ่งไลบรารีเพิ่ม) */

const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

/** พื้นที่เลื่อนเนื้อหาของ AppShell (Fixed Layout) — แถบหัวไม่เลื่อนตาม */
const scrollArea = () => document.getElementById('app-scroll')
/** ตำแหน่งเลื่อนล่าสุดของแต่ละหน้า — กดย้อนกลับแล้วกลับไปตำแหน่งเดิม */
const scrollMemory = new Map<string, number>()

window.addEventListener('popstate', () => {
  notify()
  const top = scrollMemory.get(getSnapshot()) ?? 0
  // ข้อมูลหน้าโหลดตามมาทีหลัง → ลองซ้ำจนหน้ายาวพอเลื่อนถึงตำแหน่งเดิม (สูงสุด ~1.5 วินาที)
  let tries = 0
  const restore = () => {
    const area = scrollArea()
    if (!area) return
    area.scrollTo({ top })
    if (Math.abs(area.scrollTop - top) > 2 && ++tries < 30) setTimeout(restore, 50)
  }
  requestAnimationFrame(restore)
})

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

const getSnapshot = () => window.location.pathname + window.location.search

export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  if (to === getSnapshot()) return
  const area = scrollArea()
  if (area) scrollMemory.set(getSnapshot(), area.scrollTop)
  if (opts.replace) history.replaceState(null, '', to)
  else history.pushState(null, '', to)
  notify()
  window.scrollTo({ top: 0 })
  area?.scrollTo({ top: 0 })
  // แนวนอนบนจอสัมผัส: หน้าเลื่อนภายใน #root (ดู index.css html.tl)
  document.getElementById('root')?.scrollTo({ top: 0 })
}

export function useLocation(): { pathname: string; search: URLSearchParams } {
  const href = useSyncExternalStore(subscribe, getSnapshot)
  const url = new URL(href, window.location.origin)
  return { pathname: url.pathname, search: url.searchParams }
}

/** จับคู่ path เช่น "/book/:carId" → { carId: "car-01" } */
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean)
  const s = pathname.split('/').filter(Boolean)
  if (p.length !== s.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(s[i])
    else if (p[i] !== s[i]) return null
  }
  return params
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }

export function Link({ to, onClick, ...rest }: LinkProps) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(to)
  }
  return <a href={to} onClick={handle} {...rest} />
}
