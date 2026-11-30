import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compactHistory, OLD_RESULT_CHARS } from './history'
import { agentModel, DEFAULT_AGENT_MODEL, samplingFor } from './model'
import { normalisePlan } from './plan'
import { toTranscript } from './transcript'
import type { AgentStep, LlmMessage } from './types'

test('a plan is cleaned up before it is drawn', () => {
  const plan = normalisePlan({
    title: '  New truck group  ',
    steps: [
      { label: 'Name and type', status: 'done', note: 'Truck' },
      { label: 'Add the students', status: 'active' },
      { label: 'Schedule the classes', status: 'active' },
      { label: 'Announce it', status: 'whatever' },
      { label: '   ', status: 'todo' },
      'not an object',
    ],
  })
  assert.equal(plan.title, 'New truck group')
  assert.deepEqual(
    plan.steps.map(step => step.status),
    ['done', 'active', 'todo', 'todo'],
  )
  assert.equal(plan.steps[0].note, 'Truck')
  assert.equal('note' in plan.steps[1], false)
})

test('a plan never grows past eight steps and always has a title', () => {
  const plan = normalisePlan({ steps: Array.from({ length: 20 }, (_, i) => ({ label: `Step ${i}`, status: 'todo' })) })
  assert.equal(plan.steps.length, 8)
  assert.equal(plan.title, 'Steps')
  assert.deepEqual(normalisePlan({}).steps, [])
})

test('only the newest copy of a job’s checklist is drawn', () => {
  const plan = (id: string, title: string): AgentStep => ({ id, kind: 'plan', plan: { title, steps: [] } })
  const user = (id: string): AgentStep => ({ id, kind: 'user', text: id })
  const items = toTranscript([user('u1'), plan('p1', 'New group'), user('u2'), plan('p2', 'new group '), plan('p3', 'Certificates')])
  assert.deepEqual(
    items.map(item => (item.kind === 'step' ? item.step.id : item.id)),
    ['u1', 'u2', 'p2', 'p3'],
  )
})

test('long results from finished turns are shortened, everything else is left alone', () => {
  const long = 'x'.repeat(OLD_RESULT_CHARS * 3)
  const messages: LlmMessage[] = [
    { role: 'user', content: long },
    { role: 'assistant', content: long },
    { role: 'tool', tool_call_id: 'a', name: 'platform_read', content: long },
    { role: 'tool', tool_call_id: 'b', name: 'find_students', content: '{"count":1}' },
  ]
  const compact = compactHistory(messages)
  assert.equal(compact[0].content, long)
  assert.equal(compact[1].content, long)
  assert.ok((compact[2].content as string).length < OLD_RESULT_CHARS + 120)
  assert.ok((compact[2].content as string).includes('run the tool again'))
  assert.equal(compact[3].content, '{"count":1}')
  // The stored history is not modified in place.
  assert.equal(messages[2].content, long)
})

test('the model can be switched with one setting, and a bad value falls back', () => {
  const before = process.env.ASSISTANT_MODEL
  try {
    delete process.env.ASSISTANT_MODEL
    assert.equal(agentModel(), DEFAULT_AGENT_MODEL)
    process.env.ASSISTANT_MODEL = 'x-ai/grok-4.7'
    assert.equal(agentModel(), 'x-ai/grok-4.7')
    process.env.ASSISTANT_MODEL = 'not a model id!'
    assert.equal(agentModel(), DEFAULT_AGENT_MODEL)
  } finally {
    if (before === undefined) delete process.env.ASSISTANT_MODEL
    else process.env.ASSISTANT_MODEL = before
  }
})

test('temperature is only sent to models that take it', () => {
  assert.deepEqual(samplingFor('anthropic/claude-haiku-5.5'), {})
  assert.deepEqual(samplingFor('openai/gpt-5.6-luna'), {})
  assert.deepEqual(samplingFor('x-ai/grok-4.7'), { temperature: 0.2 })
})
