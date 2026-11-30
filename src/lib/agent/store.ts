import { prisma } from '@/lib/db'
import { CONFIRM_TTL_MS } from './run'
import type { AgentLanguage, AgentStep, ConfirmRequest, LlmMessage } from './types'
import { isAgentLanguage } from './types'

// Each chat keeps two JSON blobs: `steps` is what the UI re-renders, `messages`
// is the LLM conversation it continues from. The system prompt is rebuilt per
// turn (it carries the current time) and is never stored.

export type StoredChat = {
  id: string
  title: string
  language: AgentLanguage
  steps: AgentStep[]
  messages: LlmMessage[]
  updatedAt: Date
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T) : fallback
  } catch {
    return fallback
  }
}

export async function createChat(): Promise<StoredChat> {
  const chat = await prisma.agentChat.create({ data: {} })
  return { id: chat.id, title: chat.title, language: 'en', steps: [], messages: [], updatedAt: chat.updatedAt }
}

export async function loadChat(chatId: string): Promise<StoredChat | null> {
  const chat = await prisma.agentChat.findUnique({ where: { id: chatId } })
  if (!chat) return null
  return {
    id: chat.id,
    title: chat.title,
    language: isAgentLanguage(chat.language) ? chat.language : 'en',
    steps: parseJson<AgentStep[]>(chat.steps, []),
    messages: parseJson<LlmMessage[]>(chat.messages, []),
    updatedAt: chat.updatedAt,
  }
}

const MAX_BLOB_CHARS = 1_500_000

/**
 * Serialises a list so it fits the column, dropping the OLDEST entries until
 * it does. Slicing the JSON string instead would leave it unparseable and the
 * whole chat would read back empty.
 */
function fitJson<T>(items: T[], keepFrom?: (item: T) => boolean): string {
  let list = items
  let json = JSON.stringify(list)
  while (json.length > MAX_BLOB_CHARS && list.length > 1) {
    list = list.slice(Math.max(1, Math.floor(list.length / 4)))
    // A conversation must not resume on an orphaned tool result or reply.
    if (keepFrom) {
      const start = list.findIndex(keepFrom)
      list = start > 0 ? list.slice(start) : list
    }
    json = JSON.stringify(list)
  }
  return json
}

export async function saveChat(
  chatId: string,
  patch: { steps?: AgentStep[]; messages?: LlmMessage[]; title?: string; language?: AgentLanguage },
): Promise<void> {
  await prisma.agentChat.update({
    where: { id: chatId },
    data: {
      ...(patch.steps ? { steps: fitJson(patch.steps) } : {}),
      ...(patch.messages ? { messages: fitJson(patch.messages, message => message.role === 'user') } : {}),
      ...(patch.title ? { title: patch.title.slice(0, 120) } : {}),
      ...(patch.language ? { language: patch.language } : {}),
    },
  })
}

export async function listChats(limit = 40) {
  const chats = await prisma.agentChat.findMany({
    orderBy: { updatedAt: 'desc' },
    take: limit,
    select: { id: true, title: true, updatedAt: true, language: true },
  })
  return chats
}

export async function deleteChat(chatId: string): Promise<void> {
  await prisma.agentChat.delete({ where: { id: chatId } }).catch(() => {})
}

export type StoredAttachment = { name: string; kind: 'image' | 'pdf'; dataUrl: string }

export async function savePending(args: {
  token: string
  chatId: string
  toolName: string
  toolCallId: string
  args: Record<string, unknown>
  confirm: ConfirmRequest
  attachments?: StoredAttachment[]
}): Promise<void> {
  await prisma.agentPendingAction.create({
    data: {
      token: args.token,
      chatId: args.chatId,
      toolName: args.toolName,
      toolCallId: args.toolCallId,
      args: JSON.stringify(args.args),
      confirm: JSON.stringify(args.confirm),
      attachments: args.attachments && args.attachments.length > 0 ? JSON.stringify(args.attachments) : null,
      expiresAt: new Date(Date.now() + CONFIRM_TTL_MS),
    },
  })
}

export type ResolvedPending = {
  token: string
  chatId: string
  toolName: string
  toolCallId: string
  args: Record<string, unknown>
  attachments: StoredAttachment[]
}

/**
 * Claims a pending action exactly once. Returns null when the token is
 * unknown, already used or expired — so a replayed approval cannot run the
 * same write twice.
 */
export async function claimPending(
  token: string,
  chatId: string,
  outcome: 'approved' | 'rejected',
): Promise<ResolvedPending | null> {
  const row = await prisma.agentPendingAction.findUnique({ where: { token } })
  if (!row || row.chatId !== chatId || row.resolvedAt) return null
  if (row.expiresAt.getTime() < Date.now()) {
    await prisma.agentPendingAction.update({
      where: { token },
      data: { resolvedAt: new Date(), outcome: 'expired' },
    })
    return null
  }

  const claimed = await prisma.agentPendingAction.updateMany({
    where: { token, resolvedAt: null },
    data: { resolvedAt: new Date(), outcome },
  })
  if (claimed.count !== 1) return null

  let parsedArgs: Record<string, unknown> = {}
  try {
    const value = JSON.parse(row.args)
    if (value && typeof value === 'object' && !Array.isArray(value)) parsedArgs = value
  } catch {
    parsedArgs = {}
  }

  let attachments: StoredAttachment[] = []
  try {
    const value = row.attachments ? JSON.parse(row.attachments) : []
    if (Array.isArray(value)) attachments = value
  } catch {
    attachments = []
  }

  // The bytes have done their job once the action is claimed; do not keep
  // megabytes of someone's document in the table.
  if (row.attachments) {
    await prisma.agentPendingAction.update({ where: { token }, data: { attachments: null } }).catch(() => {})
  }

  return {
    token: row.token,
    chatId: row.chatId,
    toolName: row.toolName,
    toolCallId: row.toolCallId,
    args: parsedArgs,
    attachments,
  }
}
