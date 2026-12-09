/**
 * Class 1 practical progress for the staff list.
 *
 * The program total is CLASS1_PRACTICAL_CLASS_COUNT (25 classes, 50 hours).
 * A booking is the same "Truck Class N" event the truck journey already
 * counts, walked in date order so a 4 hour booking is two classes.
 *
 * Done: a class covered by the student's signature (signatureForClass).
 * One signature on a booking covers every 2-hour class wholly inside it.
 * Booked: on the calendar, not signed, and still ahead of now.
 * Past classes with no signature are neither done nor booked.
 *
 * Status, first match wins:
 * - Done: at least 25 signed classes, and a road exam whose start is at or before now.
 * - Ready for road test: at least 25 signed classes, and no road exam has started.
 * - In progress: 1 to 24 signed classes.
 * - Not started: no signed class.
 *
 * A past road exam with fewer than 25 signed classes stays In progress.
 * The platform does not store a road-test pass or fail. "Truck Exam" on the
 * calendar (or TruckClass plus an Exam line) is the road test.
 *
 * Stuck: In progress or Ready for road test, nothing booked (no upcoming
 * practical class and no upcoming road exam), and no signed class whose
 * start falls in the last 14 days.
 */

import { isCancelledClass } from '@/lib/car-class-gap'
import {
  CLASS1_PRACTICAL_CLASS_COUNT,
  CLASS1_PRACTICAL_HOURS,
  classTimingStatus,
  expandPracticalClasses,
  isCountablePracticalBooking,
  isTruckPracticalTitle,
  signatureForClass,
  type PracticalBookingInput,
  type UnitSignature,
} from '@/lib/practical-classes'
import { namesEqual } from '@/lib/student-match'
import { truckEventIdentity } from '@/lib/truck-event-identity'
import { retakeBookedBadge, summarizeExamAttempts, type ExamAttemptInput } from '@/lib/truck-exam-result'

export const TRUCK_PRACTICAL_PROGRAM_TOTAL = CLASS1_PRACTICAL_CLASS_COUNT
export const TRUCK_PRACTICAL_PROGRAM_HOURS = CLASS1_PRACTICAL_HOURS
export const TRUCK_STUCK_DAYS = 14
export const TRUCK_STUCK_WINDOW_MS = TRUCK_STUCK_DAYS * 24 * 60 * 60 * 1000

export const TRUCK_PROGRESS_STATUSES = ['not_started', 'in_progress', 'ready_for_road_test', 'retake_needed', 'retake_booked', 'done'] as const
export type TruckPracticalStatus = (typeof TRUCK_PROGRESS_STATUSES)[number]

export const TRUCK_PROGRESS_STATUS_LABEL: Record<TruckPracticalStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  ready_for_road_test: 'Ready for road test',
  retake_needed: 'Retake needed',
  retake_booked: 'Retake booked',
  done: 'Done',
}

export interface PracticalProgressSignature extends UnitSignature {
  sessionLabel?: string | null
}

export interface TruckRoadExamInput {
  id: string
  title: string
  start: string
  end: string
  notes?: string | null
  subcalendarId?: number | null
}

export interface TruckPracticalProgress {
  done: number
  booked: number
  unsignedPast: number
  programTotal: number
  status: TruckPracticalStatus
  stuck: boolean
  nextLessonAt: string | null
  nextLessonSubcalendarId: number | null
  lastCompletedAt: string | null
  lastCompletedSubcalendarId: number | null
  roadTestAt: string | null
  roadTestUpcoming: boolean
  instructorIds: number[]
  examBadge: string | null
  missingExamParts: Array<'inspection' | 'practical'>
  retakeBooked: boolean
  /** Soonest future exam after the latest failed attempt. Old bookings have no exam part; any exam counts. */
  retakeExamAt: string | null
  retakeBookedLabel: string | null
  /** Soonest of the next practical class and, when a retake is booked, that exam. */
  nextBookingAt: string | null
  nextBookingKind: 'lesson' | 'retake_exam' | null
  /** Starts of signed practical classes, oldest first. */
  signedClassStarts: string[]
  /** Starts of future practical classes that are not signed, soonest first. */
  scheduledClassStarts: string[]
}

