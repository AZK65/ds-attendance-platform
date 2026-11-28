import { loadStudentCalendarHistory, type StudentCalendarEvent } from '@/lib/student-calendar-history'
import { isPracticalEvent, numberTruckEvents, truckEventIdentity } from '@/lib/truck-class-numbering'

/** Never number a visible week in isolation: always load each student's full history. */
export async function projectTruckCalendar<T extends StudentCalendarEvent>(events: T[], fresh = false): Promise<T[]> {
  const identities = new Map<string, ReturnType<typeof truckEventIdentity>>()
  for (const event of events.filter(isPracticalEvent)) {
    const identity = truckEventIdentity(event)
    const key = identity.phone || identity.studentName.toLowerCase()
    if (key) identities.set(key, identity)
  }
  const replacements = new Map<string, StudentCalendarEvent>()
  // Bound Teamup traffic; normal reads reuse the history loader's 60s cache.
  const entries = [...identities.values()]
  const endDate = events.reduce((max, e) => e.end_dt.slice(0, 10) > max ? e.end_dt.slice(0, 10) : max, '')
  for (let i = 0; i < entries.length; i += 3) {
    await Promise.all(entries.slice(i, i + 3).map(async identity => {
      const history = await loadStudentCalendarHistory(identity, new Date(), { fresh, endDate })
      for (const event of numberTruckEvents(history)) replacements.set(String(event.id), event)
    }))
  }
  return events.map(event => {
    const numbered = replacements.get(String(event.id))
    return numbered ? { ...event, title: numbered.title, notes: numbered.notes } : event
  })
}
