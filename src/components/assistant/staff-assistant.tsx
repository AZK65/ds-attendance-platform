'use client'

import { useEffect, useRef, useState } from 'react'
import {
  RiChat3Line,
  RiFileTextLine,
  RiMicLine,
  RiSearchLine,
  RiSendPlane2Line,
  RiStopFill,
  RiUserAddLine,
} from '@remixicon/react'
import { AgentThinking } from '@/components/boardui/application/agent-thinking/agent-thinking'
import { ComposerLoader } from '@/components/boardui/application/composer-loader/composer-loader'
import { Avatar } from '@/components/boardui/base/avatar/avatar'
import { Chip } from '@/components/boardui/base/badges/chip'
import { Button, ButtonLink } from '@/components/boardui/base/buttons/button'
import { AlertDialog } from '@/components/boardui/base/modal/modal'
import { SearchField } from '@/components/boardui/base/search-field/search-field'
import { Select, SelectItem } from '@/components/boardui/base/select/select'
import { Textarea } from '@/components/boardui/base/textarea/textarea'
import { DirectionProvider } from '@/components/boardui/foundations/direction/direction'
import { ScrollFade, useScrollFade } from '@/components/boardui/foundations/scroll-fade/scroll-fade'
import { cx } from '@/components/boardui/utils/cx'
import type { AssistantChatResponse, GroupHit, StudentHit } from '@/lib/assistant/types'
import { useSpeechInput } from './use-speech-input'

type DraftChannel = 'whatsapp-group' | 'whatsapp-student' | 'email' | 'sms'

type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
}

type ConfirmAdd = {
  kind: 'add'
  studentName: string
  phone: string
  groupId: string
  groupName: string
}

type ConfirmSend = {
  kind: 'send'
  target: 'group' | 'student'
  id: string
  label: string
  body: string
}

type ConfirmState = ConfirmAdd | ConfirmSend

function phoneDigits(phone: string | null | undefined): string {
  const digits = (phone || '').replace(/\D/g, '')
  return digits.length >= 10 ? digits : ''
}

function initials(name: string): string {
  const letters = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() || '')
  return letters.join('') || '?'
}

function pickGroup(groups: GroupHit[], query: string): GroupHit | null {
  const needle = query.trim().toLowerCase()
  if (needle.length < 2) return null
  const exact = groups.filter(group => group.name.toLowerCase() === needle)
  const pool = exact.length > 0
    ? exact
    : groups.filter(group => group.name.toLowerCase().includes(needle) || needle.includes(group.name.toLowerCase()))
  return pool.length === 1 ? pool[0] : null
}

