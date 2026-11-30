// The agent's gateway to the rest of the platform.
//
// The admin UI is a thin client over ~300 API operations. Rather than hand
// write a tool per operation, the agent gets the same API the UI uses, through
// one door with three rules:
//
//   read     runs immediately               (GETs, and POSTs verified side-effect free)
//   write    stops for a human to approve   (everything else)
//   blocked  cannot be called at all        (logins, student sessions, card charges, streams)
//
// The tier comes from classifyRequest(), which looks only at method and path.
// It does not consult the generated catalog, so a route added tomorrow is
// still gated correctly before anyone regenerates the docs: an unknown
// non-GET is a write, and writes always stop.

import { nameFromDisposition, saveAgentFile } from './files'
import { PLATFORM_CATALOG, type CatalogEntry } from './platform-catalog.generated'

export type Tier = 'read' | 'write' | 'blocked'
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type Classification = { tier: Tier; reason?: string; warnings: string[] }

const BLOCKED: { test: RegExp; reason: string }[] = [
  { test: /^\/api\/agent(\/|$)/, reason: 'The assistant cannot call itself.' },
  { test: /^\/api\/auth(\/|$)/, reason: 'Logins and device sessions are managed in Settings, not by the assistant.' },
  { test: /^\/api\/whatsapp\/(connect|disconnect|qr)$/, reason: 'Pairing or unpairing the school WhatsApp is done from the Connect page.' },
  { test: /\/webhook$/, reason: 'Webhooks are for outside services to call.' },
  { test: /^\/api\/book(\/|$)/, reason: 'The booking portal runs on a student’s own verified session.' },
  { test: /^\/api\/lms\/(auth|exam|lesson)(\/|$)/, reason: 'These run on a student’s own LMS session.' },
  { test: /^\/api\/enroll\/[^/]+$/, reason: 'Enrolment links run on the student’s own token.' },
  { test: /^\/api\/register(\/(checkout|authorize|draft|sign-rep|email-contract)(\/.*)?)?$/, reason: 'Public sign-up and its card payment are completed by the student.' },
  { test: /^\/api\/registrations\/[^/]+\/(capture|void)$/, reason: 'Charging or releasing a card stays on the Registrations page, where a person presses the button.' },
  { test: /^\/api\/payment(\/|$)/, reason: 'Payment processor configuration is not available to the assistant.' },
  { test: /^\/api\/(kiosk\/(stream|events|heartbeat)|zoom\/live-stream)$/, reason: 'This is a live device stream, not a request.' },
]

/** POSTs confirmed (by reading each handler) to change nothing. */
const READ_ONLY_POSTS = new Set([
  '/api/ocr',
  '/api/register/ocr-licence',
  '/api/scheduling/batch-classes',
  '/api/scheduling/groups-next-theory',
  '/api/phone-change/preview',
  '/api/students/batch-match',
  '/api/zoom/participants',
  '/api/zoom/meetings',
  '/api/certificate/generate',
  '/api/attendance/zoom-pdf',
  '/api/scheduling/truck-schedule-pdf',
  '/api/invoice/generate',
])

/** GETs that do work. A GET here runs the outgoing queue. */
const WRITING_GETS = new Set(['/api/scheduled-messages/process'])

