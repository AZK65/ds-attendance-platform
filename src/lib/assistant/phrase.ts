import type { AssistantLanguage } from './types'

export const DEFAULT_ASSISTANT_MODEL = 'x-ai/grok-4.7'

export function assistantModel(): string {
  const raw = process.env.ASSISTANT_MODEL?.trim() || ''
  if (!/^[a-zA-Z0-9._:/-]{1,80}$/.test(raw)) return DEFAULT_ASSISTANT_MODEL
  return raw
}

// Grok may smooth the wording. It may not add facts, extra questions, or a claim
// that work happened when the tool result does not say so.
export async function phraseReply(text: string, language: AssistantLanguage): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY?.trim()
  if (!key) return text
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://qazidrivingschool.ca',
        'X-Title': 'Qazi staff assistant',
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: assistantModel(),
        temperature: 0.2,
        max_tokens: 120,
        messages: [
          {
            role: 'system',
            content: language === 'ur'
              ? 'You are the Qazi Driving School staff assistant. Rewrite the message in simple spoken Urdu. One or two short sentences. Keep every name and fact. Do not add a second question. Do not say work is done unless the message already says it is done.'
              : 'You are the Qazi Driving School staff assistant. Rewrite the message in simple spoken English for an older person. One or two short sentences. Keep every name and fact. Do not add a second question. Do not say work is done unless the message already says it is done.',
          },
          { role: 'user', content: text },
        ],
      }),
    })
    if (!response.ok) return text
    const data = await response.json()
    const spoken = data?.choices?.[0]?.message?.content
    if (typeof spoken !== 'string') return text
    const cleaned = spoken.trim()
    const questions = cleaned.match(/\?/g)?.length || 0
    const originalQuestions = text.match(/\?/g)?.length || 0
    if (!cleaned || questions > originalQuestions) return text
    return cleaned
  } catch {
    return text
  } finally {
    clearTimeout(timer)
  }
}
