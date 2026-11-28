import { loadStudentCalendarHistory } from '@/lib/student-calendar-history'
import { numberTruckEvents } from '@/lib/truck-class-numbering'
import { planTruckReminder, truckSessionFromEvent } from '@/lib/truck-reminders'
import { isCancelledClass } from '@/lib/car-class-gap'

/** Refresh immediately before sending; edits/cancellations must not leave stale numbers in WhatsApp. */
export async function refreshTruckReminder(row: {
  memberPhones: string; teamupEventId: string | null; classDateISO: string | null; classTime: string | null
}, now = new Date()) {
  const phones = JSON.parse(row.memberPhones) as string[]
  if (!Array.isArray(phones) || phones.length !== 1 || typeof phones[0] !== 'string') throw new Error('Truck reminder needs one student phone')
  const history = numberTruckEvents(await loadStudentCalendarHistory({ phone: phones[0] }, now, { fresh: true, endDate: row.classDateISO || undefined }))
  const candidates = history.filter(event => row.teamupEventId
    ? String(event.id) === row.teamupEventId
    : event.start_dt.slice(0, 10) === row.classDateISO && event.start_dt.slice(11, 16) === row.classTime?.slice(0, 5))
  if (candidates.length !== 1) throw new Error('Unable to identify the truck reminder booking; needs review')
  const event = candidates[0]
  if (isCancelledClass(event.title, event.notes)) return null
  const session = truckSessionFromEvent({ title: event.title, notes: event.notes, startDt: event.start_dt, endDt: event.end_dt })
  if (!session) throw new Error('Unable to read truck booking')
  const plan = planTruckReminder({ ...session, now })
  return plan.scheduledAt ? plan : null
}
