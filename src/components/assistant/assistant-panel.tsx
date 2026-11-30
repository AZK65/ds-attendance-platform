'use client'

import { useEffect, useRef, useState } from 'react'
import { Sparkles, ArrowUpRight, MessageCircle, GraduationCap, CalendarDays, Search } from 'lucide-react'
import { Avatar } from '@/components/affectui/avatar'
import { Button } from '@/components/affectui/button'
import { Dialog } from '@/components/affectui/dialog'
import { MessageActions } from '@/components/affectui/message-actions'
import { TextArea } from '@/components/affectui/text-area'
import { ThinkingLoader } from '@/components/affectui/thinking-loader'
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

const FULLSCREEN = `
dialog.assistant-fullscreen { padding: 0 !important; font-size: 17px; line-height: 1.45; }
dialog.assistant-fullscreen .ui-dlg__panel {
  width: 100vw !important;
  height: 100dvh !important;
  max-width: none !important;
  max-height: none !important;
  border-radius: 0 !important;
}
dialog.assistant-fullscreen .ui-dlg__card { border-radius: 0; }
dialog.assistant-fullscreen .ui-dlg__head { padding: 20px 24px; border-bottom: 1px solid var(--border); align-items: center; }
dialog.assistant-fullscreen .ui-dlg__title { font-size: 18px; line-height: 1.4; font-weight: 600; }
dialog.assistant-fullscreen .ui-dlg__desc { font-size: 13px; }
dialog.assistant-fullscreen .ui-dlg__body { padding: 24px; background: var(--background); }
dialog.assistant-fullscreen .ui-dlg__foot { padding: 16px 24px 24px; background: var(--background); border-top: 1px solid var(--border); }
dialog.assistant-fullscreen .ui-dlg__close { margin: 0; }
dialog.assistant-fullscreen .assistant-composer { margin: 0 auto; max-width: 768px; }
dialog.assistant-fullscreen .assistant-composer .ui-ta__box { border-radius: 12px; }
@media (max-width: 640px) {
  dialog.assistant-fullscreen .ui-dlg__head { padding: 16px; }
  dialog.assistant-fullscreen .ui-dlg__body { padding: 16px; }
  dialog.assistant-fullscreen .ui-dlg__foot { padding: 12px 16px max(16px, env(safe-area-inset-bottom)); }
}
`

