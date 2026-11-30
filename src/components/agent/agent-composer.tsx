'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence } from 'motion/react'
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
  const [focused, setFocused] = useState(false)
  const dock = useRef<HTMLDivElement>(null)
  const leaveTimer = useRef<number | null>(null)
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

  // Collapse on scroll down, come back on scroll up. Capture phase so the
  // page's own scroll container counts, wherever it is.
  //
  // Only a page-sized scroller counts: a dropdown, a table cell or the text
  // field itself scrolling is not the person moving down the page. Each
  // scroller keeps its own position, and it takes a deliberate move — not a
  // pixel of jitter — to change state.
  useEffect(() => {
    if (open) return
    const anchors = new WeakMap<object, number>()
    const onScroll = (event: Event) => {
      const target = event.target
      const element = target instanceof HTMLElement && target !== document.body ? target : null
      if (element && dock.current?.contains(element)) return
      if (element && element.clientHeight < window.innerHeight * 0.5) return

      const key: object = element ?? document
      const top = element ? element.scrollTop : window.scrollY
      const anchor = anchors.get(key) ?? top
      if (top <= 40) {
        setCollapsed(false)
        anchors.set(key, top)
      } else if (top - anchor > 32) {
        setCollapsed(true)
        anchors.set(key, top)
      } else if (anchor - top > 16) {
        setCollapsed(false)
        anchors.set(key, top)
      } else if (!anchors.has(key)) {
        anchors.set(key, top)
      }
    }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [open])

  // Read the newest answer aloud when speech is on.
  useEffect(() => {
    if (!spoken.enabled) return
    // Only whole answers: one still being written would be read out half-finished.
    const answers = agent.state.steps.filter(step => step.kind === 'answer' && !step.streaming)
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

  const micError = voice.error || attachError

  // Leaving waits a beat before collapsing, so brushing past the edge on the
  // way to a button does not snap the bar shut.
  const hoverIn = useCallback(() => {
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current)
    leaveTimer.current = null
    setHovered(true)
  }, [])
  const hoverOut = useCallback(() => {
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => setHovered(false), 260)
  }, [])
  useEffect(
    () => () => {
      if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current)
    },
    [],
  )

  // Never fold the bar away from under someone who is using it.
  const inUse =
    focused ||
    draft.trim().length > 0 ||
    attachments.length > 0 ||
    voice.state === 'recording' ||
    voice.state === 'transcribing' ||
    agent.busy ||
    Boolean(micError)
  const expanded = !collapsed || hovered || inUse

  const expandAndFocus = useCallback(() => {
    hoverIn()
    // The click has already re-rendered the bar as usable by the next frame.
    requestAnimationFrame(() => dock.current?.querySelector('textarea')?.focus())
  }, [hoverIn])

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
          className="pointer-events-none fixed inset-x-0 z-40 mx-auto w-full max-w-2xl px-4"
          style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          {/* One dock, two faces. Both stay mounted and cross-fade from the
              same bottom-centre point, so collapsing reads as the bar
              shrinking into the pill — no gap between one leaving and the
              other arriving, and nothing typed is lost to a remount. */}
          <div
            ref={dock}
            className="relative"
            onMouseEnter={hoverIn}
            onMouseLeave={hoverOut}
            onFocusCapture={() => setFocused(true)}
            onBlurCapture={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false)
            }}
          >
            <div
              inert={!expanded}
              className={`origin-bottom transition-[opacity,transform] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none ${
                expanded
                  ? 'pointer-events-auto translate-y-0 scale-100 opacity-100'
                  : 'pointer-events-none translate-y-3 scale-[0.92] opacity-0'
              }`}
            >
              {micError ? (
                <p role="alert" className="mb-2 rounded-lg bg-brand-red px-3 py-1.5 text-[12px] text-white">
                  {micError}
                </p>
              ) : null}
              {bar}
            </div>

            <button
              type="button"
              onClick={expandAndFocus}
              tabIndex={expanded ? -1 : 0}
              aria-hidden={expanded}
              className={`absolute bottom-0 left-1/2 flex h-10 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-border bg-card px-4 text-[13px] text-card-foreground shadow-lg shadow-black/5 transition-[opacity,transform,border-color] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-brand-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red motion-reduce:transition-none dark:shadow-black/40 ${
                expanded ? 'pointer-events-none scale-90 opacity-0' : 'pointer-events-auto scale-100 opacity-100'
              }`}
            >
              <Sparkles className="h-4 w-4 text-brand-red" />
              Ask the assistant
            </button>
          </div>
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
