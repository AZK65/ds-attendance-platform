import type { AssistantProposal } from './types'

export const DEFAULT_ASSISTANT_MODEL = 'anthropic/claude-haiku-4.5'

export function assistantModel(): string {
  const raw = process.env.ASSISTANT_MODEL?.trim() || ''
  if (!/^[a-zA-Z0-9._:/-]{1,80}$/.test(raw)) return DEFAULT_ASSISTANT_MODEL
  return raw
}

export function openRouterKeyConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim())
}

// A model must not be able to talk the UI into believing a send or a roster
// change already happened. Those only run after the confirm button.
export function guardAssistantReply(text: string, fallback: string): string {
  const trimmed = text.trim()
  if (!trimmed) return fallback
  const claimsDone = /\b(i['’]ve|i have|i just|i already|i went ahead|all done|done)\b/i.test(trimmed)
  const namesAction = /\b(added|sent|messaged|emailed|texted|updated|changed|removed|invited)\b/i.test(trimmed)
  const pastTense = /\b(message sent|added them|they(?:'re| are) in the group|invite sent|email sent|sms sent)\b/i.test(trimmed)
  if (pastTense || (claimsDone && namesAction)) return fallback
  return trimmed
}

function proposalContext(proposal: AssistantProposal | null, resultCount: number): string {
  if (!proposal) return 'No action was prepared.'
  if (proposal.type === 'lookup') {
    return `A read-only lookup for “${proposal.query}” returned ${resultCount} match(es). Do not invent extra students.`
  }
  if (proposal.type === 'add-to-group') {
    return `A proposal is on screen to add “${proposal.studentQuery}” to “${proposal.groupQuery}”. It has not been done. Tell them to confirm in the dialog.`
  }
  const destination = proposal.channel === 'whatsapp'
    ? 'WhatsApp, and only after they confirm'
    : `${proposal.channel}, which this screen does not send`
  return `A draft is on screen for “${proposal.audienceQuery || 'the recipient'}” via ${destination}. The draft text is: ${proposal.body || '(empty)'}. It has not been sent.`
}

export async function completeAssistantReply(input: {
  history: { role: 'user' | 'assistant'; content: string }[]
  fallback: string
  proposal: AssistantProposal | null
  resultCount: number
}): Promise<{ text: string; source: 'openrouter' | 'scripted' }> {
  const key = process.env.OPENROUTER_API_KEY?.trim()
  if (!key) return { text: input.fallback, source: 'scripted' }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20_000)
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
        max_tokens: 350,
        messages: [
          {
            role: 'system',
            content: [
              'You are the staff assistant on the Qazi Driving School homepage.',
              'Staff can look up a student, prepare adding someone to a group, or draft a message.',
              'You cannot send WhatsApp, email, or SMS. You cannot change groups, students, attendance, invoices, or signed records. You cannot contact the SAAQ.',
              'Never say that you added someone, sent a message, or updated a record. If a proposal is waiting, tell them to review it and confirm on screen.',
              'Keep the reply to a few sentences.',
              proposalContext(input.proposal, input.resultCount),
            ].join('\n'),
          },
          ...input.history.slice(-12).map(message => ({ role: message.role, content: message.content })),
        ],
      }),
    })
    if (!response.ok) return { text: input.fallback, source: 'scripted' }
    const data = await response.json()
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string') return { text: input.fallback, source: 'scripted' }
    return { text: guardAssistantReply(content, input.fallback), source: 'openrouter' }
  } catch {
    return { text: input.fallback, source: 'scripted' }
  } finally {
    clearTimeout(timer)
  }
}
