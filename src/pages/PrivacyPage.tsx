import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from '../router'

/**
 * นโยบายความเป็นส่วนตัว (PDPA) — เขียนตามข้อมูลที่แอปเก็บจริง
 * ปรับชื่อองค์กร/ช่องทางติดต่อ ให้ตรงนโยบายองค์กร และให้ฝ่ายกฎหมาย/DPO ตรวจก่อนประกาศใช้
 */
const POLICY = {
  updated: '4 ธันวาคม 2569',
  version: '1.1',
}

const DATA: Array<[string, string]> = [
  ['บัญชีผู้ใช้', 'ชื่อ อีเมลบริษัท แผนก เบอร์โทร และข้อมูลใบขับขี่ (เลขที่และวันหมดอายุ)'],
  ['การใช้รถ', 'การจอง ผู้ขับขี่ ปลายทาง เลขไมล์ จุดจอด ค่าน้ำมัน ค่าทางด่วน/ที่จอด และใบสั่งจราจร'],
  ['รูปถ่าย', 'หน้าปัดเลขไมล์ สภาพรถ และใบเสร็จ'],
  ['ตำแหน่ง', 'เฉพาะตอนที่คุณกดบันทึกจุดรับรถ จุดคืนรถ หรือจุดเกิดเหตุ ไม่ติดตามระหว่างขับ'],
  ['อุบัติเหตุ', 'รายละเอียดเหตุ และข้อมูลคู่กรณีที่ใช้เคลมประกัน'],
]

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line py-6">
      <h2 className="text-[17px] font-semibold">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-[1.75] text-ink/85">{children}</div>
    </section>
  )
}

/** หน้านโยบายความเป็นส่วนตัว — เปิดได้ทั้งก่อนและหลังเข้าสู่ระบบ (`standalone` = ยังไม่ล็อกอิน) */
export function PrivacyPage({ standalone }: { standalone?: boolean }) {
  return (
    <div className={standalone ? 'min-h-dvh bg-white px-4 pt-safe pb-safe sm:px-6' : ''}>
      <article className="mx-auto max-w-2xl py-6 md:py-10">
        <Link to={standalone ? '/' : '/profile'} className="-my-2.5 mb-3.5 inline-flex items-center gap-1.5 py-2.5 text-sm text-muted hover:text-ink">
          <ArrowLeft className="size-4" />
          {standalone ? 'กลับหน้าเข้าสู่ระบบ' : 'กลับหน้าโปรไฟล์'}
        </Link>
        <h1 className="text-[28px] leading-[1.25] font-semibold tracking-[-0.02em] md:text-[36px]">นโยบายความเป็นส่วนตัว</h1>
        <p className="mt-2 text-[14px] text-muted">
          FleetGo MCS · ฉบับที่ <span className="num">{POLICY.version}</span> · มีผลตั้งแต่ {POLICY.updated}
        </p>
        <p className="mt-5 text-[15px] leading-[1.75] text-ink/85">
          บริษัทเก็บข้อมูลส่วนบุคคลในแอปนี้เท่าที่จำเป็นต่อการจองและดูแลรถของบริษัท ตามพระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562
        </p>

        <div className="mt-6">
          <Section title="ข้อมูลที่เก็บ">
            <dl className="divide-y divide-line border-y border-line">
              {DATA.map(([k, v]) => (
                <div key={k} className="grid gap-1 py-3 sm:grid-cols-[8rem_1fr] sm:gap-4">
                  <dt className="text-[14px] font-medium text-ink">{k}</dt>
                  <dd className="text-[14px] leading-[1.7] text-muted">{v}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section title="ใช้ข้อมูลเพื่อ">
            <p>จัดคิวจองรถ แจ้งเตือนในแอป ดูแลและซ่อมบำรุงรถ คืนเงินที่คุณสำรองจ่าย เคลมประกันเมื่อเกิดอุบัติเหตุ และจับคู่ใบสั่งจราจรกับผู้ขับขี่ บริษัทไม่ขายข้อมูลและไม่ใช้เพื่อการตลาด</p>
          </Section>

          <Section title="ใครเห็นข้อมูล">
            <p>คุณเห็นข้อมูลของตัวเอง แอดมินฝ่ายยานพาหนะเห็นข้อมูลการใช้รถทั้งหมดเพื่อบริหารจัดการ คนที่จองรถคันถัดไปเห็นชื่อคุณเฉพาะเมื่อคุณยังใช้รถอยู่ และบริษัทประกันได้รับเฉพาะข้อมูลที่ใช้เคลม</p>
          </Section>

          <Section title="สิทธิ์ของคุณ">
            <p>คุณขอดู ขอแก้ไข หรือขอลบข้อมูลของตัวเองได้ เบอร์โทรและใบขับขี่แก้เองได้ที่หน้าโปรไฟล์ เรื่องอื่นติดต่อฝ่ายยานพาหนะ</p>
            {!standalone && (
              <Link to="/help" className="inline-flex font-medium text-brand hover:underline">
                ติดต่อฝ่ายยานพาหนะ
              </Link>
            )}
          </Section>
        </div>
      </article>
    </div>
  )
}
