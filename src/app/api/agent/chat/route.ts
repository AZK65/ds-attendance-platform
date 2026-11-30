import { NextRequest } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { buildAgentSystemPrompt } from '@/lib/agent/prompt'
import { AGENT_TOOLS } from '@/lib/agent/tools'
import { runAgent, type Approval, type RunCallbacks } from '@/lib/agent/run'
import { openRouterKey } from '@/lib/agent/model'
import { claimPending, createChat, loadChat, savePending, saveChat } from '@/lib/agent/store'
import { isAgentLanguage, type AgentEvent, type AgentStep, type LlmMessage } from '@/lib/agent/types'

export const dynamic = 'force-dynamic'
// Scheduling a truck cohort writes ~15 calendar events; a 40-student
// certificate batch is CPU-bound PDF work. Neither fits a short budget.
export const maxDuration = 300

/**
 * One endpoint for both halves of a turn:
 *   { chatId?, text }                     → run a new turn
 *   { chatId, approve: { token, decision } } → resume a paused write tool
 *
 * Streams AgentEvent frames as SSE. The transcript and the LLM conversation
 * are persisted as the run goes, so a dropped connection loses the stream but
 * not the work.
 */
export async function POST(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  if (!openRouterKey()) {
    return Response.json({ error: 'OPENROUTER_API_KEY is not set on the server.' }, { status: 503 })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return Response.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 4000) : ''
  const approveRaw = body.approve as { token?: unknown; decision?: unknown } | undefined
  const approveToken = typeof approveRaw?.token === 'string' ? approveRaw.token : ''
  const approveDecision = approveRaw?.decision === 'rejected' ? 'rejected' : 'approved'
  const language = isAgentLanguage(body.language) ? body.language : undefined

  let chat = typeof body.chatId === 'string' && body.chatId ? await loadChat(body.chatId) : null
  if (!chat) {
    if (approveToken) return Response.json({ error: 'That chat no longer exists.' }, { status: 404 })
    chat = await createChat()
  }
  const chatId = chat.id

  let approval: Approval | null = null
  if (approveToken) {
    const claimed = await claimPending(approveToken, chatId, approveDecision)
    if (!claimed) {
      return Response.json(
        { error: 'That confirmation has already been used or has expired. Ask again to get a fresh one.' },
        { status: 409 },
      )
    }
    approval = { toolCallId: claimed.toolCallId, decision: approveDecision, args: claimed.args }
  } else if (!text) {
    return Response.json({ error: 'Nothing to send.' }, { status: 400 })
  }

  const steps: AgentStep[] = [...chat.steps]
  const messages: LlmMessage[] = [...chat.messages]

  // The system prompt carries the current time, so it is rebuilt each turn and
  // kept out of storage.
  const conversation: LlmMessage[] = [{ role: 'system', content: buildAgentSystemPrompt() }, ...messages]

  if (text) {
    steps.push({ id: `user-${Date.now()}`, kind: 'user', text })
    steps.push({ id: `thinking-${Date.now()}`, kind: 'thinking', phases: ['Thinking'], done: false, startedAt: Date.now() })
    conversation.push({ role: 'user', content: text })
  }

  const encoder = new TextEncoder()
  const cookie = request.headers.get('cookie') || ''
  const abort = new AbortController()
  request.signal.addEventListener('abort', () => abort.abort())

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false
      const send = (event: AgentEvent) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        } catch {
          closed = true
        }
      }

      const markThinkingDone = () => {
        for (const step of steps) {
          if (step.kind === 'thinking' && !step.done) {
            step.done = true
            send({ type: 'step', step })
          }
        }
      }

      const callbacks: RunCallbacks = {
        onStep: step => {
          steps.push(step)
          send({ type: 'step', step })
        },
        onStepUpdate: (id, patch) => {
          const existing = steps.find(step => step.id === id)
          if (existing && existing.kind === 'tool') Object.assign(existing, patch)
          send({ type: 'step-update', id, patch })
        },
        onDashboard: spec => {
          const step: AgentStep = { id: `dash-${Date.now()}-${steps.length}`, kind: 'dashboard', spec }
          steps.push(step)
          send({ type: 'step', step })
        },
        onAnswer: (markdown, suggestions) => {
          markThinkingDone()
          const step: AgentStep = { id: `answer-${Date.now()}`, kind: 'answer', markdown, suggestions }
          steps.push(step)
          send({ type: 'step', step })
        },
        onConfirmNeeded: async pending => {
          markThinkingDone()
          await savePending({
            token: pending.token,
            chatId,
            toolName: pending.toolName,
            toolCallId: pending.toolCallId,
            args: pending.args,
            confirm: pending.confirm,
          })
        },
      }

      let status: 'done' | 'awaiting-confirmation' | 'stopped' | 'error' = 'done'
      try {
        const outcome = await runAgent(
          conversation,
          AGENT_TOOLS,
          callbacks,
          { cookie, signal: abort.signal },
          approval,
        )
        status = outcome
        markThinkingDone()
      } catch (error) {
        status = 'error'
        markThinkingDone()
        const message = error instanceof Error ? error.message : 'The agent failed.'
        console.error('[agent] run failed:', message)
        send({ type: 'error', message })
      }

      // Persist before closing: the stream is a view, the row is the record.
      try {
        const stored = conversation.filter(message => message.role !== 'system')
        const firstUser = steps.find(step => step.kind === 'user')
        await saveChat(chatId, {
          steps,
          messages: stored,
          language,
          ...(chat.title === 'New chat' && firstUser && firstUser.kind === 'user'
            ? { title: firstUser.text.slice(0, 80) }
            : {}),
        })
      } catch (error) {
        console.error('[agent] could not persist chat:', error instanceof Error ? error.message : 'unknown')
      }

      send({ type: 'status', status })
      send({ type: 'done' })
      closed = true
      controller.close()
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Agent-Chat-Id': chatId,
    },
  })
}
