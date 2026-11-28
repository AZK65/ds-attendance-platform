/** Dry run by default. Explicit --apply; no messages sent, no bookings/signatures recreated. */
import { createHash } from 'node:crypto'
import { prisma } from '../src/lib/db'
import { loadStudentCalendarHistory } from '../src/lib/student-calendar-history'
import { numberTruckEvents } from '../src/lib/truck-class-numbering'
import { buildTruckReminderMessage, truckSessionFromEvent } from '../src/lib/truck-reminders'

async function main() {
  const phone = process.argv[2]?.replace(/\D/g, '')
  if (!phone || phone.length < 10) throw new Error('Usage: tsx scripts/repair-truck-numbering.ts PHONE [--apply]')
  const history = await loadStudentCalendarHistory({ phone }, new Date(), { fresh: true })
  const beforeById = new Map(history.map(e => [String(e.id), e]))
  const changes = numberTruckEvents(history).filter(e => {
    const before = beforeById.get(String(e.id))!
    return e.title !== before.title || e.notes !== before.notes
  })
  console.log(JSON.stringify({ apply: process.argv.includes('--apply'), bookings: history.length, changes: changes.map(e => ({ id: e.id, date: e.start_dt.slice(0, 10), before: beforeById.get(e.id)?.title, after: e.title })) }, null, 2))
  if (!process.argv.includes('--apply') || !changes.length) return
  const ids = history.map(e => String(e.id))
  const signatures = await prisma.classSignature.findMany({ where: { eventId: { in: ids } }, orderBy: { id: 'asc' } })
  const attendance = await prisma.classAttendance.findMany({ where: { eventId: { in: ids } }, orderBy: { id: 'asc' } })
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const signatureHash = hash(signatures), attendanceHash = hash(attendance)
  const reminders = await prisma.scheduledMessage.findMany({ where: { groupId: 'truck-classes', teamupEventId: { in: ids }, status: 'pending' } })
  const snapshots = await prisma.teamupEventSnapshot.findMany({ where: { eventId: { in: ids } } })
  const auditKey = `audit:truck-numbering:${phone}:${Date.now()}`
  await prisma.appPreference.create({ data: { key: auditKey, value: JSON.stringify({ before: history, snapshots, reminders, signatureHash, attendanceHash }) } })
  const headers = { 'Teamup-Token': process.env.TEAMUP_API_KEY!, 'Content-Type': 'application/json' }
  for (const event of changes) {
    const url = `https://api.teamup.com/${process.env.TEAMUP_CALENDAR_KEY}/events/${event.id}`
    const check = await fetch(url, { headers })
    if (!check.ok) throw new Error(`Cannot recheck ${event.id}: ${check.status}`)
    const current = (await check.json()).event
    const before = beforeById.get(String(event.id))!
    for (const field of ['title', 'notes', 'start_dt', 'end_dt', 'subcalendar_ids'] as const) {
      if (JSON.stringify(current[field]) !== JSON.stringify(before[field])) throw new Error(`Event ${event.id} changed during repair; stopped safely`)
    }
    const response = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ id: event.id, title: event.title, notes: event.notes, start_dt: current.start_dt, end_dt: current.end_dt, subcalendar_ids: current.subcalendar_ids }) })
    if (!response.ok) throw new Error(`Update ${event.id} failed: ${response.status}. Backup: ${auditKey}`)
    const saved = (await response.json()).event
    if (saved.start_dt !== before.start_dt || saved.end_dt !== before.end_dt || JSON.stringify(saved.subcalendar_ids) !== JSON.stringify(before.subcalendar_ids)) throw new Error(`Unexpected booking change: ${event.id}`)
    await prisma.teamupEventSnapshot.upsert({ where: { eventId: event.id },
      create: { eventId: event.id, title: saved.title, notes: saved.notes || '', startDt: saved.start_dt, endDt: saved.end_dt },
      update: { title: saved.title, notes: saved.notes || '', lastSeen: new Date() },
    })
    const session = truckSessionFromEvent({ title: event.title, notes: event.notes, startDt: event.start_dt, endDt: event.end_dt })
    if (session) for (const reminder of reminders.filter(r => r.teamupEventId === event.id)) {
      await prisma.scheduledMessage.updateMany({ where: { id: reminder.id, status: 'pending' }, data: {
        message: buildTruckReminderMessage({ ...session, sendAt: reminder.scheduledAt, classDateISO: session.date }),
      } })
    }
    console.log(`Updated ${event.id}: ${event.title}`)
    await new Promise(resolve => setTimeout(resolve, 350))
  }
  const afterSignatures = await prisma.classSignature.findMany({ where: { eventId: { in: ids } }, orderBy: { id: 'asc' } })
  const afterAttendance = await prisma.classAttendance.findMany({ where: { eventId: { in: ids } }, orderBy: { id: 'asc' } })
  if (hash(afterSignatures) !== signatureHash || hash(afterAttendance) !== attendanceHash) throw new Error('Attendance or signatures changed during repair; review required')
  await prisma.appPreference.create({ data: { key: `${auditKey}:completed`, value: JSON.stringify({ changed: changes.length, signaturesPreserved: signatures.length, attendancePreserved: attendance.length }) } })
  console.log(JSON.stringify({ changed: changes.length, signaturesPreserved: signatures.length, attendancePreserved: attendance.length, auditKey }))
}
main().catch(error => { console.error(error.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
