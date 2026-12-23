import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readStream, reasoningEffort, samplingFor, visibleWhileStreaming } from './model'

/** A streamed reply, delivered in whatever pieces the network happens to cut it into. */
function sse(pieces: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const piece of pieces) controller.enqueue(encoder.encode(piece))
        controller.close()
      },
    }),
  )
}

const data = (delta: unknown) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`

test('an answer is assembled from its pieces and reported as it grows', async () => {
  const seen: string[] = []
  const whole = data({ content: 'There are ' }) + ': OPENROUTER PROCESSING\n\n' + data({ content: '12 students.' }) + 'data: [DONE]\n\n'
  // Cut mid-line on purpose: a frame boundary is not a line boundary.
  const result = await readStream(sse([whole.slice(0, 31), whole.slice(31, 77), whole.slice(77)]), text => seen.push(text))
  assert.equal(result.content, 'There are 12 students.')
  assert.deepEqual(result.calls, [])
  assert.deepEqual(seen, ['There are ', 'There are 12 students.'])
})

test('a tool call is stitched together from its fragments', async () => {
  const result = await readStream(
    sse([
      data({ tool_calls: [{ index: 0, id: 'call_1', function: { name: 'find_students', arguments: '' } }] }),
      data({ tool_calls: [{ index: 0, function: { arguments: '{"que' } }] }),
      data({ tool_calls: [{ index: 0, function: { arguments: 'ry":"Ahmed"}' } }] }),
      data({ tool_calls: [{ index: 1, id: 'call_2', function: { name: 'list_groups', arguments: '{}' } }] }),
    ]),
  )
  assert.deepEqual(result.calls, [
    { id: 'call_1', name: 'find_students', arguments: '{"query":"Ahmed"}' },
    { id: 'call_2', name: 'list_groups', arguments: '{}' },
  ])
})

test('text that comes after a tool call has started is not shown as an answer', async () => {
  const seen: string[] = []
  await readStream(
    sse([data({ tool_calls: [{ index: 0, id: 'c', function: { name: 'list_groups', arguments: '{}' } }] }), data({ content: 'Checking…' })]),
    text => seen.push(text),
  )
  assert.deepEqual(seen, [])
})

test('an error sent mid-stream is raised, not swallowed', async () => {
  await assert.rejects(
    readStream(sse([data({ content: 'Partial' }), `data: ${JSON.stringify({ error: { message: 'provider overloaded' } })}\n\n`])),
    /provider overloaded/,
  )
})

test('the suggestions line never flashes on screen while an answer is arriving', () => {
  assert.equal(visibleWhileStreaming('Sent.'), 'Sent.')
  assert.equal(visibleWhileStreaming('Sent.\n\n['), 'Sent.')
  assert.equal(visibleWhileStreaming('Sent.\n\n[[ne'), 'Sent.')
  assert.equal(visibleWhileStreaming('Sent.\n\n[[next]] ["Message'), 'Sent.')
  assert.equal(visibleWhileStreaming('Sent.\n\n[[next]] ["A","B"]'), 'Sent.')
  // Ordinary brackets in an answer are left alone.
  assert.equal(visibleWhileStreaming('See [[the list]] below'), 'See [[the list]] below')
})

test('thinking is off for Claude, low for models that always think, and can be overridden', () => {
  const before = process.env.AGENT_REASONING_EFFORT
  try {
    delete process.env.AGENT_REASONING_EFFORT
    assert.equal(reasoningEffort('anthropic/claude-haiku-5.5'), 'none')
    assert.equal(reasoningEffort('x-ai/grok-4.7'), 'low')
    assert.equal(reasoningEffort('openai/gpt-5.6-luna'), 'low')
    process.env.AGENT_REASONING_EFFORT = 'Medium'
    assert.equal(reasoningEffort('anthropic/claude-haiku-5.5'), 'medium')
    process.env.AGENT_REASONING_EFFORT = 'lots'
    assert.equal(reasoningEffort('x-ai/grok-4.7'), 'low')
  } finally {
    if (before === undefined) delete process.env.AGENT_REASONING_EFFORT
    else process.env.AGENT_REASONING_EFFORT = before
  }
})

test('temperature is only sent to models that take it', () => {
  assert.deepEqual(samplingFor('anthropic/claude-haiku-5.5'), {})
  assert.deepEqual(samplingFor('openai/gpt-5.6-luna'), {})
  assert.deepEqual(samplingFor('x-ai/grok-4.7'), { temperature: 0.2 })
})
