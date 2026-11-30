// The agent loop. Provider-agnostic: everything model-shaped lives in model.ts
// and every capability lives in tools.ts. This file only sequences them.
//
// The one thing here that the Afflo blueprint does not have is the CONFIRM
// GATE. A read tool runs the moment the model asks for it. A write tool does
// not: the loop stops, hands the UI a preview of exactly what would happen,
// and only continues when a human clicks. That matters because the write
// surfaces on this platform create real WhatsApp groups, message students and
// burn sequential certificate numbers — none of which can be undone from the
// app.

import { randomUUID } from 'crypto'
import { chat, parseSuggestions, visibleWhileStreaming, type ToolSchema } from './model'
import type {
  AgentStep,
  ConfirmRequest,
  DashboardSpec,
  LlmMessage,
  OpenRouterToolCall,
  TaskPlan,
} from './types'

// Guide → read → read → act chains through the platform gateway take more
// model turns than the purpose-built tools did.
const MAX_TURNS = 14
/** A pending confirmation is only good for this long. */
export const CONFIRM_TTL_MS = 15 * 60 * 1000

export type ToolRunContext = {
  /** Cookie header forwarded so tools that call internal routes stay authed. */
  cookie: string
  /**
   * Files attached to the turn being run. Tools refer to them as
   * "$attachment:0" rather than the model re-typing megabytes of base64.
   */
  attachments: { name: string; kind: 'image' | 'pdf'; dataUrl: string }[]
  signal?: AbortSignal
}

export type AgentTool = {
  name: string
  /** Lucide icon key the UI maps to a component. */
  icon: string
  schema: ToolSchema
  /** One line for the collapsed tool card, e.g. 'Looked up "Ahmed"'. */
  summary: (args: Record<string, unknown>) => string
  /**
   * Present on write tools only. Returning a request pauses the run until a
   * human approves. Built from the real args, and where possible from a dry
   * run, so the preview is not a guess about what will happen.
   */
  confirm?: (
    args: Record<string, unknown>,
    ctx: ToolRunContext,
  ) => Promise<Omit<ConfirmRequest, 'token'>>
  run: (args: Record<string, unknown>, ctx: ToolRunContext) => Promise<unknown>
  /** render_dashboard: the arguments ARE the spec the UI draws. */
  isDashboard?: boolean
  /** show_steps: what run() returns IS the checklist the UI draws. */
  isPlan?: boolean
  /**
   * Housekeeping the staff member has no use for watching (the agent looking
   * something up in its own map). Still recorded on the transcript, just not
   * drawn as a card unless it fails.
   */
  quiet?: boolean
}

export type RunCallbacks = {
  onStep: (step: AgentStep) => void
  onStepUpdate: (id: string, patch: Partial<Extract<AgentStep, { kind: 'tool' }>>) => void
  onDashboard: (spec: DashboardSpec) => void
  onPlan: (plan: TaskPlan) => void
  /**
   * An answer is being written. Called repeatedly with the text so far under
   * one id; onAnswer later settles that same id, or onAnswerDropped withdraws
   * it when the model turns out to be calling a tool instead.
   */
  onAnswerText: (id: string, soFar: string) => void
  onAnswerDropped: (id: string) => void
  onAnswer: (id: string, markdown: string, suggestions: string[]) => void
  /**
   * A write tool is waiting on a human. Persist the pending row keyed by
   * `token` and stop streaming; the client resumes with that token.
   */
  onConfirmNeeded: (args: {
    token: string
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
    confirm: ConfirmRequest
    step: AgentStep
  }) => Promise<void>
}

export type RunOutcome = 'done' | 'awaiting-confirmation' | 'stopped'

/** Approval carried into a resumed run. */
export type Approval = {
  toolCallId: string
  decision: 'approved' | 'rejected'
  args: Record<string, unknown>
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

/** Tool-call ids already answered by a role:'tool' message. */
function answeredCallIds(messages: LlmMessage[]): Set<string> {
  const answered = new Set<string>()
  for (const message of messages) {
    if (message.role === 'tool') answered.add(message.tool_call_id)
  }
  return answered
}

/** The tool_calls of the most recent assistant message, if it made any. */
function openToolCalls(messages: LlmMessage[]): OpenRouterToolCall[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message.role === 'assistant') return message.tool_calls ?? []
    if (message.role === 'user') return []
  }
  return []
}

function toolResultMessage(call: OpenRouterToolCall, payload: unknown): LlmMessage {
  return {
    role: 'tool',
    tool_call_id: call.id,
    name: call.function.name,
    content: JSON.stringify(payload ?? null).slice(0, 24_000),
  }
}

/**
 * Executes one batch of tool calls, pausing at the first write tool that needs
 * a human. Mutates `messages` in place. Returns null when the batch completed,
 * or 'awaiting-confirmation' when it paused.
 */
