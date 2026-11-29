import type {
  AssistantChoice,
  AssistantLanguage,
  AssistantSession,
  AssistantTask,
  AssistantTurn,
  GroupHit,
  PendingAction,
  StudentCard,
} from './types'
import { emptySession } from './types'

export function detectLanguage(text: string, speechLanguage?: string | null): AssistantLanguage {
  if (speechLanguage?.toLowerCase().startsWith('ur')) return 'ur'
  if (/[\u0600-\u06FF\u0750-\u077F]/.test(text)) return 'ur'
  return 'en'
}

function tidy(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'“”]+|[\s"'“”.?!]+$/g, '')
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/\s+(please|thanks|thank you)$/i, '')
    .trim()
}

function say(language: AssistantLanguage, en: string, ur: string): string {
  return language === 'ur' ? ur : en
}

function taskOf(text: string): AssistantTask | null {
  if (/certificate|سرٹیفکیٹ|سرٹیفیکیٹ/i.test(text)) return 'certificate'
  if (/\b(add|put|place)\b.+\b(group|class)\b|گروپ میں|شامل کرو|شامل کریں/i.test(text)) return 'add_to_group'
  if (/whatsapp|واٹس|پیغام|میسج/i.test(text) || /\b(message|text)\b/i.test(text)) return 'whatsapp'
  if (/invoice|bill|انوائس|بل/i.test(text)) return 'invoices'
  if (/schedule|class(?:es)?|شیڈول|کلاس/i.test(text) && !/group/i.test(text)) return 'classes'
  if (/lead|لیڈ/i.test(text)) return 'leads'
  if (/\b(groups|group list)\b|گروپس|تمام گروپ/i.test(text)) return 'groups'
  if (/\b(find|look\s*up|who is|search|show)\b|تلاش|ڈھونڈ|دکھاؤ/i.test(text)) return 'lookup'
  return null
}

function extractName(text: string): string {
  const urduFor = text.match(/(.+?)\s+کے ل[يی]ے/)
  if (urduFor) return tidy(urduFor[1].replace(/سرٹیفکیٹ|بناؤ|بنائیں|نیا|نئی/g, ''))
  const englishFor = text.match(/\b(?:for|named|called)\s+(.+)/i)
  if (englishFor) {
    return tidy(englishFor[1].replace(/\s+(?:to|in|into)\s+.+$/i, '').replace(/\b(phase\s*1|full|certificate)\b.*$/i, ''))
  }
  const add = text.match(/\b(?:add|put|place)\s+(.+?)\s+(?:to|in|into)\b/i)
  if (add) return tidy(add[1])
  return ''
}

function extractGroup(text: string): string {
  const match = text.match(/\b(?:to|in|into)\s+(?:the\s+)?(?:group\s+)?(.+)$/i)
  if (!match) return ''
  return tidy(match[1].replace(/^(the\s+)?group\s+/i, ''))
}

function extractMessage(text: string): string {
  const colon = text.match(/:\s*([\s\S]+)$/)
  if (colon) return colon[1].trim()
  const that = text.match(/\b(?:saying|that)\s+([\s\S]+)$/i)
  if (that) return that[1].trim()
  const urdu = text.match(/(?:کہ|کہو)\s+([\s\S]+)$/)
  if (urdu) return urdu[1].trim()
  return ''
}

function certType(text: string): 'phase1' | 'full' | null {
  if (/phase\s*1|phase1|پہلا|فیز\s*ون|فیز\s*۱|فیز\s*1/i.test(text)) return 'phase1'
  if (/\bfull\b|complete|مکمل|پورا/i.test(text)) return 'full'
  return null
}

function isYes(text: string): boolean {
  return /^(yes|yeah|yep|ok|okay|confirm|do it|go ahead|ہاں|جی|جی ہاں|بنا دو|بھیج دو|کر دو)$/i.test(tidy(text))
}

