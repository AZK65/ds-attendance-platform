'use client'

import { useEffect, useRef, useState } from 'react'
import { Mic, Sparkles, Square } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useSpeechInput, useSpokenReply } from './use-speech-input'
import { emptySession, type AssistantChoice, type AssistantLanguage, type AssistantSession, type PendingAction, type StudentCard } from '@/lib/assistant/types'

type Turn = {
  text: string
  language: AssistantLanguage
  students: StudentCard[]
  choices: AssistantChoice[]
  confirmation: PendingAction | null
  session: AssistantSession
}

export function AssistantLauncher() {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      const target = event.target as Node
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        data-testid="assistant-launcher"
        aria-expanded={open}
        aria-label="Open assistant"
        title="Assistant"
        onClick={() => setOpen(value => !value)}
        className={`flex h-10 w-10 items-center justify-center rounded-md border border-border bg-card text-primary transition hover:bg-muted ${open ? 'ring-2 ring-primary' : ''}`}
      >
        <Sparkles className="h-5 w-5" aria-hidden />
      </button>
      <AnimatePresence>
        {open ? <AssistantPanel panelRef={panelRef} onClose={() => setOpen(false)} /> : null}
      </AnimatePresence>
    </div>
  )
}

function AssistantPanel({ panelRef, onClose }: { panelRef: React.RefObject<HTMLDivElement | null>; onClose: () => void }) {
  const [draft, setDraft] = useState('')
  const [session, setSession] = useState<AssistantSession>(emptySession())
  const [turn, setTurn] = useState<Turn | null>(null)
  const [earlier, setEarlier] = useState<{ role: 'user' | 'assistant'; text: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const editedWhileListening = useRef(false)
  const usedMic = useRef(false)
  const speechBase = useRef('')
  const lastSpoken = useRef('')
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const { speak, speaking, voiceNote, spokenText } = useSpokenReply()

  const speech = useSpeechInput((spoken) => {
    usedMic.current = true
    if (editedWhileListening.current) return
    const base = speechBase.current.trim()
    setDraft(base ? `${base} ${spoken}` : spoken)
  })

  useEffect(() => {
    if (!speech.listening) composerRef.current?.focus()
  }, [speech.listening])

  useEffect(() => {
    if (!turn?.text || turn.text === lastSpoken.current) return
    lastSpoken.current = turn.text
    void speak(turn.text, turn.language)
  }, [turn, speak])

  async function send(extra: { text?: string; choiceId?: string; confirmed?: boolean } = {}) {
    const text = (extra.text ?? draft).trim()
    if (!text && !extra.choiceId && !extra.confirmed) return
    if (speech.listening) speech.stop()
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          choiceId: extra.choiceId || '',
          confirmed: extra.confirmed === true,
          speechLanguage: usedMic.current || turn?.language === 'ur' ? 'ur-PK' : null,
          session,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Please try again.')
      setEarlier(text ? [{ role: 'user', text }] : [])
      setTurn(data)
      setSession(data.session || emptySession())
      if (!extra.choiceId && !extra.confirmed) setDraft('')
      speechBase.current = ''
      editedWhileListening.current = false
      usedMic.current = false
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const question = turn?.text || 'Who is it for?'

  return (
    <motion.div
      ref={panelRef}
      role="dialog"
      aria-label="Assistant"
      data-testid="assistant-panel"
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6 }}
      transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
      className="absolute end-0 top-12 z-50 flex max-h-[min(36rem,calc(100dvh-6rem))] w-[min(26rem,calc(100vw-1.5rem))] flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-4 text-foreground shadow-xl"
    >
      <div className="flex items-start justify-between gap-3">
        <p data-testid="assistant-question" className="text-xl font-semibold leading-snug">{busy ? 'One moment.' : question}</p>
        <button type="button" onClick={onClose} className="shrink-0 rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted" aria-label="Close assistant">Close</button>
      </div>
      {earlier.length > 0 ? (
        <div className="flex flex-col gap-1">
          {earlier.map((line, index) => (
            <p key={`${line.role}-${index}`} className={`text-sm leading-5 ${line.role === 'user' ? 'text-foreground' : 'text-muted-foreground'}`}>
              {line.text}
            </p>
          ))}
        </div>
      ) : null}
      {speaking ? (
        <p data-testid="assistant-speaking" className="text-base text-muted-foreground">
          {turn?.language === 'ur' ? 'بول رہا ہوں' : 'Speaking'}: {spokenText}
        </p>
      ) : null}
      {voiceNote ? <p className="text-base text-muted-foreground" role="status">{voiceNote}</p> : null}
      {turn?.students?.length ? (
        <ul className="flex flex-col gap-2">
          {turn.students.map((student, index) => (
            <motion.li
              key={student.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05, duration: 0.2 }}
              className="flex items-center gap-3 rounded-xl border border-border px-3 py-3"
            >
              {student.image ? (
                // Stored profile photos are data URLs. Signatures are never passed here.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={student.image} alt="" className="h-16 w-16 shrink-0 rounded-full object-cover" />
              ) : (
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-muted text-lg font-semibold">
                  {student.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span>
                <span className="block text-lg font-semibold">{student.name}</span>
                <span className="block text-base text-muted-foreground">{student.phone || 'No phone'} · {student.detail}</span>
                {student.href ? <a href={student.href} className="text-base font-medium underline">Open their page</a> : null}
              </span>
            </motion.li>
          ))}
        </ul>
      ) : null}
      {turn?.choices?.length ? (
        <div className="flex flex-col gap-2">
          {turn.choices.map(choice => (
            <button
              key={choice.id}
              type="button"
              disabled={busy}
              onClick={() => { void send({ text: '', choiceId: choice.id }) }}
              className="min-h-12 rounded-lg border border-border bg-background px-3 text-left text-lg font-medium hover:bg-muted"
            >
              {choice.label}
            </button>
          ))}
        </div>
      ) : null}
      {turn?.confirmation ? (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => { void send({ text: 'no' }) }}
            className="min-h-12 flex-1 rounded-lg border border-border text-lg font-medium hover:bg-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="assistant-confirm"
            disabled={busy}
            onClick={() => { void send({ text: '', confirmed: true }) }}
            className="min-h-12 flex-1 rounded-lg bg-primary text-lg font-semibold text-primary-foreground"
          >
            Confirm
          </button>
        </div>
      ) : null}
      {error ? <p className="text-base text-red-600" role="alert">{error}</p> : null}
      <label className="flex flex-col gap-2">
        <span className="sr-only">Message</span>
        <textarea
          ref={composerRef}
          data-testid="assistant-composer"
          value={draft}
          rows={2}
          placeholder="Type, or talk and then edit"
          aria-label="Message. Speech shows up here so you can edit it."
          onChange={event => {
            setDraft(event.target.value)
            if (speech.listening) editedWhileListening.current = true
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              void send()
            }
          }}
          className="w-full resize-none rounded-lg border border-border bg-background px-3 py-3 text-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="assistant-mic"
          aria-pressed={speech.listening}
          onClick={() => {
            if (speech.listening) {
              speech.stop()
              return
            }
            speechBase.current = draft
            editedWhileListening.current = false
            speech.start()
          }}
          className={`relative inline-flex min-h-12 min-w-28 items-center justify-center gap-2 rounded-lg px-4 text-lg font-semibold ${speech.listening ? 'bg-red-600 text-white' : 'bg-primary text-primary-foreground'}`}
        >
          {speech.listening ? <span className="absolute inset-0 animate-ping rounded-lg bg-red-400 opacity-30" aria-hidden /> : null}
          {speech.listening ? <Square className="h-5 w-5" aria-hidden /> : <Mic className="h-5 w-5" aria-hidden />}
          {speech.listening ? 'Stop' : 'Talk'}
        </button>
        <span className="text-base text-muted-foreground" role="status">
          {speech.listening ? 'Listening in Urdu' : 'Urdu or English'}
        </span>
        <button
          type="button"
          disabled={busy || !draft.trim()}
          onClick={() => { void send() }}
          className="ms-auto min-h-12 rounded-lg border border-border px-4 text-lg font-medium disabled:opacity-50"
        >
          Send
        </button>
      </div>
      {speech.error ? <p className="text-base text-red-600" role="alert">{speech.error}</p> : null}
      {speech.supported === false && !speech.error ? (
        <p className="text-base text-muted-foreground" role="status">This browser cannot use the microphone. You can still type.</p>
      ) : null}
    </motion.div>
  )
}
