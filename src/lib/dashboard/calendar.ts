import { prisma } from '@/lib/db'
import { isCancelledClass, isTheoryClass, isTruckClass } from '@/lib/car-class-gap'
import { isTruckRoadExam } from '@/lib/truck-practical-progress'
import { phoneLast10 } from '@/lib/student-match'
import { STUDENT_HISTORY_START } from '@/lib/student-calendar-history'

export interface DashboardEvent {
  id: string
  title: string
  start: string
  end: string
  notes: string
}

export function phonesInText(text: string): string[] {
  const found = new Set<string>()
  const matches = text.match(/\+?\d[\d\s().-]{8,}\d/g) || []
  for (const match of matches) {
    const key = phoneLast10(match)
    if (key.length >= 10) found.add(key)
  }
  return [...found]
}

export function moduleNumberFromTitle(title: string): number | null {
  const match = title.trim().match(/^(?:Module|M)\s*0*(\d{1,2})\b/i)
  if (!match) return null
  const value = Number(match[1])
  return value >= 1 && value <= 12 ? value : null
}

export function sessionNumberFromTitle(title: string, notes = ''): number | null {
  const text = `${title} ${notes}`
  const match = text.match(/(?:class\s*)?(?:session|sortie|road\s+class)\s*#?\s*(\d{1,2})/i)
  if (!match) return null
  const value = Number(match[1])
  return value >= 1 && value <= 15 ? value : null
}

export function isCarRoadTest(title: string, notes = ''): boolean {
  if (isTruckRoadExam(title, notes) || isTruckClass(title, notes)) return false
  return /\b(road test|examen pratique|saaq exam|exam route)\b/i.test(`${title} ${notes}`)
}

export function eventDay(start: string): string {
  if (/^\d{4}-\d{2}-\d{2}/.test(start)) return start.slice(0, 10)
  const date = new Date(start)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

async function fetchLiveEvents(start: string, end: string): Promise<DashboardEvent[]> {
  const apiKey = process.env.TEAMUP_API_KEY || ''
  const calendarKey = process.env.TEAMUP_CALENDAR_KEY || ''
  if (!apiKey || !calendarKey) return []
  try {
    const url = new URL(`https://api.teamup.com/${calendarKey}/events`)
    url.searchParams.set('startDate', start)
    url.searchParams.set('endDate', end)
    const response = await fetch(url, {
      headers: { 'Teamup-Token': apiKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) return []
    const data = await response.json() as { events?: Array<{ id?: string | number; title?: string; notes?: string; start_dt?: string; end_dt?: string }> }
    if (!Array.isArray(data.events)) return []
    return data.events.flatMap(event => {
      if (event.id == null || !event.start_dt) return []
      return [{
        id: String(event.id),
        title: event.title || '',
        start: event.start_dt,
        end: event.end_dt || event.start_dt,
        notes: event.notes || '',
      }]
    })
  } catch {
    console.error('[dashboard] live calendar did not respond')
    return []
  }
}

/** Snapshots first, then live events for the same ids replace them. */
export async function loadDashboardEvents(liveStart: string, liveEnd: string): Promise<DashboardEvent[]> {
  const snapshots = await prisma.teamupEventSnapshot.findMany({
    where: { startDt: { gte: STUDENT_HISTORY_START } },
    select: { eventId: true, title: true, startDt: true, endDt: true, notes: true },
  })
  const byId = new Map<string, DashboardEvent>()
  for (const row of snapshots) {
    byId.set(row.eventId, {
      id: row.eventId,
      title: row.title,
      start: row.startDt,
      end: row.endDt,
      notes: row.notes,
    })
  }
  const live = await fetchLiveEvents(liveStart, liveEnd)
  for (const event of live) byId.set(event.id, event)
  return [...byId.values()].filter(event => !isCancelledClass(event.title, event.notes))
}

export function classifyWeekEvent(event: DashboardEvent): { kind: 'class' | 'road' | 'theory'; program: 'class1' | 'class5' } | null {
  if (isTruckRoadExam(event.title, event.notes)) return { kind: 'road', program: 'class1' }
  if (isCarRoadTest(event.title, event.notes)) return { kind: 'road', program: 'class5' }
  if (isTheoryClass(event.title, event.notes)) {
    const truck = /^Class 1 Theory/i.test(event.title.trim()) || isTruckClass(event.title, event.notes)
    return { kind: 'theory', program: truck ? 'class1' : 'class5' }
  }
  if (/^Truck Class\s+\d+/i.test(event.title.trim()) || isTruckClass(event.title, event.notes)) {
    return { kind: 'class', program: 'class1' }
  }
  if (sessionNumberFromTitle(event.title, event.notes)) return { kind: 'class', program: 'class5' }
  return null
}
