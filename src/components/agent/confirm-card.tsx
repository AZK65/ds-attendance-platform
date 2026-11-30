'use client'

import { AlertTriangle, Check, ShieldQuestion, X } from 'lucide-react'
import { motion } from 'motion/react'
import type { ConfirmRequest } from '@/lib/agent/types'

/**
 * The gate. A write tool never runs until someone reads this and clicks.
 *
 * `preview` is what will happen, `warnings` is what cannot be taken back —
 * both come from the tool itself, built from the real arguments, so this is
 * not the model's description of its own plan.
 */
export function ConfirmCard({
  confirm,
  busy,
  onDecide,
}: {
  confirm: ConfirmRequest
  busy: boolean
  onDecide: (decision: 'approved' | 'rejected') => void
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="my-3 overflow-hidden rounded-xl border border-brand-red/30 bg-card shadow-sm"
      role="group"
      aria-label={confirm.title}
    >
      <div className="flex items-start gap-3 border-b border-border px-4 py-3">
        <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-red/10 text-brand-red">
          <ShieldQuestion className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Needs your approval</p>
          <h4 className="mt-0.5 text-[15px] font-semibold leading-snug text-card-foreground">{confirm.title}</h4>
        </div>
      </div>

      <div className="space-y-3 px-4 py-3">
        <ul className="space-y-1.5">
          {confirm.preview.map((line, index) => (
            <li key={index} className="flex gap-2.5 text-[13.5px] leading-[1.55] text-card-foreground">
              <span aria-hidden className="mt-[9px] h-px w-2.5 shrink-0 bg-muted-foreground/50" />
              <span>{line}</span>
            </li>
          ))}
        </ul>

        {confirm.warnings.length > 0 ? (
          <div className="rounded-lg border border-brand-red/25 bg-brand-red/[0.05] px-3 py-2.5">
            {confirm.warnings.map((warning, index) => (
              <p key={index} className="flex gap-2 text-[12.5px] leading-[1.5] text-brand-red">
                <AlertTriangle className="mt-[2px] h-3.5 w-3.5 shrink-0" />
                <span>{warning}</span>
              </p>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecide('approved')}
          className="inline-flex h-9 items-center gap-2 rounded-full bg-brand-red px-4 text-[13.5px] font-semibold text-white transition-colors duration-200 hover:bg-brand-red-600 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        >
          <Check className="h-4 w-4" />
          {confirm.confirmLabel}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecide('rejected')}
          className="inline-flex h-9 items-center gap-2 rounded-full border border-border px-4 text-[13.5px] font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        >
          <X className="h-4 w-4" />
          No, don&apos;t
        </button>
      </div>
    </motion.div>
  )
}
