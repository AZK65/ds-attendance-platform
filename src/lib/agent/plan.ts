// The step-by-step card's data, kept apart from the tools so it can be tested
// without loading the database and WhatsApp clients they import.

import type { TaskPlan, TaskStepStatus } from './types'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export const TASK_STATUSES: TaskStepStatus[] = ['done', 'active', 'todo', 'skipped']

/**
 * Whatever the model sent, the card gets a short title, at most eight short
 * steps, known statuses and no more than one step marked as the current one.
 */
export function normalisePlan(args: Record<string, unknown>): TaskPlan {
  const raw = Array.isArray(args.steps) ? args.steps : []
  let activeSeen = false
  const steps = raw
    .map(entry => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}))
    .map(entry => {
      const label = text(entry.label).slice(0, 90)
      let status = TASK_STATUSES.includes(entry.status as TaskStepStatus) ? (entry.status as TaskStepStatus) : 'todo'
      if (status === 'active') {
        if (activeSeen) status = 'todo'
        activeSeen = true
      }
      const note = text(entry.note).slice(0, 140)
      return { label, status, ...(note ? { note } : {}) }
    })
    .filter(step => step.label)
    .slice(0, 8)
  return { title: text(args.title).slice(0, 80) || 'Steps', steps }
}
