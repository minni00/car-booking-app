/**
 * ============================================================
 *  เซิร์ฟเวอร์ส่งอีเมล FleetGo MCS — ส่งผ่าน Microsoft 365 (Microsoft Graph)
 * ============================================================
 *  แอปส่ง POST {MAIL_API_URL}/notifications/email แล้วเซิร์ฟเวอร์นี้ส่งเมลจริงถึงอีเมลที่กรอกในรายชื่อพนักงาน
 *  รหัส (Client Secret) อยู่ที่เซิร์ฟเวอร์นี้เท่านั้น ไม่อยู่ในหน้าเว็บ
 *
 *  ตั้งค่า: คัดลอก .env.server.example → .env.server แล้วกรอกค่า
 *  รัน:     npm run job:build && npm run mail:server
 *
 *  กันการถูกใช้เป็นเครื่องส่งสแปม:
 *  - ส่งได้เฉพาะผู้รับในโดเมนที่อนุญาต (MAIL_ALLOWED_DOMAINS) — ไม่ตั้งค่า = ไม่ยอมเปิดเซิร์ฟเวอร์
 *  - รับคำขอจากเว็บที่อนุญาตเท่านั้น (MAIL_ALLOWED_ORIGINS)
 *  - จำกัดผู้รับต่อฉบับ ขนาดข้อความ และจำนวนครั้งต่อนาทีต่อเครื่อง
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

const env = (k: string) => (process.env[k] ?? '').trim()
const list = (k: string) => env(k).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)

const TENANT = env('MAIL_TENANT_ID')
const CLIENT_ID = env('MAIL_CLIENT_ID')
const SECRET = env('MAIL_CLIENT_SECRET')
const SENDER = env('MAIL_SENDER')
const DOMAINS = list('MAIL_ALLOWED_DOMAINS')
const ORIGINS = list('MAIL_ALLOWED_ORIGINS')
const PORT = Number(env('PORT') || 8787)
/** true = ไม่ส่งจริง แค่พิมพ์ลง console (ไว้ทดสอบก่อนได้สิทธิ์จาก IT) */
const DRY_RUN = env('MAIL_DRY_RUN') === 'true'

const MAX_RECIPIENTS = 20
const MAX_BODY = 256 * 1024
const RATE_PER_MIN = 30
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/

function assertConfig() {
  const missing = [
    ...(DRY_RUN ? [] : (['MAIL_TENANT_ID', 'MAIL_CLIENT_ID', 'MAIL_CLIENT_SECRET', 'MAIL_SENDER'] as const).filter((k) => !env(k))),
    ...(DOMAINS.length ? [] : ['MAIL_ALLOWED_DOMAINS']),
  ]
  if (missing.length) throw new Error(`ยังไม่ได้ตั้งค่า: ${missing.join(', ')} (ดู .env.server.example)`)
}

// ---------- Microsoft Graph ----------
let token: { value: string; exp: number } | null = null

async function graphToken(): Promise<string> {
  if (token && token.exp - 60_000 > Date.now()) return token.value
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(TENANT)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: SECRET, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
  })
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string }
  if (!res.ok || !data.access_token) throw new Error(`ขอสิทธิ์ Microsoft ไม่สำเร็จ: ${data.error_description?.split('\n')[0] ?? res.status}`)
  token = { value: data.access_token, exp: Date.now() + (data.expires_in ?? 3600) * 1000 }
  return token.value
}

interface Mail {
  to: string[]
  cc: string[]
  subject: string
  html: string
}

