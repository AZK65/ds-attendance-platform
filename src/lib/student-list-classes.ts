import { phoneLast10 } from '@/lib/student-match'

export interface ListedClassEvent {
  title?: string
  notes?: string
  start_dt: string
}

export interface ListedClassHit {
  date: string
  title: string
}

function plainNotes(notes: string | null | undefined): string {
  return (notes || '').replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]+>/g, '')
}

/** Teamup Phone: line, or a group theory class whose title names this student's group. */
export function eventMatchesStudent(
  event: ListedClassEvent,
  phone: string | null | undefined,
  groupNames: string[],
): boolean {
  const notes = plainNotes(event.notes)
  const recorded = notes.match(/Phone:\s*([^\n]+)/i)?.[1]
  const want = phoneLast10(phone)
  if (recorded) return !!want && phoneLast10(recorded) === want
  const haystack = `${event.title || ''}\n${notes}`.toLowerCase()
  return groupNames.some(name => {
    const group = name.trim().toLowerCase()
    return group.length >= 3 && haystack.includes(group)
  })
}

export function pickLastAndNextClass(
  events: ListedClassEvent[],
  nowMs: number,
  phone: string | null | undefined,
  groupNames: string[],
): { lastClass: ListedClassHit | null; nextClass: ListedClassHit | null } {
  const matched = events
    .filter(event => eventMatchesStudent(event, phone, groupNames))
    .sort((a, b) => new Date(a.start_dt).getTime() - new Date(b.start_dt).getTime())
  let lastClass: ListedClassHit | null = null
  let nextClass: ListedClassHit | null = null
  for (const event of matched) {
    const eventTime = new Date(event.start_dt).getTime()
    if (!Number.isFinite(eventTime)) continue
    if (eventTime <= nowMs) lastClass = { date: event.start_dt, title: event.title || 'Class' }
    else if (!nextClass) nextClass = { date: event.start_dt, title: event.title || 'Class' }
  }
  return { lastClass, nextClass }
}

/** Zoom fills Last Class only when the calendar has no past class for this student. */
export function lastClassWithZoomFallback(
  calendarLast: ListedClassHit | null,
  zoom: ListedClassHit | null,
): ListedClassHit | null {
  return calendarLast || zoom
}

export function classColumnLabel(dateStr: string, now = new Date()): string {
  const date = new Date(dateStr)
  const short = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Toronto' })
  const diffDays = Math.round((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24))
  let relative = 'Today'
  if (diffDays === 1) relative = 'Yesterday'
  else if (diffDays === -1) relative = 'Tomorrow'
  else if (diffDays > 1) relative = `${diffDays}d ago`
  else if (diffDays < -1) relative = `in ${Math.abs(diffDays)}d`
  return `${short} · ${relative}`
}
