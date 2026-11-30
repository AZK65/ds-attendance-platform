import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FOLD_AFTER, toTranscript } from './transcript'
import type { AgentStep } from './types'

type ToolStep = Extract<AgentStep, { kind: 'tool' }>

function tool(id: string, patch: Partial<ToolStep> = {}): AgentStep {
  return { id, kind: 'tool', name: 'platform_read', summary: id, icon: 'search', status: 'success', startedAt: 0, ...patch }
}

const user: AgentStep = { id: 'u', kind: 'user', text: 'hi' }
const answer: AgentStep = { id: 'a', kind: 'answer', markdown: 'done' }

test('housekeeping lookups are not drawn', () => {
  const items = toTranscript([user, tool('g1', { quiet: true }), tool('r1'), tool('g2', { quiet: true }), answer])
  assert.deepEqual(
    items.map(item => (item.kind === 'step' ? item.step.id : item.id)),
    ['u', 'r1', 'a'],
  )
})

test('guide calls saved before the quiet flag existed are hidden too', () => {
  const items = toTranscript([tool('old', { name: 'platform_api_guide' }), answer])
  assert.equal(items.length, 1)
})

test('a housekeeping call that failed is shown', () => {
  const items = toTranscript([tool('g', { quiet: true, status: 'error', error: 'boom' })])
  assert.equal(items.length, 1)
})

test('a short run of reads stays as separate cards', () => {
  const reads = Array.from({ length: FOLD_AFTER }, (_, i) => tool(`r${i}`))
  const items = toTranscript([user, ...reads, answer])
  assert.equal(items.filter(item => item.kind === 'tools').length, 0)
  assert.equal(items.length, FOLD_AFTER + 2)
})

test('a long run of reads folds into one group, across hidden lookups', () => {
  const reads = Array.from({ length: FOLD_AFTER + 1 }, (_, i) => tool(`r${i}`))
  const mixed = reads.flatMap((read, i) => [read, tool(`g${i}`, { quiet: true })])
  const items = toTranscript([user, ...mixed, answer])
  assert.equal(items.length, 3)
  const group = items[1]
  assert.equal(group.kind, 'tools')
  if (group.kind === 'tools') assert.equal(group.steps.length, FOLD_AFTER + 1)
})

test('anything that needed a yes or no is never folded or hidden', () => {
  const confirm = { token: 't', title: 'Send', preview: [], warnings: [], confirmLabel: 'Send it' }
  const reads = Array.from({ length: FOLD_AFTER + 1 }, (_, i) => tool(`r${i}`))
  const items = toTranscript([
    ...reads,
    tool('w1', { name: 'send_whatsapp_message', status: 'awaiting-confirmation', confirm }),
    tool('w2', { name: 'send_whatsapp_message', status: 'success', confirm }),
    tool('w3', { name: 'send_whatsapp_message', status: 'rejected', confirm }),
  ])
  assert.deepEqual(
    items.map(item => (item.kind === 'step' ? item.step.id : 'group')),
    ['group', 'w1', 'w2', 'w3'],
  )
})
