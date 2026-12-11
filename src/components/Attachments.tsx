import { Camera, Eye, FileText, Gauge, Loader2, Paperclip, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { fmtBytes, cn } from '../lib/format'
import { fileService, type UploadPurpose } from '../services/fileService'
import type { Attachment } from '../types'
import { errorMessage } from './Toast'

interface AttachmentInputProps {
  value: Attachment | null | undefined
  onChange: (v: Attachment | null) => void
  label: string
  accept?: string
  hint?: string
  capture?: boolean
  /** ชนิดรูป กำหนดขนาดหลังย่อ — ค่าเริ่มต้น document (ใบเสร็จ/ใบสั่ง/เอกสาร) */
  purpose?: UploadPurpose
  /** บังคับแนบ (แสดง * แทน "ไม่บังคับ") */
  required?: boolean
}

/** แนบไฟล์ 1 ไฟล์ (Optional) พร้อมภาพตัวอย่าง */
export function AttachmentInput({ value, onChange, label, accept = 'image/*,application/pdf', hint, capture, purpose = 'document', required }: AttachmentInputProps) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pick = async (file?: File) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      onChange(await fileService.upload(file, purpose))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative">
      <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
        {label} {required ? <span className="font-normal text-red-600">*</span> : <span className="font-normal text-muted">(ไม่บังคับ)</span>}
      </div>
      {value ? (
        <div className="flex items-center gap-3 rounded-xl border border-line bg-white p-2.5">
          <AttachmentViewer attachment={value} className="min-w-0 flex-1 gap-3 text-left">
            <AttachmentThumb attachment={value} className="size-14" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{value.name}</span>
              <span className="block text-xs text-muted">{fmtBytes(value.size)}</span>
            </span>
          </AttachmentViewer>
          <button type="button" onClick={() => onChange(null)} className="grid size-9 place-items-center rounded-lg text-red-600 hover:bg-red-50" aria-label="ลบไฟล์">
            <Trash2 className="size-4" />
          </button>
        </div>
      ) : (
        <label htmlFor={id} className="flex h-20 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-ink/20 bg-paper/60 text-sm text-muted transition hover:border-accent hover:text-accent">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
          {busy ? 'กำลังอัปโหลด…' : 'แตะเพื่อเลือกไฟล์'}
        </label>
      )}
      <input
        id={id}
        type="file"
        accept={accept}
        className="sr-only"
        {...(capture ? { capture: 'environment' as const } : {})}
        onChange={(e) => {
          void pick(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}

export function AttachmentThumb({ attachment, className }: { attachment: Attachment; className?: string }) {
  return fileService.isImage(attachment) ? (
    <img src={fileService.thumbOf(attachment)} alt={attachment.name} loading="lazy" decoding="async" className={cn('shrink-0 rounded-lg object-cover', className)} />
  ) : (
    <span className={cn('grid shrink-0 place-items-center rounded-lg bg-red-50 text-red-600', className)}>
      <FileText className="size-5" />
    </span>
  )
}

export function AttachmentViewer({ attachment, children, className, title }: { attachment: Attachment; children?: ReactNode; className?: string; title?: string }) {
  const [open, setOpen] = useState(false)
  const label = title ?? `ดูไฟล์แนบ ${attachment.name}`

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn('inline-flex cursor-zoom-in items-center', className)} aria-label={label}>
        {children ?? <AttachmentThumb attachment={attachment} className="size-12" />}
      </button>
      {open && <Lightbox attachment={attachment} title={title ?? attachment.name} onClose={() => setOpen(false)} />}
    </>
  )
}

/** ดูรูป/ไฟล์เต็มจอ พื้นเข้ม รูปอยู่กลางจอ (แบบแกลเลอรี) — แตะพื้นหลัง / ปุ่ม X / Esc เพื่อปิด */
function Lightbox({ attachment, title, onClose }: { attachment: Attachment; title: string; onClose: () => void }) {
  useEffect(() => {
    // capture + stopPropagation: Esc ปิดเฉพาะรูป ไม่ปิดหน้าต่างที่เปิดอยู่ข้างหลัง
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = prev
    }
  }, [onClose])
  const image = fileService.isImage(attachment)

  // createPortal → body: เปิดจากในตาราง/หน้าต่างอื่นก็เต็มจอเสมอ
  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/95 pb-safe backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => { e.stopPropagation(); onClose() }}>
      <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-3 bg-gradient-to-b from-black/60 to-transparent pt-safe pr-2 pl-5 text-white">
        <p className="min-w-0 flex-1 truncate py-2 text-[15px] font-medium">{title}</p>
        <button type="button" onClick={(e) => { e.stopPropagation(); onClose() }} className="grid size-11 shrink-0 place-items-center rounded-full text-white/90 hover:bg-white/10 active:bg-white/15" aria-label="ปิด">
          <X className="size-6" strokeWidth={1.75} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-3 pt-[calc(3.75rem+max(env(safe-area-inset-top,0px),var(--safe-area-inset-top,0px)))] pb-14 md:px-8">
        {image ? (
          <img src={attachment.url} alt={attachment.name} onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full rounded-md object-contain select-none" />
        ) : (
          <iframe src={attachment.url} title={attachment.name} onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-4xl rounded-lg bg-white" />
        )}
      </div>
    </div>,
    document.body,
  )
}

