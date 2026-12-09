import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PracticalBookingInput } from './practical-classes'
import {
  TRUCK_PRACTICAL_PROGRAM_HOURS,
  TRUCK_PRACTICAL_PROGRAM_TOTAL,
  assembleTruckPracticalRoster,
  buildTruckPracticalProgress,
  practicalBarParts,
  type PracticalProgressSignature,
  type RosterSource,
} from './truck-practical-progress'

const NOW = new Date('2026-12-04T15:00:00Z')

function booking(id: string, start: string, hours: number, subcalendarId: number | null = 501): PracticalBookingInput {
  const end = new Date(new Date(start).getTime() + hours * 3_600_000).toISOString()
  return {
    id,
    title: 'Truck Class 1 (Auto) - Riley Okonkwo',
    start,
    end,
    notes: 'TruckClass: yes\nStudent: Riley Okonkwo\nPhone: 15145550102',
    subcalendarId,
  }
}

function signed(eventId: string, signedAt = '2026-11-01T15:00:00.000Z'): PracticalProgressSignature {
  return { id: `sig-${eventId}`, eventId, unitIndex: null, signedAt }
}

test('the practical program is 25 classes and 50 hours', () => {
  assert.equal(TRUCK_PRACTICAL_PROGRAM_TOTAL, 25)
  assert.equal(TRUCK_PRACTICAL_PROGRAM_HOURS, 50)
})

test('no lessons is not started, and the bar is the full program', () => {
  const progress = buildTruckPracticalProgress({ bookings: [], signatures: [], now: NOW })
  assert.equal(progress.status, 'not_started')
  assert.equal(progress.done, 0)
  assert.equal(progress.booked, 0)
  assert.equal(progress.stuck, false)
  assert.deepEqual(practicalBarParts(progress.done, progress.booked), { shownDone: 0, shownBooked: 0, shownRemaining: 25 })
})

test('a 4 hour signed booking is two done classes, and future lessons are booked', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [
      booking('past', '2026-11-20T15:00:00.000Z', 4),
      booking('next', '2026-12-09T15:00:00.000Z', 2),
      booking('later', '2026-12-16T15:00:00.000Z', 2),
      booking('cancelled', '2026-12-18T15:00:00.000Z', 2),
    ].map(item => item.id === 'cancelled' ? { ...item, notes: `${item.notes}\nCancelled: yes` } : item),
    signatures: [signed('past')],
  })
  assert.equal(progress.done, 2)
  assert.equal(progress.booked, 2)
  assert.equal(progress.status, 'in_progress')
  assert.equal(progress.stuck, false)
  assert.equal(progress.nextLessonAt, '2026-12-09T15:00:00.000Z')
  assert.equal(progress.nextLessonSubcalendarId, 501)
  assert.deepEqual(practicalBarParts(8, 3), { shownDone: 8, shownBooked: 3, shownRemaining: 14 })
})

test('a past lesson with no signature is not done and not booked', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [booking('missed', '2026-11-20T15:00:00.000Z', 2)],
    signatures: [],
  })
  assert.equal(progress.done, 0)
  assert.equal(progress.booked, 0)
  assert.equal(progress.unsignedPast, 1)
  assert.equal(progress.status, 'not_started')
})

test('started, nothing booked, and no signed class in 14 days is stuck', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [booking('old', '2026-11-01T15:00:00.000Z', 2)],
    signatures: [signed('old')],
  })
  assert.equal(progress.status, 'in_progress')
  assert.equal(progress.stuck, true)
})

test('a signed class inside the last 14 days clears the stuck flag', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [booking('recent', '2026-12-01T15:00:00.000Z', 2)],
    signatures: [signed('recent')],
  })
  assert.equal(progress.stuck, false)
})

test('an upcoming lesson clears the stuck flag', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [
      booking('old', '2026-11-01T15:00:00.000Z', 2),
      booking('soon', '2026-12-10T15:00:00.000Z', 2),
    ],
    signatures: [signed('old')],
  })
  assert.equal(progress.stuck, false)
  assert.equal(progress.booked, 1)
})

