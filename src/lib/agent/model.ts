// The backend seam. Every LLM call in the agent goes through chat() below, so
// swapping provider or model touches this file only.
//
// Default model is anthropic/claude-haiku-5.5 via OpenRouter. The agent's work
// is choosing the right tool and writing a couple of lines, on a prompt that
// re-sends ~7K tokens of instructions and tool definitions every step — a
// small, fast model's job. It replaced x-ai/grok-4.7, which costs about twenty
// times more per input token. Both read images and PDFs.
//
// To go back, or try another, set ASSISTANT_MODEL (e.g. x-ai/grok-4.7,
// openai/gpt-5.6-luna). No code change needed.

import type { LlmMessage, OpenRouterToolCall } from './types'

export const DEFAULT_AGENT_MODEL = 'anthropic/claude-haiku-5.5'

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'

export function agentModel(): string {
  const raw = process.env.ASSISTANT_MODEL?.trim() || ''
  // Same guard the old assistant used: a malformed env var falls back rather
  // than sending garbage to OpenRouter on every turn.
  if (!/^[a-zA-Z0-9._:/-]{1,80}$/.test(raw)) return DEFAULT_AGENT_MODEL
  return raw
}

/**
 * Sampling settings a model accepts. OpenRouter lists no `temperature` for the
 * current Anthropic and OpenAI models, so it is only sent where it is taken.
 */
export function samplingFor(model: string): { temperature?: number } {
  return /^(anthropic|openai)\//.test(model) ? {} : { temperature: 0.2 }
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
 * One turn of the conversation. Returns the assistant message shaped as
 * { content, tool_calls } — the only contract runAgent depends on.
 */
export async function chat(
  messages: LlmMessage[],
  tools: ToolSchema[],
  signal?: AbortSignal,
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
      max_tokens: 1500,
    }),
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`OpenRouter ${response.status}: ${detail.slice(0, 300)}`)
  }

  const data = await response.json()
  const message = data?.choices?.[0]?.message
  if (!message || typeof message !== 'object') {
    throw new Error('OpenRouter returned no message')
  }

  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
  const tool_calls: OpenRouterToolCall[] = rawCalls
    .filter((call: unknown): call is OpenRouterToolCall => {
      const c = call as OpenRouterToolCall
      return Boolean(c && c.id && c.function && typeof c.function.name === 'string')
    })
    .map((call: OpenRouterToolCall) => ({
      id: call.id,
      type: 'function' as const,
      function: {
        name: call.function.name,
        // Some providers send an object here instead of the JSON string the
        // spec asks for. Normalise so callers can always JSON.parse.
        arguments:
          typeof call.function.arguments === 'string'
            ? call.function.arguments
            : JSON.stringify(call.function.arguments ?? {}),
      },
    }))

  return {
    content: typeof message.content === 'string' ? message.content : null,
    tool_calls: tool_calls.length > 0 ? tool_calls : undefined,
  }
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
