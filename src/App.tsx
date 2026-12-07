import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { AppShell } from './components/AppShell'
import { ToastProvider } from './components/Toast'
import { UpdatePrompt } from './components/UpdatePrompt'
import { Card, LinkButton, Loading } from './components/ui'
import { AuthProvider, useAuth } from './context/AuthContext'
import { BookingPage } from './pages/BookingPage'
import { FleetPage } from './pages/FleetPage'
import { HomePage } from './pages/HomePage'
import { LoginPage } from './pages/LoginPage'
import { MyBookingsPage } from './pages/MyBookingsPage'
import { PrivacyPage } from './pages/PrivacyPage'
import { HelpPage } from './pages/HelpPage'
import { ProfilePage } from './pages/ProfilePage'
import { TripPage } from './pages/TripPage'
import { matchPath, useLocation } from './router'
import { bookingService, SWEEP_IN_APP } from './services/bookingService'

const AdminPage = lazy(() => import('./pages/admin/AdminPage'))

type Route = { path: string; render: (p: Record<string, string>) => ReactNode }

const ROUTES: Route[] = [
  { path: '/', render: () => <HomePage /> },
  { path: '/fleet', render: () => <FleetPage /> },
  { path: '/book/:carId', render: (p) => <BookingPage carId={p.carId} /> },
  { path: '/bookings', render: () => <MyBookingsPage /> },
  // ลิงก์เดิมของหน้ายืนยันการจอง → หน้ารายละเอียดการใช้รถ
  { path: '/bookings/:id/confirmed', render: (p) => <TripPage key={p.id} bookingId={p.id} /> },
  { path: '/trip/:id', render: (p) => <TripPage key={p.id} bookingId={p.id} /> },
  { path: '/profile', render: () => <ProfilePage /> },
  { path: '/privacy', render: () => <PrivacyPage /> },
  { path: '/help', render: () => <HelpPage /> },
  {
    path: '/admin',
    render: () => (
      <Suspense fallback={<Loading />}>
        <AdminPage />
      </Suspense>
    ),
  },
]

function Routes() {
  const { pathname } = useLocation()
  for (const r of ROUTES) {
    const params = matchPath(r.path, pathname)
    if (params) return <>{r.render(params)}</>
  }
  return (
    <Card className="mx-auto max-w-md p-8 text-center">
      <p className="font-display text-4xl font-semibold">404</p>
      <p className="mt-2 text-muted">ไม่พบหน้าที่ต้องการ</p>
      <LinkButton to="/" variant="secondary" className="mt-5">
        กลับหน้าแรก
      </LinkButton>
    </Card>
  )
}

/**
 * ตรวจเวลาคืนรถทุก 1 นาทีระหว่างเปิดแอป (เสริม Scheduled Task ฝั่งเซิร์ฟเวอร์)
 * ตรวจเฉพาะตอนหน้าจอเปิดอยู่ — ถ้าไม่มีอะไรเปลี่ยน จะไม่บันทึก/ไม่ส่งแจ้งเตือนซ้ำ
 */
function OverdueWatcher() {
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void bookingService.sweep().catch(() => undefined)
    }
    const t = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return null
}

function Gate() {
  const { user, ready } = useAuth()
  const { pathname } = useLocation()
  if (!ready) return <Loading />
  // นโยบายความเป็นส่วนตัวต้องเปิดอ่านได้ก่อนเข้าสู่ระบบ
  if (!user) return pathname === '/privacy' ? <PrivacyPage standalone /> : <LoginPage />
  return (
    <AppShell>
      {/* โหมด api: เซิร์ฟเวอร์ตรวจทุก 5 นาทีแทน — ไม่ต้องให้ทุกเครื่องยิงตรวจทุกนาที */}
      {SWEEP_IN_APP && <OverdueWatcher />}
      <Routes />
    </AppShell>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Gate />
        <UpdatePrompt />
      </AuthProvider>
    </ToastProvider>
  )
}
