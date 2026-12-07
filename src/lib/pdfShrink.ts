/**
 * ย่อ PDF ที่ใหญ่เกินเป้า: วาดแต่ละหน้าเป็นภาพ JPEG แล้วรวมกลับเป็น PDF ไฟล์เดียว (เปิดดูได้เหมือนเดิม)
 * - เริ่มที่ความละเอียด ~150 dpi (A4 ด้านยาว 1754px) แล้วลดทีละขั้น จนขนาด ≤ เป้า
 * - ไม่ลดต่ำกว่า ~110 dpi (ตัวหนังสือขนาด 10pt สูง ~15px ยังอ่านชัด) — ชัดสำคัญกว่าเล็ก
 * - ไฟล์นี้โหลดเฉพาะตอนแนบ PDF ที่ใหญ่เกินเป้า (import แบบ lazy) — ไม่ทำให้แอปของทุกคนหนักขึ้น
 */
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** ด้านยาวของภาพแต่ละหน้า (px) + คุณภาพ JPEG — เรียงจากชัดสุดไปเล็กสุด */
const LEVELS = [
  { long: 1754, q: 0.72 },
  { long: 1754, q: 0.6 },
  { long: 1500, q: 0.6 },
  { long: 1300, q: 0.55 },
]

type PageImage = { jpeg: Uint8Array; w: number; h: number; pw: number; ph: number }

/** คืนไฟล์ที่เล็กที่สุดที่ยังชัด (อาจยังใหญ่กว่าเป้า ถ้าลดถึงขั้นต่ำแล้ว) */
export async function shrinkPdf(file: Blob, targetBytes: number): Promise<Blob> {
  // ไม่รันสคริปต์/ฟอร์มที่ฝังในไฟล์ — ใช้แค่วาดภาพหน้าเอกสาร
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), enableXfa: false })
  const doc = await task.promise
  try {
    let best: Blob | null = null
    for (const level of LEVELS) {
      const pages: PageImage[] = []
      for (let i = 1; i <= doc.numPages; i++) pages.push(await renderPage(await doc.getPage(i), level.long, level.q))
      const out = buildPdf(pages)
      if (!best || out.size < best.size) best = out
      if (out.size <= targetBytes) break
    }
    return best!
  } finally {
    void task.destroy()
  }
}

async function renderPage(page: pdfjs.PDFPageProxy, long: number, quality: number): Promise<PageImage> {
  const base = page.getViewport({ scale: 1 }) // หน่วย point (1/72 นิ้ว) = ขนาดหน้ากระดาษใน PDF ใหม่
  const viewport = page.getViewport({ scale: long / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('เบราว์เซอร์นี้ย่อไฟล์ PDF ไม่ได้')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, canvasContext: ctx, viewport }).promise
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  canvas.width = canvas.height = 0 // คืนหน่วยความจำทันที (เอกสารหลายหน้า)
  page.cleanup()
  if (!blob) throw new Error('ย่อไฟล์ PDF ไม่สำเร็จ')
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), w: Math.round(viewport.width), h: Math.round(viewport.height), pw: base.width, ph: base.height }
}

/** เขียน PDF ขั้นต่ำ: 1 หน้า = ภาพ JPEG 1 ภาพเต็มหน้า (PDF รองรับ JPEG โดยตรงด้วย DCTDecode) */
function buildPdf(pages: PageImage[]): Blob {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let size = 0
  const push = (p: Uint8Array | string) => {
    const b = typeof p === 'string' ? enc.encode(p) : p
    parts.push(b)
    size += b.length
  }
  const obj = (n: number, body: string, stream?: Uint8Array) => {
    offsets[n] = size
    push(`${n} 0 obj\n${body}\n`)
    if (stream) {
      push('stream\n')
      push(stream)
      push('\nendstream\n')
    }
    push('endobj\n')
  }
  const num = (v: number) => (Math.round(v * 100) / 100).toString()

  push('%PDF-1.4\n')
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])) // บอกโปรแกรมอ่านว่าเป็นไฟล์ไบนารี
  // 1 = Catalog, 2 = Pages, แต่ละหน้าใช้ 3 อ็อบเจกต์: Page, Contents, Image
  const pageObj = (i: number) => 3 + i * 3
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  pages.forEach((p, i) => {
    const n = pageObj(i)
    const content = enc.encode(`q ${num(p.pw)} 0 0 ${num(p.ph)} 0 0 cm /Im0 Do Q`)
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.pw)} ${num(p.ph)}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`)
    obj(n + 1, `<< /Length ${content.length} >>`, content)
    obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg)
  })
  const count = 3 + pages.length * 3
  const xref = size
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
