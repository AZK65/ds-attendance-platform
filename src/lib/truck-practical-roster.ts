import { prisma } from '@/lib/db'
import { STUDENT_HISTORY_START } from '@/lib/student-calendar-history'
import { getTruckPhones, last10 } from '@/lib/truck-students'
import {
  assembleTruckPracticalRoster,
  isTruckRoadExam,
  type RosterEvent,
  type RosterInvite,
  type RosterMember,
  type RosterRegistration,
  type RosterSignature,
  type TruckProgressPayload,
} from '@/lib/truck-practical-progress'
import { isTruckPracticalTitle } from '@/lib/practical-classes'

function phoneKey(value: string | null | undefined): string {
  const key = last10(value)
  return key.length >= 10 ? key : ''
}

interface LiveEvent {
  id?: string | number
  title?: string
  notes?: string
  start_dt?: string
  end_dt?: string
  subcalendar_id?: number
  subcalendar_ids?: number[]
}

function mapLive(event: LiveEvent): RosterEvent | null {
  if (event.id == null || !event.start_dt || !event.end_dt) return null
  const subcalendarId = event.subcalendar_ids?.[0] ?? event.subcalendar_id ?? null
  return {
    id: String(event.id),
    title: event.title || '',
    start: event.start_dt,
    end: event.end_dt,
    notes: event.notes || '',
    subcalendarId: typeof subcalendarId === 'number' && Number.isFinite(subcalendarId) ? subcalendarId : null,
  }
}