export function isTruckRoadExam(title: string | null | undefined, notes?: string | null): boolean {
  const cleanTitle = (title || '').trim()
  if (isTruckPracticalTitle(cleanTitle)) return false
  if (/^Truck Exam\b/i.test(cleanTitle)) return true
  const text = `${cleanTitle}\n${notes || ''}`
  return /TruckClass:\s*yes/i.test(text) && /(?:^|\n)\s*Exam:\s*\S/i.test(text)
}

export function practicalBarParts(done: number, booked: number, total = TRUCK_PRACTICAL_PROGRAM_TOTAL) {
  const shownDone = Math.min(Math.max(0, done), total)
  const shownBooked = Math.min(Math.max(0, booked), Math.max(0, total - shownDone))
  const shownRemaining = Math.max(0, total - shownDone - shownBooked)
  return { shownDone, shownBooked, shownRemaining }
}

function timeOf(iso: string): number {
  const ms = new Date(iso).getTime()
  return Number.isFinite(ms) ? ms : Number.NaN
}

function torontoDay(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(iso))
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function plusHours(start: string, hours: number): string {
  const date = new Date(start)
  if (Number.isNaN(date.getTime())) return start
  return new Date(date.getTime() + hours * 3_600_000).toISOString()
}

function isPracticalSignatureLabel(label: string | null | undefined): boolean {
  if (!label) return false
  if (/theory/i.test(label)) return false
  return /truck class|practical class/i.test(label)
}

