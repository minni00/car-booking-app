import { ArrowRight, MapPin, Search, Star, Wrench } from 'lucide-react'
import { useCurrentUser } from '../context/AuthContext'
import { favFirst, useFavoriteCars } from '../lib/favorites'
import { useState } from 'react'
import { ALL_BRANCHES, BranchSelect } from '../components/BranchSelect'
import { CarImage } from '../components/CarImage'
import { CarStatusBadge } from '../components/StatusBadge'
import { EmptyState, Input, Loading, PageHeader, Segmented } from '../components/ui'
import { daysUntil, fmtTime } from '../lib/date'
import { cn } from '../lib/format'
import { useBookingBranch } from '../lib/bookingBranch'
import { useQuery } from '../lib/useQuery'
import { Link } from '../router'
import { bookingService } from '../services/bookingService'
import { branchService } from '../services/branchService'
import { carName, carService, carSpot, gearLabel, maintenanceNote } from '../services/carService'
import { closedCarIds, fmtOverdue, isInUse, overdueMs, pickupState } from '../services/overdueRules'
import { settingsService } from '../services/settingsService'
import { userService } from '../services/userService'
import type { Car } from '../types'
import { LoadFailed } from '../components/LoadErrorBar'

type Filter = 'all' | 'available' | 'maintenance'

