import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { describeClasses, describeGroupList, describeInvoices, describeLeads, listGroups, performAction } from '@/lib/assistant/act'
import { afterSearch, beginTurn, choose, detectLanguage } from '@/lib/assistant/conversation'
import { lookupStudents } from '@/lib/assistant/lookup'
import { phraseReply } from '@/lib/assistant/phrase'
import { emptySession, type AssistantSession, type AssistantTurn, type StudentCard } from '@/lib/assistant/types'

export const dynamic = 'force-dynamic'

function asSession(value: unknown): AssistantSession {
  if (!value || typeof value !== 'object') return emptySession()
  const session = value as AssistantSession
  return {
    ...emptySession(),
    ...session,
    candidates: Array.isArray(session.candidates) ? session.candidates : [],
  }
}

function cardsFromLookup(students: Awaited<ReturnType<typeof lookupStudents>>): StudentCard[] {
  return students.map(student => ({
    id: student.id,
    name: student.name,
    phone: student.phone,
    detail: student.detail,
    source: student.source,
    image: student.image,
    href: student.href,
  }))
}

function spokenYes(text: string): boolean {
  return /^(yes|yeah|yep|ok|okay|confirm|do it|go ahead|ہاں|جی|جی ہاں|بنا دو|بھیج دو|کر دو)$/i.test(text.trim())
}

async function finish(turn: AssistantTurn): Promise<AssistantTurn> {
  let next = turn
  if (next.session.student && !next.confirmation && next.session.waiting == null) {
    if (next.session.task === 'invoices') {
      next = { ...next, text: await describeInvoices(next.session.student, next.language) }
    } else if (next.session.task === 'classes') {
      next = { ...next, text: await describeClasses(next.session.student, next.language) }
    }
  }
  if (!next.text && next.session.task === 'leads') {
    next = { ...next, text: await describeLeads(next.language) }
  }
  if (!next.text && next.session.task === 'groups') {
    next = { ...next, text: await describeGroupList(next.language) }
  }
  return { ...next, text: await phraseReply(next.text, next.language) }
}

export async function POST(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  let body: {
    text?: unknown
    choiceId?: unknown
    confirmed?: unknown
    speechLanguage?: unknown
    session?: unknown
  }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Say that again?' }, { status: 400 })
  }

  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : ''
  const choiceId = typeof body.choiceId === 'string' ? body.choiceId : ''
  const speechLanguage = typeof body.speechLanguage === 'string' ? body.speechLanguage : null
  const session = asSession(body.session)
  const confirmed = body.confirmed === true
  if (!text && !choiceId && !confirmed) {
    return NextResponse.json({ error: 'Say that again?' }, { status: 400 })
  }

  try {
    const groups = await listGroups()
    const language = detectLanguage(text, speechLanguage)
    if (confirmed || (session.waiting === 'confirm' && spokenYes(text))) {
      if (!session.pending) {
        return NextResponse.json({ error: 'There is nothing to confirm.' }, { status: 400 })
      }
      const textResult = await phraseReply(await performAction(session.pending, language), language)
      const done: AssistantTurn = {
        text: textResult,
        language,
        students: session.student ? [session.student] : [],
        choices: [],
        confirmation: null,
        session: { ...session, waiting: null, pending: null },
        searchQuery: null,
      }
      return NextResponse.json({ ...done, model: process.env.OPENROUTER_API_KEY?.trim() ? 'grok' : 'tools' })
    }

    let draft: AssistantTurn
    if (choiceId) {
      draft = choose({
        text: '',
        language,
        students: session.candidates,
        choices: [],
        confirmation: null,
        session,
        searchQuery: null,
      }, choiceId, groups)
    } else {
      draft = beginTurn(text, session, speechLanguage)
    }

    if (draft.searchQuery) {
      const found = cardsFromLookup(await lookupStudents(draft.searchQuery))
      draft = afterSearch(draft, found, groups)
    } else if (!draft.text && draft.session.waiting === 'which_group' && draft.session.student) {
      draft = afterSearch(draft, [draft.session.student], groups)
    }

    const spoken = await finish(draft)
    return NextResponse.json({
      ...spoken,
      model: process.env.OPENROUTER_API_KEY?.trim() ? 'grok' : 'tools',
    })
  } catch (error) {
    console.error('[assistant] turn failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 })
  }
}
