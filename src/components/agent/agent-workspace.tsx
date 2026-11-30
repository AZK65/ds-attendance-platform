'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { AlertCircle, MessageSquarePlus, PanelLeftClose, PanelLeftOpen, Sparkles, Trash2, X } from 'lucide-react'
import { ComposerBar } from './composer-bar'
import { AgentRunView } from './agent-run-view'
import type { ChatSummary, PendingAttachment } from './use-agent-run'
import type { LanguageChoice } from '@/lib/agent/language'
import type { AgentRunState } from '@/lib/agent/types'
import type { MicState } from './use-voice'

const EASE = [0.22, 1, 0.36, 1] as const
const SIDEBAR_KEY = 'qazi:agent:sidebar'
const SIDEBAR_WIDTH = 256

function timeAgo(value: string): string {
  const then = new Date(value).getTime()
  if (Number.isNaN(then)) return ''
  const minutes = Math.round((Date.now() - then) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

export function AgentWorkspace({
  state,
  chats,
  chatId,
  busy,
  error,
  draft,
  language,
  mic,
  speakEnabled,
  speaking,
  onDraftChange,
  onSubmit,
  onSendText,
  onStop,
  onMicToggle,
  onSpeakToggle,
  onLanguageChange,
  attachments,
  onAddFiles,
  onRemoveAttachment,
  onSpeak,
  onStopSpeaking,
  onDecide,
  onNewChat,
  onOpenChat,
  onDeleteChat,
  onClose,
}: {
  state: AgentRunState
  chats: ChatSummary[]
  chatId: string | null
  busy: boolean
  error: string | null
  draft: string
  language: LanguageChoice
  mic: MicState
  speakEnabled: boolean
  speaking: boolean
  onDraftChange: (value: string) => void
  onSubmit: () => void
  /** Sends text straight away — used by the next-step buttons. */
  onSendText: (text: string) => void
  onStop: () => void
  onMicToggle: () => void
  onSpeakToggle: () => void
  onLanguageChange: (language: LanguageChoice) => void
  attachments: PendingAttachment[]
  onAddFiles: (files: File[]) => void
  onRemoveAttachment: (index: number) => void
  onSpeak: (text: string) => void
  onStopSpeaking: () => void
  onDecide: (token: string, decision: 'approved' | 'rejected') => void
  onNewChat: () => void
  onOpenChat: (id: string) => void
  onDeleteChat: (id: string) => void
  onClose: () => void
}) {
  const bottom = useRef<HTMLDivElement>(null)

  // Open by default on a wide screen, closed on a phone where it would cover
  // the transcript. The choice is remembered on desktop.
  // Read on the first render, not in an effect: the workspace only ever
  // mounts in the browser, and starting closed then opening a frame later
  // made the sidebar slide in every single time the assistant was opened.
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  const [sidebarOpen, setSidebarOpen] = useState(
    () => !window.matchMedia('(max-width: 767px)').matches && window.localStorage.getItem(SIDEBAR_KEY) !== '0',
  )
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)')
    const sync = () => {
      setNarrow(media.matches)
      setSidebarOpen(media.matches ? false : window.localStorage.getItem(SIDEBAR_KEY) !== '0')
    }
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  const toggleSidebar = useCallback(() => {
    setSidebarOpen(previous => {
      const next = !previous
      if (!window.matchMedia('(max-width: 767px)').matches) {
        window.localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0')
      }
      return next
    })
  }, [])

  // Escape to close, and keep the page behind from scrolling.
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  // Follow new steps, and follow an answer down the page as it is written.
  const lastStep = state.steps[state.steps.length - 1]
  const writing = lastStep?.kind === 'answer' && lastStep.streaming ? Math.floor(lastStep.markdown.length / 120) : 0
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: writing > 0 ? 'auto' : 'smooth', block: 'end' })
  }, [state.steps.length, writing])

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-[70]"
      role="dialog"
      aria-modal="true"
      aria-label="Assistant"
    >
      {/* Heavy glass, with a diagonal tint so it is not a flat grey wash. */}
      <div
        aria-hidden
        onClick={onClose}
        className="absolute inset-0 bg-gradient-to-br from-background/80 via-background/70 to-brand-red/10 backdrop-blur-2xl"
      />

      <div
        className="relative flex h-full"
        style={{
          paddingTop: 'env(safe-area-inset-top)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {/* History: a column beside the transcript on desktop, so picking a
            chat never covers what you picked it to read. Collapsible; on a
            phone it slides over instead and closes once you choose. */}
        <AnimatePresence initial={false}>
          {sidebarOpen && narrow ? (
            <motion.div
              key="sidebar-scrim"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              aria-hidden
              onClick={() => setSidebarOpen(false)}
              className="absolute inset-0 z-10 bg-black/30"
            />
          ) : null}
          {sidebarOpen ? (
            <motion.aside
              key="sidebar"
              id="agent-history"
              initial={{ width: 0 }}
              animate={{ width: SIDEBAR_WIDTH }}
              exit={{ width: 0 }}
              transition={{ duration: 0.26, ease: EASE }}
              className={`shrink-0 overflow-hidden border-r border-border ${
                narrow ? 'absolute inset-y-0 left-0 z-20 bg-card shadow-xl' : 'bg-card/70'
              }`}
            >
              <div className="flex h-full flex-col" style={{ width: SIDEBAR_WIDTH }}>
              <div className="p-3">
                <button
                  type="button"
                  onClick={() => {
                    onNewChat()
                    if (narrow) setSidebarOpen(false)
                  }}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-full bg-foreground text-[13px] font-medium text-background transition-opacity duration-200 hover:opacity-90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
                >
                  <MessageSquarePlus className="h-4 w-4" />
                  New chat
                </button>
              </div>
              <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Previous chats">
                {chats.length === 0 ? (
                  <p className="px-2 py-6 text-center text-[12px] text-muted-foreground">Nothing here yet.</p>
                ) : (
                  <ul className="space-y-0.5">
                    {chats.map(chat => (
                      <li key={chat.id} className="group relative">
                        <button
                          type="button"
                          onClick={() => {
                            onOpenChat(chat.id)
                            if (narrow) setSidebarOpen(false)
                          }}
                          className={`w-full rounded-lg px-2.5 py-2 pr-8 text-left transition-colors duration-200 ${
                            chat.id === chatId ? 'bg-muted' : 'hover:bg-muted/60'
                          }`}
                        >
                          <span className="block truncate text-[13px] text-foreground">{chat.title}</span>
                          <span className="block text-[11px] text-muted-foreground">{timeAgo(chat.updatedAt)}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteChat(chat.id)}
                          aria-label={`Delete ${chat.title}`}
                          className="absolute right-1.5 top-2 inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:text-brand-red focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red group-hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </nav>
              </div>
            </motion.aside>
          ) : null}
        </AnimatePresence>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-3 border-b border-border px-4 py-3">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={sidebarOpen ? 'Hide previous chats' : 'Show previous chats'}
              aria-expanded={sidebarOpen}
              aria-controls="agent-history"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
            >
              {sidebarOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
            </button>
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-brand-red/10 text-brand-red">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[14px] font-medium text-foreground">
                {chats.find(chat => chat.id === chatId)?.title || 'Assistant'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onNewChat}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              New
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close assistant"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
            <div className="mx-auto max-w-[760px]">
              {state.steps.length === 0 ? (
                <div className="py-16 text-center">
                  <h3 className="text-[22px] font-semibold tracking-tight text-foreground">
                    What do you need doing?
                  </h3>
                  <p className="mx-auto mt-2 max-w-[46ch] text-[14px] leading-[1.6] text-muted-foreground">
                    Ask about students, groups, invoices or the schedule — or tell me to make a group, book
                    classes or issue certificates. Anything that changes something shows you exactly what it
                    will do before it happens.
                  </p>
                </div>
              ) : (
                <AgentRunView
                  state={state}
                  busy={busy}
                  speakEnabled={speakEnabled}
                  speaking={speaking}
                  onSpeak={onSpeak}
                  onStopSpeaking={onStopSpeaking}
                  onAction={onSendText}
                  onDecide={onDecide}
                />
              )}

              <AnimatePresence>
                {error ? (
                  <motion.p
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.25, ease: EASE }}
                    role="alert"
                    className="mt-4 flex items-start gap-2 rounded-xl border border-brand-red/30 bg-brand-red/[0.05] px-3.5 py-2.5 text-[13px] text-brand-red"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    {error}
                  </motion.p>
                ) : null}
              </AnimatePresence>

              <div ref={bottom} className="h-2" />
            </div>
          </div>

          <div className="border-t border-border px-4 py-3">
            <div className="mx-auto max-w-[760px]">
              <ComposerBar
                value={draft}
                onChange={onDraftChange}
                onSubmit={onSubmit}
                onStop={onStop}
                busy={busy}
                mic={mic}
                onMicToggle={onMicToggle}
                speakEnabled={speakEnabled}
                onSpeakToggle={onSpeakToggle}
                language={language}
                onLanguageChange={onLanguageChange}
                attachments={attachments}
                onAddFiles={onAddFiles}
                onRemoveAttachment={onRemoveAttachment}
                autoFocus
              />
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  )
}