async function fetchLiveCalendar(): Promise<{ status: TruckProgressPayload['liveCalendar']; events: RosterEvent[] }> {
  const apiKey = process.env.TEAMUP_API_KEY || ''
  const calendarKey = process.env.TEAMUP_CALENDAR_KEY || ''
  if (!apiKey || !calendarKey) return { status: 'unconfigured', events: [] }
  try {
    const end = new Date()
    end.setUTCMonth(end.getUTCMonth() + 6)
    const url = new URL(`https://api.teamup.com/${calendarKey}/events`)
    url.searchParams.set('startDate', STUDENT_HISTORY_START)
    url.searchParams.set('endDate', end.toISOString().slice(0, 10))
    const response = await fetch(url, {
      headers: { 'Teamup-Token': apiKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
    })
    if (!response.ok) return { status: 'unavailable', events: [] }
    const data = await response.json() as { events?: LiveEvent[] }
    if (!Array.isArray(data.events)) return { status: 'unavailable', events: [] }
    return { status: 'ok', events: data.events.map(mapLive).filter((event): event is RosterEvent => !!event) }
  } catch {
    console.error('[truck-progress] live calendar did not respond')
    return { status: 'unavailable', events: [] }
  }
}

function relevant(event: Pick<RosterEvent, 'title' | 'notes'>): boolean {
  return isTruckPracticalTitle(event.title) || isTruckRoadExam(event.title, event.notes)
}

async function signaturesFor(phones: string[]): Promise<RosterSignature[]> {
  if (phones.length === 0) return []
  const chunks: string[][] = []
  for (let index = 0; index < phones.length; index += 40) chunks.push(phones.slice(index, index + 40))
  const batches = await Promise.all(chunks.map(async chunk => {
    const where = { OR: chunk.map(phone => ({ studentPhone: { contains: phone } })) }
    const [classes, units] = await Promise.all([
      prisma.classSignature.findMany({
        where,
        select: { id: true, eventId: true, studentPhone: true, signedAt: true, sessionLabel: true },
      }),
      prisma.practicalClassUnitSignature.findMany({
        where,
        select: { id: true, eventId: true, studentPhone: true, unitIndex: true, signedAt: true, sessionLabel: true },
      }),
    ])
    return [
      ...classes.map(row => ({
        id: row.id,
        eventId: row.eventId,
        studentPhone: row.studentPhone,
        unitIndex: null as number | null,
        signedAt: row.signedAt.toISOString(),
        sessionLabel: row.sessionLabel,
      })),
      ...units.map(row => ({
        id: row.id,
        eventId: row.eventId,
        studentPhone: row.studentPhone,
        unitIndex: row.unitIndex,
        signedAt: row.signedAt.toISOString(),
        sessionLabel: row.sessionLabel,
      })),
    ]
  }))
  const seen = new Set<string>()
  const rows: RosterSignature[] = []
  for (const row of batches.flat()) {
    if (!phones.includes(phoneKey(row.studentPhone))) continue
    const key = `${row.id}:${row.unitIndex ?? 'base'}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push(row)
  }
  return rows
}

export async function loadTruckPracticalRoster(now = new Date()): Promise<TruckProgressPayload> {
  const [truckPhones, registrations, members, invites, groups, dismissed, credits, paces, closures, examAttempts, instructors, teachers, snapshots, live] = await Promise.all([
    getTruckPhones(),
    prisma.studentRegistration.findMany({
      where: { vehicleType: 'truck', status: 'confirmed' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        vehicleType: true,
        fullName: true,
        phoneNumber: true,
        externalId: true,
        createdAt: true,
      },
    }),
    prisma.groupMember.findMany({
      select: {
        contactId: true,
        phone: true,
        contact: { select: { name: true, pushName: true } },
        group: { select: { id: true, name: true, vehicleType: true } },
      },
    }),
    prisma.groupInvite.findMany({
      where: { status: 'pending' },
      select: { phone: true, name: true, status: true, groupId: true },
    }),
    prisma.group.findMany({ select: { id: true, name: true, vehicleType: true, moduleNumber: true } }),
    prisma.dismissedStudent.findMany({ select: { studentKey: true } }),
    prisma.studentTheoryCredit.findMany({ select: { externalStudentId: true } }),
    prisma.studentPracticalPace.findMany({ select: { externalStudentId: true, hoursPerWeek: true } }),
    prisma.schoolClosure.findMany({ select: { id: true, startDate: true, endDate: true, label: true }, orderBy: { startDate: 'asc' } }),
    prisma.truckExamAttempt.findMany({
      select: {
        eventId: true,
        studentPhone: true,
        examDate: true,
        inspectionPassed: true,
        practicalPassed: true,
        recordedAt: true,
      },
    }),
    prisma.instructor.findMany({ select: { displayName: true, legalName: true, teamupSubcalendarId: true } }),
    prisma.teacherPhone.findMany({ select: { subcalendarId: true, name: true } }),
    prisma.teamupEventSnapshot.findMany({
      where: {
        OR: [
          { title: { contains: 'Truck Class' } },
          { title: { contains: 'Truck Exam' } },
          { notes: { contains: 'TruckClass' } },
        ],
      },
      select: { eventId: true, title: true, startDt: true, endDt: true, notes: true, subcalendarId: true },
    }),
    fetchLiveCalendar(),
  ])

  const groupById = new Map(groups.map(group => [group.id, group]))
  const rosterMembers: RosterMember[] = members.map(member => ({
    contactId: member.contactId,
    phone: member.phone,
    name: member.contact.name || member.contact.pushName,
    groupId: member.group.id,
    groupName: member.group.name,
    groupVehicleType: member.group.vehicleType,
  }))
  const rosterInvites: RosterInvite[] = invites.flatMap(invite => {
    const group = groupById.get(invite.groupId)
    if (!group) return []
    return [{
      phone: invite.phone,
      name: invite.name,
      status: invite.status,
      groupId: group.id,
      groupName: group.name,
      groupVehicleType: group.vehicleType,
      groupModuleNumber: group.moduleNumber,
    }]
  })
  const rosterRegistrations: RosterRegistration[] = registrations.map(registration => ({
    id: registration.id,
    status: registration.status,
    vehicleType: registration.vehicleType,
    fullName: registration.fullName,
    phoneNumber: registration.phoneNumber,
    externalId: registration.externalId,
    createdAt: registration.createdAt.toISOString(),
  }))

  const events = new Map<string, RosterEvent>()
  for (const snapshot of snapshots) {
    const event = {
      id: snapshot.eventId,
      title: snapshot.title,
      start: snapshot.startDt,
      end: snapshot.endDt,
      notes: snapshot.notes,
      subcalendarId: snapshot.subcalendarId,
    }
    if (relevant(event)) events.set(event.id, event)
  }
  if (live.status === 'ok') {
    for (const event of live.events) {
      if (relevant(event)) events.set(event.id, event)
    }
  }

  const phones = new Set<string>(truckPhones)
  for (const member of rosterMembers) {
    const phone = phoneKey(member.phone)
    if (phone && (member.groupVehicleType === 'truck' || truckPhones.has(phone))) phones.add(phone)
  }
  for (const registration of rosterRegistrations) {
    const phone = phoneKey(registration.phoneNumber)
    if (phone) phones.add(phone)
  }

  const instructorNames = new Map<number, string>()
  for (const teacher of teachers) {
    const name = teacher.name.trim()
    if (name) instructorNames.set(teacher.subcalendarId, name)
  }
  for (const instructor of instructors) {
    if (instructor.teamupSubcalendarId == null) continue
    const name = (instructor.displayName || instructor.legalName).trim()
    if (name) instructorNames.set(instructor.teamupSubcalendarId, name)
  }

  return assembleTruckPracticalRoster({
    now,
    liveCalendar: live.status,
    dismissedKeys: new Set(dismissed.map(row => row.studentKey)),
    truckPhones,
    registrations: rosterRegistrations,
    members: rosterMembers,
    invites: rosterInvites,
    events: [...events.values()],
    signatures: await signaturesFor([...phones]),
    transferIds: new Set(credits.map(credit => credit.externalStudentId)),
    instructorNames,
    plannedPaces: new Map(paces.map(pace => [pace.externalStudentId, pace.hoursPerWeek])),
    closures,
    examAttempts: examAttempts.map(attempt => ({
      eventId: attempt.eventId,
      studentPhone: attempt.studentPhone,
      examDate: attempt.examDate,
      inspectionPassed: attempt.inspectionPassed,
      practicalPassed: attempt.practicalPassed,
      recordedAt: attempt.recordedAt.toISOString(),
    })),
  })
}