function StudentChoices({
  students,
  selectedId,
  onSelect,
}: {
  students: StudentHit[]
  selectedId?: string
  onSelect?: (student: StudentHit) => void
}) {
  if (students.length === 0) return null
  return (
    <ul className="flex flex-col gap-2">
      {students.map(student => {
        const selected = student.id === selectedId
        const rowClass = cx(
          'flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-start',
          'outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
          selected
            ? 'border-border-button-hover bg-background-secondary-default'
            : 'border-separator-border bg-background-primary-default',
          onSelect && !selected && 'hover:bg-background-primary-hover',
        )
        const body = (
          <>
            <Avatar initials={initials(student.name)} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body-medium text-text-primary">{student.name}</span>
              <span className="block truncate text-caption-1-medium text-text-secondary">
                {student.phone || 'No phone'}{student.detail ? ` · ${student.detail}` : ''}
              </span>
            </span>
            <Chip color={student.source === 'school' ? 'blue' : student.source === 'contact' ? 'cyan' : 'neutral'} variant="caption">
              {student.source === 'school' ? 'School record' : student.source === 'contact' ? 'WhatsApp' : 'In the app'}
            </Chip>
          </>
        )
        return (
          <li key={student.id}>
            {onSelect ? (
              <button type="button" onClick={() => onSelect(student)} className={rowClass}>{body}</button>
            ) : (
              <div className={rowClass}>{body}</div>
            )}
            {student.href ? (
              <ButtonLink href={student.href} variant="ghost" size="xs" className="mt-1">Open profile</ButtonLink>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

export function StaffAssistant() {
  const taskFade = useScrollFade()
  const chatFade = useScrollFade()
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const speechBase = useRef('')
  const editedWhileListening = useRef(false)
  const wasListening = useRef(false)

  const [messages, setMessages] = useState<ChatMessage[]>([{
    id: 'welcome',
    role: 'assistant',
    content: 'Look someone up, add them to a group, or draft a message. Use Talk to speak, then edit the words before you send them into the chat.',
  }])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)
  const [modelConfigured, setModelConfigured] = useState<boolean | null>(null)

  const [groups, setGroups] = useState<GroupHit[]>([])
  const [groupsLoaded, setGroupsLoaded] = useState(false)
  const [groupsError, setGroupsError] = useState<string | null>(null)

  const [lookupQuery, setLookupQuery] = useState('')
  const [lookupHits, setLookupHits] = useState<StudentHit[]>([])
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)

  const [addQuery, setAddQuery] = useState('')
  const [addHits, setAddHits] = useState<StudentHit[]>([])
  const [selectedStudent, setSelectedStudent] = useState<StudentHit | null>(null)
  const [addGroupId, setAddGroupId] = useState('')
  const [addBusy, setAddBusy] = useState(false)

  const [draftChannel, setDraftChannel] = useState<DraftChannel>('whatsapp-group')
  const [draftGroupId, setDraftGroupId] = useState('')
  const [audienceQuery, setAudienceQuery] = useState('')
  const [audienceHits, setAudienceHits] = useState<StudentHit[]>([])
  const [draftStudent, setDraftStudent] = useState<StudentHit | null>(null)
  const [draftBody, setDraftBody] = useState('')
  const [draftNote, setDraftNote] = useState<string | null>(null)

  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [confirmError, setConfirmError] = useState<string | null>(null)

  const speech = useSpeechInput((spoken) => {
    if (editedWhileListening.current) return
    const base = speechBase.current.trim()
    setDraft(base ? `${base} ${spoken}` : spoken)
  })

  useEffect(() => {
    if (wasListening.current && !speech.listening) composerRef.current?.focus()
    wasListening.current = speech.listening
  }, [speech.listening])

  useEffect(() => {
    let cancelled = false
    fetch('/api/assistant/groups')
      .then(response => response.json())
      .then(data => {
        if (!cancelled && Array.isArray(data.groups)) setGroups(data.groups)
        else if (!cancelled && data.error) setGroupsError(data.error)
        if (!cancelled) setGroupsLoaded(true)
      })
      .catch(() => {
        if (!cancelled) {
          setGroupsError('Groups could not be loaded.')
          setGroupsLoaded(true)
        }
      })
    fetch('/api/assistant/status')
      .then(response => response.json())
      .then(data => { if (!cancelled) setModelConfigured(Boolean(data.modelConfigured)) })
      .catch(() => { if (!cancelled) setModelConfigured(false) })
    return () => { cancelled = true }
  }, [])

  function pushAssistant(content: string) {
    setMessages(current => [...current, { id: crypto.randomUUID(), role: 'assistant', content }])
  }

  async function searchStudents(query: string): Promise<StudentHit[]> {
    const response = await fetch(`/api/assistant/students?q=${encodeURIComponent(query)}`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Student lookup failed.')
    return Array.isArray(data.students) ? data.students : []
  }

  async function runLookup() {
    const query = lookupQuery.trim()
    if (query.length < 2) {
      setLookupError('Type at least 2 characters.')
      return
    }
    setLookupBusy(true)
    setLookupError(null)
    try {
      setLookupHits(await searchStudents(query))
    } catch (error) {
      setLookupHits([])
      setLookupError(error instanceof Error ? error.message : 'Student lookup failed.')
    } finally {
      setLookupBusy(false)
    }
  }

  async function findForAdd() {
    const query = addQuery.trim()
    if (query.length < 2) return
    setAddBusy(true)
    try {
      const students = await searchStudents(query)
      setAddHits(students)
      const withPhone = students.filter(student => phoneDigits(student.phone))
      setSelectedStudent(withPhone.length === 1 ? withPhone[0] : null)
    } catch (error) {
      setAddHits([])
      setChatError(error instanceof Error ? error.message : 'Student lookup failed.')
    } finally {
      setAddBusy(false)
    }
  }

  function applyChat(data: AssistantChatResponse) {
    const proposal = data.proposal
    if (!proposal) return
    if (data.groups.length > 0) setGroups(data.groups)
    if (proposal.type === 'lookup') {
      setLookupQuery(proposal.query)
      setLookupHits(data.students)
      setLookupError(null)
      return
    }
    if (proposal.type === 'add-to-group') {
      setAddQuery(proposal.studentQuery)
      setAddHits(data.students)
      const withPhone = data.students.filter(student => phoneDigits(student.phone))
      setSelectedStudent(withPhone.length === 1 ? withPhone[0] : null)
      const group = pickGroup(data.groups, proposal.groupQuery)
      if (group) setAddGroupId(group.id)
      return
    }
    setDraftBody(proposal.body)
    setAudienceQuery(proposal.audienceQuery)
    setAudienceHits(data.students)
    if (proposal.channel === 'email' || proposal.channel === 'sms') {
      setDraftChannel(proposal.channel)
      return
    }
    const group = pickGroup(data.groups, proposal.audienceQuery)
    if (group) {
      setDraftChannel('whatsapp-group')
      setDraftGroupId(group.id)
      return
    }
    setDraftChannel('whatsapp-student')
    const withPhone = data.students.filter(student => phoneDigits(student.phone))
    setDraftStudent(withPhone.length === 1 ? withPhone[0] : null)
  }

  async function sendChat() {
    const content = draft.trim()
    if (!content || busy) return
    if (speech.listening) speech.stop()
    const history = [...messages, { id: crypto.randomUUID(), role: 'user' as const, content }]
    setMessages(history)
    setDraft('')
    speechBase.current = ''
    editedWhileListening.current = false
    setBusy(true)
    setChatError(null)
    try {
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history.map(message => ({ role: message.role, content: message.content })),
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The assistant could not answer.')
      applyChat(data as AssistantChatResponse)
      pushAssistant(typeof data.reply === 'string' ? data.reply : 'I could not answer that.')
    } catch (error) {
      setChatError(error instanceof Error ? error.message : 'The assistant could not answer.')
    } finally {
      setBusy(false)
    }
  }

  function reviewAdd() {
    const group = groups.find(item => item.id === addGroupId)
    const phone = phoneDigits(selectedStudent?.phone)
    if (!selectedStudent || !phone || !group) return
    setConfirmError(null)
    setConfirm({
      kind: 'add',
      studentName: selectedStudent.name,
      phone,
      groupId: group.id,
      groupName: group.name,
    })
  }

  function reviewSend() {
    const body = draftBody.trim()
    if (!body) {
      setDraftNote('Write the message first. Nothing is sent from an empty draft.')
      return
    }
    if (draftChannel === 'email' || draftChannel === 'sms') {
      setDraftNote(draftChannel === 'email'
        ? 'This email stays a draft. Email is not sent from this screen.'
        : 'This SMS stays a draft. SMS is not sent from this screen.')
      pushAssistant(draftChannel === 'email'
        ? `Email draft kept on screen. It was not sent.\n\n${body}`
        : `SMS draft kept on screen. It was not sent.\n\n${body}`)
      return
    }
    if (draftChannel === 'whatsapp-group') {
      const group = groups.find(item => item.id === draftGroupId)
      if (!group) {
        setDraftNote('Choose the group before reviewing the send.')
        return
      }
      setDraftNote(null)
      setConfirmError(null)
      setConfirm({ kind: 'send', target: 'group', id: group.id, label: group.name, body })
      return
    }
    const phone = phoneDigits(draftStudent?.phone)
    if (!draftStudent || !phone) {
      setDraftNote('Choose a student with a phone number before reviewing the send.')
      return
    }
    setDraftNote(null)
    setConfirmError(null)
    setConfirm({ kind: 'send', target: 'student', id: phone, label: draftStudent.name, body })
  }

  async function runConfirm() {
    if (!confirm) throw new Error('Nothing to confirm.')
    setConfirmError(null)
    if (confirm.kind === 'add') {
      const response = await fetch(`/api/groups/${encodeURIComponent(confirm.groupId)}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: confirm.phone, name: confirm.studentName }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const message = typeof data.error === 'string' ? data.error : 'Could not add them to the group.'
        setConfirmError(message)
        throw new Error(message)
      }
      const warning = typeof data.whatsappWarning === 'string' ? ` ${data.whatsappWarning}` : ''
      pushAssistant(`Added ${confirm.studentName} to ${confirm.groupName}.${warning}`)
      return
    }
    const url = confirm.target === 'group'
      ? `/api/groups/${encodeURIComponent(confirm.id)}/message`
      : `/api/inbox/chats/${encodeURIComponent(`${confirm.id}@c.us`)}/messages`
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: confirm.body }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const message = typeof data.error === 'string' ? data.error : 'The message was not sent.'
      setConfirmError(message)
      throw new Error(message)
    }
    pushAssistant(`Sent the WhatsApp message to ${confirm.label}.`)
  }

  const addReady = Boolean(selectedStudent && phoneDigits(selectedStudent.phone) && addGroupId)
  const panel = 'flex min-h-0 flex-col gap-4 rounded-3xl border border-border-button-default bg-background-primary-default p-4'

  return (
    <DirectionProvider locale="en-CA" className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,42%)_minmax(0,1fr)] gap-4 lg:grid-cols-2 lg:grid-rows-1">
        <section className={cx(panel, 'min-h-0')} aria-label="Assistant tasks">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-title-3-semibold text-text-primary">Tasks</h2>
            {modelConfigured === false ? (
              <Chip color="yellow" variant="caption">Scripted replies until OPENROUTER_API_KEY is set</Chip>
            ) : null}
          </div>
          <div className="relative min-h-0 flex-1">
            <div onScroll={taskFade.onScroll} className="flex h-full flex-col gap-6 overflow-y-auto pe-1">
              <div className="flex flex-col gap-3">
                <h3 className="flex items-center gap-2 text-headline-medium text-text-primary">
                  <RiSearchLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                  Look up a student
                </h3>
                <SearchField
                  aria-label="Student name, phone, or email"
                  placeholder="Name, phone, or email"
                  value={lookupQuery}
                  onChange={setLookupQuery}
                  onSubmit={() => { void runLookup() }}
                  isLoading={lookupBusy}
                />
                <Button variant="secondary" onClick={() => { void runLookup() }} disabled={lookupBusy}>
                  {lookupBusy ? 'Looking up' : 'Look up'}
                </Button>
                {lookupError ? <p className="text-body-regular text-text-error-primary">{lookupError}</p> : null}
                {!lookupError && lookupQuery && lookupHits.length === 0 && !lookupBusy ? (
                  <p className="text-body-regular text-text-secondary">No students matched that search.</p>
                ) : null}
                <StudentChoices students={lookupHits} />
              </div>

              <div className="flex flex-col gap-3">
                <h3 className="flex items-center gap-2 text-headline-medium text-text-primary">
                  <RiUserAddLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                  Add someone to a group
                </h3>
                <SearchField
                  aria-label="Person to add"
                  placeholder="Who should be added?"
                  value={addQuery}
                  onChange={setAddQuery}
                  onSubmit={() => { void findForAdd() }}
                  isLoading={addBusy}
                />
                <StudentChoices
                  students={addHits}
                  selectedId={selectedStudent?.id}
                  onSelect={setSelectedStudent}
                />
                {groupsError ? <p className="text-body-regular text-text-error-primary">{groupsError}</p> : null}
                {groups.length > 0 ? (
                  <Select
                    label="Group"
                    placeholder="Choose a group"
                    selectedKey={addGroupId || null}
                    onSelectionChange={key => setAddGroupId(key ? String(key) : '')}
                  >
                    {groups.map(group => (
                      <SelectItem key={group.id} id={group.id} textValue={group.name}>{group.name}</SelectItem>
                    ))}
                  </Select>
                ) : groupsLoaded ? (
                  <p className="text-body-regular text-text-secondary">No active groups are saved yet.</p>
                ) : null}
                <Button variant="primary" onClick={reviewAdd} disabled={!addReady}>Review add</Button>
                <p className="text-caption-1-medium text-text-tertiary">The roster does not change until you confirm.</p>
              </div>

              <div className="flex flex-col gap-3">
                <h3 className="flex items-center gap-2 text-headline-medium text-text-primary">
                  <RiFileTextLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                  Draft a message
                </h3>
                <Select
                  label="How this draft would go out"
                  selectedKey={draftChannel}
                  onSelectionChange={key => {
                    if (key === 'whatsapp-group' || key === 'whatsapp-student' || key === 'email' || key === 'sms') {
                      setDraftChannel(key)
                      setDraftNote(null)
                    }
                  }}
                >
                  <SelectItem id="whatsapp-group" textValue="WhatsApp to a group">WhatsApp to a group</SelectItem>
                  <SelectItem id="whatsapp-student" textValue="WhatsApp to a student">WhatsApp to a student</SelectItem>
                  <SelectItem id="email" textValue="Email draft">Email draft</SelectItem>
                  <SelectItem id="sms" textValue="SMS draft">SMS draft</SelectItem>
                </Select>
                {draftChannel === 'whatsapp-group' && groups.length > 0 ? (
                  <Select
                    label="Group"
                    placeholder="Choose a group"
                    selectedKey={draftGroupId || null}
                    onSelectionChange={key => setDraftGroupId(key ? String(key) : '')}
                  >
                    {groups.map(group => (
                      <SelectItem key={group.id} id={group.id} textValue={group.name}>{group.name}</SelectItem>
                    ))}
                  </Select>
                ) : null}
                {draftChannel !== 'whatsapp-group' ? (
                  <>
                    <SearchField
                      aria-label="Who the draft is for"
                      placeholder="Who is it for?"
                      value={audienceQuery}
                      onChange={setAudienceQuery}
                      onSubmit={() => {
                        const query = audienceQuery.trim()
                        if (query.length < 2) return
                        void searchStudents(query).then(students => {
                          setAudienceHits(students)
                          const withPhone = students.filter(student => phoneDigits(student.phone))
                          setDraftStudent(withPhone.length === 1 ? withPhone[0] : null)
                        }).catch(error => {
                          setDraftNote(error instanceof Error ? error.message : 'Student lookup failed.')
                        })
                      }}
                    />
                    <StudentChoices
                      students={audienceHits}
                      selectedId={draftStudent?.id}
                      onSelect={setDraftStudent}
                    />
                  </>
                ) : null}
                <Textarea
                  label="Draft"
                  placeholder="Write the message"
                  value={draftBody}
                  onChange={setDraftBody}
                  rows={4}
                />
                <Button variant={draftChannel === 'email' || draftChannel === 'sms' ? 'secondary' : 'primary'} onClick={reviewSend}>
                  {draftChannel === 'email' || draftChannel === 'sms' ? 'Keep as draft' : 'Review before sending'}
                </Button>
                {draftNote ? <p className="text-body-regular text-text-secondary">{draftNote}</p> : null}
              </div>
            </div>
            <ScrollFade progress={taskFade.progress} />
          </div>
        </section>

        <section className={cx(panel, 'min-h-0')} aria-label="Assistant chat">
          <h2 className="flex items-center gap-2 text-title-3-semibold text-text-primary">
            <RiChat3Line className="size-5 text-foreground-icon-secondary" aria-hidden />
            Talk to the assistant
          </h2>
          <div className="relative min-h-0 flex-1">
            <div
              onScroll={chatFade.onScroll}
              className="flex h-full flex-col gap-3 overflow-y-auto pe-1"
              aria-live="polite"
            >
              {messages.map(message => (
                <div key={message.id} className={cx('flex', message.role === 'user' ? 'justify-end' : 'justify-start')}>
                  <p className={cx(
                    'max-w-[36rem] whitespace-pre-wrap rounded-2xl px-3 py-2 text-body-regular',
                    message.role === 'user'
                      ? 'bg-background-secondary-default text-text-primary'
                      : 'text-text-primary',
                  )}>
                    {message.content}
                  </p>
                </div>
              ))}
            </div>
            <ScrollFade progress={chatFade.progress} />
          </div>
          {busy ? <AgentThinking label="Thinking" /> : null}
          {chatError ? <p className="text-body-regular text-text-error-primary" role="alert">{chatError}</p> : null}
          <ComposerLoader active={busy}>
            <div className="flex flex-col gap-3 p-1">
              <Textarea
                ref={composerRef}
                aria-label="Message to the assistant. Speech shows up here so you can edit it before sending."
                placeholder="Type, or talk and then edit"
                value={draft}
                rows={2}
                onChange={value => {
                  setDraft(value)
                  if (speech.listening) editedWhileListening.current = true
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    void sendChat()
                  }
                }}
                fieldClassName="bg-transparent shadow-none"
              />
              {speech.error ? <p className="text-body-regular text-text-error-primary" role="alert">{speech.error}</p> : null}
              {speech.supported === false && !speech.error ? (
                <p className="text-body-regular text-text-secondary" role="status">
                  This browser can’t use the microphone. You can still type your message.
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant={speech.listening ? 'danger' : 'primary'}
                  leadingIcon={speech.listening ? RiStopFill : RiMicLine}
                  aria-pressed={speech.listening}
                  data-testid="assistant-mic"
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
                {speech.listening ? (
                  <span className="flex items-center gap-2 text-body-medium text-text-primary" role="status">
                    <span className="flex h-4 items-end gap-0.5" aria-hidden>
                      {[0, 1, 2, 3].map(bar => (
                        <span
                          key={bar}
                          className="bui-composer-mic-bar w-0.5 origin-bottom rounded-full bg-current"
                          style={{ height: 16, animationDelay: `${bar * 0.12}s` }}
                        />
                      ))}
                    </span>
                    Listening
                  </span>
                ) : (
                  <span className="text-caption-1-medium text-text-tertiary">The mic fills the box. Edit it, then send.</span>
                )}
                <span className="ms-auto">
                  <Button variant="secondary" leadingIcon={RiSendPlane2Line} onClick={() => { void sendChat() }} disabled={busy || !draft.trim()}>
                    Send
                  </Button>
                </span>
              </div>
            </div>
          </ComposerLoader>
        </section>
      </div>

      <AlertDialog
        isOpen={confirm !== null}
        onOpenChange={open => {
          if (!open) {
            setConfirm(null)
            setConfirmError(null)
          }
        }}
        variant="default"
        title={confirm?.kind === 'send' ? 'Send this WhatsApp message?' : 'Add this person to the group?'}
        description={confirm?.kind === 'send'
          ? `This sends the message to ${confirm.label} now. It does not contact the SAAQ.`
          : confirm?.kind === 'add'
            ? `${confirm.studentName} (${confirm.phone}) will be added to ${confirm.groupName}. The roster updates, and WhatsApp may be contacted, only after you confirm.`
            : 'Review this before anything changes.'}
        confirmLabel={confirm?.kind === 'send' ? 'Send WhatsApp' : 'Add to group'}
        cancelLabel="Go back"
        pendingLabel={confirm?.kind === 'send' ? 'Sending' : 'Adding'}
        onConfirm={runConfirm}
      >
        {confirm?.kind === 'send' ? (
          <p className="whitespace-pre-wrap text-body-regular text-text-primary">{confirm.body}</p>
        ) : null}
        {confirmError ? <p className="text-body-regular text-text-error-primary" role="alert">{confirmError}</p> : null}
      </AlertDialog>
    </DirectionProvider>
  )
}