/** ช่องถ่ายรูปรถ 2 ภาพ (ก่อน/หลังใช้) */
export function PhotoSlots({ value, onChange, labels, required }: { value: Attachment[]; onChange: (v: Attachment[]) => void; labels: [string, string]; required?: boolean }) {
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const baseId = useId()

  const setAt = async (i: number, file?: File) => {
    if (!file) return
    setBusy(i)
    setError(null)
    try {
      const a = await fileService.upload(file, 'condition') // สภาพรถด้านหน้า/หลัง
      const next = [...value]
      next[i] = a
      onChange(next.filter(Boolean))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
        รูปถ่ายรถ {!required && <span className="font-normal text-muted">(ไม่บังคับ)</span>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {labels.map((label, i) => {
          const a = value[i]
          const inputId = `${baseId}-${i}`
          return (
            <div key={label} className="relative">
              <label htmlFor={inputId} className={cn('flex aspect-[4/3] cursor-pointer flex-col lg:aspect-auto lg:h-44 items-center justify-center gap-1.5 overflow-hidden rounded-xl border text-xs text-muted transition', a ? 'border-line' : 'border-dashed border-ink/20 bg-paper/60 hover:border-accent hover:text-accent')}>
                {a ? (
                  <img src={fileService.thumbOf(a)} alt={label} loading="lazy" decoding="async" className="size-full object-cover" />
                ) : busy === i ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <>
                    <Camera className="size-5" />
                    {label}
                  </>
                )}
              </label>
              {a && (
                <>
                  <AttachmentViewer attachment={a} title={`ดูรูป ${label}`} className="absolute top-1.5 left-1.5 z-10 grid size-8 place-items-center rounded-full bg-white/90 after:absolute after:-inset-1.5 after:content-[''] text-brand shadow">
                    <Eye className="size-4" />
                  </AttachmentViewer>
                  <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} className="absolute top-1.5 right-1.5 grid size-8 place-items-center rounded-full bg-white/90 after:absolute after:-inset-1.5 after:content-[''] text-red-600 shadow" aria-label="ลบรูป">
                    <Trash2 className="size-4" />
                  </button>
                </>
              )}
              <input
                id={inputId}
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={(e) => {
                  void setAt(i, e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </div>
          )
        })}
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}

/** อัปโหลดรูปจากกล้อง 1 รูป (ใช้ร่วมกันใน PhotoInput / MultiPhotoInput) */
function usePhotoUpload(purpose: UploadPurpose) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const upload = async (file: File | undefined, done: (a: Attachment) => void) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      done(await fileService.upload(file, purpose))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, upload }
}

/** รูปหน้าปัดเลขไมล์ 1 รูป (บังคับ) */
export function PhotoInput({ value, onChange, label, placeholder, optional, icon: Icon = Gauge, purpose = 'odometer' }: { value: Attachment | null; onChange: (v: Attachment | null) => void; label: string; placeholder: string; optional?: boolean; icon?: typeof Gauge; purpose?: UploadPurpose }) {
  const id = useId()
  const { busy, error, upload } = usePhotoUpload(purpose)
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
        {label} {optional ? <span className="font-normal text-muted">(ถ้ามี)</span> : <span className="font-normal text-red-600">*</span>}
      </div>
      <div className="relative">
        <label htmlFor={id} className={cn('flex h-36 cursor-pointer flex-col items-center justify-center gap-1.5 overflow-hidden rounded-xl border text-sm text-muted transition sm:h-44', value ? 'border-line' : 'border-dashed border-ink/25 bg-paper/60 hover:border-accent hover:text-accent')}>
          {value ? (
            <img src={fileService.thumbOf(value)} alt={label} decoding="async" className="size-full object-cover" />
          ) : busy ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <>
              <Icon className="size-6" strokeWidth={1.6} />
              {placeholder}
            </>
          )}
        </label>
        {value && (
          <>
            <AttachmentViewer attachment={value} title={`ดูรูป ${label}`} className="absolute top-2 left-2 z-10 grid size-9 place-items-center rounded-full bg-white/90 text-brand shadow">
              <Eye className="size-4" />
            </AttachmentViewer>
            <button type="button" onClick={() => onChange(null)} className="absolute top-2 right-2 grid size-9 place-items-center rounded-full bg-white/90 text-red-600" aria-label="ลบรูป">
              <Trash2 className="size-4" />
            </button>
          </>
        )}
        <input
          id={id}
          type="file"
          accept="image/*"
          // ใบเสร็จ / ใบสั่ง (document): ให้เลือกรูปที่ถ่ายไว้แล้วได้ · เลขไมล์: บังคับถ่ายสด
          {...(purpose === 'document' ? {} : { capture: 'environment' as const })}
          className="sr-only"
          onChange={(e) => {
            void upload(e.target.files?.[0], onChange)
            e.target.value = ''
          }}
        />
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}

/** รูปหลายรูป (เช่น รูปรอย/ปัญหา) สูงสุด `max` รูป */
export function MultiPhotoInput({ value, onChange, max = 4, purpose = 'damage' }: { value: Attachment[]; onChange: (v: Attachment[]) => void; max?: number; purpose?: UploadPurpose }) {
  const id = useId()
  const { busy, error, upload } = usePhotoUpload(purpose)
  return (
    <div className="relative">
      <div className="grid grid-cols-4 gap-2">
        {value.map((a, i) => (
          <div key={a.id} className="relative aspect-square overflow-hidden rounded-lg border border-line">
            <img src={fileService.thumbOf(a)} alt={`รูปที่ ${i + 1}`} loading="lazy" decoding="async" className="size-full object-cover" />
            <AttachmentViewer attachment={a} title={`ดูรูปที่ ${i + 1}`} className="absolute top-1 left-1 z-10 grid size-7 place-items-center rounded-full bg-white/90 text-brand shadow">
              <Eye className="size-3.5" />
            </AttachmentViewer>
            <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} className="absolute top-1 right-1 grid size-7 place-items-center rounded-full bg-white/90 text-red-600" aria-label="ลบรูป">
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
        {value.length < max && (
          <label htmlFor={id} className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-ink/25 bg-paper/60 text-[12px] text-muted transition hover:border-accent hover:text-accent">
            {busy ? <Loader2 className="size-5 animate-spin" /> : <><Plus className="size-5" />เพิ่มรูป</>}
          </label>
        )}
      </div>
      <input
        id={id}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          void upload(e.target.files?.[0], (a) => onChange([...value, a]))
          e.target.value = ''
        }}
      />
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}
