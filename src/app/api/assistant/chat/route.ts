import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { completeAssistantReply } from '@/lib/assistant/complete'
import { listAssistantGroups, lookupStudents } from '@/lib/assistant/lookup'
import { planStaffMessage, scriptedReplyForResults } from '@/lib/assistant/plan'
import type { AssistantChatResponse } from '@/lib/assistant/types'

export const dynamic = 'force-dynamic'

type Incoming = { role: 'user' | 'assistant'; content: string }

function parseHistory(body: unknown): Incoming[] | null {
  if (!body || typeof body !== 'object') return null
  const messages = (body as { messages?: unknown }).messages
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 16) return null
  const history: Incoming[] = []
  for (const message of messages) {
    if (!message || typeof message !== 'object') return null
    const role = (message as { role?: unknown }).role
    const content = (message as { content?: unknown }).content
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') return null
    const trimmed = content.trim()
    if (!trimmed || trimmed.length > 2000) return null
    history.push({ role, content: trimmed })
  }
  if (history[history.length - 1]?.role !== 'user') return null
  return history
}

// Read-only. Adding someone to a group or sending a message happens in the
// homepage only after the staff member confirms, through the existing group
// and inbox routes. This route never calls those actions.
export async function POST(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  let history: Incoming[] | null
  try {
    history = parseHistory(await request.json())
  } catch {
    history = null
  }
  if (!history) {
    return NextResponse.json({ error: 'Send a short message to the assistant.' }, { status: 400 })
  }

  const latest = history[history.length - 1].content
  const plan = planStaffMessage(latest)
  const proposal = plan.proposal

  try {
    const needsStudents = proposal?.type === 'lookup'
      || proposal?.type === 'add-to-group'
      || proposal?.type === 'draft'
    const needsGroups = proposal?.type === 'add-to-group' || proposal?.type === 'draft'
    const studentQuery = proposal?.type === 'lookup'
      ? proposal.query
      : proposal?.type === 'add-to-group'
        ? proposal.studentQuery
        : proposal?.type === 'draft'
          ? proposal.audienceQuery
          : ''

    const [students, groups] = await Promise.all([
      needsStudents && studentQuery.length >= 2 ? lookupStudents(studentQuery) : Promise.resolve([]),
      needsGroups ? listAssistantGroups() : Promise.resolve([]),
    ])

    const fallback = scriptedReplyForResults(plan, proposal?.type === 'lookup' ? students.length : 0)
    const completed = await completeAssistantReply({
      history,
      fallback,
      proposal,
      resultCount: students.length,
    })

    const payload: AssistantChatResponse = {
      reply: completed.text,
      source: completed.source,
      proposal,
      students,
      groups,
    }
    return NextResponse.json(payload)
  } catch (error) {
    console.error('[assistant] chat failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'The assistant could not answer that.' }, { status: 500 })
  }
}
