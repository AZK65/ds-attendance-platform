'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { Sparkles } from 'lucide-react'
import { ComposerBar } from './composer-bar'
import { AgentWorkspace } from './agent-workspace'
import { useAgentRun, type PendingAttachment } from './use-agent-run'
import { MAX_ATTACHMENTS, readAttachment } from './read-attachment'
import { useSpokenReply, useVoiceInput } from './use-voice'
import { detectLanguage, isLanguageChoice, type LanguageChoice } from '@/lib/agent/language'

// A new key on purpose: the old one held a fixed language for everyone, and
// the default is now to follow whatever the person speaks or types.
const LANGUAGE_KEY = 'qazi:agent:language-choice'
const SPRING = { type: 'spring', stiffness: 380, damping: 34 } as const

/**
 * Mounted once, on every staff page. Fixed to the bottom of the viewport, so
 * it does not matter where in the tree it sits.
 *
 * The floating bar and the workspace's bottom bar are the same component with
 * the same layoutId, so opening the workspace reads as the bar growing into
 * it rather than a panel appearing over the page.
 */
const noopSubscribe = () => () => {}

export function AgentComposer() {
  // False on the server and during hydration, true afterwards — so the inner
  // component, which reads localStorage in its initial state, never renders
  // anywhere that could disagree with the server.
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false)
  return mounted ? <AgentComposerInner /> : null
}