async function sendMail(m: Mail): Promise<void> {
  if (DRY_RUN) {
    console.log(`[mail] (DRY RUN) to=${m.to.join(',')} cc=${m.cc.join(',')} subject=${m.subject}`)
    return
  }
  const rcpt = (a: string[]) => a.map((address) => ({ emailAddress: { address } }))
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(SENDER)}/sendMail`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await graphToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { subject: m.subject, body: { contentType: 'HTML', content: m.html }, toRecipients: rcpt(m.to), ccRecipients: rcpt(m.cc) }, saveToSentItems: false }),
  })
  if (res.status !== 202) {
    const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
    throw new Error(`Microsoft Graph ${res.status}: ${err.error?.message ?? 'ส่งไม่สำเร็จ'}`)
  }
}

// ---------- ตรวจคำขอ ----------
class BadRequest extends Error {}

function cleanList(v: unknown, field: string): string[] {
  if (v == null) return []
  if (!Array.isArray(v)) throw new BadRequest(`${field} ต้องเป็นรายการอีเมล`)
  const out = [...new Set(v.map((e) => String(e).trim().toLowerCase()).filter(Boolean))]
  for (const e of out) {
    if (!EMAIL.test(e)) throw new BadRequest(`อีเมลไม่ถูกต้อง: ${e}`)
    if (!DOMAINS.includes(e.split('@')[1])) throw new BadRequest(`ส่งได้เฉพาะอีเมลโดเมน ${DOMAINS.join(', ')} (${e})`)
  }
  return out
}

function parseMail(body: unknown): Mail {
  const b = (body ?? {}) as Record<string, unknown>
  const to = cleanList(b.to, 'to')
  const cc = cleanList(b.cc, 'cc').filter((e) => !to.includes(e))
  if (!to.length) throw new BadRequest('ไม่มีผู้รับ')
  if (to.length + cc.length > MAX_RECIPIENTS) throw new BadRequest(`ผู้รับเกิน ${MAX_RECIPIENTS} คน`)
  const subject = String(b.subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 250)
  if (!subject) throw new BadRequest('ไม่มีหัวเรื่อง')
  const html = typeof b.html === 'string' && b.html ? b.html : `<pre style="font-family:inherit;white-space:pre-wrap">${String(b.text ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string)}</pre>`
  return { to, cc, subject, html }
}

// ---------- HTTP ----------
const hits = new Map<string, number[]>()
function limited(ip: string): boolean {
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  hits.set(ip, recent)
  return recent.length > RATE_PER_MIN
}

function cors(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = String(req.headers.origin ?? '').toLowerCase()
  if (!origin) return true // เรียกจากเซิร์ฟเวอร์ (เช่น jobs/overdue-sweep) ไม่มี Origin
  if (!ORIGINS.includes(origin)) return false
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  return true
}

const send = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new BadRequest('ข้อความใหญ่เกินไป'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new BadRequest('รูปแบบข้อมูลไม่ถูกต้อง'))
      }
    })
    req.on('error', reject)
  })
}

export function startMailServer() {
  assertConfig()
  const server = createServer(async (req, res) => {
    const url = (req.url ?? '').split('?')[0].replace(/\/$/, '')
    if (!cors(req, res)) return send(res, 403, { error: 'เว็บนี้ไม่ได้รับอนุญาตให้ส่งเมล' })
    if (req.method === 'OPTIONS') return void res.writeHead(204).end()
    if (req.method === 'GET' && url === '/health') return send(res, 200, { ok: true, dryRun: DRY_RUN })
    if (req.method !== 'POST' || !url.endsWith('/notifications/email')) return send(res, 404, { error: 'ไม่พบเส้นทางนี้' })
    if (limited(req.socket.remoteAddress ?? '?')) return send(res, 429, { error: 'ส่งถี่เกินไป ลองใหม่ในอีก 1 นาที' })
    try {
      const mail = parseMail(await readBody(req))
      await sendMail(mail)
      console.log(`[mail] sent to=${mail.to.length} cc=${mail.cc.length} "${mail.subject}"`)
      send(res, 202, { ok: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[mail] failed:', msg)
      send(res, err instanceof BadRequest ? 400 : 502, { error: msg })
    }
  })
  server.listen(PORT, () => console.log(`[mail] พร้อมส่งเมลที่ http://localhost:${PORT} · ผู้ส่ง ${SENDER || '-'} · โดเมน ${DOMAINS.join(', ')}${DRY_RUN ? ' · DRY RUN' : ''}`))
  return server
}

const direct = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '')
if (direct) {
  try {
    startMailServer()
  } catch (err) {
    console.error('[mail]', err instanceof Error ? err.message : err)
    process.exitCode = 1
  }
}
