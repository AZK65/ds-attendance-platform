import { NextRequest } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { compactHistory } from '@/lib/agent/history'
import { buildAgentSystemPrompt } from '@/lib/agent/prompt'
import { AGENT_TOOLS } from '@/lib/agent/tools'
import { runAgent, type Approval, type RunCallbacks } from '@/lib/agent/run'
import { openRouterKey } from '@/lib/agent/model'
import { referencesAttachment } from '@/lib/agent/platform-api'
import { claimPending, createChat, loadChat, savePending, saveChat } from '@/lib/agent/store'
import {
  isAgentLanguage,
  type AgentAttachment,
  type AgentEvent,
  type AgentStep,
  type LlmContentPart,
  type LlmMessage,
} from '@/lib/agent/types'

export const dynamic = 'force-dynamic'
// Scheduling a truck cohort writes ~15 calendar events; a 40-student
// certificate batch is CPU-bound PDF work. Neither fits a short budget.
export const maxDuration = 300

const MAX_ATTACHMENTS = 4
// Middleware buffers request bodies with a 10 MB cap; stay well inside it.
const MAX_ATTACHMENT_CHARS = 8_500_000
const IMAGE_MIME = /^image\/(png|jpeg|webp|gif)$/

type IncomingAttachment = { name: string; kind: 'image' | 'pdf'; dataUrl: string }

/** Validates uploads by their data-URL header, not by the name they claim. */
function readAttachments(value: unknown): IncomingAttachment[] | { error: string } {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return { error: 'Attachments were not sent correctly.' }
  if (value.length > MAX_ATTACHMENTS) return { error: `Attach at most ${MAX_ATTACHMENTS} files at a time.` }

  const out: IncomingAttachment[] = []
  let total = 0
  for (const entry of value) {
    const item = entry as { name?: unknown; dataUrl?: unknown }
    const dataUrl = typeof item?.dataUrl === 'string' ? item.dataUrl : ''
    const header = dataUrl.slice(0, 64).match(/^data:([a-z0-9.+/-]+);base64,/i)
    if (!header) return { error: 'One of the attachments could not be read.' }
    const mime = header[1].toLowerCase()
    const kind = IMAGE_MIME.test(mime) ? 'image' : mime === 'application/pdf' ? 'pdf' : null
    if (!kind) return { error: 'Only images and PDFs can be attached.' }
    total += dataUrl.length
    if (total > MAX_ATTACHMENT_CHARS) return { error: 'Those attachments are too large together. Try fewer or smaller files.' }
    const name = (typeof item.name === 'string' ? item.name : '').replace(/[^\w .()\-]/g, '_').slice(0, 80) || `attachment.${kind === 'pdf' ? 'pdf' : 'jpg'}`
    out.push({ name, kind, dataUrl })
  }
  return out
}

/**
 * File bytes ride along only for the turn they were attached in. Stored
 * history keeps a one-line note instead, so chats stay small and an image is
 * not re-sent (and re-billed) on every later turn.
 */