test('25 signed classes stay ready for the road test until both exam parts are recorded as passed', () => {
  const bookings = Array.from({ length: 25 }, (_, index) => booking(`c${index}`, `2026-06-${String((index % 27) + 1).padStart(2, '0')}T15:00:00.000Z`, 2))
  const signatures = bookings.map(item => signed(item.id))
  const ready = buildTruckPracticalProgress({
    now: NOW,
    bookings,
    signatures,
    roadExams: [{
      id: 'exam',
      title: 'Truck Exam (Auto) - Riley Okonkwo',
      start: '2026-12-18T15:00:00.000Z',
      end: '2026-12-18T16:00:00.000Z',
      notes: 'TruckClass: yes\nExam: Laval',
    }],
  })
  assert.equal(ready.done, 25)
  assert.equal(ready.status, 'ready_for_road_test')
  assert.equal(ready.roadTestUpcoming, true)
  assert.equal(ready.stuck, false)
  assert.equal(ready.booked, 0)

  const waiting = buildTruckPracticalProgress({
    now: NOW,
    bookings,
    signatures,
    roadExams: [{
      id: 'exam',
      title: 'Truck Exam (Auto) - Riley Okonkwo',
      start: '2026-11-20T15:00:00.000Z',
      end: '2026-11-20T16:00:00.000Z',
      notes: 'Exam: Laval',
    }],
  })
  assert.equal(waiting.status, 'ready_for_road_test')

  const passed = buildTruckPracticalProgress({
    now: NOW,
    bookings,
    signatures,
    examResults: [{
      eventId: 'exam',
      examDate: '2026-11-20',
      inspectionPassed: true,
      practicalPassed: true,
      recordedAt: '2026-11-20T18:00:00.000Z',
    }],
  })
  assert.equal(passed.status, 'done')
  assert.equal(passed.examBadge, 'Passed')
})

test('a booked lesson with nothing signed yet is in progress', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [booking('soon', '2026-12-10T15:00:00.000Z', 2)],
    signatures: [],
  })
  assert.equal(progress.done, 0)
  assert.equal(progress.booked, 1)
  assert.equal(progress.status, 'in_progress')
})

test('one passed exam part means a retake for the other part', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [booking('old', '2026-11-01T15:00:00.000Z', 2)],
    signatures: [signed('old')],
    examResults: [{
      eventId: 'exam-old',
      examDate: '2026-11-15',
      inspectionPassed: true,
      practicalPassed: false,
      recordedAt: '2026-11-15T18:00:00.000Z',
    }],
  })
  assert.equal(progress.status, 'retake_needed')
  assert.equal(progress.examBadge, 'Retake: Practical')
  assert.equal(progress.retakeBooked, false)
  assert.equal(progress.stuck, false)
  assert.equal(progress.nextBookingKind, null)
})

test('a future exam after a failed attempt is a booked retake even with no part set', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [booking('old', '2026-10-01T15:00:00.000Z', 2)],
    signatures: [signed('old', '2026-10-01T15:00:00.000Z')],
    roadExams: [{
      id: 'exam-old',
      title: 'Truck Exam (Auto) - Riley Okonkwo',
      start: '2026-11-20T15:00:00.000Z',
      end: '2026-11-20T16:00:00.000Z',
      notes: 'TruckClass: yes\nExam: Laval',
    }, {
      id: 'exam-next',
      title: 'Truck Exam (Auto) - Riley Okonkwo',
      start: '2026-12-14T13:00:00.000Z',
      end: '2026-12-14T14:00:00.000Z',
      notes: 'Exam: Laval',
    }],
    examResults: [{
      eventId: 'exam-old',
      examDate: '2026-11-20',
      inspectionPassed: true,
      practicalPassed: false,
      recordedAt: '2026-11-20T18:00:00.000Z',
    }],
  })
  assert.equal(progress.status, 'retake_booked')
  assert.equal(progress.retakeBooked, true)
  assert.equal(progress.stuck, false)
  assert.equal(progress.retakeBookedLabel, 'Retake booked: Practical · Mon Dec 14')
  assert.equal(progress.nextBookingKind, 'retake_exam')
  assert.equal(progress.nextBookingAt, '2026-12-14T13:00:00.000Z')
  assert.equal(progress.booked, 0)
})

