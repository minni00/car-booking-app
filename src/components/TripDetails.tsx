import { AlertTriangle, ExternalLink, ImageIcon, MapPin, Receipt, StickyNote } from 'lucide-react'
import type { ReactNode } from 'react'
import { fmtDateTime } from '../lib/date'
import { cn, fmtBaht } from '../lib/format'
import { fuelLogs } from '../lib/fuel'
import { EXPENSE_KIND_LABEL, expensesOf } from '../lib/expense'
import { ExpenseList } from './ExpensePanel'
import type { Attachment, Booking, GeoPoint, RoadIssue, TripIssue } from '../types'
import { hasCoords } from '../types'
import { AttachmentThumb, AttachmentViewer } from './Attachments'
import { LazyTripMap } from './LazyMap'

/** สีหมุดแต่ละจุด (ใช้ทั้งบนแผนที่และรายการ) */
export const COLORS = { pickup: '#0EA5E9', start: '#059669', destination: '#E0A800', end: '#003D7C' }

const sameSpot = (a?: GeoPoint | null, b?: GeoPoint | null) => !!a && !!b && Math.abs(a.lat - b.lat) < 0.0002 && Math.abs(a.lng - b.lng) < 0.0002
export const coords = (p: GeoPoint) => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`
export const mapsUrl = (p: GeoPoint) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`

export interface Spot {
  key: keyof typeof COLORS
  label: string
  point: GeoPoint
  time?: string
  note?: string
}

/** จุดต่าง ๆ ของรายการ เรียงตามลำดับเวลา — ข้ามจุดขึ้นรถถ้าเป็นที่เดียวกับจุดเริ่มใช้รถ */
export function tripSpots(b: Booking): Spot[] {
  const out: Spot[] = []
  if (b.pickupPin && !sameSpot(b.pickupPin, b.startGps)) out.push({ key: 'pickup', label: 'จุดขึ้นรถ (ปักหมุดตอนจอง)', point: b.pickupPin })
  if (b.startGps) out.push({ key: 'start', label: 'จุดเริ่มใช้รถ (GPS)', point: b.startGps, time: b.actualStart })
  if (hasCoords(b.destination)) out.push({ key: 'destination', label: 'ปลายทาง', point: b.destination })
  if (b.endGps) out.push({ key: 'end', label: 'จุดคืนรถ (GPS)', point: b.endGps, time: b.actualEnd, note: b.returnParkingSpot ? `จอด ${b.returnParkingSpot}` : undefined })
  return out
}

function Section({ icon: Icon, title, children, empty }: { icon: typeof MapPin; title: string; children?: ReactNode; empty?: string }) {
  return (
    <section>
      <h3 className="mb-2.5 flex items-center gap-2 text-[15px] font-semibold">
        <Icon className="size-4 text-brand" strokeWidth={1.8} />
        {title}
      </h3>
      {children || <p className="rounded-xl border border-dashed border-line px-4 py-3 text-sm text-muted">{empty}</p>}
    </section>
  )
}

export function Photo({ attachment, label }: { attachment: Attachment; label: string }) {
  return (
    <figure className="min-w-0">
      <AttachmentViewer attachment={attachment} title={label} className="block w-full">
        <AttachmentThumb attachment={attachment} className="aspect-[4/3] h-auto w-full border border-line" />
      </AttachmentViewer>
      <figcaption className="mt-1 truncate text-[12px] text-muted">{label}</figcaption>
    </figure>
  )
}

