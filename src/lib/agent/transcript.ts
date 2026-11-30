// What the transcript actually draws, as opposed to everything the agent did.
// Kept apart from the React view so the rules can be tested on their own.

import type { AgentStep } from './types'

export type ToolStep = Extract<AgentStep, { kind: 'tool' }>
export type TranscriptItem = { kind: 'step'; step: AgentStep } | { kind: 'tools'; id: string; steps: ToolStep[] }

/** More reads than this in a row fold into one line the person can open. */
export const FOLD_AFTER = 3

/**
 * Housekeeping calls are not drawn: the agent looking something up in its own
 * map tells a staff member nothing. They stay on the transcript, and one that
 * fails is shown, because then it is the reason the answer is missing.
 * The name check covers chats saved before steps carried the `quiet` flag.
 */
function isHousekeeping(step: AgentStep): boolean {
  return step.kind === 'tool' && (step.quiet === true || step.name === 'platform_api_guide') && step.status !== 'error'
}

export type ProducedFile = { name: string; contentType: string; sizeBytes: number; url: string }

/**
 * The file a step produced, if it produced one. Only a link into this app's
 * own file store counts, so nothing else can pose as a file card.
 */
export function fileOf(step: AgentStep): ProducedFile | null {
  if (step.kind !== 'tool' || step.status !== 'success') return null
  const file = (step.result as { file?: unknown } | null | undefined)?.file
  if (!file || typeof file !== 'object') return null
  const { name, contentType, sizeBytes, url } = file as Record<string, unknown>
  if (typeof url !== 'string' || !/^\/api\/agent\/files\/[a-f0-9]{32}$/.test(url)) return null
  return {
    name: typeof name === 'string' && name ? name : 'file',
    contentType: typeof contentType === 'string' ? contentType : 'application/octet-stream',
    sizeBytes: typeof sizeBytes === 'number' ? sizeBytes : 0,
    url,
  }
}

/** A plain read: not something that waited, or is waiting, on a yes/no. */
function isRead(step: AgentStep): step is ToolStep {
  return (
    step.kind === 'tool' &&
    !step.confirm &&
    (step.status === 'running' || step.status === 'success' || step.status === 'error')
  )
}

/**
 * What actually gets drawn. Housekeeping is dropped; a long run of reads
 * becomes one group so a ten-step lookup does not push the answer off screen.
 */
export function toTranscript(steps: AgentStep[]): TranscriptItem[] {
  const items: TranscriptItem[] = []
  let reads: ToolStep[] = []
  const flush = () => {
    if (reads.length > FOLD_AFTER) items.push({ kind: 'tools', id: `tools-${reads[0].id}`, steps: reads })
    else for (const step of reads) items.push({ kind: 'step', step })
    reads = []
  }
  // A checklist is redrawn on each turn the job moves. Only the newest copy of
  // a job is live; older ones would sit there showing a stale "in progress".
  const newestPlan = new Map<string, string>()
  for (const step of steps) {
    if (step.kind === 'plan') newestPlan.set(step.plan.title.trim().toLowerCase(), step.id)
  }

  for (const step of steps) {
    if (isHousekeeping(step)) continue
    if (step.kind === 'plan' && newestPlan.get(step.plan.title.trim().toLowerCase()) !== step.id) continue
    // A step that produced a file is the thing the person asked for, not
    // background reading — it is never folded away.
    if (isRead(step) && !fileOf(step)) {
      reads.push(step)
      continue
    }
    flush()
    items.push({ kind: 'step', step })
  }
  flush()
  return items
}
