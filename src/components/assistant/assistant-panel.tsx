'use client'

import { useEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Avatar } from '@/components/affectui/avatar'
import { Button } from '@/components/affectui/button'
import { DecisionInbox } from '@/components/affectui/decision-inbox'
import { Dialog } from '@/components/affectui/dialog'
import { MessageActions } from '@/components/affectui/message-actions'
import { TextArea } from '@/components/affectui/text-area'
import { ThinkingLoader } from '@/components/affectui/thinking-loader'
import { ToolCallCard } from '@/components/affectui/tool-call-card'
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
dialog.assistant-fullscreen .ui-dlg__title { font-size: 22px; line-height: 1.3; }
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
  const [toolStarted, setToolStarted] = useState<number | undefined>(undefined)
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
    setToolStarted(Date.now())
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
  const toolName = turn?.confirmation?.action || turn?.session.task || 'assistant'
  const toolStatus = busy ? 'running' : error ? 'error' : 'success'

  return (
    <Dialog
      open
      onOpenChange={next => { if (!next) onClose() }}
      title="Assistant"
      description="Talk or type. I ask one thing at a time."
      width="100vw"
      className="assistant-fullscreen"
      data-testid="assistant-panel"
      closeLabel="Close"
      footer={(
        <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-end">
          <TextArea
            data-testid="assistant-composer"
            aria-label="Message. Speech shows up here so you can edit it."
            label="Message"
            value={draft}
            minRows={2}
            maxRows={5}
            placeholder="Type, or talk and then edit"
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
              variant={speech.listening ? 'destructive' : 'primary'}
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
              {speech.listening ? 'Stop' : 'Talk'}
            </Button>
            <Button size="lg" variant="secondary" disabled={busy || !draft.trim()} onClick={() => { void send() }}>
              Send
            </Button>
          </div>
        </div>
      )}
    >
      <style href="assistant-fullscreen" precedence="default">{FULLSCREEN}</style>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 py-2">
        <p data-testid="assistant-question" className="text-2xl font-semibold leading-snug text-balance">{busy ? 'One moment.' : question}</p>
        {said ? <p className="text-base text-neutral-500">You said: {said}</p> : null}
        <ThinkingLoader
          variant="pill"
          done={!busy && Boolean(turn)}
          phases={busy ? ['Looking that up', 'Checking the school records'] : ['Ready']}
          doneLabel={turn?.language === 'ur' ? 'ہو گیا' : 'Ready'}
        />
        {(busy || turn) ? (
          <ToolCallCard
            name={String(toolName)}
            summary={turn?.students?.length ? `Found ${turn.students.map(student => student.name).join(', ')}` : 'School records'}
            status={toolStatus}
            startedAt={toolStarted}
            error={error || undefined}
            result={turn?.students?.length ? turn.students.map(student => ({ name: student.name, phone: student.phone, detail: student.detail })) : undefined}
          />
        ) : null}
        {speaking ? (
          <p data-testid="assistant-speaking" className="text-base text-neutral-600">
            {turn?.language === 'ur' ? 'بول رہا ہوں' : 'Speaking'}: {spokenText}
          </p>
        ) : null}
        {voiceNote ? <p className="text-base text-neutral-600" role="status">{voiceNote}</p> : null}
        {turn?.text ? (
          <MessageActions
            text={turn.text}
            actions={['speak', 'copy']}
            speaking={speaking}
            quiet={false}
            onSpeak={playing => { if (playing) void speak(turn.text, turn.language) }}
          />
        ) : null}
        {turn?.students?.length ? (
          <ul className="flex flex-col gap-3">
            {turn.students.map(student => (
              <li key={student.id} className="flex items-center gap-4 rounded-2xl border border-neutral-200 bg-white px-4 py-4">
                {student.image ? (
                  // Profile photos are stored data URLs. Signatures are never included.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={student.image} alt="" className="h-20 w-20 rounded-2xl object-cover" />
                ) : (
                  <Avatar name={student.name} size={40} />
                )}
                <span>
                  <span className="block text-xl font-semibold">{student.name}</span>
                  <span className="block text-lg text-neutral-500">{student.phone || 'No phone'} · {student.detail}</span>
                  {student.href ? <a href={student.href} className="text-lg font-medium underline">Open their page</a> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {twoChoices && !turn?.confirmation ? (
          <DecisionInbox
            decisions={[{
              id: 'next',
              title: question,
              primary: twoChoices[0].label,
              secondary: twoChoices[1].label,
            }]}
            onDecide={(_, answer) => { void send({ text: '', choiceId: answer === 'primary' ? twoChoices[0].id : twoChoices[1].id }) }}
          />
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
        {error ? <p className="text-lg text-red-700" role="alert">{error}</p> : null}
        <p className="text-base text-neutral-500" role="status">{speech.listening ? 'Listening in Urdu' : 'Urdu or English'}</p>
        {speech.error ? <p className="text-lg text-red-700" role="alert">{speech.error}</p> : null}
        {speech.supported === false && !speech.error ? (
          <p className="text-lg text-neutral-600" role="status">This browser cannot use the microphone. You can still type.</p>
        ) : null}
      </div>
    </Dialog>
  )
}