export function buildTruckPracticalProgress(input: {
  bookings: PracticalBookingInput[]
  signatures: PracticalProgressSignature[]
  roadExams?: TruckRoadExamInput[]
  examResults?: ExamAttemptInput[]
  now?: Date
}): TruckPracticalProgress {
  const now = input.now ?? new Date()
  const nowMs = now.getTime()
  const bookings = input.bookings.filter(booking => !isCancelledClass(booking.title, booking.notes) && !booking.cancelled)
  const known = new Set(bookings.map(booking => String(booking.id)))
  for (const signature of input.signatures) {
    const eventId = String(signature.eventId)
    if (known.has(eventId)) continue
    if (!isPracticalSignatureLabel(signature.sessionLabel)) continue
    const start = signature.signedAt || ''
    if (!start || !Number.isFinite(timeOf(start))) continue
    known.add(eventId)
    bookings.push({
      id: eventId,
      title: 'Truck Class 1',
      start,
      end: plusHours(start, 2),
    })
  }

  const { classes } = expandPracticalClasses(bookings)
  let done = 0
  let booked = 0
  let unsignedPast = 0
  let nextLessonAt: string | null = null
  let nextLessonMs = Number.POSITIVE_INFINITY
  let nextLessonSubcalendarId: number | null = null
  let lastCompletedAt: string | null = null
  let lastCompletedMs = Number.NEGATIVE_INFINITY
  let lastCompletedSubcalendarId: number | null = null
  const instructorIds = new Set<number>()
  const signedClassStarts: string[] = []
  const scheduledClassStarts: string[] = []

  for (const booking of bookings) {
    if (!isCountablePracticalBooking(booking)) continue
    if (booking.subcalendarId != null) instructorIds.add(booking.subcalendarId)
  }

  for (const unit of classes) {
    if (unit.subcalendarId != null) instructorIds.add(unit.subcalendarId)
    const signature = signatureForClass(unit, input.signatures)
    const timing = classTimingStatus(unit, signature, now)
    const startMs = timeOf(unit.start)
    if (timing === 'signed') {
      done += 1
      if (Number.isFinite(startMs)) signedClassStarts.push(unit.start)
      if (startMs <= nowMs && startMs > lastCompletedMs) {
        lastCompletedMs = startMs
        lastCompletedAt = unit.start
        lastCompletedSubcalendarId = unit.subcalendarId
      }
    } else if (timing === 'scheduled') {
      booked += 1
      if (Number.isFinite(startMs)) scheduledClassStarts.push(unit.start)
      if (startMs < nextLessonMs) {
        nextLessonMs = startMs
        nextLessonAt = unit.start
        nextLessonSubcalendarId = unit.subcalendarId
      }
    } else {
      unsignedPast += 1
    }
  }

  const exams = (input.roadExams || []).filter(exam => {
    if (isCancelledClass(exam.title, exam.notes)) return false
    if (!isTruckRoadExam(exam.title, exam.notes)) return false
    return Number.isFinite(timeOf(exam.start))
  })
  const upcomingExam = exams
    .filter(exam => timeOf(exam.start) > nowMs)
    .sort((a, b) => timeOf(a.start) - timeOf(b.start))[0]
  const pastExam = exams
    .filter(exam => timeOf(exam.start) <= nowMs)
    .sort((a, b) => timeOf(b.start) - timeOf(a.start))[0]
  const shownExam = upcomingExam || pastExam || null
  if (shownExam?.subcalendarId != null) instructorIds.add(shownExam.subcalendarId)

  const programTotal = TRUCK_PRACTICAL_PROGRAM_TOTAL
  const examOutcome = summarizeExamAttempts(input.examResults || [])
  // A future exam after the failed attempt is the retake. Bookings made before
  // exam parts existed have no ExamPart line, and the part is not required:
  // the booking is assumed to cover whatever is still outstanding. The sitting
  // that was just recorded does not count as its own retake.
  const failed = examOutcome.latest && !examOutcome.passed ? examOutcome.latest : null
  const retakeExam = failed
    ? exams
      .filter(exam => exam.id !== failed.eventId && timeOf(exam.start) > nowMs && torontoDay(exam.start) > failed.examDate)
      .sort((a, b) => timeOf(a.start) - timeOf(b.start))[0] || null
    : null
  let status: TruckPracticalStatus
  if (examOutcome.passed) status = 'done'
  else if (retakeExam) status = 'retake_booked'
  else if (examOutcome.latest) status = 'retake_needed'
  else if (done >= programTotal) status = 'ready_for_road_test'
  else if (done > 0 || booked > 0) status = 'in_progress'
  else status = 'not_started'

  const started = status === 'in_progress' || status === 'ready_for_road_test'
  const recentCompletion = lastCompletedMs > nowMs - TRUCK_STUCK_WINDOW_MS
  const somethingBooked = booked > 0 || !!upcomingExam
  const stuck = started && !somethingBooked && !recentCompletion

  let nextBookingAt = nextLessonAt
  let nextBookingKind: 'lesson' | 'retake_exam' | null = nextLessonAt ? 'lesson' : null
  if (retakeExam && (!nextLessonAt || timeOf(retakeExam.start) <= nextLessonMs)) {
    nextBookingAt = retakeExam.start
    nextBookingKind = 'retake_exam'
  }

  return {
    done,
    booked,
    unsignedPast,
    programTotal,
    status,
    stuck,
    nextLessonAt,
    nextLessonSubcalendarId,
    lastCompletedAt,
    lastCompletedSubcalendarId,
    roadTestAt: shownExam?.start || null,
    roadTestUpcoming: !!upcomingExam,
    instructorIds: [...instructorIds].sort((a, b) => a - b),
    examBadge: examOutcome.badge,
    missingExamParts: examOutcome.missingParts,
    retakeBooked: !!retakeExam,
    retakeExamAt: retakeExam?.start || null,
    retakeBookedLabel: retakeExam ? retakeBookedBadge(examOutcome.missingParts, retakeExam.start) : null,
    nextBookingAt,
    nextBookingKind,
    signedClassStarts: signedClassStarts.sort((a, b) => timeOf(a) - timeOf(b)),
    scheduledClassStarts: scheduledClassStarts.sort((a, b) => timeOf(a) - timeOf(b)),
  }
}

export interface RosterRegistration {
  id: string
  status: string
  vehicleType: string
  fullName: string | null
  phoneNumber: string | null
  externalId: number | null
  createdAt: string
}

export interface RosterMember {
  contactId: string
  phone: string
  name: string | null
  groupId: string
  groupName: string
  groupVehicleType: string
}

export interface RosterInvite {
  phone: string
  name: string | null
  status: string
  groupId: string
  groupName: string
  groupVehicleType: string
  groupModuleNumber: number | null
}

