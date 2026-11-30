// The backend seam. Every LLM call in the agent goes through chat() below, so
// swapping provider or model touches this file only.
//
// Default model is x-ai/grok-4.7 via OpenRouter — the same slug the previous
// assistant used (src/lib/assistant/phrase.ts), kept so this is a redesign of
// what was there, not a provider change. Override with ASSISTANT_MODEL.

import type { LlmMessage, OpenRouterToolCall } from './types'

export const DEFAULT_AGENT_MODEL = 'x-ai/grok-4.7'

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'

export function agentModel(): string {
  const raw = process.env.ASSISTANT_MODEL?.trim() || ''
  // Same guard the old assistant used: a malformed env var falls back rather
  // than sending garbage to OpenRouter on every turn.
  if (!/^[a-zA-Z0-9._:/-]{1,80}$/.test(raw)) return DEFAULT_AGENT_MODEL
  return raw
}

export function openRouterKey(): string | null {
  return process.env.OPENROUTER_API_KEY?.trim() || null
}

export type ToolSchema = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export type AssistantReply = {
  content: string | null
  tool_calls?: OpenRouterToolCall[]
}

function headers(key: string): Record<string, string> {
  return {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://qazidrivingschool.ca',
    'X-Title': 'Qazi staff agent',
  }
}

/**
 * Sampling settings a model accepts. OpenRouter lists no `temperature` for the
 * current Anthropic and OpenAI models, so it is only sent where it is taken.
 */
export function samplingFor(model: string): { temperature?: number } {
  return /^(anthropic|openai)\//.test(model) ? {} : { temperature: 0.2 }
}

const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * How hard the model thinks before each step. This is the single biggest
 * lever on speed and cost: x-ai/grok-4.7 reasons on every call, cannot be told
 * not to, and defaults to HIGH — so "which tool lists the groups?" was getting
 * the deliberation of a hard engineering problem, billed as output tokens.
 * The agent's steps are small; "low" is the least every current candidate
 * model accepts. Override with AGENT_REASONING_EFFORT.
 */
export function reasoningEffort(): string {
  const raw = process.env.AGENT_REASONING_EFFORT?.trim().toLowerCase() || ''
  return EFFORTS.includes(raw) ? raw : 'low'
}

/**
 * While an answer is still arriving, hide the trailing "[[next]] [...]" line —
 * including a half-typed start of it — so the buttons' raw text never flashes
 * on screen before parseSuggestions() turns it into buttons.
 */
export function visibleWhileStreaming(text: string): string {
  const marker = '[[next]]'
  const full = text.toLowerCase().lastIndexOf(marker)
  if (full >= 0) return text.slice(0, full).trimEnd()
  const open = text.lastIndexOf('[[')
  if (open >= 0 && marker.startsWith(text.slice(open).toLowerCase())) return text.slice(0, open).trimEnd()
  // A lone "[" at the very end may be the first character of the marker.
  return text.endsWith('[') ? text.slice(0, -1).trimEnd() : text
}

type StreamedCall = { id: string; name: string; arguments: string }

/** Reads an OpenAI-style streamed completion into one finished message. */
export async function readStream(
  response: Response,
  onText?: (soFar: string) => void,
): Promise<{ content: string; calls: StreamedCall[] }> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('OpenRouter sent no response body')

  const decoder = new TextDecoder()
  const calls: StreamedCall[] = []
  let content = ''
  let buffer = ''

  const handle = (line: string) => {
    // Lines starting with ":" are keep-alive comments, not data.
    if (!line.startsWith('data:')) return
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') return
    let chunk: {
      error?: { message?: string }
      choices?: { delta?: { content?: unknown; tool_calls?: unknown } }[]
    }
    try {
      chunk = JSON.parse(payload)
    } catch {
      return
    }
    if (chunk.error) throw new Error(`OpenRouter: ${chunk.error.message || 'the model stopped mid-answer'}`)

    const delta = chunk.choices?.[0]?.delta
    if (!delta) return
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content
      // Text that arrives alongside tool calls is the model talking to itself.
      if (calls.length === 0) onText?.(content)
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const raw of delta.tool_calls as { index?: number; id?: string; function?: { name?: string; arguments?: unknown } }[]) {
        const index = typeof raw.index === 'number' ? raw.index : calls.length
        const call = (calls[index] ??= { id: '', name: '', arguments: '' })
        if (raw.id) call.id = raw.id
        if (raw.function?.name) call.name = raw.function.name
        const args = raw.function?.arguments
        if (typeof args === 'string') call.arguments += args
        // Some providers send the finished object instead of string pieces.
        else if (args && typeof args === 'object') call.arguments = JSON.stringify(args)
      }
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) handle(line.trimEnd())
  }
  if (buffer.trim()) handle(buffer.trim())

  return { content, calls: calls.filter(Boolean) }
}