export function FleetPage() {
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const user = useCurrentUser()
  const fav = useFavoriteCars(user.id)
  const { data, loading, error: loadError } = useQuery(async () => {
    const [cars, bookings, branches, settings, users] = await Promise.all([carService.list(), bookingService.listActive(), branchService.list(), settingsService.get(), userService.list()])
    const now = Date.now()
    // รถคันเดียวกันมีทั้งคนกำลังใช้และคิวที่ถึงเวลา → แสดงคนที่กำลังใช้ (เรียงคิวรอไว้ก่อน ให้รายการที่ใช้อยู่ทับ)
    const current = new Map(
      bookings
        .filter((b) => isInUse(b) || (b.status === 'upcoming' && new Date(b.start).getTime() <= now && new Date(b.end).getTime() > now))
        .sort((a, b) => Number(isInUse(a)) - Number(isInUse(b)))
        .map((b) => [b.carId, b] as const),
    )
    // คิวที่ถึงเวลารับรถแล้วแต่ยังไม่มารับ → นับถอยหลังก่อนปล่อยคิว (กติกาเดียวกับ No-Show)
    const pickupCtx = await bookingService.pickupContext([...current.values()])
    return { cars, current, users, pickupCtx, noShowMinutes: settings.noShowMinutes, branches, serviceIntervalKm: settings.serviceIntervalKm }
  })
  const [branchId, setBranchId] = useBookingBranch(data?.branches)

  if (!data) return loadError && !loading ? <LoadFailed message={loadError} /> : <Loading />

  const allBranches = branchId === ALL_BRANCHES
  const branchName = (id?: string | null) => data.branches.find((b) => b.id === id)?.name
  // รถในสาขาที่เลือก
  const branchCars = allBranches ? data.cars : data.cars.filter((c) => c.branchId === branchId)
  const counts = {
    all: branchCars.length,
    available: branchCars.filter((c) => c.status === 'available').length,
    maintenance: branchCars.filter((c) => c.status === 'maintenance').length,
  }
  const term = q.trim().toLowerCase()
  // รถที่ปักหมุด (ใช้บ่อย) อยู่บนสุด
  const cars = favFirst(
    branchCars.filter((c) => filter === 'all' || c.status === filter).filter((c) => !term || `${c.plate} ${c.brand} ${c.model} ${gearLabel(c)}`.toLowerCase().includes(term)),
    fav.ids,
  )

  return (
    <div>
      <PageHeader title="เลือกรถ" subtitle="แตะรถเพื่อดูตารางว่างรายชั่วโมงและจอง" />

      {/* มือถือ / iPad: ตัวกรองแถวบน */}
      <div className="mb-5 flex flex-col gap-2.5 border-b border-line pb-5 sm:mb-6 sm:gap-3 sm:pb-6 md:grid md:grid-cols-2 lg:hidden">
        <BranchSelect branches={data.branches} value={branchId} onChange={setBranchId} className="w-full" />
        <Segmented
          value={filter}
          onChange={setFilter}
          className="w-full md:order-3 md:col-span-2"
          options={[
            { value: 'all', label: <>ทั้งหมด <span className="num ml-1 text-muted">{counts.all}</span></> },
            { value: 'available', label: <>ว่าง <span className="num ml-1 text-muted">{counts.available}</span></> },
            { value: 'maintenance', label: <>ซ่อมบำรุง <span className="num ml-1 text-muted">{counts.maintenance}</span></> },
          ]}
        />
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ทะเบียน หรือรุ่นรถ" className="pl-9" />
        </div>
      </div>

      {/* คอมพิวเตอร์: ตัวกรองด้านซ้าย (ติดตามเมื่อเลื่อน) + รายการรถด้านขวา */}
      <div className="lg:grid lg:grid-cols-[264px_minmax(0,1fr)] lg:items-start lg:gap-10 xl:gap-12">
      <aside className="sticky top-8 hidden space-y-6 lg:block" aria-label="ตัวกรองรถ">
        <div>
          <p className="mb-2 text-[12px] font-medium tracking-wide text-muted">สาขา</p>
          <BranchSelect branches={data.branches} value={branchId} onChange={setBranchId} className="w-full" />
        </div>
        <div>
          <p className="mb-2 text-[12px] font-medium tracking-wide text-muted">ค้นหา</p>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ทะเบียน หรือรุ่นรถ" className="pl-9" />
          </div>
        </div>
        <div>
          <p className="mb-2 text-[12px] font-medium tracking-wide text-muted">สถานะ</p>
          <div className="flex flex-col gap-0.5">
            {([['all', 'ทั้งหมด', counts.all], ['available', 'ว่าง พร้อมจอง', counts.available], ['maintenance', 'ซ่อมบำรุง', counts.maintenance]] as const).map(([v, label, n]) => (
              <button
                key={v}
                type="button"
                onClick={() => setFilter(v)}
                aria-pressed={filter === v}
                className={cn('flex h-10 items-center justify-between rounded-xl px-3 text-[14px] transition-colors', filter === v ? 'bg-brand-soft font-semibold text-brand' : 'text-ink/75 hover:bg-paper hover:text-ink')}
              >
                {label}
                <span className="num text-[13px] text-muted">{n}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="border-t border-line pt-5">
          <p className="mb-2.5 text-[12px] font-medium tracking-wide text-muted">สีสถานะ เช็กระยะ / พ.ร.บ. / ประกัน</p>
          <ul className="space-y-1.5 text-[13px] text-ink/80">
            <li className="flex items-center gap-2"><span className="size-2 rounded-full bg-emerald-500" />ปกติ</li>
            <li className="flex items-center gap-2"><span className="size-2 rounded-full bg-amber-500" />ใกล้ครบ (≤1,000 กม. / 30 วัน)</li>
            <li className="flex items-center gap-2"><span className="size-2 rounded-full bg-red-500" />เลยกำหนด / หมดอายุ</li>
          </ul>
        </div>
      </aside>

      <div className="min-w-0">
      <p className="mb-4 hidden text-[14px] text-muted lg:block">
        พบ <b className="num font-semibold text-ink">{cars.length}</b> คัน{allBranches ? ' · ทุกสาขา' : ` · ${branchName(branchId) ?? ''}`}
      </p>
      {cars.length === 0 ? (
        branchCars.length === 0 ? (
          <EmptyState title="สาขานี้ยังไม่มีรถให้จอง" description="เลือกสาขาอื่น หรือเลือก “ทุกสาขา” เพื่อดูรถทั้งหมด" />
        ) : (
          <EmptyState title="ไม่พบรถตามเงื่อนไข" description="ลองเปลี่ยนตัวกรองหรือคำค้นหา" />
        )
      ) : (
        <div className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:gap-x-5 sm:gap-y-8 sm:divide-y-0 lg:gap-x-6 xl:grid-cols-3">
          {cars.map((car) => {
            const cur = data.current.get(car.id)
            const pickup = cur ? pickupState(cur, data.pickupCtx, data.noShowMinutes, undefined, closedCarIds(data.cars)) : null
            const pickupDue = pickup?.kind === 'due' ? pickup : null
            const mine = !!cur && (cur.bookedById === user.id || cur.driverId === user.id)
            // ใครรอใช้ / กำลังใช้รถคันนี้ — แสดงชื่อผู้ขับ (ไม่พบ → ผู้จอง)
            const who = !cur ? '' : mine ? 'คุณ' : (data.users.find((u) => u.id === cur.driverId) ?? data.users.find((u) => u.id === cur.bookedById))?.name ?? 'พนักงาน'
            const bookable = car.status === 'available'
            const body = (
              <>
                {/* รูปรถ: มือถือเป็นรูปย่อซ้าย (รายการแบบแอป) / iPad+ รูปเต็มความกว้าง 16:9 */}
                {/* iPad+: กว้างเต็มการ์ดเสมอ (self-stretch) — รถที่ไม่มีรูปได้กรอบ 16:9 เท่ารูปจริง ข้อความไม่เลื่อนขึ้น */}
                <div className="relative w-[7.5rem] shrink-0 self-start overflow-hidden rounded-xl bg-paper sm:w-full sm:self-stretch sm:rounded-2xl">
                  <CarImage
                    car={car}
                    full
                    className={cn('h-[84px] w-full object-cover object-center transition-transform duration-300 sm:aspect-[16/9] sm:h-auto', bookable && 'group-hover:scale-[1.03]')}
                    iconClassName="size-8 sm:size-10"
                  />
                  <span className="num absolute top-2 left-2 hidden rounded-[4px] border-[1.5px] border-ink bg-white px-1.5 py-0.5 text-[12px] font-semibold sm:inline">{car.plate}</span>
                </div>

                {/* รายละเอียด: 3 บรรทัดกระชับ */}
                <div className="min-w-0 flex-1 sm:mt-2 sm:flex sm:flex-col sm:px-0.5">
                  <div className="flex items-start justify-between gap-2 sm:items-center sm:gap-3">
                    <p className="line-clamp-2 text-[15px] leading-snug font-semibold break-words sm:line-clamp-1 sm:text-[16px]">{carName(car)}</p>
                    <CarStatusBadge car={car} inUse={!!cur && isInUse(cur)} overdue={cur?.status === 'overdue'} pickupDue={!!pickupDue || (cur?.status === 'upcoming')} />
                  </div>
                  {/* สเปก: มือถือแยก 2 บรรทัดตายตัว (ทะเบียน · ไมล์ / เชื้อเพลิง · เกียร์ · ที่นั่ง) — iPad+ บรรทัดเดียว */}
                  <p className="num mt-0.5 text-[12.5px] leading-snug text-muted sm:text-[13px]">
                    <span className="block sm:inline">
                      <span className="font-medium text-ink/80 sm:hidden">{car.plate} · </span>
                      {car.mileage.toLocaleString('th-TH')} กม.<span className="max-sm:hidden"> · </span>
                    </span>
                    <span className="whitespace-nowrap">{car.fuel}</span>{gearLabel(car) && <> · <span className="whitespace-nowrap">{gearLabel(car)}</span></>} · <span className="whitespace-nowrap">{car.seats} ที่<span className="max-sm:hidden">นั่ง</span></span>
                  </p>
                  {/* จุดจอด + กุญแจ เต็มความกว้าง · สาขาบรรทัดถัดไป · มือถือแตะทั้งการ์ดเพื่อจอง (ไม่มีปุ่มบีบข้อความ) */}
                  <div className="mt-1.5 flex items-start justify-between gap-3 text-[13px]">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-start gap-1 text-muted">
                        <MapPin className="mt-[3px] size-3.5 shrink-0" strokeWidth={1.75} />
                        <span className="leading-snug break-words">{bookable && cur?.status === 'overdue' ? <span className="font-medium text-red-600">{who} ยังไม่คืนรถ · <span className="whitespace-nowrap">เกินกำหนด {fmtOverdue(overdueMs(cur))}</span></span> : bookable && cur?.status === 'upcoming' ? <span className="font-medium text-amber-700">{mine ? 'คุณจองไว้' : <>{who} รอรับรถ</>}{pickupDue && <> · <span className="whitespace-nowrap">{mine ? 'เริ่มใช้รถภายใน' : 'ปล่อยคิวใน'} {fmtOverdue(pickupDue.msLeft + 60_000 - 1)}</span></>}</span> : bookable && cur ? <><span className="font-medium text-ink">{who} กำลังใช้</span> · <span className="whitespace-nowrap">ถึง {fmtTime(cur.end)} น.</span></> : carSpot(car) || 'ยังไม่ระบุจุดจอด'}</span>
                      </p>
                      {/* ปิดซ่อม: บอกว่าซ่อมอะไร · คาดว่าพร้อมเมื่อไร (แอดมินกรอกตอนปิด) */}
                      {maintenanceNote(car) && (
                        <p className="mt-0.5 flex items-start gap-1 font-medium text-amber-800">
                          <Wrench className="mt-[3px] size-3.5 shrink-0" strokeWidth={1.75} />
                          <span className="leading-snug break-words">{maintenanceNote(car)}</span>
                        </p>
                      )}
                      {allBranches && branchName(car.branchId) && <p className="mt-0.5 pl-[18px] text-[12px] leading-snug break-words text-muted/80">{branchName(car.branchId)}</p>}
                    </div>
                    {bookable ? (
                      <span className="flex shrink-0 items-center gap-1 font-semibold text-brand max-sm:hidden">
                        จอง <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    ) : (
                      <span className="shrink-0 text-muted max-sm:hidden">ปิดจองชั่วคราว</span>
                    )}
                  </div>
                  {/* iPad+: กล่องเช็กระยะ/พ.ร.บ./ประกันชิดล่าง ตรงแนวเดียวกันทุกการ์ดในแถว */}
                  <div className="sm:mt-auto">
                    <CarHealth car={car} intervalKm={data.serviceIntervalKm} />
                  </div>
                </div>
              </>
            )
            const pinned = fav.isFav(car.id)
            return (
              <div key={car.id} className="group/card relative py-3.5 first:pt-0 sm:py-0">
                {bookable ? (
                  <Link to={`/book/${car.id}`} className="group flex gap-3 sm:h-full sm:flex-col sm:gap-0">
                    {body}
                  </Link>
                ) : (
                  <div className="flex gap-3 opacity-60 sm:h-full sm:flex-col sm:gap-0">{body}</div>
                )}
                {/* ปักหมุดรถที่ใช้บ่อย → ขึ้นบนสุด (ปุ่มแยกจากลิงก์จอง) */}
                <button
                  type="button"
                  onClick={() => fav.toggle(car.id)}
                  aria-pressed={pinned}
                  aria-label={pinned ? `เลิกปักหมุด ${car.plate}` : `ปักหมุด ${car.plate} เป็นรถที่ใช้บ่อย`}
                  title={pinned ? 'เลิกปักหมุด' : 'ปักหมุดรถที่ใช้บ่อย'}
                  className="absolute top-[1.125rem] left-[5.25rem] grid size-8 place-items-center rounded-full bg-white/95 shadow-[0_1px_4px_rgba(0,0,0,0.18)] transition-transform active:scale-90 group-first/card:top-1 sm:top-2.5 sm:right-2.5 sm:left-auto sm:group-first/card:top-2.5"
                >
                  <Star className={cn('size-[17px]', pinned ? 'fill-sun text-amber-500' : 'text-ink/45')} strokeWidth={2} />
                </button>
              </div>
            )
          })}
        </div>
      )}
      </div>
      </div>
    </div>
  )
}

type Level = 'ok' | 'soon' | 'overdue'
const LEVEL_DOT: Record<Level, string> = { ok: 'bg-emerald-500', soon: 'bg-amber-500', overdue: 'bg-red-500' }
const LEVEL_TEXT: Record<Level, string> = { ok: 'text-ink/80', soon: 'text-amber-700', overdue: 'text-red-600' }

/** วันหมดอายุแบบสั้น เช่น 12 มี.ค. 70 */
const fmtExpiry = (key: string) => new Date(`${key}T00:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' })

/** สถานะเอกสาร: หมดอายุแล้ว / ภายใน 30 วัน / ปกติ (เกณฑ์เดียวกับการแจ้งเตือนในหน้าแอดมิน) */
function docStatus(expiry: string): { level: Level; text: string } {
  if (!expiry) return { level: 'ok', text: '—' }
  const d = daysUntil(expiry)
  if (d < 0) return { level: 'overdue', text: `หมดแล้ว ${fmtExpiry(expiry)}` }
  if (d <= 30) return { level: 'soon', text: `อีก ${d} วัน` }
  return { level: 'ok', text: fmtExpiry(expiry) }
}

/** เช็กระยะ / พ.ร.บ. / ประกัน ของรถแต่ละคัน */
function CarHealth({ car, intervalKm }: { car: Car; intervalKm: number }) {
  const left = car.lastServiceMileage + (car.serviceIntervalKm || intervalKm) - car.mileage
  const service: { level: Level; text: string } =
    left <= 0 ? { level: 'overdue', text: `เลย ${Math.abs(left).toLocaleString('th-TH')} กม.` } : { level: left <= 1000 ? 'soon' : 'ok', text: `อีก ${left.toLocaleString('th-TH')} กม.` }
  const items: Array<[string, { level: Level; text: string }]> = [
    ['เช็กระยะ', service],
    ['พ.ร.บ.', docStatus(car.actExpiry)],
    ['ประกัน', docStatus(car.insurance.expiry)],
  ]
  const warn = items.filter(([, st]) => st.level !== 'ok')
  return (
    <>
    {/* มือถือ: แสดงเฉพาะรายการที่ใกล้ครบ/เลยกำหนด (ปกติทั้งหมด = ไม่แสดง) */}
    {warn.length > 0 && (
      <p className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[12px] sm:hidden">
        {warn.map(([label, st]) => (
          <span key={label} className={cn('inline-flex items-center gap-1 font-medium', LEVEL_TEXT[st.level])}>
            <span className={cn('size-1.5 rounded-full', LEVEL_DOT[st.level])} />
            {label} {st.text}
          </span>
        ))}
      </p>
    )}
    <dl className="mt-2.5 hidden grid-cols-3 divide-x divide-line rounded-xl border border-line bg-paper/60 sm:grid">
      {items.map(([label, st]) => (
        <div key={label} className="min-w-0 px-2 py-2 2xl:px-2.5">
          <dt className="flex items-center gap-1.5 text-[11px] text-muted">
            <span className={cn('size-1.5 shrink-0 rounded-full', LEVEL_DOT[st.level])} />
            {label}
          </dt>
          <dd className={cn('num mt-0.5 text-[11.5px] leading-snug font-medium 2xl:text-[12px]', LEVEL_TEXT[st.level])} title={st.text}>
            {st.text}
          </dd>
        </div>
      ))}
    </dl>
    </>
  )
}