function stripAttachments(messages: LlmMessage[]): LlmMessage[] {
  return messages.map(message => {
    if (message.role !== 'user' || typeof message.content === 'string') return message
    const text = message.content
      .filter((part): part is Extract<LlmContentPart, { type: 'text' }> => part.type === 'text')
      .map(part => part.text)
      .join('\n')
    const files = message.content.filter(part => part.type !== 'text').length
    return {
      role: 'user' as const,
      content: `${text}\n\n[${files} attachment${files === 1 ? '' : 's'} were shared with this message and are no longer available. If you need to look at one again, ask the staff member to attach it again.]`,
    }
  })
}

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
  const wantsStream = body.stream === true
  // The client names the turn so its optimistic "Thinking" pill and the
  // server's are the same step, not two.
  const turnId = typeof body.turnId === 'string' && /^[a-z0-9-]{1,40}$/i.test(body.turnId) ? body.turnId : String(Date.now())

  const attachments = readAttachments(body.attachments)
  if (!Array.isArray(attachments)) return Response.json({ error: attachments.error }, { status: 400 })

  let chat = typeof body.chatId === 'string' && body.chatId ? await loadChat(body.chatId) : null
  if (!chat) {
    if (approveToken) return Response.json({ error: 'That chat no longer exists.' }, { status: 404 })
    chat = await createChat()
  }
  const chatId = chat.id

  let approval: Approval | null = null
  let resumedAttachments: IncomingAttachment[] = []
  if (approveToken) {
    const claimed = await claimPending(approveToken, chatId, approveDecision)
    if (!claimed) {
      return Response.json(
        { error: 'That confirmation has already been used or has expired. Ask again to get a fresh one.' },
        { status: 409 },
      )
    }
    approval = { toolCallId: claimed.toolCallId, decision: approveDecision, args: claimed.args }
    // Files the approved action points at were parked with it; bring them back.
    resumedAttachments = claimed.attachments
  } else if (!text && attachments.length === 0) {
    return Response.json({ error: 'Nothing to send.' }, { status: 400 })
  }

  const steps: AgentStep[] = [...chat.steps]
  // A new turn shortens the bulky results of finished ones; resuming a paused
  // turn leaves them alone, because that turn is still using them.
  const messages: LlmMessage[] = approval ? [...chat.messages] : compactHistory(chat.messages)

  // The system prompt carries the current time, so it is rebuilt each turn and
  // kept out of storage.
  const conversation: LlmMessage[] = [{ role: 'system', content: buildAgentSystemPrompt(language) }, ...messages]

  if (!approval) {
    const said = text || 'Please look at what I attached.'
    const shown: AgentAttachment[] = attachments.map(file => ({ name: file.name, kind: file.kind }))
    steps.push({ id: `user-${turnId}`, kind: 'user', text: said, ...(shown.length > 0 ? { attachments: shown } : {}) })
    steps.push({ id: `thinking-${turnId}`, kind: 'thinking', phases: ['Thinking'], done: false, startedAt: Date.now() })

    if (attachments.length === 0) {
      conversation.push({ role: 'user', content: said })
    } else {
      const parts: LlmContentPart[] = [{ type: 'text', text: said }]
      for (const file of attachments) {
        parts.push(
          file.kind === 'image'
            ? { type: 'image_url', image_url: { url: file.dataUrl } }
            : { type: 'file', file: { filename: file.name, file_data: file.dataUrl } },
        )
      }
      conversation.push({ role: 'user', content: parts })
    }
  }

  const turnAttachments: IncomingAttachment[] = approval ? resumedAttachments : attachments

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
        onPlan: plan => {
          // One checklist per turn: an update replaces the card already
          // drawn for this turn instead of stacking a second one under it.
          let lastUser = -1
          steps.forEach((step, index) => {
            if (step.kind === 'user') lastUser = index
          })
          const existing = steps.find((step, index) => index > lastUser && step.kind === 'plan')
          if (existing && existing.kind === 'plan') {
            existing.plan = plan
            send({ type: 'step', step: existing })
            return
          }
          const step: AgentStep = { id: `plan-${Date.now()}-${steps.length}`, kind: 'plan', plan }
          steps.push(step)
          send({ type: 'step', step })
        },
        // Shown as it is written, but only the finished answer is kept.
        // Only to a page that said it understands them. A tab left open across
        // a deploy is still running the previous script; sent these, it drew
        // every half-written sentence as a finished answer and kept it.
        onAnswerText: (id, soFar) => {
          if (wantsStream) send({ type: 'step', step: { id, kind: 'answer', markdown: soFar, streaming: true } })
        },
        onAnswerDropped: id => {
          if (wantsStream) send({ type: 'step-remove', id })
        },
        onAnswer: (id, markdown, suggestions) => {
          markThinkingDone()
          const step: AgentStep = { id, kind: 'answer', markdown, suggestions }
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
            // Only when the action actually points at a file.
            attachments: referencesAttachment(pending.args) ? turnAttachments : [],
          })
        },
      }

      let status: 'done' | 'awaiting-confirmation' | 'stopped' | 'error' = 'done'
      try {
        const outcome = await runAgent(
          conversation,
          AGENT_TOOLS,
          callbacks,
          { cookie, attachments: turnAttachments, signal: abort.signal },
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
        const stored = stripAttachments(conversation.filter(message => message.role !== 'system'))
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