test('an exam on or before the failed attempt is not the retake', () => {
  const before = buildTruckPracticalProgress({
    now: NOW,
    bookings: [],
    signatures: [],
    roadExams: [{
      id: 'sooner',
      title: 'Truck Exam - Riley',
      start: '2026-12-10T15:00:00.000Z',
      end: '2026-12-10T16:00:00.000Z',
    }],
    examResults: [{
      eventId: 'later-attempt',
      examDate: '2026-12-20',
      inspectionPassed: false,
      practicalPassed: false,
      recordedAt: '2026-12-01T18:00:00.000Z',
    }],
  })
  assert.equal(before.status, 'retake_needed')
  assert.equal(before.retakeBooked, false)

  const sameSitting = buildTruckPracticalProgress({
    now: NOW,
    bookings: [],
    signatures: [],
    roadExams: [{
      id: 'exam-old',
      title: 'Truck Exam - Riley',
      start: '2026-12-20T15:00:00.000Z',
      end: '2026-12-20T16:00:00.000Z',
    }],
    examResults: [{
      eventId: 'exam-old',
      examDate: '2026-11-20',
      inspectionPassed: false,
      practicalPassed: true,
      recordedAt: '2026-11-20T18:00:00.000Z',
    }],
  })
  assert.equal(sameSitting.status, 'retake_needed')
  assert.equal(sameSitting.retakeBookedLabel, null)
})

test('a past road exam does not mark an unfinished student done', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [booking('one', '2026-11-01T15:00:00.000Z', 2)],
    signatures: [signed('one')],
    roadExams: [{
      id: 'exam',
      title: 'Truck Exam (Auto) - Riley Okonkwo',
      start: '2026-11-20T15:00:00.000Z',
      end: '2026-11-20T16:00:00.000Z',
    }],
  })
  assert.equal(progress.status, 'in_progress')
  assert.equal(progress.roadTestAt, '2026-11-20T15:00:00.000Z')
})

test('a class 5 session and a theory class are not practical lessons', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [
      { id: 'car', title: 'Session 4 (In-Car) - Riley', start: '2026-11-02T15:00:00.000Z', end: '2026-11-02T16:00:00.000Z', notes: 'Phone: 15145550102' },
      { id: 'theory', title: 'Class 1 Theory 3 - March', start: '2026-11-03T15:00:00.000Z', end: '2026-11-03T19:00:00.000Z', notes: 'Phone: 15145550102' },
    ],
    signatures: [signed('car'), signed('theory', '2026-11-03T15:00:00.000Z')],
  })
  assert.equal(progress.done, 0)
  assert.equal(progress.booked, 0)
})

test('a practical signature whose calendar event is missing still counts as one class', () => {
  const progress = buildTruckPracticalProgress({
    now: NOW,
    bookings: [],
    signatures: [{
      id: 'orphan',
      eventId: 'missing',
      unitIndex: null,
      signedAt: '2026-11-20T15:00:00.000Z',
      sessionLabel: 'Practical class 4',
    }],
  })
  assert.equal(progress.done, 1)
  assert.equal(progress.status, 'in_progress')
})

function source(overrides: Partial<RosterSource> = {}): RosterSource {
  return {
    now: NOW,
    liveCalendar: 'unconfigured',
    dismissedKeys: new Set(),
    truckPhones: new Set(['5145550101', '5145550102']),
    registrations: [],
    members: [],
    invites: [],
    events: [],
    signatures: [],
    transferIds: new Set(),
    instructorNames: new Map([[501, 'Samira El-Sayed'], [502, 'Malik Haddad']]),
    ...overrides,
  }
}