export function IssueCard({ issue, when, time }: { issue: TripIssue | RoadIssue; when: string; time?: string }) {
  const acc = 'kind' in issue && issue.kind === 'accident' ? (issue.accident ?? { injured: false }) : null
  return (
    <div className={cn('rounded-xl border p-4', acc ? 'border-red-300 bg-red-50/60' : 'border-amber-300 bg-amber-50/60')}>
      <p className={cn('flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm font-semibold', acc ? 'text-red-800' : 'text-amber-900')}>
        {when}
        {time && <span className={cn('num text-[12px] font-normal', acc ? 'text-red-800/80' : 'text-amber-800/80')}>{fmtDateTime(time)}</span>}
      </p>
      {acc && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
          <dt className="text-muted">ผู้บาดเจ็บ</dt>
          <dd className={cn('font-medium', acc.injured && 'text-red-700')}>{acc.injured ? 'มีผู้บาดเจ็บ' : 'ไม่มี'}</dd>
          <dt className="text-muted">คู่กรณี</dt>
          <dd className="break-words">{acc.otherParty || 'ไม่มี / ไม่ระบุ'}</dd>
          <dt className="text-muted">เลขเคลม</dt>
          <dd className="num">{acc.claimNo || 'ยังไม่ได้รับ'}</dd>
          {acc.gps && (
            <>
              <dt className="text-muted">ที่เกิดเหตุ</dt>
              <dd>
                <a href={mapsUrl(acc.gps)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-brand">
                  เปิดแผนที่ <ExternalLink className="size-3.5" />
                </a>
              </dd>
            </>
          )}
        </dl>
      )}
      <p className="mt-1 text-sm leading-[1.65] break-words whitespace-pre-line text-ink/90">{issue.note || '—'}</p>
      {issue.photos.length > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {issue.photos.map((p, i) => (
            <AttachmentViewer key={p.id} attachment={p} title={`${when} · รูปที่ ${i + 1}`} className="block w-full">
              <AttachmentThumb attachment={p} className={cn('aspect-square h-auto w-full border', acc ? 'border-red-200' : 'border-amber-200')} />
            </AttachmentViewer>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * รายละเอียดการใช้รถ: ตำแหน่ง (จุดขึ้นรถ / เริ่ม / ปลายทาง / คืนรถ) + แผนที่, ปัญหาที่แจ้งพร้อมรูป และรูปถ่าย
 * ใช้ทั้งหน้าสรุปรายการของผู้ใช้ และหน้าบันทึกการใช้รถของแอดมิน
 */
export function TripDetails({ booking: b, className }: { booking: Booking; className?: string }) {
  const spots = tripSpots(b)
  const issues: Array<[string, TripIssue, string | undefined]> = []
  if (b.startIssue) issues.push(['แจ้งตอนเริ่มใช้รถ', b.startIssue, b.actualStart])
  for (const [i, r] of (b.roadIssues ?? []).entries()) issues.push([`${r.kind === 'accident' ? 'อุบัติเหตุ' : 'แจ้งรถเสีย/มีปัญหา'} ระหว่างใช้รถ${(b.roadIssues?.length ?? 0) > 1 ? ` #${i + 1}` : ''}`, r, r.at])
  if (b.endIssue) issues.push(['แจ้งตอนคืนรถ', b.endIssue, b.actualEnd])
  const photos: Array<[Attachment, string]> = [
    ...(b.startOdometerPhoto ? [[b.startOdometerPhoto, 'เลขไมล์ตอนเริ่ม'] as [Attachment, string]] : []),
    ...(b.endOdometerPhoto ? [[b.endOdometerPhoto, 'เลขไมล์ตอนคืน'] as [Attachment, string]] : []),
    ...(b.startPhotos ?? []).map((p, i) => [p, `รูปรถก่อนใช้ ${i + 1}`] as [Attachment, string]),
    ...(b.endPhotos ?? []).map((p, i) => [p, `รูปรถหลังใช้ ${i + 1}`] as [Attachment, string]),
    ...fuelLogs(b).flatMap((f) => [
      ...(f.slip ? [[f.slip, `ใบเสร็จน้ำมัน ${fmtBaht(f.amount)}`] as [Attachment, string]] : []),
      ...(f.odometerPhoto ? [[f.odometerPhoto, `ไมล์ตอนเติม${f.mileage != null ? ` ${f.mileage.toLocaleString('th-TH')}` : ''}`] as [Attachment, string]] : []),
    ]),
    ...expensesOf(b).flatMap((e) => (e.slip ? [[e.slip, `ใบเสร็จ${EXPENSE_KIND_LABEL[e.kind]} ${fmtBaht(e.amount)}`] as [Attachment, string]] : [])),
  ]

  return (
    <div className={cn('space-y-6', className)}>
      {(b.startNote || b.endNote) && (
        <Section icon={StickyNote} title="หมายเหตุ">
          <dl className="space-y-2.5 rounded-xl border border-line px-3.5 py-3 text-sm">
            {b.startNote && <div><dt className="text-[12px] text-muted">ตอนเริ่มใช้รถ</dt><dd className="mt-0.5 break-words whitespace-pre-line">{b.startNote}</dd></div>}
            {b.endNote && <div><dt className="text-[12px] text-muted">ตอนคืนรถ{(b.overdueMinutes ?? 0) > 0 && ' · เหตุผลที่คืนเกินเวลา'}</dt><dd className="mt-0.5 break-words whitespace-pre-line">{b.endNote}</dd></div>}
          </dl>
        </Section>
      )}
      {expensesOf(b).length > 0 && (
        <Section icon={Receipt} title="ค่าทางด่วน / ที่จอดรถ">
          <ExpenseList logs={expensesOf(b)} />
        </Section>
      )}
      {/* ตำแหน่ง — มีเฉพาะรายการเก่าที่เคยบันทึกไว้ */}
      {spots.length > 0 && <Section icon={MapPin} title="ตำแหน่ง" empty="ไม่ได้บันทึกตำแหน่งในรายการนี้">
        {spots.length > 0 && (
          <div className="space-y-3">
            <LazyTripMap points={spots.map((s) => ({ point: s.point, label: s.label, color: COLORS[s.key] }))} />
            <ol className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {spots.map((s) => (
                <li key={s.key} className="flex items-start gap-3 px-3.5 py-3">
                  <span className="mt-1.5 size-2.5 shrink-0 rounded-full ring-2 ring-white" style={{ background: COLORS[s.key], boxShadow: `0 0 0 1px ${COLORS[s.key]}` }} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] text-muted">
                      {s.label}
                      {s.time && <span className="num">{fmtDateTime(s.time)}</span>}
                    </p>
                    <p className="mt-0.5 text-sm leading-snug font-medium break-words">{s.point.label && !s.point.label.startsWith('ปักหมุด ') ? s.point.label : coords(s.point)}</p>
                    {s.note && <p className="mt-0.5 text-[13px] text-muted">{s.note}</p>}
                  </div>
                  <a href={mapsUrl(s.point)} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-brand hover:bg-brand-soft" aria-label={`เปิด${s.label}ใน Google Maps`}>
                    แผนที่ <ExternalLink className="size-3.5" />
                  </a>
                </li>
              ))}
            </ol>
          </div>
        )}
      </Section>}

      <Section icon={AlertTriangle} title="แจ้งปัญหา / รอยบนรถ" empty="ไม่มีการแจ้งปัญหาในรายการนี้">
        {issues.length > 0 && (
          <div className="space-y-3">
            {issues.map(([when, issue, time]) => (
              <IssueCard key={when} issue={issue} when={when} time={time} />
            ))}
          </div>
        )}
      </Section>

      <Section icon={ImageIcon} title="รูปถ่าย" empty="ไม่มีรูปถ่ายในรายการนี้">
        {photos.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {photos.map(([p, label]) => (
              <Photo key={p.id + label} attachment={p} label={label} />
            ))}
          </div>
        )}
      </Section>
    </div>
  )
}

