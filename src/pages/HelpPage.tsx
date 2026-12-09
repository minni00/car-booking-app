import { ArrowLeft, ChevronDown, Phone, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Input, PageHeader } from '../components/ui'
import { cn } from '../lib/format'
import { useQuery } from '../lib/useQuery'
import { Link } from '../router'
import { useAuth } from '../context/AuthContext'
import { fleetContact, settingsService } from '../services/settingsService'
import { userService } from '../services/userService'
import type { Settings } from '../types'

type Faq = { q: string; a: string }
type Group = { title: string; items: Faq[] }

/** คำถามที่พบบ่อย — ตัวเลขกติกาดึงจากการตั้งค่าจริง (Buffer / No-Show / เวลาเปิดจอง) */
function groups(s: Settings, staff: boolean): Group[] {
  const day = `${String(s.dayStartHour).padStart(2, '0')}:00–${String(s.dayEndHour).padStart(2, '0')}:00 น.`
  return [
    {
      title: 'การจอง',
      items: [
        { q: 'จองรถยังไง', a: `เมนู "จองรถ" → เลือกรถ → แตะช่องเวลาเริ่มแล้วแตะเวลาสิ้นสุดในตารางว่าง → กรอกวัตถุประสงค์ → ตรวจสอบและยืนยัน จองได้ช่วง ${day}` },
        { q: 'ทำไมบางช่วงเวลาจองไม่ได้', a: `ช่องสีแดงคือมีคนจองแล้ว ระบบกันเวลาก่อน-หลังแต่ละคิว ${s.bufferMinutes} นาทีไว้สำหรับส่งมอบรถ จึงจองชิดคิวคนอื่นไม่ได้` },
        { q: 'จองแทนเพื่อนได้ไหม', a: 'ได้ เลือก "จองแทนเพื่อน" ที่ช่องผู้ขับขี่จริง ผู้ขับจะเห็นรายการในแอปของตัวเองและกดเริ่มใช้รถ แก้ไข หรือยกเลิกได้เหมือนคนจอง' },
        { q: 'จองแบบเดิมซ้ำทำยังไง', a: 'หน้า "การจอง" → แท็บประวัติ → กด "จองอีกครั้ง" ระบบเติมวัตถุประสงค์ ผู้ขับ และปลายทางให้ เลือกแค่เวลาใหม่' },
        { q: 'ปักหมุดรถที่ใช้บ่อย', a: 'แตะรูปดาวที่มุมรูปรถในหน้าเลือกรถ รถที่ปักหมุดจะขึ้นบนสุดทั้งหน้าเลือกรถและหน้าแรก (จำไว้ในเครื่องที่ใช้งาน)' },
        { q: 'ใบขับขี่หมดอายุ จองได้ไหม', a: 'ระบบยังให้จองได้ แต่จะเตือนตอนจองถ้าใบขับขี่ของผู้ขับหมดอายุแล้ว หรือจะหมดก่อนวันใช้รถ ต้องต่อใบขับขี่ให้เรียบร้อยก่อนขับ แล้วอัปเดตวันหมดอายุที่หน้าโปรไฟล์' },
        { q: 'แก้ไขหรือยกเลิกการจอง', a: 'หน้า "การจอง" → คิวจอง → กดแก้ไข หรือยกเลิก (ต้องเลือกเหตุผล) ยกเลิกได้จนกว่าจะเริ่มใช้รถ คิวจะว่างให้คนอื่นจองทันที' },
      ],
    },
    {
      title: 'วันใช้รถ',
      items: [
        { q: 'ถ้าไม่ไปรับรถตามเวลา', a: `ถ้าไม่กด "เริ่มใช้รถ" ภายใน ${s.noShowMinutes} นาทีหลังเวลาจอง ระบบตัดสิทธิ์ (No-Show) และปล่อยคิวให้คนอื่นอัตโนมัติ` },
        { q: 'เริ่มใช้รถต้องทำอะไรบ้าง', a: 'กดบันทึกตำแหน่งตอนอยู่ที่รถ กรอกเลขไมล์และถ่ายรูปหน้าปัด ถ่ายรูปรถก่อนใช้ (ไม่บังคับ) ถ้าพบรอยหรือปัญหาให้แจ้งพร้อมรูป จะได้ไม่ต้องรับผิดชอบความเสียหายเดิม' },
        { q: 'รถคันที่จองยังไม่ถูกคืน', a: 'แอปแจ้งเตือนและแสดงผู้ใช้ก่อนหน้า กด "รอรถคันนี้" หรือ "เปลี่ยนรถ" เป็นคันที่ว่างได้ ระหว่างรอไม่ถูกตัดสิทธิ์ No-Show' },
        { q: 'ขอขยายเวลาคืนรถ', a: 'หน้าระหว่างขับขี่ → ขอขยายเวลา +30 นาที / 1 ชม. / 2 ชม. อนุมัติทันทีถ้าไม่ชนคิวถัดไป' },
        { q: 'รถเสียหรือเกิดอุบัติเหตุ', a: 'หน้าระหว่างขับขี่ → "แจ้งรถเสีย/มีปัญหา" หรือ "อุบัติเหตุ" ระบบแจ้งแอดมินทันที อุบัติเหตุ: ดูแลความปลอดภัยก่อน มีผู้บาดเจ็บโทร 1669 โทรประกันจากปุ่มในแอป ถ่ายรูปที่เกิดเหตุ คู่กรณี และทะเบียน แล้วบันทึกเลขเคลม (ยังไม่มีเลขเคลมก็ส่งก่อนได้)' },
      ],
    },
    {
      title: 'คืนรถ',
      items: [
        { q: 'คืนรถต้องทำอะไรบ้าง', a: 'บันทึกตำแหน่งจุดคืน ระบุชั้น/เสาจอดและจุดคืนกุญแจ (ส่งต่อให้คนถัดไป) กรอกเลขไมล์พร้อมรูปหน้าปัด แล้วกดยืนยันคืนรถ' },
        { q: 'คืนรถช้ากว่ากำหนด', a: 'ระบบแจ้งเตือนคุณและแอดมิน และบังคับระบุเหตุผลตอนคืนรถ ถ้ารู้ว่าจะช้า ให้ขอขยายเวลาล่วงหน้า' },
        { q: 'ต้องเติมน้ำมันก่อนคืนไหม', a: 'ไม่ต้อง รถมีการเติมน้ำมันทุกสัปดาห์อยู่แล้ว ถ้าใกล้หมดระหว่างใช้รถ ให้เติมเท่าที่จำเป็นแล้วบันทึกพร้อมใบเสร็จ · ถ้าคืนรถตอนน้ำมันเหลือน้อย แจ้งในหมายเหตุตอนคืนรถ' },
      ],
    },
    {
      title: 'ค่าใช้จ่าย & การเบิก',
      items: [
        { q: 'บันทึกค่าน้ำมัน', a: 'ระหว่างใช้รถ กด "บันทึกการเติมน้ำมัน" ใส่ยอดเงิน เลขไมล์ รูปหน้าปัด และรูปใบเสร็จ บันทึกได้หลายครั้ง' },
        { q: 'ค่าทางด่วน / ที่จอดรถ', a: 'กด "บันทึกค่าทางด่วน / ที่จอดรถ" ในหน้าระหว่างขับขี่หรือตอนคืนรถ ถ้าจ่ายด้วย Easy Pass/บัตรบริษัท ไม่ต้องแนบใบเสร็จ ถ้าสำรองจ่ายต้องแนบรูปใบเสร็จ' },
        { q: 'สำรองจ่ายเบิกยังไง', a: 'รายการที่เลือก "สำรองจ่าย" จะรวมยอดให้ในหน้าสรุปการใช้รถและรายงานของฝ่ายบัญชี เก็บใบเสร็จตัวจริงไว้ยื่นเบิกตามขั้นตอนขององค์กร' },
        { q: 'ได้รับใบสั่งจราจร', a: 'ระบบจับคู่ใบสั่งกับผู้ขับตามเวลาที่เกิดเหตุ ดูได้ที่หน้า "การจอง" → แท็บใบสั่ง ผู้ขับเป็นผู้รับผิดชอบค่าปรับ' },
      ],
    },
    {
      title: 'บัญชี',
      items: [
        { q: 'อัปเดตเบอร์โทร / ใบขับขี่', a: 'หน้าโปรไฟล์ → แก้ไข ระบบเตือนล่วงหน้า 30 วันก่อนใบขับขี่หมดอายุ ชื่อ แผนก และอีเมล แก้ไขได้ที่แอดมิน' },
        { q: 'ไม่ได้รับการแจ้งเตือน', a: 'การแจ้งเตือนทั้งหมดอยู่ที่รูปกระดิ่งมุมบน (ระบบไม่ส่งอีเมล) เปิดอนุญาตการแจ้งเตือนของแอปในตั้งค่าเครื่อง เพื่อรับเตือนก่อนรับ-คืนรถ' },
        { q: 'แอปติดตามตำแหน่งของฉันไหม', a: 'ไม่ ระบบบันทึกพิกัดเฉพาะตอนที่คุณกดบันทึกจุดรับรถ จุดคืนรถ และจุดเกิดเหตุ ไม่ติดตามระหว่างขับ ใครเห็นข้อมูลอะไรบ้าง ดูได้ที่นโยบายความเป็นส่วนตัว' },
        { q: 'มือถือหาย / เลิกใช้เครื่องเดิม', a: 'แจ้งแอดมินหรือฝ่ายไอทีเพื่อระงับการเข้าถึงบัญชี ถ้ายังมีเครื่องอยู่ กด "ออกจากระบบ" ที่หน้าโปรไฟล์ก่อนส่งต่อเครื่อง' },
      ],
    },
    ...(staff
      ? [
          {
            title: 'สำหรับแอดมิน',
            items: [
              { q: 'ปิดไม่ให้จองรถชั่วคราว', a: 'เมนูแอดมิน → ข้อมูลรถ → ปิดสวิตช์ "เปิดจอง" ของรถคันนั้น ผู้ที่มีคิวจองอยู่จะได้รับแจ้งเตือนในแอปว่ารถไม่พร้อมใช้งาน' },
              { q: 'เปลี่ยนรถให้ผู้จอง', a: 'เมนูแอดมิน → บันทึกการใช้รถ → กด "เปลี่ยนรถ" ที่การจองที่ยังไม่เริ่มใช้รถ เลือกคันที่ว่างในช่วงเวลาเดียวกัน ผู้จองและผู้ขับจะได้รับแจ้งเตือน' },
              { q: 'สรุปค่าใช้จ่ายให้ฝ่ายบัญชี', a: 'บันทึกการใช้รถ → เลือกช่วงวันที่ → "สรุปตามแผนก" ดูค่าน้ำมัน ทางด่วน ที่จอด และยอดสำรองจ่ายที่ต้องคืนพนักงาน แล้วกด Export ส่งเป็นไฟล์ Excel' },
              { q: 'บันทึกใบสั่งจราจร', a: 'เมนูแอดมิน → ใบสั่ง → เพิ่มใบสั่ง เลือกรถและวันเวลาเกิดเหตุ ระบบจับคู่ผู้ขับที่ใช้รถช่วงนั้นให้อัตโนมัติ และผู้ขับเห็นใบสั่งในแอปของตัวเอง' },
              { q: 'ใบขับขี่พนักงานใกล้หมด', a: 'เมนูแอดมิน → รายชื่อ จะมีป้าย "ใบขับขี่ใกล้หมด" หรือ "หมดอายุ" ที่ชื่อพนักงาน แก้ไขเลขและวันหมดอายุแทนพนักงานได้' },
              { q: 'ปรับกติกา Buffer / No-Show / เวลาเปิดจอง', a: `เมนูแอดมิน → ตั้งค่า ตอนนี้ Buffer ${s.bufferMinutes} นาที · No-Show ${s.noShowMinutes} นาที · จองได้ ${day}` },
            ],
          },
        ]
      : []),
  ]
}

