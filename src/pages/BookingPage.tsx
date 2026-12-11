import { ArrowLeft, Building2, CalendarDays, Check, ChevronRight, Cog, Fuel, Gauge, MapPin, UserRound, Users } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AvailabilityGrid } from '../components/AvailabilityGrid'
import { BookingRules } from '../components/BookingRules'
import { ALL_BRANCHES, BranchSelect } from '../components/BranchSelect'
import { CarImage } from '../components/CarImage'
import { errorMessage, useToast } from '../components/Toast'
import { Button, Card, CardHeader, ErrorText, Field, Input, LinkButton, Loading, Modal, Plate, Segmented, Select, Textarea } from '../components/ui'
import { LoadFailed } from '../components/LoadErrorBar'
import { useCurrentUser } from '../context/AuthContext'
import { addDays, addMinutes, combine, fmtDateShort, fmtRange, fmtTime, pad, parseDateKey, toDateKey } from '../lib/date'
import { useBookingBranch } from '../lib/bookingBranch'
import { cn, fmtKm } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { licenseState } from '../lib/license'
import { Link, navigate, useLocation } from '../router'
import { bookingService, UnreturnedCarError, type BookingInput, type DriverClash } from '../services/bookingService'
import { branchService } from '../services/branchService'
import { carName, carService, carSpot, gearLabel } from '../services/carService'
import { settingsService } from '../services/settingsService'
import { userService } from '../services/userService'
import type { Booking, Destination, GeoPoint } from '../types'