function isNo(text: string): boolean {
  return /^(no|nope|cancel|stop|don't|نہیں|نہيں|رکو|مت کرو)$/i.test(tidy(text))
}

function matchStudents(candidates: StudentCard[], text: string, choiceId?: string | null): StudentCard | 'many' | null {
  if (choiceId) {
    const chosen = candidates.find(student => student.id === choiceId)
    if (chosen) return chosen
  }
  const needle = tidy(text).toLowerCase()
  if (needle.length < 2) return null
  const exact = candidates.filter(student => student.name.toLowerCase() === needle)
  const pool = exact.length > 0
    ? exact
    : candidates.filter(student => student.name.toLowerCase().includes(needle) || needle.includes(student.name.toLowerCase()))
  if (pool.length === 1) return pool[0]
  if (pool.length > 1) return 'many'
  return null
}

function matchGroup(groups: GroupHit[], query: string): GroupHit | 'many' | null {
  const needle = tidy(query).toLowerCase()
  if (needle.length < 2) return null
  const exact = groups.filter(group => group.name.toLowerCase() === needle)
  const pool = exact.length > 0
    ? exact
    : groups.filter(group => group.name.toLowerCase().includes(needle) || needle.includes(group.name.toLowerCase()))
  if (pool.length === 1) return pool[0]
  if (pool.length > 1) return 'many'
  return null
}

function typeLabel(type: 'phase1' | 'full', language: AssistantLanguage): string {
  if (language === 'ur') return type === 'phase1' ? 'فیز ون' : 'پورا'
  return type === 'phase1' ? 'Phase 1' : 'full'
}

function turn(partial: {
  text: string
  language: AssistantLanguage
  session: AssistantSession
  students?: StudentCard[]
  choices?: AssistantChoice[]
  confirmation?: PendingAction | null
  searchQuery?: string | null
}): AssistantTurn {
  return {
    text: partial.text,
    language: partial.language,
    students: partial.students || (partial.session.student ? [partial.session.student] : []),
    choices: partial.choices || [],
    confirmation: partial.confirmation ?? null,
    session: partial.confirmation
      ? { ...partial.session, waiting: 'confirm', pending: partial.confirmation }
      : partial.session,
    searchQuery: partial.searchQuery ?? null,
  }
}

function askWhichStudent(language: AssistantLanguage, students: StudentCard[], session: AssistantSession): AssistantTurn {
  return turn({
    language,
    session: { ...session, waiting: 'which_student', candidates: students, student: null },
    students,
    choices: students.map(student => ({
      id: student.id,
      label: student.phone ? `${student.name} · ${student.phone}` : student.name,
    })),
    text: say(
      language,
      `I found ${students.length} people. Which one?`,
      `مجھے ${students.length} لوگ ملے۔ کون سا؟`,
    ),
  })
}

function askCertificateType(language: AssistantLanguage, student: StudentCard, session: AssistantSession): AssistantTurn {
  return turn({
    language,
    session: { ...session, task: 'certificate', waiting: 'certificate_type', student, candidates: [student] },
    students: [student],
    choices: [
      { id: 'phase1', label: language === 'ur' ? 'فیز ون' : 'Phase 1' },
      { id: 'full', label: language === 'ur' ? 'پورا سرٹیفکیٹ' : 'Full certificate' },
    ],
    text: say(
      language,
      `This is ${student.name}. Phase 1, or the full certificate?`,
      `یہ ${student.name} ہیں۔ فیز ون چاہیے یا پورا سرٹیفکیٹ؟`,
    ),
  })
}

function confirmCertificate(language: AssistantLanguage, student: StudentCard, type: 'phase1' | 'full', session: AssistantSession): AssistantTurn {
  const label = typeLabel(type, language)
  const confirmation: PendingAction = {
    action: 'create_certificate',
    args: { studentId: student.id, studentName: student.name, phone: student.phone || '', source: student.source, certificateType: type },
  }
  return turn({
    language,
    session: { ...session, student, certificateType: type, waiting: 'confirm' },
    students: [student],
    confirmation,
    text: say(
      language,
      `Make the ${label} certificate for ${student.name}?`,
      `کیا میں ${student.name} کا ${label} سرٹیفکیٹ بنا دوں؟`,
    ),
  })
}

function afterStudentChosen(language: AssistantLanguage, student: StudentCard, session: AssistantSession, groups: GroupHit[]): AssistantTurn {
  const next = { ...session, student, candidates: [student], waiting: null }
  if (session.task === 'certificate') return askCertificateType(language, student, next)
  if (session.task === 'add_to_group') {
    if (session.groupQuery) {
      const group = matchGroup(groups, session.groupQuery)
      if (group && group !== 'many') {
        return confirmAdd(language, student, group, next)
      }
    }
    return turn({
      language,
      session: { ...next, waiting: 'which_group' },
      students: [student],
      text: say(language, `This is ${student.name}. Which group?`, `یہ ${student.name} ہیں۔ کون سا گروپ؟`),
    })
  }
  if (session.task === 'whatsapp') {
    if (session.message) return confirmSend(language, student, session.message, next)
    return turn({
      language,
      session: { ...next, waiting: 'message_body' },
      students: [student],
      text: say(language, `This is ${student.name}. What should I say?`, `یہ ${student.name} ہیں۔ میں کیا کہوں؟`),
    })
  }
  return turn({
    language,
    session: { ...next, task: 'lookup', waiting: null },
    students: [student],
    text: say(
      language,
      `This is ${student.name}${student.phone ? `, ${student.phone}` : ''}.`,
      `یہ ${student.name} ہیں${student.phone ? `، ${student.phone}` : ''}۔`,
    ),
  })
}

function confirmAdd(language: AssistantLanguage, student: StudentCard, group: GroupHit, session: AssistantSession): AssistantTurn {
  const confirmation: PendingAction = {
    action: 'add_to_group',
    args: { studentName: student.name, phone: student.phone || '', groupId: group.id, groupName: group.name },
  }
  return turn({
    language,
    session: { ...session, student, groupId: group.id, groupName: group.name },
    students: [student],
    confirmation,
    text: say(
      language,
      `Add ${student.name} to ${group.name}?`,
      `کیا میں ${student.name} کو ${group.name} میں شامل کر دوں؟`,
    ),
  })
}

function confirmSend(language: AssistantLanguage, student: StudentCard, message: string, session: AssistantSession): AssistantTurn {
  const confirmation: PendingAction = {
    action: 'send_whatsapp',
    args: { studentName: student.name, phone: student.phone || '', message },
  }
  return turn({
    language,
    session: { ...session, student, message },
    students: [student],
    confirmation,
    text: say(
      language,
      `Send this WhatsApp to ${student.name}?`,
      `کیا یہ واٹس ایپ ${student.name} کو بھیج دوں؟`,
    ),
  })
}

export function beginTurn(text: string, session: AssistantSession, speechLanguage?: string | null): AssistantTurn & { searchQuery: string | null } {
  const language = detectLanguage(text, speechLanguage)
  const choiceText = text

  if (session.waiting === 'confirm') {
    if (isNo(choiceText)) {
      return turn({
        language,
        session: { ...session, waiting: null, pending: null },
        text: say(language, 'Okay. I did not do it.', 'ٹھیک ہے۔ میں نے نہیں کیا۔'),
      })
    }
    if (isYes(choiceText)) {
      return turn({
        language,
        session,
        confirmation: session.pending,
        text: session.pending ? say(language, 'Okay.', 'ٹھیک ہے۔') : say(language, 'What should I do?', 'میں کیا کروں؟'),
      })
    }
  }

  if (session.waiting === 'which_student') {
    const picked = matchStudents(session.candidates, choiceText)
    if (picked && picked !== 'many') return afterStudentChosen(language, picked, session, [])
    return askWhichStudent(language, session.candidates, session)
  }

  if (session.waiting === 'certificate_type' && session.student) {
    const type = certType(choiceText) || (choiceText === 'phase1' || choiceText === 'full' ? choiceText : null)
    if (!type) return askCertificateType(language, session.student, session)
    return confirmCertificate(language, session.student, type, session)
  }

  if (session.waiting === 'message_body' && session.student) {
    const message = tidy(choiceText)
    if (message.length < 2) {
      return turn({
        language,
        session,
        students: [session.student],
        text: say(language, 'What should I say?', 'میں کیا کہوں؟'),
      })
    }
    return confirmSend(language, session.student, message, session)
  }

  if (session.waiting === 'which_group' && session.student) {
    return turn({
      language,
      session: { ...session, groupQuery: tidy(choiceText), waiting: 'which_group' },
      students: [session.student],
      searchQuery: null,
      text: '',
    })
  }

  const task = taskOf(text)
  if (!task) {
    return turn({
      language,
      session: emptySession(),
      text: say(
        language,
        'Who is it for? I can look someone up, make a certificate, check a class or invoice, add them to a group, or send a WhatsApp.',
        'کس کے لیے؟ میں طالب علم دکھا سکتا ہوں، سرٹیفکیٹ بنا سکتا ہوں، کلاس یا انوائس دیکھ سکتا ہوں، گروپ میں شامل کر سکتا ہوں، یا واٹس ایپ بھیج سکتا ہوں۔',
      ),
    })
  }

  if (task === 'leads' || task === 'groups') {
    return turn({
      language,
      session: { ...emptySession(), task },
      text: '',
    })
  }

  const name = extractName(text)
  if (name.length < 2) {
    return turn({
      language,
      session: { ...emptySession(), task },
      text: say(language, 'What is their name?', 'ان کا نام کیا ہے؟'),
    })
  }

  const next: AssistantSession = {
    ...emptySession(),
    task,
    groupQuery: task === 'add_to_group' ? extractGroup(text) : '',
    message: task === 'whatsapp' ? extractMessage(text) : '',
    certificateType: task === 'certificate' ? certType(text) : null,
  }
  return turn({
    language,
    session: next,
    searchQuery: name,
    text: '',
  })
}

export function afterSearch(
  draft: AssistantTurn,
  students: StudentCard[],
  groups: GroupHit[],
): AssistantTurn {
  const language = draft.language
  const session = draft.session
  if (students.length === 0) {
    return turn({
      language,
      session: { ...session, waiting: null, candidates: [], student: null },
      students: [],
      text: say(language, 'I could not find that student. Tell me the full name or phone number.', 'مجھے یہ طالب علم نہیں ملا۔ پورا نام یا فون نمبر بتائیں۔'),
    })
  }
  if (students.length > 1) return askWhichStudent(language, students, session)
  const student = students[0]
  if (session.task === 'invoices' || session.task === 'classes' || session.task === 'lookup') {
    return turn({
      language,
      session: { ...session, student, candidates: [student], waiting: null },
      students: [student],
      searchQuery: student.name,
      text: say(language, `This is ${student.name}.`, `یہ ${student.name} ہیں۔`),
    })
  }
  if (session.waiting === 'which_group') {
    const group = matchGroup(groups, session.groupQuery)
    if (!group) {
      return turn({
        language,
        session: { ...session, student, waiting: 'which_group' },
        students: [student],
        text: say(language, 'I could not find that group. What is the group name?', 'مجھے وہ گروپ نہیں ملا۔ گروپ کا نام کیا ہے؟'),
      })
    }
    if (group === 'many') {
      const choices = groups
        .filter(item => item.name.toLowerCase().includes(session.groupQuery.toLowerCase()))
        .slice(0, 5)
        .map(item => ({ id: item.id, label: item.name }))
      return turn({
        language,
        session: { ...session, student, waiting: 'which_group' },
        students: [student],
        choices,
        text: say(language, 'Which group?', 'کون سا گروپ؟'),
      })
    }
    return confirmAdd(language, student, group, session)
  }
  if (session.task === 'certificate' && session.certificateType) {
    return confirmCertificate(language, student, session.certificateType, session)
  }
  return afterStudentChosen(language, student, session, groups)
}

export function choose(turnSoFar: AssistantTurn, choiceId: string, groups: GroupHit[]): AssistantTurn {
  const language = turnSoFar.language
  const session = turnSoFar.session
  if (session.waiting === 'which_student') {
    const student = session.candidates.find(item => item.id === choiceId)
    if (!student) return turnSoFar
    return afterStudentChosen(language, student, session, groups)
  }
  if (session.waiting === 'certificate_type' && session.student && (choiceId === 'phase1' || choiceId === 'full')) {
    return confirmCertificate(language, session.student, choiceId, session)
  }
  if (session.waiting === 'which_group' && session.student) {
    const group = groups.find(item => item.id === choiceId)
    if (!group) return turnSoFar
    return confirmAdd(language, session.student, group, session)
  }
  return turnSoFar
}
