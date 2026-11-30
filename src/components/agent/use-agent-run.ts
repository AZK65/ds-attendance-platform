'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AgentAttachment,
  AgentEvent,
  AgentLanguage,
  AgentRunState,
  AgentStep,
} from '@/lib/agent/types'

/** A file picked in the composer, ready to send. */
export type PendingAttachment = AgentAttachment & { dataUrl: string }

/** Ends a turn's loose ends: spinners stop, half-arrived answers are dropped. */
function settleSteps(steps: AgentStep[]): AgentStep[] {
  return steps
    .filter(step => !(step.kind === 'answer' && step.streaming))
    .map(step => (step.kind === 'thinking' && !step.done ? { ...step, done: true } : step))
}

export type ChatSummary = { id: string; title: string; updatedAt: string; language: string }

const EMPTY: AgentRunState = {
  status: 'idle',
  prompt: '',
  steps: [],
  startedAt: null,
  language: 'en',
}

/**
 * The brain. Owns the transcript, the chat list and the SSE connection.
 *
 * Steps are appended, never replaced, so one chat reads as a continuous
 * multi-turn transcript. The server owns the LLM conversation — the client
 * only ever sends a chatId, so a tampered client cannot forge history.
 */
export function useAgentRun() {
  const [state, setState] = useState<AgentRunState>(EMPTY)
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [chatId, setChatId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const chatIdRef = useRef<string | null>(null)

  useEffect(() => {
    chatIdRef.current = chatId
  }, [chatId])

  const refreshChats = useCallback(async () => {
    try {
      const response = await fetch('/api/agent/chats')
      if (!response.ok) return
      const data = await response.json()
      setChats(Array.isArray(data.chats) ? data.chats : [])
    } catch {
      // The list is a convenience; a failure here must not break a run.
    }
  }, [])

  useEffect(() => {
    void refreshChats()
  }, [refreshChats])

  const applyEvent = useCallback((event: AgentEvent) => {
    setState(previous => {
      switch (event.type) {
        case 'step': {
          const index = previous.steps.findIndex(step => step.id === event.step.id)
          const steps =
            index >= 0
              ? previous.steps.map((step, i) => (i === index ? event.step : step))
              : [...previous.steps, event.step]
          return { ...previous, steps }
        }
        case 'step-update': {
          const steps = previous.steps.map(step =>
            step.id === event.id && step.kind === 'tool' ? { ...step, ...event.patch } : step,
          )
          return { ...previous, steps }
        }
        case 'step-remove':
          return { ...previous, steps: previous.steps.filter(step => step.id !== event.id) }
        case 'status':
          return { ...previous, status: event.status }
        default:
          return previous
      }
    })
    if (event.type === 'error') setError(event.message)
  }, [])

  /** Reads the SSE body and applies frames until the stream ends. */
  const consume = useCallback(
    async (response: Response) => {
      const headerChatId = response.headers.get('X-Agent-Chat-Id')
      if (headerChatId) {
        setChatId(headerChatId)
        chatIdRef.current = headerChatId
      }

      const reader = response.body?.getReader()
      if (!reader) throw new Error('The agent sent no response body.')

      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          try {
            applyEvent(JSON.parse(line.slice(6)) as AgentEvent)
          } catch {
            // A half-written frame is harmless; the next read completes it.
          }
        }
      }
    },
    [applyEvent],
  )

  const post = useCallback(
    async (body: Record<string, unknown>, optimistic?: AgentStep[]) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      setError(null)

      setState(previous => ({
        ...previous,
        status: 'thinking',
        startedAt: previous.startedAt ?? Date.now(),
        steps: optimistic ? [...previous.steps, ...optimistic] : previous.steps,
      }))

      try {
        const response = await fetch('/api/agent/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          // `stream` tells the server this page can draw an answer as it arrives.
          body: JSON.stringify({ ...body, chatId: chatIdRef.current, stream: true }),
        })

        if (!response.ok) {
          const data = await response.json().catch(() => ({}))
          throw new Error(data.error || 'The agent could not be reached.')
        }

        await consume(response)
        // Whatever happened, no spinner outlives its stream.
        setState(previous => ({
          ...previous,
          steps: settleSteps(previous.steps),
        }))
        void refreshChats()
      } catch (caught) {
        if (controller.signal.aborted) {
          setState(previous => ({ ...previous, status: 'stopped' }))
          return
        }
        setError(caught instanceof Error ? caught.message : 'Something went wrong.')
        setState(previous => ({
          ...previous,
          status: 'error',
          steps: settleSteps(previous.steps),
        }))
      }
    },
    [consume, refreshChats],
  )

  const submit = useCallback(
    (text: string, language?: AgentLanguage, attachments: PendingAttachment[] = []) => {
      const trimmed = text.trim()
      if (!trimmed && attachments.length === 0) return
      // One id for the turn, shared with the server, so the optimistic steps
      // below are the same steps the stream later updates — not duplicates.
      const turnId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const shown: AgentAttachment[] = attachments.map(file => ({ name: file.name, kind: file.kind }))
      void post(
        {
          text: trimmed,
          language,
          turnId,
          ...(attachments.length > 0
            ? { attachments: attachments.map(file => ({ name: file.name, dataUrl: file.dataUrl })) }
            : {}),
        },
        [
          {
            id: `user-${turnId}`,
            kind: 'user',
            text: trimmed || 'Please look at what I attached.',
            ...(shown.length > 0 ? { attachments: shown } : {}),
          },
          { id: `thinking-${turnId}`, kind: 'thinking', phases: ['Thinking'], done: false, startedAt: Date.now() },
        ],
      )
    },
    [post],
  )

  const resolveConfirm = useCallback(
    (token: string, decision: 'approved' | 'rejected') => {
      setState(previous => ({
        ...previous,
        steps: previous.steps.map(step =>
          step.kind === 'tool' && step.confirm?.token === token
            ? { ...step, status: decision === 'approved' ? 'running' : 'rejected', confirm: undefined }
            : step,
        ),
      }))
      void post({ approve: { token, decision } })
    },
    [post],
  )

  const stop = useCallback(() => {
    abortRef.current?.abort()
    setState(previous => ({
      ...previous,
      status: 'stopped',
      steps: settleSteps(previous.steps),
    }))
  }, [])

  const newChat = useCallback(() => {
    abortRef.current?.abort()
    setChatId(null)
    chatIdRef.current = null
    setError(null)
    setState(EMPTY)
  }, [])

  const openChat = useCallback(async (id: string) => {
    abortRef.current?.abort()
    setError(null)
    setChatId(id)
    chatIdRef.current = id
    try {
      const response = await fetch(`/api/agent/chats/${id}`)
      if (!response.ok) throw new Error('That chat could not be opened.')
      const data = await response.json()
      setState({
        status: 'done',
        prompt: '',
        steps: Array.isArray(data.chat?.steps) ? data.chat.steps : [],
        startedAt: null,
        language: data.chat?.language || 'en',
      })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That chat could not be opened.')
      setState(EMPTY)
    }
  }, [])

  const removeChat = useCallback(
    async (id: string) => {
      setChats(previous => previous.filter(chat => chat.id !== id))
      await fetch(`/api/agent/chats/${id}`, { method: 'DELETE' }).catch(() => {})
      if (chatIdRef.current === id) newChat()
      void refreshChats()
    },
    [newChat, refreshChats],
  )

  const busy = state.status === 'thinking' || state.status === 'working'

  return {
    state,
    chats,
    chatId,
    error,
    busy,
    submit,
    stop,
    newChat,
    openChat,
    removeChat,
    resolveConfirm,
    clearError: () => setError(null),
  }
}