/**
 * One turn of the conversation. Returns the assistant message shaped as
 * { content, tool_calls } — the only contract runAgent depends on.
 *
 * The reply is streamed: `onText` is called with the text so far as it is
 * written, so an answer starts appearing as soon as the model starts on it
 * rather than after the last word.
 */
export async function chat(
  messages: LlmMessage[],
  tools: ToolSchema[],
  signal?: AbortSignal,
  onText?: (soFar: string) => void,
): Promise<AssistantReply> {
  const key = openRouterKey()
  if (!key) throw new Error('OPENROUTER_API_KEY is not set')
  const model = agentModel()

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: headers(key),
    signal,
    body: JSON.stringify({
      model,
      messages,
      tools,
      tool_choice: 'auto',
      ...samplingFor(model),
      reasoning: { effort: reasoningEffort(), exclude: true },
      // Reasoning is paid for out of this budget too, so it has to leave room
      // for the answer after the thinking.
      max_tokens: 3000,
      stream: true,
    }),
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`OpenRouter ${response.status}: ${detail.slice(0, 300)}`)
  }

  let content: string | null
  let rawCalls: StreamedCall[]

  if ((response.headers.get('content-type') || '').includes('text/event-stream')) {
    const streamed = await readStream(response, onText)
    content = streamed.content || null
    rawCalls = streamed.calls
  } else {
    // A provider that ignored `stream` and answered in one piece.
    const data = await response.json()
    const message = data?.choices?.[0]?.message
    if (!message || typeof message !== 'object') throw new Error('OpenRouter returned no message')
    content = typeof message.content === 'string' ? message.content : null
    rawCalls = (Array.isArray(message.tool_calls) ? message.tool_calls : []).map(
      (call: { id?: string; function?: { name?: string; arguments?: unknown } }) => ({
        id: call?.id || '',
        name: call?.function?.name || '',
        // Some providers send an object here instead of the JSON string the
        // spec asks for. Normalise so callers can always JSON.parse.
        arguments:
          typeof call?.function?.arguments === 'string'
            ? call.function.arguments
            : JSON.stringify(call?.function?.arguments ?? {}),
      }),
    )
  }

  const tool_calls: OpenRouterToolCall[] = rawCalls
    .filter(call => call.name)
    .map((call, index) => ({
      // An id is what ties a tool result back to its call; never leave it empty.
      id: call.id || `call_${Date.now()}_${index}`,
      type: 'function' as const,
      function: { name: call.name, arguments: call.arguments || '{}' },
    }))

  if (!content && tool_calls.length === 0) {
    throw new Error('The model returned nothing. Ask again; if it keeps happening, the question may need to be shorter.')
  }

  return { content, tool_calls: tool_calls.length > 0 ? tool_calls : undefined }
}

/**
 * The model is told to end an answer with a trailing
 *   [[next]] ["Do X","Do Y"]
 * line. Strip it from the visible text and hand the array to the UI, which
 * renders each entry as a one-click follow-up prompt.
 */
export function parseSuggestions(text: string): { markdown: string; suggestions: string[] } {
  const match = text.match(/\[\[next\]\]\s*(\[[\s\S]*\])\s*$/i)
  if (!match || match.index === undefined) return { markdown: text.trim(), suggestions: [] }
  let suggestions: string[] = []
  try {
    const parsed = JSON.parse(match[1])
    if (Array.isArray(parsed)) {
      suggestions = parsed.map(String).filter(Boolean).slice(0, 4)
    }
  } catch {
    // A malformed suggestion line is not worth failing the answer over.
  }
  return { markdown: text.slice(0, match.index).trim(), suggestions }
}
