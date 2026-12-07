import { RotateCw, WifiOff } from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'
import { loadErrors } from '../lib/loadErrors'
import { Button, Card } from './ui'

/** แถบเตือนด้านบนเนื้อหา: แสดงเมื่อโหลดข้อมูลไม่สำเร็จ · เน็ตกลับมาแล้วลองโหลดใหม่ให้เอง */
export function LoadErrorBar() {
  const message = useSyncExternalStore(loadErrors.subscribe, loadErrors.bar)

  useEffect(() => {
    const onOnline = () => loadErrors.retryAll()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  if (!message) return null
  return (
    <div role="alert" className="mb-5 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <WifiOff className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">{message}</p>
      <button type="button" onClick={() => loadErrors.retryAll()} className="-my-2 inline-flex shrink-0 items-center gap-1.5 py-2 font-medium underline-offset-2 hover:underline">
        <RotateCw className="size-3.5" />
        ลองใหม่
      </button>
    </div>
  )
}

/** ใช้แทน "ไม่พบรายการ" เมื่อโหลดไม่สำเร็จเพราะเน็ตหรือเซิร์ฟเวอร์ · ลองใหม่ = โหลดทุกส่วนที่ค้างอยู่ใหม่ */
export function LoadFailed({ message }: { message: string }) {
  useEffect(() => loadErrors.holdCard(), [])
  return (
    <Card className="p-8 text-center">
      <p className="font-semibold">โหลดข้อมูลไม่สำเร็จ</p>
      <p className="mt-1 text-sm text-muted">{message}</p>
      <Button variant="secondary" icon={RotateCw} className="mt-4" onClick={() => loadErrors.retryAll()}>
        ลองใหม่
      </Button>
    </Card>
  )
}