/** ใบขับขี่ของผู้ขับหมดอายุ หรือจะหมดก่อนวันใช้รถ → แจ้งเตือน (ยังจองได้ — ไม่บังคับ) */
function LicenseNotice({ driver, self, until }: { driver?: { licenseExpiry?: string; name: string }; self: boolean; until: Date | null }) {
  const s = licenseState(driver)
  if (s.kind === 'none' || s.kind === 'ok') return null
  const beforeTrip = until ? new Date(`${s.expiry}T23:59:59`).getTime() < until.getTime() : s.kind === 'expired'
  if (s.kind === 'soon' && !beforeTrip) return null
  const who = self ? 'ใบขับขี่ของคุณ' : `ใบขับขี่ของ ${driver?.name}`
  return (
    <p className={cn('mt-2 rounded-lg px-3 py-2 text-[13px] leading-snug', s.kind === 'expired' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800')} role="status">
      {s.kind === 'expired' ? `${who}หมดอายุแล้ว` : `${who}จะหมดอายุก่อนวันใช้รถ`} ({fmtDateShort(parseDateKey(s.expiry))}) · กรุณาต่ออายุก่อนขับ{self ? ' แล้วอัปเดตในโปรไฟล์' : ''}
    </p>
  )
}

export function BookingPage({ carId }: { carId: string }) {
  const user = useCurrentUser()
  const toast = useToast()
  const { search } = useLocation()
  const editId = search.get('edit')
  /** จองแบบเดิมอีกครั้ง: เติมวัตถุประสงค์/ผู้ขับ/ปลายทางจากรายการเก่า (เลือกเวลาใหม่) */
  const againId = editId ? null : search.get('again')

  const [dateKey, setDateKey] = useState(toDateKey())
  const [start, setStart] = useState<string | null>(null) // HH:mm
  const [end, setEnd] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [purpose, setPurpose] = useState('')
  const [passengers, setPassengers] = useState(1)
  const [forOther, setForOther] = useState(false)
  const [driverId, setDriverId] = useState(user.id)
  // ปลายทาง: พิมพ์ชื่อสถานที่ (ไม่บังคับ) · รายการเก่าที่ปักหมุดไว้ เก็บพิกัดเดิมถ้าไม่ได้แก้ชื่อ
  const [destination, setDestination] = useState<Destination | null>(null)
  const [destText, setDestText] = useState('')
  const [pickupOn, setPickupOn] = useState(false)
  const [pickupPin, setPickupPin] = useState<GeoPoint | null>(null)
  const [carPickerOpen, setCarPickerOpen] = useState(false)
  /** สาขาในหน้าต่างเปลี่ยนรถ — null = สาขาของรถคันปัจจุบัน */
  const [pickerBranch, setPickerBranch] = useState<string | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** ยังไม่คืนรถคันเดิม → ปุ่มไปหน้าคืนรถ */
  const [returnId, setReturnId] = useState<string | null>(null)
  const initialized = useRef<string | null>(null)
  const [editBase, setEditBase] = useState<Booking | null>(null)

  const { data, loading, error: loadError } = useQuery(async () => {
    const [car, cars, settings, users, editing, branches, again, recent] = await Promise.all([
      carService.get(carId),
      carService.list(),
      settingsService.get(),
      userService.list(),
      editId ? bookingService.get(editId) : Promise.resolve(undefined),
      branchService.list(),
      againId ? bookingService.get(againId) : Promise.resolve(undefined),
      bookingService.listForUser(user.id),
    ])
    const busy = await bookingService.busyBlocks(carId, dateKey, editId ?? undefined)
    // วัตถุประสงค์ที่ใช้บ่อยล่าสุด (ไม่ซ้ำ) — แตะเพื่อกรอกเร็ว
    const recentPurposes = [...new Set(recent.filter((b) => b.bookedById === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((b) => b.purpose.trim()).filter(Boolean))].slice(0, 4)
    const mine = again && (again.bookedById === user.id || again.driverId === user.id) ? again : undefined
    return { car, cars, settings, users, editing, busy, branches, again: mine, recentPurposes }
  }, [carId, dateKey, editId, againId])
  const [, setBookingBranch] = useBookingBranch(data?.branches)

  // โหมดแก้ไข: เติมค่าจากการจองเดิมครั้งเดียว
  useEffect(() => {
    const b = data?.editing
    if (!b || initialized.current === b.id) return
    initialized.current = b.id
    // เก็บข้อมูลตอนเปิดแก้ไขไว้เทียบตอนบันทึก — มีคนแก้/เปลี่ยนรถระหว่างนี้ จะไม่เขียนทับ (bookingService.update)
    setEditBase(b)
    setDateKey(toDateKey(b.start))
    setStart(fmtTime(b.start))
    setEnd(fmtTime(b.end))
    setPurpose(b.purpose)
    setPassengers(b.passengers)
    setForOther(b.driverId !== user.id)
    setDriverId(b.driverId)
    setDestination(b.destination ?? null)
    setDestText(b.destination?.label ?? '')
    setPickupPin(b.pickupPin ?? null)
    setPickupOn(!!b.pickupPin)
  }, [data?.editing, user.id])

  // จองแบบเดิมอีกครั้ง: เติมรายละเอียด (ไม่เติมเวลา — ให้เลือกช่วงว่างใหม่)
  useEffect(() => {
    const b = data?.again
    if (!b || initialized.current === `again-${b.id}`) return
    initialized.current = `again-${b.id}`
    setPurpose(b.purpose)
    setPassengers(b.passengers)
    setForOther(b.driverId !== user.id)
    setDriverId(b.driverId)
    setDestination(b.destination ?? null)
    setDestText(b.destination?.label ?? '')
  }, [data?.again, user.id])

  // ตรวจตั้งแต่ตอนเลือกเวลา/ผู้ขับ: ผู้ขับมีรถที่ยังไม่คืน หรือจองเวลาทับอยู่แล้ว (ไม่ต้องรอกดยืนยัน)
  const checkDriver = forOther ? (driverId !== user.id ? driverId : null) : user.id
  const checkStart = start ? combine(dateKey, start).toISOString() : null
  const checkEnd = end ? combine(dateKey, end).toISOString() : null
  const { data: clash } = useQuery(
    async () =>
      checkDriver && checkStart && checkEnd && checkEnd > checkStart
        ? bookingService.findDriverClash({ driverId: checkDriver, bookedById: data?.editing?.bookedById ?? user.id, start: checkStart, end: checkEnd }, editId ?? undefined, user.id)
        : null,
    [checkDriver, checkStart, checkEnd, editId, data?.editing?.bookedById],
  )

  const settings = data?.settings
  const timeOptions = useMemo(() => {
    if (!settings) return []
    const out: string[] = []
    for (let h = settings.dayStartHour; h <= settings.dayEndHour; h++) {
      out.push(`${pad(h)}:00`)
      if (h < settings.dayEndHour) out.push(`${pad(h)}:30`)
    }
    return out
  }, [settings])

  if (loading && !data) return <Loading />
  if (loadError && !data) return <LoadFailed message={loadError} />
  if (data?.car && data.car.id !== carId) return <Loading />
  if (!data?.car || data.car.removedAt) {
    return (
      <Card className="p-8 text-center">
        <p className="font-semibold">ไม่พบรถคันนี้</p>
        <LinkButton to="/fleet" variant="secondary" className="mt-4">
          กลับไปหน้ารายการรถ
        </LinkButton>
      </Card>
    )
  }

  const { car, cars, users, busy, editing } = data
  const otherAvailableCars = cars.filter((candidate) => candidate.id !== car.id && candidate.status === 'available')
  const branches = data.branches
  const branchName = (id?: string | null) => branches.find((b) => b.id === id)?.name
  const carBranch = branchName(car.branchId)
  // หน้าต่างเปลี่ยนรถ: เริ่มที่สาขาของรถคันปัจจุบัน
  const pickerBranchId = pickerBranch ?? (car.branchId && carBranch ? car.branchId : ALL_BRANCHES)
  const pickerCars = pickerBranchId === ALL_BRANCHES ? otherAvailableCars : otherAvailableCars.filter((c) => c.branchId === pickerBranchId)
  const changePickerBranch = (id: string) => {
    setPickerBranch(id)
    setBookingBranch(id)
  }
  const cfg = data.settings
  const selStart = start ? combine(dateKey, start) : null
  const selEnd = end ? combine(dateKey, end) : null
  const conflict = selStart && selEnd ? busy.some((b) => selStart.getTime() < b.blockedEnd && selEnd.getTime() > b.blockedStart) : false
  // ผ่านไปแล้วทั้งช่อง 30 นาที = จองไม่ได้ · ช่องปัจจุบันที่เริ่มไปแล้วจองได้โดยเริ่มจากเวลาตอนนี้
  const isPast = selStart ? selStart.getTime() + 30 * 60_000 <= Date.now() : false
  const invalidRange = selStart && selEnd ? selEnd <= selStart : false
  const driver = users.find((u) => u.id === (forOther ? driverId : user.id))
  const canReview = !!selStart && !!selEnd && !conflict && !isPast && !invalidRange && purpose.trim().length > 0 && car.status === 'available'
  const dayEndTime = `${pad(cfg.dayEndHour)}:00`

  /** ช่องเวลาปัจจุบันที่เริ่มไปแล้ว (เช่น เลือก 15:00 ตอน 15:18) → เริ่มจากเวลาตอนนี้ */
  const fromNow = (key: string, hhmm: string) => {
    const at = combine(key, hhmm).getTime()
    const now = Date.now()
    return at < now && at + 30 * 60_000 > now ? fmtTime(new Date(now)) : hhmm
  }
  const startOptions = timeOptions.slice(0, -1)
  if (start && !startOptions.includes(start)) startOptions.unshift(start)

  /** เหตุที่เลือกเวลาใน dropdown ไม่ได้ (ตรงกับตารางว่าง) — null = เลือกได้ */
  const startBlock = (t: string): string | null => {
    const at = combine(dateKey, t).getTime()
    if (at + 30 * 60_000 <= Date.now()) return 'ผ่านไปแล้ว'
    return busy.some((b) => at >= b.blockedStart && at < b.blockedEnd) ? 'มีคนจอง' : null
  }
  const endBlock = (t: string): string | null => {
    if (!selStart) return null
    const at = combine(dateKey, t).getTime()
    return busy.some((b) => selStart.getTime() < b.blockedEnd && at > b.blockedStart) ? 'ชนคิวอื่น' : null
  }
  // เวลาที่เลือกไม่ได้: ขีดฆ่าตัวเลข (ใช้อักขระขีดทับ เพราะตัวเลือกของมือถือไม่รับ CSS) + กดไม่ได้
  const strike = (t: string) => [...t].map((c) => `${c}̶`).join('')
  const timeOption = (t: string, why: string | null, note?: string) => (
    <option key={t} value={t} disabled={!!why} aria-label={why ? `${t} ${why}` : undefined}>
      {why ? strike(t) : note ? `${t} · ${note}` : t}
    </option>
  )
  /** ช่องเวลาปัจจุบัน (เช่น 13:30 ตอน 13:38) → เลือกแล้วเริ่มจากเวลาตอนนี้ */
  const isNowSlot = (t: string) => fromNow(dateKey, t) !== t

  const onPick = (slot: Date) => {
    const hhmm = fromNow(dateKey, fmtTime(slot))
    if (!picking || !selStart || slot < selStart) {
      setStart(hhmm)
      const defEnd = addMinutes(slot, 60)
      setEnd(fmtTime(defEnd) > dayEndTime || toDateKey(defEnd) !== dateKey ? dayEndTime : fmtTime(defEnd))
      setPicking(true)
    } else {
      setEnd(fmtTime(addMinutes(slot, 30)))
      setPicking(false)
    }
  }

  const changeDate = (key: string) => {
    setDateKey(key)
    setStart(null)
    setEnd(null)
    setPicking(false)
  }

  const changeCar = (nextCarId: string) => {
    setCarPickerOpen(false)
    const query = search.toString()
    navigate(`/book/${nextCarId}${query ? `?${query}` : ''}`)
  }

  const submit = async () => {
    if (!selStart || !selEnd) return
    setSubmitting(true)
    setError(null)
    setReturnId(null)
    const input: BookingInput = {
      carId: car.id,
      bookedById: editing?.bookedById ?? user.id,
      driverId: forOther ? driverId : user.id,
      purpose,
      passengers,
      // เวลารับรถที่เลยมาแล้วระหว่างกรอกฟอร์ม → ยึดเวลาปัจจุบัน
      // แก้ไขโดยไม่เปลี่ยนเวลา → คงเวลาเดิมไว้ (ไม่เลื่อนเวลารับรถตามนาฬิกา)
      start: sameTime && base ? base.start : new Date(Math.max(selStart.getTime(), Math.min(Date.now(), selEnd.getTime() - 60_000))).toISOString(),
      end: sameTime && base ? base.end : selEnd.toISOString(),
      destination: destText.trim() ? (destination?.label === destText.trim() ? destination : { label: destText.trim() }) : null,
      pickupPin: pickupOn ? pickupPin : null,
    }
    try {
      if (editing) await bookingService.update(editing.id, input, user.id, editBase ?? editing)
      else await bookingService.create(input)
      toast(editing ? 'บันทึกการแก้ไขแล้ว' : 'จองสำเร็จ')
      // ไม่มีหน้ายืนยันแยก — รายการใหม่แสดงในคิวจองทันที
      navigate('/bookings', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
      if (err instanceof UnreturnedCarError) setReturnId(err.bookingId)
    } finally {
      setSubmitting(false)
    }
  }

  const days = Array.from({ length: 7 }, (_, i) => toDateKey(addDays(new Date(), i)))

  const ready = canReview && !(forOther && driverId === user.id) && !clash
  // โหมดแก้ไข: เทียบกับข้อมูลตอนเปิดแก้ไข — แสดงเฉพาะสิ่งที่เปลี่ยน (เดิม → ใหม่) · ไม่ได้แก้อะไร = บันทึกไม่ได้
  const base = editing ? editBase : null
  const sameTime = !!base && !!selStart && !!selEnd && toDateKey(base.start) === dateKey && fmtTime(base.start) === start && fmtTime(base.end) === end
  const driverChanged = !!base && base.driverId !== (forOther ? driverId : user.id)
  const changes: { label: string; from: string; to: string }[] = []
  if (base && selStart && selEnd) {
    const nameOf = (id: string) => users.find((u) => u.id === id)?.name ?? '—'
    const plateOf = (id: string) => cars.find((c) => c.id === id)?.plate ?? '—'
    const pinKey = (g?: GeoPoint | null) => (g ? `${g.lat.toFixed(5)},${g.lng.toFixed(5)}` : '')
    // วันเดิม → แสดงเฉพาะเวลา ไม่ซ้ำวันที่สองฝั่ง
    const sameDay = toDateKey(base.start) === dateKey
    if (!sameTime) changes.push({ label: 'เวลา', from: sameDay ? `${fmtTime(base.start)}–${fmtTime(base.end)} น.` : fmtRange(base.start, base.end), to: sameDay ? `${start}–${end} น.` : fmtRange(selStart, selEnd) })
    if (base.carId !== car.id) changes.push({ label: 'รถ', from: plateOf(base.carId), to: car.plate })
    if (driverChanged) changes.push({ label: 'ผู้ขับขี่', from: nameOf(base.driverId), to: driver?.name ?? '—' })
    if (base.purpose.trim() !== purpose.trim()) changes.push({ label: 'วัตถุประสงค์', from: base.purpose.trim(), to: purpose.trim() })
    if (base.passengers !== passengers) changes.push({ label: 'ผู้โดยสาร', from: `${base.passengers} คน`, to: `${passengers} คน` })
    if ((base.destination?.label ?? '').trim() !== destText.trim()) changes.push({ label: 'ปลายทาง', from: base.destination?.label?.trim() || 'ไม่ระบุ', to: destText.trim() || 'ไม่ระบุ' })
    if (pinKey(base.pickupPin) !== pinKey(pickupOn ? pickupPin : null)) changes.push({ label: 'จุดรับ', from: base.pickupPin ? 'ปักหมุดไว้' : 'ไม่ระบุ', to: pickupOn && pickupPin ? 'ปักหมุดใหม่' : 'ไม่ระบุ' })
  }
  const unchanged = !!base && ready && changes.length === 0
  // จองใหม่ / เปลี่ยนผู้ขับ ต้องยอมรับกติกา · ผู้ขับคนเดิมยอมรับไว้แล้วตอนจอง
  const needRules = !editing || driverChanged
  const openReview = () => {
    setAccepted(false)
    setError(null)
    setReturnId(null)
    setReviewOpen(true)
  }

  return (
    <div className="pb-20 md:pb-0">
      <Link to={editing ? '/bookings' : '/fleet'} className="-my-2.5 mb-1.5 inline-flex items-center gap-1.5 py-2.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> {editing ? 'การจองของฉัน' : 'รถทั้งหมด'}
      </Link>
      <h1 className="mb-4 text-[24px] leading-[1.1] font-semibold tracking-[-0.025em] md:mb-10 md:text-[44px]">{editing ? 'แก้ไขการจอง' : 'จองรถ'}</h1>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:gap-6">
        {/* ซ้าย: ข้อมูลรถ + ตารางว่างทั้งวัน */}
        <div className="space-y-5 lg:col-span-7">
          {/* มือถือ: การ์ดรถแบบย่อ 3 บรรทัด */}
          <Card className="flex items-center gap-3 p-3 sm:hidden">
            <CarImage car={car} full className="h-16 w-[5.5rem] shrink-0 rounded-lg object-cover" iconClassName="size-6" />
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="line-clamp-1 leading-snug font-semibold">{carName(car)}</p>
                <button type="button" onClick={() => { setPickerBranch(null); setCarPickerOpen(true) }} className="-my-1 -mr-1 shrink-0 rounded-md px-1.5 py-1 text-[13px] font-medium text-brand active:bg-brand-soft">เปลี่ยนรถ</button>
              </div>
              <p className="num mt-0.5 text-[12.5px] text-muted"><span className="font-medium text-ink/80">{car.plate}</span>{[car.fuel, gearLabel(car), `${car.seats} ที่`, fmtKm(car.mileage)].filter(Boolean).map((t) => <span key={t}> · <span className="whitespace-nowrap">{t}</span></span>)}</p>
              <p className="mt-0.5 flex items-start gap-1 text-[12.5px] text-muted"><MapPin className="mt-[2px] size-3.5 shrink-0" /><span className="leading-snug break-words">{[carBranch, carSpot(car) || 'ยังไม่ระบุจุดจอด'].filter(Boolean).join(' · ')}</span></p>
            </div>
          </Card>
          <Card className="hidden overflow-hidden sm:flex">
            <CarImage car={car} full className="w-24 shrink-0 sm:w-56" iconClassName="size-8 sm:size-14" />
            <div className="min-w-0 flex-1 p-3.5 sm:p-4 md:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-display font-semibold sm:text-lg">{carName(car)}</p>
                  <p className="text-sm text-muted">{car.color}</p>
                  {carBranch && (
                    <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-brand/[0.07] px-2 py-1 text-[12px] font-medium text-brand">
                      <Building2 className="size-3.5 shrink-0" strokeWidth={1.8} />
                      {carBranch}
                    </p>
                  )}
                </div>
                <Plate plate={car.plate} province={car.province} size="sm" />
              </div>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm sm:mt-4 sm:gap-x-5">
                <span className="flex items-center gap-1.5"><Gauge className="size-4 text-muted" />{fmtKm(car.mileage)}</span>
                <span className="flex items-center gap-1.5"><Fuel className="size-4 text-muted" />{car.fuel}</span>
                {gearLabel(car) && <span className="flex items-center gap-1.5"><Cog className="size-4 text-muted" />{gearLabel(car)}</span>}
                <span className="flex items-center gap-1.5"><Users className="size-4 text-muted" />{car.seats} ที่นั่ง</span>
                <span className="flex items-start gap-1.5"><MapPin className="mt-[3px] size-4 shrink-0 text-muted" />{carSpot(car) || 'ยังไม่ระบุจุดจอด'}</span>
              </div>
              <div className="mt-3 flex justify-end">
                <Button variant="secondary" size="sm" onClick={() => { setPickerBranch(null); setCarPickerOpen(true) }}>เปลี่ยนรถ</Button>
              </div>
            </div>
          </Card>

          {/* รถปิดซ่อม/ปิดจอง (เช่น มาจากกล่อง "รถต้องเข้าซ่อม") — บอกเหตุที่บันทึกไม่ได้ + ทางไปต่อ */}
          {car.status !== 'available' && (
            <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
              <p className="min-w-0 flex-1 text-sm leading-snug text-red-800">
                <span className="font-semibold">รถคันนี้ยังไม่เปิดให้จอง</span>
                <span className="block text-[13px] text-red-800/75">เลือกรถคันอื่น วัน เวลา และรายละเอียดที่กรอกไว้จะยังอยู่</span>
              </p>
              <Button size="sm" onClick={() => { setPickerBranch(null); setCarPickerOpen(true) }}>เลือกรถคันอื่น</Button>
            </div>
          )}

          <Card className="scroll-mt-6">
            <span id="availability" className="block scroll-mt-6" />
            <CardHeader icon={CalendarDays} title="ตารางว่างรายชั่วโมง" subtitle="แตะเวลาเริ่ม แล้วแตะเวลาสิ้นสุด" />
            <div className="p-5">
              {/* เลือกวัน: 7 วันพอดีหนึ่งแถว ไม่ต้องเลื่อนบนมือถือ · วันที่ไกลกว่านั้นกด "วันอื่น" (ปฏิทินของเครื่อง) */}
              <div className="mb-4">
                <div className="mb-2.5 flex items-center justify-between gap-3">
                  <p className="text-[15px] font-semibold">{parseDateKey(dateKey).toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'short' })}</p>
                  <input
                    type="date"
                    value={dateKey}
                    min={toDateKey()}
                    onChange={(e) => e.target.value && changeDate(e.target.value)}
                    aria-label="เลือกวันที่"
                    className="h-9 w-[145px] shrink-0 cursor-pointer rounded-full border border-line px-3 text-[13px] font-medium text-brand hover:border-brand/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {days.map((k, i) => {
                    const d = parseDateKey(k)
                    const on = k === dateKey
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => changeDate(k)}
                        aria-pressed={on}
                        aria-label={d.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long' })}
                        className={cn('flex h-[58px] min-w-0 flex-col items-center justify-center rounded-xl border transition-colors', on ? 'border-brand bg-brand text-white' : 'border-line bg-white active:bg-paper hover:border-ink/30')}
                      >
                        <span className={cn('text-[11px] leading-none', on ? 'text-white/75' : i === 0 ? 'font-medium text-brand' : 'text-muted')}>{i === 0 ? 'วันนี้' : WEEKDAY[d.getDay()]}</span>
                        <span className="num mt-1.5 text-[17px] leading-none font-semibold">{d.getDate()}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <AvailabilityGrid dateKey={dateKey} startHour={cfg.dayStartHour} endHour={cfg.dayEndHour} busy={busy} selStart={selStart} selEnd={selEnd} onPick={onPick} />

              {busy.length > 0 && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="mb-2 text-sm font-medium">คิวที่มีคนจองแล้ว · {fmtDateShort(parseDateKey(dateKey))}</p>
                  <ul className="space-y-1.5 text-sm">
                    {busy.map((b) => {
                      // เวลาตามที่จอง (ไม่ใช่ช่วงที่ระบบกันเพิ่มตอนเกินเวลา) · ผู้ขับ + ผู้จองถ้าจองแทน · คิวของตัวเองแสดง "คุณ"
                      const nameOf = (id: string) => (id === user.id ? 'คุณ' : (users.find((u) => u.id === id)?.name ?? 'พนักงาน'))
                      const mine = b.driverId === user.id || b.bookedById === user.id
                      const late = b.status === 'overdue' ? Math.max(1, Math.floor((Date.now() - b.plannedEnd) / 60_000)) : 0
                      return (
                        <li key={b.bookingId} className={cn('flex items-start justify-between gap-3 rounded-lg px-3 py-2 ring-1 ring-inset', mine ? 'bg-brand/[0.06] ring-brand/15' : 'bg-red-50 ring-red-100')}>
                          <span className="shrink-0">
                            <span className={cn('flex items-center gap-2 font-medium whitespace-nowrap', mine ? 'text-brand' : 'text-red-700')}><span className={cn('size-1.5 shrink-0 rounded-full', mine ? 'bg-brand' : 'bg-red-500')} />{fmtTime(b.start)}–{fmtTime(b.plannedEnd)}</span>
                            {late > 0 && <span className="mt-0.5 block pl-3.5 text-[12px] font-medium text-red-700">ยังไม่คืนรถ · เกิน {late >= 60 ? `${Math.floor(late / 60)} ชม. ${late % 60} นาที` : `${late} นาที`}</span>}
                            {b.status === 'in_progress' && <span className="mt-0.5 block pl-3.5 text-[12px] text-red-700/75">กำลังใช้รถ</span>}
                          </span>
                          <span className={cn('min-w-0 text-right leading-snug break-words', mine ? 'text-brand' : 'text-red-700/75')}>
                            <span className={cn(mine && 'font-medium')}>{nameOf(b.driverId)}</span>
                            {b.bookedById !== b.driverId && <span className="block text-[12px] opacity-80">จองโดย {nameOf(b.bookedById)}</span>}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* ขวา: ฟอร์มจอง + ปุ่มยืนยัน */}
        <div className="lg:col-span-5">
          <Card className="scroll-mt-6 lg:sticky lg:top-8">
            <span id="booking-form" className="block scroll-mt-6" />
            <CardHeader title="รายละเอียดการจอง" subtitle={fmtDateShort(parseDateKey(dateKey))} />
            <div className="space-y-4 p-5">
              <div className="grid grid-cols-2 gap-3">
                <Field label="เวลารับรถ">
                  <Select value={start ?? ''} onChange={(e) => { setStart(e.target.value ? fromNow(dateKey, e.target.value) : null); setPicking(false) }}>
                    <option value="">เลือกเวลา</option>
                    {/* มือถือ: ซ่อนเวลาที่ผ่านไปแล้ว ให้รายการสั้น · เวลาที่มีคนจองแสดงจาง กดไม่ได้ */}
                    {startOptions.filter((t) => t === start || startBlock(t) !== 'ผ่านไปแล้ว').map((t) => timeOption(t, t === start ? null : startBlock(t), isNowSlot(t) ? 'เริ่มตอนนี้' : undefined))}
                  </Select>
                </Field>
                <Field label="เวลาคืนรถ">
                  <Select value={end ?? ''} onChange={(e) => { setEnd(e.target.value || null); setPicking(false) }}>
                    <option value="">เลือกเวลา</option>
                    {/* แสดงเฉพาะเวลาคืนที่เลือกได้จริง (ถึงก่อนคิวถัดไป) */}
                    {timeOptions.filter((t) => (!start || t > start) && (t === end || !endBlock(t))).map((t) => timeOption(t, null))}
                  </Select>
                </Field>
              </div>
              {conflict && <ErrorText>ช่วงเวลานี้ชนกับคิวอื่น กรุณาเลือกใหม่</ErrorText>}
              {isPast && <ErrorText>ไม่สามารถจองเวลาที่ผ่านมาแล้ว</ErrorText>}
              {invalidRange && <ErrorText>เวลาคืนรถต้องหลังเวลารับรถ</ErrorText>}
              {clash && !forOther && <ClashNotice clash={clash} />}

              <Field label="วัตถุประสงค์">
                <Textarea value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="เช่น พบลูกค้า, ส่งเอกสาร" rows={2} />
              </Field>
              {!purpose.trim() && data.recentPurposes.length > 0 && (
                <div className="-mt-2 flex flex-wrap items-center gap-1.5" aria-label="วัตถุประสงค์ที่ใช้ล่าสุด">
                  <span className="text-[12px] text-muted">ล่าสุด:</span>
                  {data.recentPurposes.map((p) => (
                    <button key={p} type="button" onClick={() => setPurpose(p)} className="max-w-full truncate rounded-full border border-line bg-white px-3 py-1.5 text-[12.5px] transition-colors hover:border-brand hover:text-brand">
                      {p}
                    </button>
                  ))}
                </div>
              )}
              <Field label="จำนวนผู้โดยสาร (รวมผู้ขับ)">
                <Input type="number" min={1} max={car.seats} value={passengers} onChange={(e) => setPassengers(Math.max(1, Number(e.target.value) || 1))} />
              </Field>

              <div>
                <p className="mb-1.5 text-sm font-medium">ผู้ขับขี่จริง</p>
                <Segmented
                  value={forOther ? 'other' : 'me'}
                  onChange={(v) => { setForOther(v === 'other'); if (v === 'me') setDriverId(user.id) }}
                  className="w-full"
                  options={[{ value: 'me', label: 'ฉันขับเอง' }, { value: 'other', label: 'จองแทนเพื่อน' }]}
                />
                {forOther && (
                  <Select className="mt-2" value={driverId === user.id ? '' : driverId} onChange={(e) => setDriverId(e.target.value || user.id)}>
                    <option value="">เลือกพนักงานที่จะขับ</option>
                    {users.filter((u) => u.id !== user.id).map((u) => <option key={u.id} value={u.id}>{u.name} · {u.department}</option>)}
                  </Select>
                )}
                {clash && forOther && <ClashNotice clash={clash} />}
                <LicenseNotice driver={driver} self={!forOther} until={selEnd} />
              </div>

              <Field label="ปลายทาง (ไม่บังคับ)">
                <Input value={destText} onChange={(e) => setDestText(e.target.value)} maxLength={120} placeholder="เช่น สยามพารากอน, บจก. สยามเทค บางนา" />
              </Field>

              {/* จอเล็กใช้ปุ่มในแถบด้านล่างแทน — ไม่แสดงปุ่มซ้ำ */}
              <div className="hidden space-y-4 lg:block">
                <Button block size="lg" disabled={!ready || unchanged} onClick={openReview}>
                  {editing ? 'ตรวจสอบการแก้ไข' : 'ตรวจสอบและยืนยันการจอง'}
                </Button>
                {!selStart && <p className="text-center text-xs text-muted">เลือกช่วงเวลาจากตารางว่างหรือช่องเวลาด้านบน</p>}
                {unchanged && <p className="text-center text-xs text-muted">ยังไม่ได้แก้ไขข้อมูล</p>}
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* มือถือ: แถบสรุปติดด้านล่าง (เหนือ Bottom Tab Bar) */}
      <div className="fixed inset-x-0 z-30 border-t border-line bg-white/95 px-4 py-3 backdrop-blur web:bottom-0 app:bottom-[calc(4rem+env(safe-area-inset-bottom))] lg:hidden">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">{fmtDateShort(parseDateKey(dateKey))}{unchanged && ' · ยังไม่ได้แก้ไขข้อมูล'}</p>
            <p className={cn('truncate font-semibold', conflict || isPast || invalidRange || clash ? 'text-red-600' : '')}>
              {selStart && selEnd ? `${start}–${end} น.` : 'ยังไม่ได้เลือกเวลา'}
              {conflict ? ' · ชนคิว' : clash ? CLASH_SHORT[clash.kind] : ''}
            </p>
          </div>
          <Button
            disabled={unchanged}
            onClick={() => {
              if (car.status !== 'available') { setPickerBranch(null); setCarPickerOpen(true) }
              else if (ready) openReview()
              else document.getElementById(selStart ? 'booking-form' : 'availability')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          >
            {car.status !== 'available' ? 'เลือกรถคันอื่น' : ready ? (editing ? 'บันทึกการแก้ไข' : 'ยืนยันการจอง') : selStart ? 'กรอกรายละเอียด' : 'เลือกเวลา'}
          </Button>
        </div>
      </div>

      <Modal open={carPickerOpen} onClose={() => setCarPickerOpen(false)} title="เลือกรถคันใหม่" size="lg">
        <BranchSelect branches={branches} value={pickerBranchId} onChange={changePickerBranch} className="mb-3" />
        {pickerCars.length > 0 ? (
          <div className="space-y-2">
            <p className="mb-3 text-sm text-muted">วัน เวลา และรายละเอียดที่กรอกไว้จะยังคงอยู่</p>
            {pickerCars.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                onClick={() => changeCar(candidate.id)}
                className="flex w-full items-center gap-3 rounded-xl border border-line p-3 text-left transition-colors hover:border-brand/40 hover:bg-paper"
              >
                <CarImage car={candidate} className="size-16 shrink-0 rounded-lg" iconClassName="size-6" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{carName(candidate)}</span>
                  <span className="mt-0.5 block text-sm text-muted">
                    <span className="num">{candidate.plate}</span> · {[candidate.fuel, gearLabel(candidate), `${candidate.seats} ที่นั่ง`].filter(Boolean).join(' · ')}
                    {pickerBranchId === ALL_BRANCHES && branchName(candidate.branchId) && <span className="block truncate text-[13px]">{branchName(candidate.branchId)}</span>}
                  </span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-muted" />
              </button>
            ))}
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-muted">{pickerBranchId === ALL_BRANCHES ? 'ไม่มีรถคันอื่นที่พร้อมให้จอง' : 'สาขานี้ไม่มีรถคันอื่นที่พร้อมให้จอง ลองเลือกสาขาอื่น'}</p>
        )}
      </Modal>

      {/* ยืนยันการจอง: สรุป + กติกา */}
      <Modal
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        title={editing ? 'ยืนยันการแก้ไข' : 'ยืนยันการจอง'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setReviewOpen(false)}>แก้ไข</Button>
            <Button onClick={() => void submit()} loading={submitting} disabled={(needRules && !accepted) || (!!editing && !changes.length)} icon={Check}>
              {editing ? 'บันทึกการแก้ไข' : 'ยืนยันการจอง'}
            </Button>
          </>
        }
      >
        {selStart && selEnd && (
          <div className="space-y-5">
            {editing ? (
              <>
                <div>
                  <p className="mb-2 text-sm font-semibold">สิ่งที่เปลี่ยน</p>
                  <dl className="divide-y divide-line rounded-2xl border border-line">
                    {changes.map((c) => (
                      <div key={c.label} className="grid grid-cols-[6.5rem_1fr] gap-3 px-4 py-3 text-sm">
                        <dt className="text-muted">{c.label}</dt>
                        <dd className="min-w-0 break-words">
                          <span className="num inline-block max-w-full text-muted line-through decoration-muted/60">{c.from}</span>
                          <span aria-hidden className="mx-1.5 text-muted">→</span>
                          <span className="sr-only">เปลี่ยนเป็น</span>
                          <span className="num inline-block max-w-full font-semibold">{c.to}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className="flex items-start gap-3 rounded-xl bg-paper px-4 py-3 text-sm">
                  <span className="shrink-0 text-muted">หลังแก้ไข</span>
                  <span className="min-w-0 flex-1 leading-snug">
                    <span className="num block font-medium">{fmtRange(selStart, selEnd)}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
                      <Plate plate={car.plate} size="sm" />
                      {carName(car)}
                    </span>
                  </span>
                </div>
              </>
            ) : (
            <div className="rounded-2xl bg-paper p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="font-semibold">{carName(car)}</p>
                <Plate plate={car.plate} size="sm" />
              </div>
              <p className="mt-2 font-display text-lg font-semibold">{fmtRange(selStart, selEnd)}</p>
              <dl className="mt-3 space-y-1.5 text-sm">
                <SummaryRow label="ผู้ขับขี่" value={<span className="inline-flex items-center gap-1"><UserRound className="size-3.5" />{driver?.name}{forOther && ' (จองแทน)'}</span>} />
                <SummaryRow label="วัตถุประสงค์" value={purpose} />
                <SummaryRow label="ผู้โดยสาร" value={`${passengers} คน`} />
                <SummaryRow label="ปลายทาง" value={destText.trim() || 'ไม่ระบุ'} />
                {carBranch && <SummaryRow label="สาขา" value={carBranch} />}
                <SummaryRow label="จุดจอด / กุญแจ" value={carSpot(car) || 'ยังไม่ระบุจุดจอด'} />
              </dl>
            </div>
            )}
            {needRules && (
              <>
                <div>
                  <p className="mb-3 font-semibold">กติกาการใช้รถ</p>
                  {editing && <p className="-mt-2 mb-3 text-[13px] text-muted">เปลี่ยนผู้ขับขี่ — ผู้ขับคนใหม่ต้องรับทราบกติกา</p>}
                  <BookingRules settings={cfg} />
                </div>
                <label className="flex items-start gap-3 rounded-xl border border-line p-3">
                  <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5 size-5 accent-[#141413]" />
                  <span className="text-sm">ฉันได้อ่านและยอมรับกติกาการใช้รถ รวมถึงความรับผิดชอบใบสั่งที่เกิดขึ้นระหว่างใช้รถ</span>
                </label>
              </>
            )}
            <ErrorText>{error}</ErrorText>
            {returnId && (
              <LinkButton to={`/trip/${returnId}`} variant="secondary" size="sm" className="mt-2">
                ไปคืนรถ
              </LinkButton>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

/** ชื่อวันแบบย่อ (อา.–ส.) ให้ปุ่มเลือกวันพอดีหนึ่งแถวบนมือถือ */
const WEEKDAY = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.']

function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-28 shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 font-medium break-words">{value}</dd>
    </div>
  )
}

/** ผู้ขับมีรถที่ยังไม่คืน / จองเวลาทับอยู่แล้ว — แจ้งตั้งแต่ตอนเลือก */
const CLASH_SHORT: Record<DriverClash['kind'], string> = { overdue: ' · ยังไม่คืนรถ', in_use: ' · ใช้รถอยู่', booked: ' · จองซ้อน' }

function ClashNotice({ clash }: { clash: DriverClash }) {
  return (
    <div role="alert" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 leading-snug text-red-700">
      <p className="min-w-0 flex-1 basis-56">
        <span className="block text-[13px] font-semibold">{clash.title}</span>
        <span className="mt-0.5 block text-[12px] text-red-700/85">{clash.detail}</span>
      </p>
      {clash.returnBookingId && (
        <Link to={`/trip/${clash.returnBookingId}`} className="shrink-0 rounded-full bg-white px-3.5 py-2 text-[12px] font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-100">
          ไปคืนรถ
        </Link>
      )}
    </div>
  )
}