export interface RosterEvent {
  id: string
  title: string
  start: string
  end: string
  notes: string
  subcalendarId: number | null
}

export interface RosterSignature {
  id: string
  eventId: string
  studentPhone: string
  unitIndex: number | null
  signedAt: string
  sessionLabel?: string | null
}

export interface TruckProgressStudent {
  id: string
  name: string
  phone: string
  profileHref: string | null
  transfer: boolean
  groups: { id: string; name: string }[]
  instructorIds: number[]
  instructorName: string | null
  done: number
  booked: number
  unsignedPast: number
  programTotal: number
  status: TruckPracticalStatus
  stuck: boolean
  nextLessonAt: string | null
  roadTestAt: string | null
  roadTestUpcoming: boolean
  externalStudentId: number | null
  plannedHoursPerWeek: number | null
  signedClassStarts: string[]
  scheduledClassStarts: string[]
  examBadge: string | null
  missingExamParts: Array<'inspection' | 'practical'>
  retakeBooked: boolean
  retakeExamAt: string | null
  retakeBookedLabel: string | null
  nextBookingAt: string | null
  nextBookingKind: 'lesson' | 'retake_exam' | null
  examAttempts: Array<{ eventId: string; examDate: string; inspectionPassed: boolean; practicalPassed: boolean }>
  pastExams: Array<{ id: string; start: string }>
}

export interface TruckProgressPayload {
  programTotal: number
  programHours: number
  stuckDays: number
  generatedAt: string
  liveCalendar: 'ok' | 'unconfigured' | 'unavailable'
  groups: { id: string; name: string }[]
  instructors: { id: number; name: string }[]
  closures: { id: string; startDate: string; endDate: string; label: string }[]
  students: TruckProgressStudent[]
}

export interface RosterSource {
  now: Date
  liveCalendar: TruckProgressPayload['liveCalendar']
  dismissedKeys: ReadonlySet<string>
  truckPhones: ReadonlySet<string>
  registrations: RosterRegistration[]
  members: RosterMember[]
  invites: RosterInvite[]
  events: RosterEvent[]
  signatures: RosterSignature[]
  transferIds: ReadonlySet<number>
  instructorNames: ReadonlyMap<number, string>
  plannedPaces?: ReadonlyMap<number, number>
  closures?: { id: string; startDate: string; endDate: string; label: string }[]
  examAttempts?: Array<ExamAttemptInput & { studentPhone: string }>
}

interface Person {
  mapKey: string
  phone: string
  name: string
  externalStudentId: number | null
  registrationId: string | null
  contactByGroup: Map<string, string>
  groups: Map<string, { id: string; name: string; vehicleType: string }>
  fromGroup: boolean
  fromInvite: boolean
}

function phoneKey(value: string | null | undefined): string {
  const key = (value || '').replace(/\D/g, '').slice(-10)
  return key.length >= 10 ? key : ''
}