export function HelpPage() {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const { isAdmin } = useAuth()
  const { data } = useQuery(async () => {
    const [settings, users] = await Promise.all([settingsService.get(), userService.list()])
    return { settings, admin: fleetContact(settings, users) }
  })
  const all = useMemo(() => (data ? groups(data.settings, isAdmin) : []), [data, isAdmin])
  const needle = q.trim().toLowerCase()
  const shown = all.map((g) => ({ ...g, items: g.items.filter((f) => !needle || `${f.q} ${f.a}`.toLowerCase().includes(needle)) })).filter((g) => g.items.length)

  return (
    <div className="mx-auto max-w-3xl">
      <Link to="/profile" className="-my-2.5 mb-1.5 inline-flex items-center gap-1.5 py-2.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> โปรไฟล์
      </Link>
      <PageHeader title="คู่มือ & คำถามที่พบบ่อย" subtitle="วิธีใช้งาน FleetGo ตั้งแต่จองจนคืนรถ" />

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหา เช่น ขยายเวลา, ทางด่วน, No-Show" aria-label="ค้นหาคำถาม" className="pl-9" />
      </div>

      {!data ? null : shown.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed border-line px-5 py-10 text-center text-sm text-muted">ไม่พบคำถามที่ค้นหา ลองคำอื่น หรือติดต่อฝ่ายยานพาหนะด้านล่าง</p>
      ) : (
        <div className="mt-6 space-y-7">
          {shown.map((g) => (
            <section key={g.title}>
              <h2 className="mb-2 px-1 text-[13px] font-medium text-muted">{g.title}</h2>
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
                {g.items.map((f) => {
                  const id = `${g.title}-${f.q}`
                  const isOpen = open === id || !!needle
                  return (
                    <li key={id}>
                      <button type="button" onClick={() => setOpen(open === id ? null : id)} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors active:bg-paper md:hover:bg-paper/60">
                        <span className="min-w-0 flex-1 text-[15px] font-medium">{f.q}</span>
                        <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', isOpen && 'rotate-180')} />
                      </button>
                      {isOpen && <p className="-mt-1 px-4 pb-4 text-[14px] leading-relaxed text-ink/80">{f.a}</p>}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <div className="mt-8 rounded-2xl bg-paper px-5 py-4">
        <p className="font-semibold">ยังไม่พบคำตอบ?</p>
        <p className="mt-0.5 text-sm text-muted">ติดต่อฝ่ายยานพาหนะได้ในเวลาทำการ</p>
        {data?.admin?.phone && (
          <a href={`tel:${data.admin.phone}`} className="mt-3 inline-flex h-11 items-center gap-2 rounded-xl border border-line bg-white px-4 text-[15px] font-medium hover:border-brand/40">
            <Phone className="size-4" /> {data.admin.name} · <span className="num">{data.admin.phone}</span>
          </a>
        )}
      </div>
      <p className="mt-4 px-1 text-[13px] text-muted">
        การเก็บและใช้ข้อมูลส่วนบุคคล ดูได้ที่{' '}
        <Link to="/privacy" className="font-medium whitespace-nowrap text-brand hover:underline">นโยบายความเป็นส่วนตัว</Link>
      </p>
    </div>
  )
}
