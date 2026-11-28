import { expandPracticalClasses, isCountablePracticalBooking } from '@/lib/practical-classes'
import { torontoWallTimeToUtc } from '@/lib/truck-reminders'
import type { StudentCalendarEvent } from '@/lib/student-calendar-history'

export function truckClassRange(first: number | null | undefined, last?: number | null): string {
  if (!first) return '?'
  return last && last > first ? `${first}-${last}` : String(first)
}

export function truckEventIdentity(event: Pick<StudentCalendarEvent, 'notes' | 'title'>) {
  const notes = (event.notes || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
  const phone = (notes.match(/Phone:\s*([+\d ().-]+)/i)?.[1] || '').replace(/\D/g, '').slice(-10)
  const studentName = notes.match(/Student:\s*([^\n]+)/i)?.[1]?.trim() || event.title.split(/\s+-\s+/)[1]?.trim() || ''
  return { phone, studentName }
}

export function isPracticalEvent(event: StudentCalendarEvent): boolean {
  return isCountablePracticalBooking({ id: String(event.id), title: event.title, notes: event.notes, start: event.start_dt, end: event.end_dt })
}

/** Full history for ONE student only. The same 2h expansion used by attendance. */
export function numberTruckEvents<T extends StudentCalendarEvent>(events: T[]): T[] {
  const bookings = [...new Map(events.map(event => [String(event.id), event])).values()].map(event => ({
    id: String(event.id), title: event.title, notes: event.notes, start: event.start_dt, end: event.end_dt,
  }))
  const units = expandPracticalClasses(bookings).classes
  const numbers = new Map<string, number[]>()
  for (const unit of units) {
    // Spanning units belong to the booking where they finish, exactly as in attendance.
    numbers.set(unit.eventId, [...(numbers.get(unit.eventId) || []), unit.classNumber])
  }
  return events.map(event => {
    const range = numbers.get(String(event.id))
    if (!range || !isPracticalEvent(event)) return event
    const first = range[0], last = range[range.length - 1]
    let notes = event.notes || ''
    const separator = /<[^>]+>/.test(notes) ? '<br>' : '\n'
    for (const [key, value] of [['ClassNumber', first], ['ClassNumberEnd', last]] as const) {
      const pattern = new RegExp(`${key}:\\s*\\d+(?:\\s*[-–]\\s*\\d+)?`, 'gi')
      notes = pattern.test(notes) ? notes.replace(pattern, `${key}: ${value}`) : `${notes}${separator}${key}: ${value}`
    }
    return { ...event, title: event.title.replace(/^(Truck Class)\s+\d+(?:\s*[-–]\s*\d+)?/i, `$1 ${truckClassRange(first, last)}`), notes }
  })
}

export interface NumberedTruckInput {
  date: string
  startTime: string
  endTime: string
  isExam: boolean
  classNumber: number | null
  classNumberEnd?: number | null
}

/** Submitted/stale/manual numbers are never trusted. Includes dates before existing bookings. */
export function numberTruckBatch<T extends NumberedTruckInput>(history: StudentCalendarEvent[], rows: T[]): Array<T & { classNumberEnd: number | null }> {
  const proposed = rows.map((row, i): StudentCalendarEvent => {
    const start = torontoWallTimeToUtc(row.date, row.startTime)
    const end = torontoWallTimeToUtc(row.date, row.endTime)
    if (!start || !end || end <= start) throw new Error('Each booking needs a valid date and an end time after its start time.')
    const minutes = (end.getTime() - start.getTime()) / 60_000
    if (!row.isExam && minutes % 120 !== 0) throw new Error('Truck practical bookings must be in 2-hour blocks (2, 4, 6 hours).')
    return { id: `new:${i}`, title: row.isExam ? 'Truck Exam' : 'Truck Class 1', start_dt: start.toISOString(), end_dt: end.toISOString(), subcalendar_ids: [] }
  })
  const numbered = new Map(numberTruckEvents([...history, ...proposed]).map(event => [String(event.id), event]))
  return rows.map((row, i) => {
    const notes = numbered.get(`new:${i}`)?.notes || ''
    return { ...row, classNumber: row.isExam ? null : Number(notes.match(/ClassNumber:\s*(\d+)/)?.[1]), classNumberEnd: row.isExam ? null : Number(notes.match(/ClassNumberEnd:\s*(\d+)/)?.[1]) }
  })
}
