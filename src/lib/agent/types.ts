// The transcript model. Everything the agent does is an ordered list of typed
// steps, so streaming, persistence and re-rendering an old chat are the same
// code path — the renderer only ever maps over `steps`.

export type AgentLanguage = 'en' | 'fr' | 'ur' | 'ar'

export const AGENT_LANGUAGES: AgentLanguage[] = ['en', 'fr', 'ur', 'ar']

/** BCP-47 tags used for speech recognition hints and TTS voice selection. */
export const SPEECH_TAGS: Record<AgentLanguage, string> = {
  en: 'en-CA',
  fr: 'fr-CA',
  ur: 'ur-PK',
  ar: 'ar-SA',
}

export const RTL_LANGUAGES: AgentLanguage[] = ['ur', 'ar']

export function isAgentLanguage(value: unknown): value is AgentLanguage {
  return typeof value === 'string' && (AGENT_LANGUAGES as string[]).includes(value)
}

export type ToolStatus = 'running' | 'success' | 'error' | 'awaiting-confirmation' | 'rejected'

export type DashboardMetric = {
  label: string
  value: string
  /** Optional sub-label, e.g. "vs. last month". */
  detail?: string
}

export type DashboardChart = {
  type: 'bar' | 'line' | 'pie'
  title: string
  data: { name: string; value: number }[]
}

export type DashboardSpec = {
  title?: string
  metrics?: DashboardMetric[]
  charts?: DashboardChart[]
}

/**
 * A job that takes several steps (a new group: details → members → schedule →
 * announcement). Drawn as one checklist that fills in as the job moves, so
 * staff can see where they are without reading the whole conversation.
 */
export type TaskStepStatus = 'done' | 'active' | 'todo' | 'skipped'

export type TaskPlan = {
  title: string
  steps: { label: string; status: TaskStepStatus; note?: string }[]
}

/** What the transcript remembers about a file — never its bytes. */
export type AgentAttachment = { name: string; kind: 'image' | 'pdf' }

export type AgentStep =
  | { id: string; kind: 'user'; text: string; attachments?: AgentAttachment[] }
  | { id: string; kind: 'thinking'; phases: string[]; done: boolean; startedAt: number }
  | {
      id: string
      kind: 'tool'
      name: string
      summary: string
      icon: string
      args?: unknown
      result?: unknown
      error?: string
      status: ToolStatus
      startedAt: number
      duration?: number
      /** Set on write tools that paused for a human yes/no. */
      confirm?: ConfirmRequest
      /** Housekeeping call: kept on the transcript, not drawn unless it fails. */
      quiet?: boolean
    }
  | { id: string; kind: 'dashboard'; spec: DashboardSpec }
  | { id: string; kind: 'plan'; plan: TaskPlan }
  // `streaming` while the text is still arriving: no buttons yet, and not
  // something to read aloud until it is whole.
  | { id: string; kind: 'answer'; markdown: string; suggestions?: string[]; streaming?: boolean }

export type AgentRunStatus = 'idle' | 'thinking' | 'working' | 'awaiting-confirmation' | 'done' | 'stopped' | 'error'

export interface AgentRunState {
  status: AgentRunStatus
  prompt: string
  steps: AgentStep[]
  startedAt: number | null
  language: AgentLanguage
}

/**
 * A write tool never runs straight off the model's say-so. It returns one of
 * these first; the UI renders it as an explicit confirm card and the run only
 * continues once a human presses the button. `preview` is what the person is
 * agreeing to, in plain words, and must list anything irreversible or visible
 * to students.
 */
export type ConfirmRequest = {
  /** Opaque token the client echoes back — ties the yes to this exact call. */
  token: string
  title: string
  /** One line per thing that will happen. Written for a person, not a log. */
  preview: string[]
  /** Shown in red. Irreversible or student-visible effects only. */
  warnings: string[]
  confirmLabel: string
}

export type OpenRouterToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type LlmContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } }

export type LlmMessage =
  | { role: 'system'; content: string }
  // Parts only while a turn with attachments is running; stored history is
  // always plain text (see stripAttachments in the chat route).
  | { role: 'user'; content: string | LlmContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: OpenRouterToolCall[] }
  | { role: 'tool'; tool_call_id: string; name: string; content: string }

/** Server → client stream frames. One JSON object per SSE `data:` line. */
export type AgentEvent =
  | { type: 'step'; step: AgentStep }
  | { type: 'step-update'; id: string; patch: Partial<Extract<AgentStep, { kind: 'tool' }>> }
  // Text the model began and then abandoned for a tool call.
  | { type: 'step-remove'; id: string }
  | { type: 'status'; status: AgentRunStatus }
  | { type: 'messages'; messages: LlmMessage[] }
  | { type: 'error'; message: string }
  | { type: 'done' }