const WARNINGS: { test: (method: HttpMethod, path: string) => boolean; warning: string }[] = [
  {
    test: (_m, p) =>
      /\/(message|notify|send-whatsapp|teacher-notify|invites|members-bulk)$/.test(p) ||
      /^\/api\/inbox\/(chats\/[^/]+\/messages|media)$/.test(p),
    warning: 'Sends real WhatsApp messages. They cannot be unsent.',
  },
  { test: (_m, p) => /send-email|\/email\/process$/.test(p), warning: 'Sends real email.' },
  { test: (_m, p) => /\/process$/.test(p), warning: 'Runs the outgoing queue now — every message that is due goes out.' },
  { test: m => m === 'DELETE', warning: 'Deletes data. It may not be recoverable.' },
  {
    test: (_m, p) => /^\/api\/scheduling\/(events|truck-classes)/.test(p) || /\/(setup|schedule)$/.test(p),
    warning: 'Changes the Teamup calendar. Students or teachers may be notified.',
  },
  { test: (_m, p) => p === '/api/scheduling/rebuild-reminders', warning: 'Cancels every pending class reminder and rebuilds them all.' },
  { test: (_m, p) => p === '/api/certificate/next-number', warning: 'Permanently uses up a certificate number, even if no certificate is made.' },
  {
    test: (m, p) => p === '/api/certificate/settings' && m !== 'GET',
    warning: 'Changes the certificate number counter. A wrong value causes duplicate or skipped SAAQ numbers.',
  },
  { test: (_m, p) => /^\/api\/certificate\/template$/.test(p), warning: 'Replaces or removes the one certificate template every certificate is printed on.' },
  { test: (_m, p) => p === '/api/groups/create', warning: 'Creates a real WhatsApp group that cannot be deleted from this app.' },
  {
    test: (_m, p) => /^\/api\/groups\/[^/]+\/members$/.test(p),
    warning: 'Adds or removes a real person in the WhatsApp group.',
  },
  { test: (_m, p) => /^\/api\/students\/(manage|dedupe-local)$/.test(p), warning: 'Changes the school’s student database.' },
  { test: (_m, p) => /^\/api\/phone-change/.test(p), warning: 'Moves a student’s records and group memberships to a different phone number.' },
  {
    test: (_m, p) => /^\/api\/invoice\/(save|edit|update-payment|refund|[^/]+(\/restore)?)$/.test(p),
    warning: 'Changes financial records.',
  },
  { test: (_m, p) => p === '/api/invoice/clover/payment-link', warning: 'Creates a live Clover payment link for this invoice.' },
  { test: (_m, p) => /^\/api\/registrations\/[^/]+\/confirm$/.test(p), warning: 'Accepts the registration: writes the student to the school database and emails them.' },
  { test: (_m, p) => /^\/api\/(pricing|settings|preferences|invoice\/settings)/.test(p), warning: 'Changes a setting that applies to the whole school.' },
]

function normalisePath(path: string): string {
  return path.split('?')[0].replace(/\/+$/, '') || '/'
}

export function classifyRequest(method: HttpMethod, rawPath: string): Classification {
  const path = normalisePath(rawPath)
  if (!path.startsWith('/api/')) {
    return { tier: 'blocked', reason: 'Only the platform’s own /api routes can be called.', warnings: [] }
  }
  for (const rule of BLOCKED) {
    if (rule.test.test(path)) return { tier: 'blocked', reason: rule.reason, warnings: [] }
  }

  const isRead =
    (method === 'GET' && !WRITING_GETS.has(path)) || (method === 'POST' && READ_ONLY_POSTS.has(path))
  if (isRead) return { tier: 'read', warnings: [] }

  const warnings = WARNINGS.filter(rule => rule.test(method, path)).map(rule => rule.warning)
  return { tier: 'write', warnings: Array.from(new Set(warnings)) }
}

// ── the catalog, by area ────────────────────────────────────────

