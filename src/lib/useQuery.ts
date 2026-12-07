import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribe } from '../services/events'
import { loadErrors } from './loadErrors'

interface QueryState<T> {
  data: T | undefined
  loading: boolean
  error: string | null
}

/** ดึงข้อมูลจาก Service แบบ async และโหลดใหม่อัตโนมัติเมื่อข้อมูลเปลี่ยน */
export function useQuery<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [state, setState] = useState<QueryState<T>>({ data: undefined, loading: true, error: null })
  const [version, setVersion] = useState(0)
  const key = useRef(Symbol('query')).current

  // การบันทึก 1 ครั้งมักเขียนหลายแถวติดกัน (เช่น การจอง + แจ้งเตือนผู้รับแต่ละคน)
  // รวมเป็นการโหลดใหม่รอบเดียว — ไม่ยิง API ซ้ำทุกแถวที่เขียน
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const unsub = subscribe(() => {
      clearTimeout(t)
      t = setTimeout(() => setVersion((v) => v + 1), 150)
    })
    return () => {
      clearTimeout(t)
      unsub()
    }
  }, [])

  // ออกจากหน้าแล้ว ไม่ค้างแถบเตือนของหน้านั้น
  useEffect(() => () => loadErrors.clear(key), [key])

  useEffect(() => {
    let alive = true
    fn()
      .then((data) => {
        if (!alive) return
        loadErrors.clear(key)
        setState({ data, loading: false, error: null })
      })
      .catch((err: unknown) => {
        if (!alive) return
        const message = err instanceof Error ? err.message : String(err)
        console.warn('[useQuery] โหลดข้อมูลไม่สำเร็จ', err)
        loadErrors.report(key, message, () => setVersion((v) => v + 1))
        setState((s) => ({ ...s, loading: false, error: message }))
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, ...deps])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { ...state, reload }
}