async function runToolCalls(
  calls: OpenRouterToolCall[],
  tools: Record<string, AgentTool>,
  messages: LlmMessage[],
  cb: RunCallbacks,
  ctx: ToolRunContext,
  approval: Approval | null,
): Promise<'awaiting-confirmation' | null> {
  const answered = answeredCallIds(messages)

  for (const call of calls) {
    if (answered.has(call.id)) continue

    const tool = tools[call.function.name]
    const args = parseArgs(call.function.arguments)

    if (!tool) {
      messages.push(toolResultMessage(call, { error: `No tool named ${call.function.name}` }))
      continue
    }

    const stepId = `tool-${call.id}`
    const decision = approval && approval.toolCallId === call.id ? approval : null

    // A human said no. Tell the model so it can respond, and move on.
    if (decision?.decision === 'rejected') {
      cb.onStepUpdate(stepId, { status: 'rejected', duration: 0 })
      messages.push(
        toolResultMessage(call, {
          declined: true,
          message:
            'The staff member declined this action. It was not performed. Acknowledge briefly and ask what they would like instead. Do not retry it.',
        }),
      )
      continue
    }

    // Write tool, no approval yet → pause the whole run here.
    if (tool.confirm && !decision) {
      const token = randomUUID()
      let preview: Omit<ConfirmRequest, 'token'>
      try {
        preview = await tool.confirm(args, ctx)
      } catch (error) {
        messages.push(
          toolResultMessage(call, {
            error: `Could not prepare this action: ${error instanceof Error ? error.message : 'unknown error'}`,
          }),
        )
        continue
      }
      const confirm: ConfirmRequest = { ...preview, token }
      const step: AgentStep = {
        id: stepId,
        kind: 'tool',
        name: tool.name,
        summary: tool.summary(args),
        icon: tool.icon,
        args,
        status: 'awaiting-confirmation',
        startedAt: Date.now(),
        confirm,
      }
      cb.onStep(step)
      await cb.onConfirmNeeded({
        token,
        toolCallId: call.id,
        toolName: tool.name,
        args,
        confirm,
        step,
      })
      return 'awaiting-confirmation'
    }

    // Approved, or a read tool: run it.
    const startedAt = Date.now()
    if (decision) {
      cb.onStepUpdate(stepId, { status: 'running', startedAt })
    } else {
      cb.onStep({
        id: stepId,
        kind: 'tool',
        name: tool.name,
        summary: tool.summary(args),
        icon: tool.icon,
        args,
        status: 'running',
        startedAt,
        ...(tool.quiet ? { quiet: true } : {}),
      })
    }

    try {
      // On approval the stored args are replayed, so what runs is exactly
      // what the person was shown.
      const effectiveArgs = decision ? decision.args : args
      const result = await tool.run(effectiveArgs, ctx)
      if (tool.isDashboard) cb.onDashboard(effectiveArgs as DashboardSpec)
      if (tool.isPlan) cb.onPlan(result as TaskPlan)
      cb.onStepUpdate(stepId, {
        status: 'success',
        result,
        duration: Date.now() - startedAt,
      })
      messages.push(toolResultMessage(call, result))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      cb.onStepUpdate(stepId, {
        status: 'error',
        error: message,
        duration: Date.now() - startedAt,
      })
      messages.push(toolResultMessage(call, { error: message }))
    }
  }

  return null
}

/**
 * Drives the conversation to an answer, a pause for confirmation, or an abort.
 * `messages` is mutated and is the caller's to persist.
 */
export async function runAgent(
  messages: LlmMessage[],
  tools: Record<string, AgentTool>,
  cb: RunCallbacks,
  ctx: ToolRunContext,
  approval: Approval | null = null,
): Promise<RunOutcome> {
  const schemas = Object.values(tools).map(tool => tool.schema)
  let pendingApproval = approval

  // Resuming: finish the batch that was interrupted before asking the model
  // for anything new.
  if (pendingApproval) {
    const calls = openToolCalls(messages)
    if (calls.length > 0) {
      const paused = await runToolCalls(calls, tools, messages, cb, ctx, pendingApproval)
      if (paused) return 'awaiting-confirmation'
    }
    pendingApproval = null
  }

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    if (ctx.signal?.aborted) return 'stopped'

    const answerId = `answer-${Date.now()}-${turn}`
    let shown = false
    let lastSent = 0
    const reply = await chat(messages, schemas, ctx.signal, soFar => {
      // A frame every ~50 ms is smooth to read and does not flood the stream.
      const now = Date.now()
      if (now - lastSent < 50) return
      const visible = visibleWhileStreaming(soFar)
      if (!visible.trim()) return
      lastSent = now
      shown = true
      cb.onAnswerText(answerId, visible)
    })
    const calls = reply.tool_calls ?? []

    if (calls.length === 0) {
      const { markdown, suggestions } = parseSuggestions(reply.content ?? '')
      messages.push({ role: 'assistant', content: markdown })
      cb.onAnswer(answerId, markdown, suggestions)
      return 'done'
    }

    // It started to say something, then reached for a tool: that text was a
    // note to itself, not the answer.
    if (shown) cb.onAnswerDropped(answerId)

    messages.push({ role: 'assistant', content: reply.content ?? null, tool_calls: calls })
    const paused = await runToolCalls(calls, tools, messages, cb, ctx, null)
    if (paused) return 'awaiting-confirmation'
  }

  // Ran out of turns without settling. Say so rather than leaving a blank.
  const note =
    'I did not finish that in the steps I had. Tell me which part to pick up and I will carry on.'
  messages.push({ role: 'assistant', content: note })
  cb.onAnswer(`answer-${Date.now()}-limit`, note, [])
  return 'done'
}