export const AREAS: Record<string, string> = {
  students: 'Student records: search, profile, edit, create or delete in the school database, balances, documents, medical PDF, results sheets, SAAQ attestations, theory evaluations.',
  groups: 'Class groups: list, details, members, invites, group messages, per-student notifications, schedule, setup, paper exams, archive, sync.',
  scheduling: 'The Teamup calendar: events, in-car classes, truck classes and exams, reminders, teacher phones, sign-in signatures, per-student class history.',
  invoice: 'Invoices: list, create, edit, payment status, credit notes, PDFs, email and WhatsApp delivery, services, packages, Clover orders and payment links, balance review.',
  certificate: 'SAAQ certificates: history, number allocation, PDF generation, settings, the PDF template.',
  registrations: 'Online registrations submitted through the public form: list, confirm, delete.',
  leads: 'Sales leads: list, add, update status, import, abandoned sign-ups.',
  inbox: 'The WhatsApp inbox: chats, messages, sending a reply or a file, chats needing attention.',
  attendance: 'Attendance sheets and records, per-student attendance, attendance PDFs.',
  zoom: 'Zoom theory classes: attendance records, live meeting state, name matching, reconciliation.',
  exam: 'Online exams: create, status, review attempts.',
  'paper-exams': 'Paper exam scans and grading submissions.',
  lms: 'The student learning site (admin side): accounts, lessons, questions, uploads, activity.',
  kiosk: 'Front-desk kiosks: devices and invoice requests.',
  'scheduled-messages': 'Queued outgoing reminders: list, cancel, process.',
  'message-log': 'History of messages the platform has sent.',
  ocr: 'Read a driver’s licence or an attendance sheet from a photo into structured fields.',
  register: 'Licence OCR for the sign-up form, and the registration contract.',
  'phone-change': 'Move a student to a new phone number, with a preview first.',
  settings: 'School-wide settings: instructors, payment reminder rules, invoice email rules.',
  pricing: 'Course prices and instalment schedules.',
  preferences: 'App preferences.',
  bot: 'The customer-facing WhatsApp bot: its conversations, pausing and resuming it for a number.',
  analytics: 'The older analytics chat and OpenRouter credit balance.',
  whatsapp: 'WhatsApp connection status and number checks.',
  contacts: 'WhatsApp contacts.',
  search: 'Global search across the platform.',
  theory: 'Theory progress for a student in a group.',
  'class5-payment-reminders': 'Class 5 instalment reminder runs.',
  enroll: 'Enrolment link helpers.',
}

function areaOf(path: string): string {
  return path.split('/')[2] || ''
}

export type GuideEntry = CatalogEntry & { tier: Tier; note?: string }

export function guideForArea(area: string): GuideEntry[] {
  return PLATFORM_CATALOG.filter(entry => areaOf(entry.path) === area).map(entry => {
    const { tier, reason, warnings } = classifyRequest(entry.method, entry.path)
    const note = tier === 'blocked' ? reason : warnings.join(' ')
    return { ...entry, tier, ...(note ? { note } : {}) }
  })
}

// Words that say nothing about which operation is wanted.
const SEARCH_NOISE = new Set([
  'a', 'an', 'the', 'to', 'of', 'for', 'and', 'or', 'on', 'in', 'with', 'by', 'from', 'how', 'do', 'i', 'can', 'my',
  'all', 'new', 'get', 'api',
])

// How staff say a thing against how the routes spell it. Small on purpose:
// the search already matches on paths, docs, field names and area blurbs.
const SEARCH_ALIASES: Record<string, string[]> = {
  dm: ['inbox', 'message'],
  direct: ['inbox', 'message'],
  private: ['inbox', 'message'],
  text: ['message'],
  reply: ['inbox', 'message'],
  chat: ['inbox', 'chats'],
  conversation: ['inbox', 'chats'],
  bill: ['invoice'],
  receipt: ['invoice'],
  paid: ['payment'],
  pay: ['payment'],
  owing: ['balance'],
  owes: ['balance'],
  licence: ['ocr', 'licence'],
  license: ['ocr', 'licence'],
  scan: ['ocr'],
  signup: ['registrations', 'register'],
  enrolment: ['registrations', 'enroll'],
  enrollment: ['registrations', 'enroll'],
  calendar: ['scheduling'],
  booking: ['scheduling'],
  teacher: ['instructors', 'teacher'],
  instructor: ['instructors', 'teacher'],
  price: ['pricing'],
  course: ['lms'],
  ipad: ['kiosk'],
}

function searchTokens(term: string): string[][] {
  return term
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(word => word.length > 1 && !SEARCH_NOISE.has(word))
    .map(word => {
      // "messages" should find "message", "invoices" "invoice".
      const stem = word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word
      return Array.from(new Set([stem, ...(SEARCH_ALIASES[word] || SEARCH_ALIASES[stem] || [])]))
    })
}

/**
 * Finds operations by what a person would call them. Every word is matched on
 * its own (so "send message" finds the inbox route whose path says "messages"
 * and whose body field is "message"), scored by where it hit, and the best
 * dozen come back — enough to act on from one call.
 */