function AgentComposerInner() {
  const [open, setOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [draft, setDraft] = useState('')
  const [language, setLanguage] = useState<LanguageChoice>(() => {
    const saved = window.localStorage.getItem(LANGUAGE_KEY)
    return isLanguageChoice(saved) ? saved : 'auto'
  })
  const pinned = language === 'auto' ? null : language
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [attachError, setAttachError] = useState<string | null>(null)

  const agent = useAgentRun()
  const voice = useVoiceInput(
    useCallback((text: string) => {
      setDraft(previous => (previous.trim() ? `${previous.trim()} ${text}` : text))
      setOpen(true)
    }, []),
    pinned,
  )
  const spoken = useSpokenReply()

  const lastSpokenId = useRef<string | null>(null)

  const changeLanguage = useCallback((next: LanguageChoice) => {
    setLanguage(next)
    window.localStorage.setItem(LANGUAGE_KEY, next)
  }, [])

  // Collapse on scroll down, come back on scroll up. Capture phase so inner
  // scroll containers count too; `last` is seeded once, not per event, or a
  // single scroll never reads as "down".
  useEffect(() => {
    if (open) return
    let last = 0
    const onScroll = (event: Event) => {
      const target = event.target as HTMLElement | null
      const top =
        target instanceof HTMLElement && typeof target.scrollTop === 'number' && target !== document.body
          ? target.scrollTop
          : window.scrollY
      if (top <= 40) setCollapsed(false)
      else if (top > last + 2) setCollapsed(true)
      else if (top < last - 2) setCollapsed(false)
      last = top
    }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [open])

  // Read the newest answer aloud when speech is on.
  useEffect(() => {
    if (!spoken.enabled) return
    const answers = agent.state.steps.filter(step => step.kind === 'answer')
    const latest = answers[answers.length - 1]
    if (!latest || latest.id === lastSpokenId.current) return
    lastSpokenId.current = latest.id
    if (latest.kind === 'answer') void spoken.speak(latest.markdown, pinned ?? detectLanguage(latest.markdown) ?? 'en')
  }, [agent.state.steps, spoken, pinned])

  const addFiles = useCallback(
    async (files: File[]) => {
      setAttachError(null)
      const room = MAX_ATTACHMENTS - attachments.length
      if (room <= 0) {
        setAttachError(`You can attach up to ${MAX_ATTACHMENTS} files at a time.`)
        return
      }
      const accepted: PendingAttachment[] = []
      for (const file of files.slice(0, room)) {
        try {
          accepted.push(await readAttachment(file))
        } catch (caught) {
          setAttachError(caught instanceof Error ? caught.message : 'That file could not be attached.')
        }
      }
      if (files.length > room) setAttachError(`Only the first ${room} were attached — the limit is ${MAX_ATTACHMENTS}.`)
      if (accepted.length > 0) setAttachments(previous => [...previous, ...accepted])
    },
    [attachments.length],
  )

  const send = useCallback(
    (text?: string) => {
      const value = (text ?? draft).trim()
      // A next-step button sends its own text and never carries the files
      // sitting in the composer.
      const files = text === undefined ? attachments : []
      if ((!value && files.length === 0) || agent.busy) return
      if (voice.state === 'recording') voice.stop()
      setOpen(true)
      setDraft('')
      if (text === undefined) setAttachments([])
      setAttachError(null)
      agent.submit(value, pinned ?? undefined, files)
    },
    [agent, attachments, draft, pinned, voice],
  )

  const toggleMic = useCallback(() => {
    if (voice.state === 'recording') voice.stop()
    else void voice.start()
  }, [voice])

  const expanded = !collapsed || hovered
  const micError = voice.error || attachError

  const bar = (
    <ComposerBar
      value={draft}
      onChange={setDraft}
      onSubmit={() => send()}
      onStop={agent.stop}
      busy={agent.busy}
      mic={voice.state}
      onMicToggle={toggleMic}
      speakEnabled={spoken.enabled}
      onSpeakToggle={spoken.toggle}
      language={language}
      onLanguageChange={changeLanguage}
      attachments={attachments}
      onAddFiles={files => void addFiles(files)}
      onRemoveAttachment={index => setAttachments(previous => previous.filter((_, i) => i !== index))}
    />
  )

  return (
    <>
      {!open ? (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-4 z-40 mx-auto w-full max-w-2xl px-4"
          style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          <AnimatePresence mode="wait" initial={false}>
            {expanded ? (
              <motion.div
                key="full"
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="pointer-events-auto"
              >
                {micError ? (
                  <p role="alert" className="mb-2 rounded-lg bg-brand-red px-3 py-1.5 text-[12px] text-white">
                    {micError}
                  </p>
                ) : null}
                {bar}
              </motion.div>
            ) : (
              <motion.button
                key="pill"
                type="button"
                layout
                onClick={() => setHovered(true)}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={SPRING}
                className="pointer-events-auto mx-auto flex h-10 items-center gap-2 rounded-full border border-border bg-card px-4 text-[13px] text-card-foreground shadow-lg shadow-black/5 transition-colors hover:border-brand-red dark:shadow-black/40"
              >
                <Sparkles className="h-4 w-4 text-brand-red" />
                Ask the assistant
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      ) : null}

      {createPortal(
        <AnimatePresence>
          {open ? (
            <AgentWorkspace
              state={agent.state}
              chats={agent.chats}
              chatId={agent.chatId}
              busy={agent.busy}
              error={agent.error || micError}
              draft={draft}
              language={language}
              mic={voice.state}
              speakEnabled={spoken.enabled}
              speaking={spoken.speaking}
              onDraftChange={setDraft}
              onSubmit={() => send()}
              onSendText={text => send(text)}
              onStop={agent.stop}
              onMicToggle={toggleMic}
              onSpeakToggle={spoken.toggle}
              onLanguageChange={changeLanguage}
              attachments={attachments}
              onAddFiles={files => void addFiles(files)}
              onRemoveAttachment={index => setAttachments(previous => previous.filter((_, i) => i !== index))}
              onSpeak={text => void spoken.speak(text, pinned ?? detectLanguage(text) ?? 'en')}
              onStopSpeaking={spoken.stop}
              onDecide={agent.resolveConfirm}
              onNewChat={agent.newChat}
              onOpenChat={id => void agent.openChat(id)}
              onDeleteChat={id => void agent.removeChat(id)}
              onClose={() => {
                spoken.stop()
                if (voice.state === 'recording') voice.stop()
                setOpen(false)
              }}
            />
          ) : null}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