test('the roster keeps truck students and drops car, dismissed, and unconfirmed people', () => {
  const roster = assembleTruckPracticalRoster(source({
    dismissedKeys: new Set(['phone:5145550198']),
    truckPhones: new Set(['5145550101', '5145550102', '5145550198']),
    registrations: [
      { id: 'reg-casey', status: 'confirmed', vehicleType: 'truck', fullName: 'Casey Nguyen', phoneNumber: '5145550101', externalId: 91001, createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'reg-riley', status: 'confirmed', vehicleType: 'truck', fullName: 'Riley Okonkwo', phoneNumber: '(514) 555-0102', externalId: 91002, createdAt: '2026-02-01T00:00:00.000Z' },
      { id: 'reg-pending', status: 'submitted', vehicleType: 'truck', fullName: 'Pending Demo', phoneNumber: '5145550197', externalId: null, createdAt: '2026-03-01T00:00:00.000Z' },
      { id: 'reg-car', status: 'confirmed', vehicleType: 'car', fullName: 'Pat Carrow', phoneNumber: '5145550199', externalId: 91999, createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'reg-hidden', status: 'confirmed', vehicleType: 'truck', fullName: 'Hidden Demo', phoneNumber: '5145550198', externalId: 91098, createdAt: '2026-01-01T00:00:00.000Z' },
    ],
    members: [
      { contactId: 'c-riley', phone: '15145550102', name: 'Riley', groupId: 'march', groupName: 'Class 1 — March', groupVehicleType: 'truck' },
      { contactId: 'c-car', phone: '15145550199', name: 'Pat Carrow', groupId: 'car', groupName: 'Phase 1', groupVehicleType: 'car' },
      { contactId: 'c-hidden', phone: '15145550198', name: 'Hidden Demo', groupId: 'march', groupName: 'Class 1 — March', groupVehicleType: 'truck' },
    ],
    transferIds: new Set([91001]),
    events: [
      {
        id: 'r1',
        title: 'Truck Class 1 (Auto) - Riley Okonkwo',
        start: '2026-11-01T15:00:00.000Z',
        end: '2026-11-01T19:00:00.000Z',
        notes: 'TruckClass: yes\nStudent: Riley Okonkwo\nPhone: 15145550102',
        subcalendarId: 501,
      },
      {
        id: 'r2',
        title: 'Truck Class 2 (Auto) - Riley Okonkwo',
        start: '2026-12-10T15:00:00.000Z',
        end: '2026-12-10T17:00:00.000Z',
        notes: 'TruckClass: yes\nStudent: Riley Okonkwo\nPhone: 15145550102',
        subcalendarId: 501,
      },
      {
        id: 'car-class',
        title: 'Session 3 (In-Car) - Pat Carrow',
        start: '2026-11-02T15:00:00.000Z',
        end: '2026-11-02T16:00:00.000Z',
        notes: 'Phone: 15145550199',
        subcalendarId: 9,
      },
    ],
    signatures: [{ ...signed('r1'), studentPhone: '15145550102', unitIndex: null }],
  }))

  assert.deepEqual(roster.students.map(student => student.name), ['Casey Nguyen', 'Riley Okonkwo'])
  const casey = roster.students[0]
  assert.equal(casey.transfer, true)
  assert.equal(casey.profileHref, '/students/91001')
  assert.equal(casey.status, 'not_started')
  assert.deepEqual(casey.groups, [])

  const riley = roster.students[1]
  assert.equal(riley.done, 2)
  assert.equal(riley.booked, 1)
  assert.equal(riley.status, 'in_progress')
  assert.equal(riley.stuck, false)
  assert.equal(riley.instructorName, 'Samira El-Sayed')
  assert.equal(riley.profileHref, '/students/91002')
  assert.deepEqual(riley.groups, [{ id: 'march', name: 'Class 1 — March' }])
  assert.deepEqual(roster.instructors, [{ id: 501, name: 'Samira El-Sayed' }])
  assert.equal(roster.programTotal, 25)
})

test('a confirmed truck student with no group is listed, and a truck invite is listed', () => {
  const roster = assembleTruckPracticalRoster(source({
    truckPhones: new Set(['5145550103']),
    registrations: [
      { id: 'reg-solo', status: 'confirmed', vehicleType: 'truck', fullName: 'Solo Student', phoneNumber: '5145550104', externalId: 91004, createdAt: '2026-04-01T00:00:00.000Z' },
    ],
    invites: [
      { phone: '15145550103', name: 'Invited Student', status: 'pending', groupId: 'june', groupName: 'Class 1 — June', groupVehicleType: 'truck', groupModuleNumber: null },
    ],
  }))
  assert.deepEqual(roster.students.map(student => student.name), ['Invited Student', 'Solo Student'])
  assert.equal(roster.students[1].profileHref, '/students/91004')
  assert.equal(roster.students[1].groups.length, 0)
})
