'use client'

import { useState } from 'react'
import { ChevronDown, Download, ExternalLink, FileText, ImageIcon } from 'lucide-react'
import type { ProducedFile } from '@/lib/agent/transcript'

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const KIND: Record<string, string> = {
  'application/pdf': 'PDF',
  'image/png': 'Image',
  'image/jpeg': 'Image',
  'image/webp': 'Image',
  'text/csv': 'CSV',
  'application/zip': 'ZIP',
}

/**
 * A file the agent produced — an invoice, a sheet, a certificate. The point
 * of the card is that the file is right here: a preview where the browser can
 * show one, and Open / Download for everything.
 */
export function FileCard({ file, label }: { file: ProducedFile; label?: string }) {
  const isPdf = file.contentType === 'application/pdf'
  const isImage = file.contentType.startsWith('image/')
  const canPreview = isPdf || isImage
  const [preview, setPreview] = useState(canPreview)

  return (
    <section
      aria-label={`File: ${file.name}`}
      className="overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span
          aria-hidden
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-red/10 text-brand-red"
        >
          {isImage ? <ImageIcon className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-semibold leading-snug" dir="auto" title={file.name}>
            {file.name}
          </p>
          <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground" dir="auto">
            {KIND[file.contentType] || 'File'} · {sizeLabel(file.sizeBytes)}
            {label ? ` · ${label}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <a
            href={file.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-red px-3.5 text-[13px] font-semibold text-white transition-colors duration-200 hover:bg-brand-red-600 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open
          </a>
          <a
            href={`${file.url}?download=1`}
            download={file.name}
            aria-label={`Download ${file.name}`}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors duration-200 hover:text-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
          >
            <Download className="h-4 w-4" />
          </a>
          {canPreview ? (
            <button
              type="button"
              onClick={() => setPreview(value => !value)}
              aria-expanded={preview}
              aria-label={preview ? 'Hide the preview' : 'Show the preview'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
            >
              <ChevronDown className={`h-4 w-4 transition-transform ${preview ? 'rotate-180' : ''}`} />
            </button>
          ) : null}
        </div>
      </div>

      {canPreview && preview ? (
        <div className="border-t border-border bg-muted/40">
          {isPdf ? (
            <iframe
              src={`${file.url}#toolbar=0&view=FitH`}
              title={file.name}
              loading="lazy"
              className="block h-[min(70vh,560px)] w-full bg-white"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a staff-only file served by this app, not a static asset
            <img src={file.url} alt={file.name} className="mx-auto block max-h-[560px] w-auto max-w-full" />
          )}
        </div>
      ) : null}
    </section>
  )
}
