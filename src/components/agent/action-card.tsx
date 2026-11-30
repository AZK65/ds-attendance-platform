'use client'

import { useState } from 'react'
import { Check, ChevronDown, Loader2, TriangleAlert } from 'lucide-react'
import { ToolCallCard } from '@/components/affectui/tool-call-card'
import { ToolIcon } from './tool-icon'
import type { ToolStep } from '@/lib/agent/transcript'

/**
 * What an approved action looks like after the button was pressed: running,
 * done, or failed. The point is that a staff member can tell at a glance
 * that the thing happened — the request and the raw result are there, but
 * folded away, because they are for checking, not for reading.
 */
export function ActionCard({ step }: { step: ToolStep }) {
  const [open, setOpen] = useState(false)
  const failed = step.status === 'error'
  const running = step.status === 'running'
  const title = step.confirm?.title || step.summary

  // The curated tools write their preview for a person. The generic gateway's
  // preview is the raw request, which belongs under "Details" instead.
  const lines = step.name === 'platform_action' ? [] : (step.confirm?.preview ?? []).slice(0, 4)
  const finishedAt =
    step.duration !== undefined && !running
      ? new Date(step.startedAt + step.duration).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : null

  return (
    <section
      aria-label={`${running ? 'Working on' : failed ? 'Failed' : 'Done'}: ${title}`}
      className={`overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-sm ${
        failed ? 'border-brand-red/40' : running ? 'border-border' : 'border-emerald-500/30'
      }`}
    >
      <div className="flex items-start gap-3 px-4 py-3.5">
        <span
          aria-hidden
          className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
            failed
              ? 'bg-brand-red/10 text-brand-red'
              : running
                ? 'bg-muted text-muted-foreground'
                : 'bg-emerald-500 text-white'
          }`}
        >
          {failed ? (
            <TriangleAlert className="h-4 w-4" />
          ) : running ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" strokeWidth={3} />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <p
            className={`text-[11px] uppercase tracking-[0.14em] ${
              failed ? 'text-brand-red' : running ? 'text-muted-foreground' : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {failed ? 'Did not go through' : running ? 'Working on it' : finishedAt ? `Done · ${finishedAt}` : 'Done'}
          </p>
          <h4 className="mt-0.5 text-[15px] font-semibold leading-snug" dir="auto">
            {failed || running ? title : step.summary || title}
          </h4>

          {failed && step.error ? (
            <p className="mt-1.5 text-[13.5px] leading-[1.5] text-brand-red" dir="auto">
              {step.error}
            </p>
          ) : null}
          {failed ? <p className="mt-1 text-[12.5px] text-muted-foreground">Nothing was changed unless the message above says otherwise.</p> : null}

          {!failed && lines.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {lines.map((line, index) => (
                <li key={index} className="text-[13px] leading-[1.5] text-muted-foreground" dir="auto">
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {!running ? (
          <button
            type="button"
            onClick={() => setOpen(value => !value)}
            aria-expanded={open}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[12px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
          >
            Details
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="border-t border-border bg-muted/30 px-3 py-3">
          <ToolCallCard
            name={step.name}
            summary="Exactly what was sent and what came back"
            icon={<ToolIcon icon={step.icon} />}
            status={failed ? 'error' : 'success'}
            args={step.args}
            result={step.result}
            error={step.error}
            startedAt={step.startedAt}
            duration={step.duration}
            defaultOpen
          />
        </div>
      ) : null}
    </section>
  )
}
