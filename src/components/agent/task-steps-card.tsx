'use client'

import { Check, Minus } from 'lucide-react'
import type { TaskPlan, TaskStepStatus } from '@/lib/agent/types'

/**
 * The step-by-step card for a job with several parts — a new group, a batch
 * of certificates. One checklist that ticks off as the job moves, so the
 * staff member can see where they are at a glance.
 *
 * `live` is false once the turn is over and nothing is waiting: the current
 * step is then shown as "next", not as something still spinning.
 */
export function TaskStepsCard({ plan, live }: { plan: TaskPlan; live: boolean }) {
  const total = plan.steps.length
  const settled = plan.steps.filter(step => step.status === 'done' || step.status === 'skipped').length
  const activeIndex = plan.steps.findIndex(step => step.status === 'active')
  const finished = total > 0 && settled === total
  const position = finished ? 'All done' : `Step ${Math.min(total, (activeIndex >= 0 ? activeIndex : settled) + 1)} of ${total}`

  return (
    <section
      aria-label={`${plan.title}: ${position}`}
      className="overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm"
    >
      <header className="flex items-center justify-between gap-3 px-4 pt-3.5">
        <h4 className="min-w-0 truncate text-[15px] font-semibold leading-snug">{plan.title}</h4>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
            finished
              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : 'bg-muted text-muted-foreground'
          }`}
        >
          {position}
        </span>
      </header>

      <div className="mx-4 mt-3 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className={`h-full rounded-full transition-[width] duration-500 ease-out ${finished ? 'bg-emerald-500' : 'bg-brand-red'}`}
          style={{ width: `${total > 0 ? Math.round((settled / total) * 100) : 0}%` }}
        />
      </div>

      <ol className="px-4 py-3">
        {plan.steps.map((step, index) => (
          <li key={`${index}-${step.label}`} className="relative flex gap-3 pb-3 last:pb-0">
            {/* The line joining one step to the next. */}
            {index < total - 1 ? (
              <span aria-hidden className="absolute left-[11px] top-6 h-[calc(100%-1.25rem)] w-px bg-border" />
            ) : null}
            <StepMark status={step.status} number={index + 1} live={live} />
            <div className="min-w-0 pt-[1px]">
              <p
                className={`text-[14px] leading-[1.45] ${
                  step.status === 'active'
                    ? 'font-semibold text-card-foreground'
                    : step.status === 'done'
                      ? 'text-card-foreground'
                      : step.status === 'skipped'
                        ? 'text-muted-foreground line-through'
                        : 'text-muted-foreground'
                }`}
              >
                {step.label}
                <span className="sr-only"> — {SPOKEN[step.status]}</span>
              </p>
              {step.note ? <p className="mt-0.5 text-[12.5px] leading-[1.45] text-muted-foreground">{step.note}</p> : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

const SPOKEN: Record<TaskStepStatus, string> = {
  done: 'done',
  active: 'in progress',
  todo: 'not started',
  skipped: 'skipped',
}

function StepMark({ status, number, live }: { status: TaskStepStatus; number: number; live: boolean }) {
  const base = 'relative z-[1] inline-flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-full text-[11.5px] font-semibold'
  if (status === 'done') {
    return (
      <span aria-hidden className={`${base} bg-emerald-500 text-white`}>
        <Check className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
    )
  }
  if (status === 'active') {
    return (
      <span aria-hidden className={`${base} bg-brand-red text-white`}>
        {live ? <span className="absolute inset-0 animate-ping rounded-full bg-brand-red/40" /> : null}
        <span className="relative">{number}</span>
      </span>
    )
  }
  if (status === 'skipped') {
    return (
      <span aria-hidden className={`${base} border border-border bg-card text-muted-foreground`}>
        <Minus className="h-3.5 w-3.5" />
      </span>
    )
  }
  return (
    <span aria-hidden className={`${base} border border-border bg-card text-muted-foreground`}>
      {number}
    </span>
  )
}