export function searchCatalog(term: string): GuideEntry[] {
  const tokens = searchTokens(term)
  if (tokens.length === 0) return []

  const scored = PLATFORM_CATALOG.map(entry => {
    const path = entry.path.toLowerCase()
    const fields = [...(entry.body || []), ...(entry.query || []), ...(entry.form || [])].join(' ').toLowerCase()
    const doc = (entry.doc || '').toLowerCase()
    const about = (AREAS[areaOf(entry.path)] || '').toLowerCase()

    let score = 0
    let matched = 0
    for (const variants of tokens) {
      let best = 0
      for (const word of variants) {
        if (path.includes(word)) best = Math.max(best, 4)
        else if (fields.includes(word)) best = Math.max(best, 3)
        else if (doc.includes(word)) best = Math.max(best, 2)
        else if (about.includes(word)) best = Math.max(best, 1)
      }
      if (best > 0) matched += 1
      score += best
    }
    // An operation that answers every word beats one that nails a single word.
    return { entry, score: matched === tokens.length ? score + 10 : score }
  })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)

  return scored.slice(0, 12).map(({ entry }) => {
    const { tier, reason, warnings } = classifyRequest(entry.method, entry.path)
    const note = tier === 'blocked' ? reason : warnings.join(' ')
    return { ...entry, tier, ...(note ? { note } : {}) }
  })
}

export function areaSummary(): { area: string; about: string; operations: number }[] {
  return Object.entries(AREAS).map(([area, about]) => ({
    area,
    about,
    operations: PLATFORM_CATALOG.filter(entry => areaOf(entry.path) === area).length,
  }))
}

/** The catalog's description of one call, matching [param] segments. */
export function describeOperation(method: HttpMethod, rawPath: string): CatalogEntry | null {
  const path = normalisePath(rawPath)
  const parts = path.split('/')
  return (
    PLATFORM_CATALOG.find(entry => {
      if (entry.method !== method) return false
      const template = entry.path.split('/')
      return (
        template.length === parts.length &&
        template.every((segment, index) => segment.startsWith('[') || segment === parts[index])
      )
    }) || null
  )
}

// ── making the call ─────────────────────────────────────────────

export type GatewayAttachment = { name: string; kind: 'image' | 'pdf'; dataUrl: string }

export type GatewayRequest = {
  method: HttpMethod
  path: string
  query?: Record<string, unknown>
  body?: unknown
  /** Sent as multipart/form-data instead of JSON when present. */
  form?: Record<string, unknown>
}

const ATTACHMENT_REF = /^\$attachment(_base64)?:(\d+)$/

/** True when the request points at a file attached to the conversation. */
export function referencesAttachment(value: unknown): boolean {
  if (typeof value === 'string') return ATTACHMENT_REF.test(value)
  if (Array.isArray(value)) return value.some(referencesAttachment)
  if (value && typeof value === 'object') return Object.values(value).some(referencesAttachment)
  return false
}

function resolveAttachments(value: unknown, attachments: GatewayAttachment[]): unknown {
  if (typeof value === 'string') {
    const match = value.match(ATTACHMENT_REF)
    if (!match) return value
    const file = attachments[Number(match[2])]
    if (!file) throw new Error(`There is no attachment number ${match[2]} in this conversation turn. Ask the staff member to attach the file again.`)
    return match[1] ? file.dataUrl.slice(file.dataUrl.indexOf(',') + 1) : file.dataUrl
  }
  if (Array.isArray(value)) return value.map(entry => resolveAttachments(entry, attachments))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, resolveAttachments(entry, attachments)]),
    )
  }
  return value
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',')
  const mime = dataUrl.slice(5, dataUrl.indexOf(';'))
  return new Blob([Buffer.from(dataUrl.slice(comma + 1), 'base64')], { type: mime })
}

const MAX_RESULT_CHARS = 30_000

/**
 * Trims a response to what a model can use: file bytes (signatures, ID
 * scans, PDFs as base64) are replaced with a marker, long lists are cut with
 * a count of what was dropped.
 */
