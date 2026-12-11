import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * กันจอขาวทั้งแอปเมื่อหน้าใดหน้าหนึ่งพัง — แสดงหน้าแจ้งปัญหาพร้อมปุ่มโหลดใหม่ / กลับหน้าแรก
 * ใช้ HTML/CSS ล้วน (ไม่พึ่งคอมโพเนนต์อื่น) เพื่อให้แสดงได้แม้ส่วนอื่นของแอปพัง
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // ที่เดียวสำหรับต่อระบบเก็บ log ภายหลัง (เช่น Application Insights)
    console.error('[FleetGo] หน้าจอเกิดข้อผิดพลาด', error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="flex min-h-dvh flex-col items-center justify-center bg-white px-6 pt-safe pb-safe text-center">
        <div className="relative size-14 rounded-[14px] bg-brand" aria-hidden>
          <span className="absolute right-[11px] bottom-[11px] size-3.5 rounded-full bg-[#FAD407]" />
        </div>
        <h1 className="mt-6 max-w-xs text-xl leading-normal font-semibold text-balance">หน้านี้ทำงานผิดพลาด</h1>
        <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted text-balance">ข้อมูลที่บันทึกแล้วยังอยู่ครบ ลองโหลดหน้าใหม่ ถ้ายังไม่หาย กรุณาแจ้งแอดมิน</p>
        <div className="mt-7 flex w-full max-w-xs flex-col gap-2">
          <button type="button" onClick={() => location.reload()} className="h-12 rounded-xl bg-brand font-semibold text-white active:bg-brand/90">
            โหลดหน้าใหม่
          </button>
          <button type="button" onClick={() => location.assign(`${location.origin}/`)} className="h-12 rounded-xl font-medium text-brand active:bg-brand-soft">
            กลับหน้าแรก
          </button>
        </div>
      </div>
    )
  }
}