function displayName(value: string | null | undefined): string {
  return (value || '').replace(/^#\d*\s*/, '').replace(/\s+/g, ' ').trim()
}

function blankPerson(mapKey: string, phone: string): Person {
  return {
    mapKey,
    phone,
    name: '',
    externalStudentId: null,
    registrationId: null,
    contactByGroup: new Map(),
    groups: new Map(),
    fromGroup: false,
    fromInvite: false,
  }
}

function eventRelevant(event: RosterEvent): boolean {
  if (isCancelledClass(event.title, event.notes)) return false
  return isTruckPracticalTitle(event.title) || isTruckRoadExam(event.title, event.notes)
}

export function assembleTruckPracticalRoster(source: RosterSource): TruckProgressPayload {
  const people = new Map<string, Person>()
  const memberPhones = new Set<string>()

  for (const member of source.members) {
    const phone = phoneKey(member.phone)
    if (!phone) continue
    const truckGroup = member.groupVehicleType === 'truck'
    if (!truckGroup && !source.truckPhones.has(phone)) continue
    memberPhones.add(phone)
    const person = people.get(phone) ?? blankPerson(phone, phone)
    person.fromGroup = true
    const name = displayName(member.name)
    if (!person.name && name) person.name = name
    person.groups.set(member.groupId, {
      id: member.groupId,
      name: member.groupName,
      vehicleType: member.groupVehicleType,
    })
    if (!person.contactByGroup.has(member.groupId)) person.contactByGroup.set(member.groupId, member.contactId)
    people.set(phone, person)
  }

  for (const invite of source.invites) {
    if (invite.status !== 'pending') continue
    const phone = phoneKey(invite.phone)
    if (!phone || memberPhones.has(phone)) continue
    const courseGroup = invite.groupVehicleType === 'truck' || invite.groupModuleNumber != null
    const truckPerson = invite.groupVehicleType === 'truck' || source.truckPhones.has(phone)
    if (!courseGroup || !truckPerson) continue
    const person = people.get(phone) ?? blankPerson(phone, phone)
    person.fromInvite = true
    const name = displayName(invite.name)
    if (!person.name && name) person.name = name
    person.groups.set(invite.groupId, {
      id: invite.groupId,
      name: invite.groupName,
      vehicleType: invite.groupVehicleType,
    })
    people.set(phone, person)
  }

  const registrations = source.registrations
    .filter(registration => registration.vehicleType === 'truck' && registration.status === 'confirmed')
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  for (const registration of registrations) {
    const phone = phoneKey(registration.phoneNumber)
    const existing = phone ? people.get(phone) : undefined
    if (existing) {
      const name = displayName(registration.fullName)
      if (name) existing.name = name
      if (registration.externalId != null) existing.externalStudentId = registration.externalId
      existing.registrationId = existing.registrationId || registration.id
      continue
    }
    const mapKey = phone || `reg:${registration.id}`
    if (people.has(mapKey)) continue
    const person = blankPerson(mapKey, phone)
    person.name = displayName(registration.fullName)
    person.externalStudentId = registration.externalId
    person.registrationId = registration.id
    people.set(mapKey, person)
  }

  const kept: Person[] = []
  for (const person of people.values()) {
    const dismissalKey = person.fromGroup || person.fromInvite
      ? `phone:${person.phone}`
      : person.registrationId
        ? `reg:${person.registrationId}`
        : `phone:${person.phone}`
    if (source.dismissedKeys.has(dismissalKey)) continue
    if (!person.name) person.name = 'Unnamed student'
    kept.push(person)
  }

  const eventsByKey = new Map<string, RosterEvent[]>()
  const byPhone = new Map<string, Person[]>()
  for (const person of kept) {
    if (!person.phone) continue
    const list = byPhone.get(person.phone) || []
    list.push(person)
    byPhone.set(person.phone, list)
  }
  for (const event of source.events) {
    if (!eventRelevant(event)) continue
    const identity = truckEventIdentity({ title: event.title, notes: event.notes })
    let person: Person | undefined
    const eventPhone = phoneKey(identity.phone)
    if (eventPhone) {
      const matches = byPhone.get(eventPhone) || []
      if (matches.length === 1) person = matches[0]
    } else if (identity.studentName) {
      const named = kept.filter(candidate => namesEqual(candidate.name, identity.studentName))
      if (named.length === 1) person = named[0]
    }
    if (!person) continue
    const list = eventsByKey.get(person.mapKey) || []
    list.push(event)
    eventsByKey.set(person.mapKey, list)
  }

  const signaturesByPhone = new Map<string, RosterSignature[]>()
  for (const signature of source.signatures) {
    const phone = phoneKey(signature.studentPhone)
    if (!phone) continue
    const list = signaturesByPhone.get(phone) || []
    list.push(signature)
    signaturesByPhone.set(phone, list)
  }

  const students: TruckProgressStudent[] = kept.map(person => {
    const events = eventsByKey.get(person.mapKey) || []
    const bookings: PracticalBookingInput[] = []
    const roadExams: TruckRoadExamInput[] = []
    for (const event of events) {
      if (isTruckRoadExam(event.title, event.notes)) {
        roadExams.push({
          id: event.id,
          title: event.title,
          start: event.start,
          end: event.end,
          notes: event.notes,
          subcalendarId: event.subcalendarId,
        })
      } else {
        bookings.push({
          id: event.id,
          title: event.title,
          start: event.start,
          end: event.end,
          notes: event.notes,
          subcalendarId: event.subcalendarId,
        })
      }
    }
    const signatures = (signaturesByPhone.get(person.phone) || []).map(signature => ({
      id: signature.id,
      eventId: signature.eventId,
      unitIndex: signature.unitIndex,
      signedAt: signature.signedAt,
      sessionLabel: signature.sessionLabel,
    }))
    const phoneAttempts = (source.examAttempts || []).filter(attempt => phoneKey(attempt.studentPhone) === person.phone)
    const progress = buildTruckPracticalProgress({
      bookings,
      signatures,
      roadExams,
      examResults: phoneAttempts,
      now: source.now,
    })
    const pastExams = roadExams
      .filter(exam => timeOf(exam.start) <= source.now.getTime())
      .map(exam => ({ id: exam.id, start: exam.start }))
    const allGroups = [...person.groups.values()]
    const truckGroups = allGroups.filter(group => group.vehicleType === 'truck')
    const groups = (truckGroups.length ? truckGroups : allGroups)
      .map(group => ({ id: group.id, name: group.name }))
      .sort((a, b) => a.name.localeCompare(b.name))
    const instructorId = progress.nextLessonSubcalendarId ?? progress.lastCompletedSubcalendarId
    const contactId = groups.map(group => person.contactByGroup.get(group.id)).find(Boolean) || null
    const profileHref = person.externalStudentId != null
      ? `/students/${person.externalStudentId}`
      : contactId && groups[0]
        ? `/groups/${encodeURIComponent(groups[0].id)}/student/${encodeURIComponent(contactId)}`
        : null
    return {
      id: person.mapKey,
      name: person.name,
      phone: person.phone,
      profileHref,
      transfer: person.externalStudentId != null && source.transferIds.has(person.externalStudentId),
      groups,
      instructorIds: progress.instructorIds,
      instructorName: instructorId == null ? null : (source.instructorNames.get(instructorId) || null),
      done: progress.done,
      booked: progress.booked,
      unsignedPast: progress.unsignedPast,
      programTotal: progress.programTotal,
      status: progress.status,
      stuck: progress.stuck,
      nextLessonAt: progress.nextLessonAt,
      roadTestAt: progress.roadTestAt,
      roadTestUpcoming: progress.roadTestUpcoming,
      externalStudentId: person.externalStudentId,
      plannedHoursPerWeek: person.externalStudentId == null
        ? null
        : (source.plannedPaces?.get(person.externalStudentId) ?? null),
      signedClassStarts: progress.signedClassStarts,
      scheduledClassStarts: progress.scheduledClassStarts,
      examBadge: progress.examBadge,
      missingExamParts: progress.missingExamParts,
      retakeBooked: progress.retakeBooked,
      retakeExamAt: progress.retakeExamAt,
      retakeBookedLabel: progress.retakeBookedLabel,
      nextBookingAt: progress.nextBookingAt,
      nextBookingKind: progress.nextBookingKind,
      examAttempts: phoneAttempts
        .map(attempt => ({
          eventId: attempt.eventId,
          examDate: attempt.examDate,
          inspectionPassed: attempt.inspectionPassed,
          practicalPassed: attempt.practicalPassed,
        }))
        .sort((a, b) => b.examDate.localeCompare(a.examDate)),
      pastExams,
    }
  }).sort((a, b) => a.name.localeCompare(b.name))

  const groups = new Map<string, string>()
  const instructors = new Map<number, string>()
  for (const student of students) {
    for (const group of student.groups) groups.set(group.id, group.name)
    for (const id of student.instructorIds) {
      const name = source.instructorNames.get(id)
      if (name) instructors.set(id, name)
    }
  }

  return {
    programTotal: TRUCK_PRACTICAL_PROGRAM_TOTAL,
    programHours: TRUCK_PRACTICAL_PROGRAM_HOURS,
    stuckDays: TRUCK_STUCK_DAYS,
    generatedAt: source.now.toISOString(),
    liveCalendar: source.liveCalendar,
    groups: [...groups.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    instructors: [...instructors.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    closures: [...(source.closures || [])].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate)),
    students,
  }
}