export function sanitiseResult(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    if (value.length > 1500 && (value.startsWith('data:') || /^[A-Za-z0-9+/=\s]{1500,}$/.test(value.slice(0, 3000)))) {
      return `[file data omitted, ${value.length} characters]`
    }
    return value.length > 4000 ? `${value.slice(0, 4000)}… [${value.length - 4000} more characters]` : value
  }
  if (Array.isArray(value)) {
    // Responses usually wrap their list one level down ({ invoices: [...] }).
    const limit = depth <= 1 ? 100 : 40
    const kept = value.slice(0, limit).map(entry => sanitiseResult(entry, depth + 1))
    return value.length > limit ? [...kept, `[${value.length - limit} more items not shown — narrow the request to see them]`] : kept
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, sanitiseResult(entry, depth + 1)]),
    )
  }
  return value
}

function buildUrl(request: GatewayRequest): URL {
  const origin = `http://localhost:${process.env.PORT || '3000'}`
  const url = new URL(request.path, origin)
  // new URL() will happily take "//evil.example/x" or an absolute URL as the
  // "path". Refuse anything that did not stay on this server's /api.
  if (url.origin !== origin || !url.pathname.startsWith('/api/') || request.path.includes('..')) {
    throw new Error('Only the platform’s own /api routes can be called.')
  }
  for (const [key, value] of Object.entries(request.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  return url
}

/**
 * Calls one platform route as the signed-in staff member, by forwarding their
 * session cookie to this same server — so every permission check the UI is
 * subject to applies here too. Never call this without classifying first.
 */
export async function callPlatform(
  request: GatewayRequest,
  context: { cookie: string; attachments: GatewayAttachment[]; signal?: AbortSignal },
): Promise<unknown> {
  const url = buildUrl(request)
  const headers: Record<string, string> = { cookie: context.cookie }
  let body: BodyInit | undefined

  if (request.form && request.method !== 'GET') {
    const form = new FormData()
    for (const [key, value] of Object.entries(request.form)) {
      const match = typeof value === 'string' ? value.match(ATTACHMENT_REF) : null
      if (match) {
        const file = context.attachments[Number(match[2])]
        if (!file) throw new Error(`There is no attachment number ${match[2]} in this conversation turn.`)
        form.append(key, dataUrlToBlob(file.dataUrl), file.name)
      } else if (value !== undefined && value !== null) {
        form.append(key, typeof value === 'string' ? value : JSON.stringify(value))
      }
    }
    body = form
  } else if (request.body !== undefined && request.method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(resolveAttachments(request.body, context.attachments))
  }

  const timeout = AbortSignal.timeout(180_000)
  const response = await fetch(url, {
    method: request.method,
    headers,
    body,
    signal: context.signal ? AbortSignal.any([context.signal, timeout]) : timeout,
    redirect: 'manual',
  })

  const type = response.headers.get('content-type') || ''

  if (type.includes('application/json')) {
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      const message =
        data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `The platform answered ${response.status}.`
      throw new Error(`${response.status}: ${message}`)
    }
    const clean = sanitiseResult(data)
    const text = JSON.stringify(clean)
    return text.length > MAX_RESULT_CHARS
      ? { truncated: true, note: 'The response was too large to read in full. Narrow the request (filters, a specific id, a smaller date range).', partial: text.slice(0, MAX_RESULT_CHARS) }
      : clean
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`${response.status}: ${text.slice(0, 300) || 'The platform refused the request.'}`)
  }

  if (type.startsWith('text/')) {
    const text = await response.text()
    return { text: text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}… [truncated]` : text }
  }

  // A PDF, image or other file. The model cannot read the bytes, and a file
  // made by a POST has no address of its own — so it is kept, and the staff
  // member gets a card that opens it.
  const bytes = new Uint8Array(await response.arrayBuffer())
  const fallbackName = url.pathname.split('/').filter(Boolean).slice(1).join('-') || 'file'
  const saved = await saveAgentFile(
    bytes,
    nameFromDisposition(response.headers.get('content-disposition')) || fallbackName,
    type || 'application/octet-stream',
  )
  return {
    file: saved,
    note: 'The file is ready and is shown to the staff member as a card they can open or download. Say it is ready in a few words. Do not send them to another page for it, and do not paste the link.',
  }
}