export function AssistantLauncher() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        data-testid="assistant-launcher"
        aria-expanded={open}
        aria-label="Open assistant"
        title="Assistant"
        onClick={() => setOpen(true)}
        className={`flex h-10 w-10 items-center justify-center rounded-md border border-border bg-card text-primary transition hover:bg-muted ${open ? 'ring-2 ring-primary' : ''}`}
      >
        <Sparkles className="h-5 w-5" aria-hidden />
      </button>
      {open ? <AssistantScreen onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function AssistantScreen({ onClose }: { onClose: () => void }) {
  const [draft, setDraft] = useState('')
  const [session, setSession] = useState<AssistantSession>(emptySession())
  const [turn, setTurn] = useState<Turn | null>(null)
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const editedWhileListening = useRef(false)
  const usedMic = useRef(false)
  const speechBase = useRef('')
  const lastSpoken = useRef('')
  const { speak, speaking, voiceNote, spokenText } = useSpokenReply()

  const speech = useSpeechInput((spoken) => {
    usedMic.current = true
    if (editedWhileListening.current) return
    const base = speechBase.current.trim()
    setDraft(base ? `${base} ${spoken}` : spoken)
  })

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
    if (text) setSaid(text)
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

  const question = turn?.text || 'Who is it for? I can look someone up, make a certificate, check a class or invoice, add them to a group, or send a WhatsApp.'
  const twoChoices = turn?.choices?.length === 2 ? turn.choices : null
  const suggestions = [
    { label: 'Find a student', prompt: 'Find a student', icon: Search },
    { label: 'Create a certificate', prompt: 'Create a certificate', icon: GraduationCap },
    { label: 'Check classes', prompt: 'Check classes', icon: CalendarDays },
    { label: 'Send a WhatsApp', prompt: 'Send a WhatsApp message', icon: MessageCircle },
  ]

  return (
    <Dialog
      open
      onOpenChange={next => { if (!next) onClose() }}
      title="Assistant"
      description="Your school assistant · Type in English or Urdu, or speak Urdu"
      width="100vw"
      className="assistant-fullscreen"
      data-testid="assistant-panel"
      closeLabel="Close"
      footer={(
        <div className="assistant-composer flex w-full flex-col gap-3 sm:flex-row sm:items-end">
          <TextArea
            data-testid="assistant-composer"
            aria-label="Message. Speech shows up here so you can edit it."
            value={draft}
            minRows={2}
            maxRows={5}
            placeholder="Ask about a student, class, invoice or group…"
            onChange={event => {
              setDraft(event.target.value)
              if (speech.listening) editedWhileListening.current = true
            }}
            onSubmitShortcut={() => { void send() }}
            className="min-w-0 flex-1"
          />
          <div className="flex gap-2">
            <Button
              data-testid="assistant-mic"
              aria-pressed={speech.listening}
              size="lg"
              variant={speech.listening ? 'destructive' : 'secondary'}
              disabled={busy}
              onClick={() => {
                if (speech.listening) {
                  speech.stop()
                  return
                }
                speechBase.current = draft
                editedWhileListening.current = false
                speech.start()
              }}
            >
              {speech.listening ? 'Stop listening' : 'Talk'}
            </Button>
            <Button size="lg" variant="primary" disabled={busy || !draft.trim()} onClick={() => { void send() }}>
              Send
            </Button>
          </div>
        </div>
      )}
    >
      <style href="assistant-fullscreen" precedence="default">{FULLSCREEN}</style>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-4 sm:py-8">
        {!turn && !said && !busy ? (
          <section aria-label="Getting started" className="flex flex-col gap-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-card text-foreground"><Sparkles className="h-6 w-6" aria-hidden /></div>
            <div className="flex max-w-xl flex-col gap-2">
              <p className="text-sm font-medium text-muted-foreground">Qazi assistant</p>
              <h2 className="text-3xl font-semibold tracking-tight text-foreground">How can I help today?</h2>
              <p data-testid="assistant-question" className="text-base text-muted-foreground">Find school records or start a task. Type in English or Urdu, or use the microphone to speak Urdu.</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {suggestions.map(({ label, prompt, icon: Icon }) => (
                <button key={label} type="button" onClick={() => { void send({ text: prompt }) }} className="group flex items-center gap-3 rounded-xl border border-border bg-card p-4 text-start text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Icon className="h-5 w-5 text-muted-foreground" aria-hidden />
                  <span className="flex-1">{label}</span><ArrowUpRight className="h-4 w-4 text-muted-foreground" aria-hidden />
                </button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">Actions such as sending a message require your confirmation first.</p>
          </section>
        ) : (
          <section aria-label="Conversation" aria-busy={busy} className="flex flex-col gap-5">
            {said ? <div className="ms-auto max-w-[85%] rounded-2xl bg-muted px-4 py-3 text-base text-foreground" dir="auto">{said}</div> : null}
            {busy ? <div role="status"><ThinkingLoader variant="pill" phases={['Checking your request']} /></div> : turn ? (
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground"><Sparkles className="h-4 w-4" aria-hidden /></div>
                <div className="min-w-0 flex-1 space-y-3 pt-1">
                  <p className="text-sm font-medium text-muted-foreground">Qazi assistant</p>
                  <p data-testid="assistant-question" className="whitespace-pre-wrap text-base leading-relaxed text-foreground" dir="auto">{question}</p>
                  <MessageActions text={turn.text} actions={['speak', 'copy']} speaking={speaking} quiet={false} onSpeak={playing => { if (playing) void speak(turn.text, turn.language) }} />
                </div>
              </div>
            ) : null}
          </section>
        )}
        {speaking ? (
          <p data-testid="assistant-speaking" className="text-sm text-muted-foreground" role="status">
            {turn?.language === 'ur' ? 'بول رہا ہوں' : 'Speaking'}: {spokenText}
          </p>
        ) : null}
        {voiceNote ? <p className="text-sm text-muted-foreground" role="status">{voiceNote}</p> : null}
        {turn?.students?.length ? (
          <ul className="flex flex-col gap-3">
            {turn.students.map(student => (
              <li key={student.id} className="flex items-center gap-4 rounded-2xl border border-border bg-card p-4">
                {student.image ? (
                  // Profile photos are stored data URLs. Signatures are never included.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={student.image} alt="" className="h-12 w-12 rounded-xl object-cover" />
                ) : (
                  <Avatar name={student.name} size={40} />
                )}
                <span>
                  <span className="block text-base font-semibold text-foreground">{student.name}</span>
                  <span className="block text-sm text-muted-foreground">{student.phone || 'No phone'} · {student.detail}</span>
                  {student.href ? <a href={student.href} className="text-sm font-medium text-foreground underline underline-offset-4">Open profile</a> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {twoChoices && !turn?.confirmation ? (
          <div className="flex flex-wrap gap-2" aria-label="Choose an option">
            {twoChoices.map(choice => <Button key={choice.id} size="lg" variant="secondary" disabled={busy} onClick={() => { void send({ text: '', choiceId: choice.id }) }}>{choice.label}</Button>)}
          </div>
        ) : null}
        {turn?.choices && turn.choices.length > 2 ? (
          <div className="flex flex-col gap-2">
            {turn.choices.map(choice => (
              <Button key={choice.id} size="lg" variant="secondary" disabled={busy} onClick={() => { void send({ text: '', choiceId: choice.id }) }}>
                {choice.label}
              </Button>
            ))}
          </div>
        ) : null}
        {turn?.confirmation ? (
          <div className="flex flex-wrap gap-3">
            <Button size="lg" variant="secondary" disabled={busy} onClick={() => { void send({ text: 'no' }) }}>Cancel</Button>
            <Button size="lg" data-testid="assistant-confirm" disabled={busy} onClick={() => { void send({ text: '', confirmed: true }) }}>Confirm</Button>
          </div>
        ) : null}
        {error ? <p className="rounded-xl border border-destructive bg-card p-4 text-sm text-destructive" role="alert">{error}</p> : null}
        {speech.listening ? <p className="text-sm text-muted-foreground" role="status">Listening in Urdu</p> : null}
        {speech.error ? <p className="text-sm text-destructive" role="alert">{speech.error}</p> : null}
        {speech.supported === false && !speech.error ? (
          <p className="text-sm text-muted-foreground" role="status">This browser cannot use the microphone. You can still type.</p>
        ) : null}
      </div>
    </Dialog>
  )
}
