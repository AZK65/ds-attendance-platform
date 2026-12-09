/**
 * Fictional Class 1 students for the truck progress page.
 *
 * Refuses to touch a database whose URL does not contain "truck-progress-demo",
 * so it cannot be pointed at the school database by accident.
 *
 *   DATABASE_URL=file:/tmp/truck-progress-demo.db npx tsx scripts/seed-truck-progress-demo.ts
 */
import { PrismaClient } from '@prisma/client'

const url = process.env.DATABASE_URL || ''
if (!url.includes('truck-progress-demo')) {
  console.error('Refusing to seed. DATABASE_URL must contain "truck-progress-demo".')
  process.exit(1)
}

const prisma = new PrismaClient()
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function iso(daysFromNow: number, hourUtc = 15): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + daysFromNow)
  date.setUTCHours(hourUtc, 0, 0, 0)
  return date.toISOString()
}

function endIso(start: string, hours: number): string {
  return new Date(new Date(start).getTime() + hours * 3_600_000).toISOString()
}

interface DemoStudent {
  key: string
  name: string
  phone: string
  externalId: number
  groupId: string | null
  subcalendarId: number | null
  past: Array<{ daysAgo: number; hours: number }>
  future: Array<{ daysAhead: number; hours: number }>
  roadTestDays: number | null
  transferSchool?: string
  pastExam?: { daysAgo: number; inspection: boolean; practical: boolean; recordAttempt?: boolean }
  /** Future exam with no ExamPart line, the shape of bookings made before exam parts existed. */
  retakeExamDays?: number
  /** Record both parts passed against an already-past road-test snapshot. */
  passedRoadTest?: boolean
}

const MARCH = 'demo-truck-march'
const JUNE = 'demo-truck-june'
const SAMIRA = 501
const MALIK = 502

const students: DemoStudent[] = [
  {
    key: 'casey',
    name: 'Casey Nguyen',
    phone: '5145550101',
    externalId: 91001,
    groupId: JUNE,
    subcalendarId: null,
    past: [],
    future: [],
    roadTestDays: null,
    transferSchool: 'Laurentian Driving Academy',
  },
  {
    key: 'taylor',
    name: 'Taylor Brooks',
    phone: '5145550102',
    externalId: 91002,
    groupId: MARCH,
    subcalendarId: SAMIRA,
    past: [],
    future: [{ daysAhead: 4, hours: 2 }, { daysAhead: 11, hours: 2 }],
    roadTestDays: null,
  },
  {
    key: 'morgan',
    name: 'Morgan Chen',
    phone: '5145550103',
    externalId: 91003,
    groupId: JUNE,
    subcalendarId: MALIK,
    past: [{ daysAgo: 3, hours: 4 }],
    future: [{ daysAhead: 20, hours: 2 }],
    roadTestDays: 14,
  },
  {
    key: 'drew',
    name: 'Drew Alvarez',
    phone: '5145550104',
    externalId: 91004,
    groupId: JUNE,
    subcalendarId: MALIK,
    past: [
      ...Array.from({ length: 12 }, (_, index) => ({ daysAgo: 90 - index * 5, hours: 4 })),
      { daysAgo: 20, hours: 2 },
    ],
    future: [],
    roadTestDays: null,
    pastExam: { daysAgo: 10, inspection: true, practical: false },
    retakeExamDays: 5,
  },
  {
    key: 'jordan',
    name: 'Jordan Blake',
    phone: '5145550105',
    externalId: 91005,
    groupId: MARCH,
    subcalendarId: SAMIRA,
    past: [{ daysAgo: 40, hours: 4 }, { daysAgo: 30, hours: 4 }, { daysAgo: 21, hours: 4 }],
    future: [],
    roadTestDays: null,
    pastExam: { daysAgo: 6, inspection: true, practical: false },
  },
  {
    key: 'riley',
    name: 'Riley Okonkwo',
    phone: '5145550106',
    externalId: 91006,
    groupId: MARCH,
    subcalendarId: SAMIRA,
    past: [{ daysAgo: 36, hours: 4 }, { daysAgo: 28, hours: 4 }, { daysAgo: 18, hours: 4 }, { daysAgo: 10, hours: 4 }],
    future: [{ daysAhead: 5, hours: 2 }, { daysAhead: 8, hours: 2 }, { daysAhead: 12, hours: 2 }],
    roadTestDays: null,
    pastExam: { daysAgo: 1, inspection: false, practical: false, recordAttempt: false },
  },
  {
    key: 'avery',
    name: 'Avery Singh',
    phone: '5145550107',
    externalId: 91007,
    groupId: MARCH,
    subcalendarId: MALIK,
    past: [
      ...Array.from({ length: 12 }, (_, index) => ({ daysAgo: 90 - index * 5, hours: 4 })),
      { daysAgo: 18, hours: 2 },
    ],
    future: [],
    roadTestDays: 10,
  },
  {
    key: 'quinn',
    name: 'Quinn Patel',
    phone: '5145550108',
    externalId: 91008,
    groupId: JUNE,
    subcalendarId: MALIK,
    past: [
      ...Array.from({ length: 12 }, (_, index) => ({ daysAgo: 120 - index * 5, hours: 4 })),
      { daysAgo: 40, hours: 2 },
    ],
    future: [],
    roadTestDays: -12,
    passedRoadTest: true,
  },
]

async function main() {
  const demoPhones = [...students.map(student => student.phone), '5145550197', '5145550198', '5145550199']
  const eventIds = students.flatMap(student => {
    const count = student.past.length + student.future.length + (student.roadTestDays == null ? 0 : 1) + (student.pastExam ? 1 : 0) + (student.retakeExamDays == null ? 0 : 1)
    return Array.from({ length: count }, (_, index) => `demo-${student.key}-${index}`)
  })

  await prisma.classSignature.deleteMany({ where: { eventId: { in: eventIds } } })
  await prisma.teamupEventSnapshot.deleteMany({ where: { eventId: { in: eventIds } } })
  await prisma.studentTheoryCredit.deleteMany({ where: { externalStudentId: { in: students.map(student => student.externalId) } } })
  await prisma.truckExamAttempt.deleteMany({ where: { externalStudentId: { in: students.map(student => student.externalId) } } })
  await prisma.studentPracticalPace.deleteMany({ where: { externalStudentId: { in: students.map(student => student.externalId) } } })
  await prisma.schoolClosure.deleteMany({ where: { label: 'Holiday week' } })
  await prisma.groupMember.deleteMany({ where: { groupId: { in: [MARCH, JUNE, 'demo-car-phase'] } } })
  await prisma.groupInvite.deleteMany({ where: { groupId: { in: [MARCH, JUNE] } } })
  await prisma.contact.deleteMany({ where: { id: { in: demoPhones.map(phone => `1${phone}@c.us`) } } })
  await prisma.studentRegistration.deleteMany({ where: { phoneNumber: { in: demoPhones } } })
  await prisma.dismissedStudent.deleteMany({ where: { studentKey: { in: ['phone:5145550198', 'reg:demo-reg-hidden'] } } })
  await prisma.instructor.deleteMany({ where: { teamupSubcalendarId: { in: [SAMIRA, MALIK] } } })
  await prisma.group.deleteMany({ where: { id: { in: [MARCH, JUNE, 'demo-car-phase'] } } })

  await prisma.group.createMany({
    data: [
      { id: MARCH, name: 'Class 1 — March', vehicleType: 'truck' },
      { id: JUNE, name: 'Class 1 — June', vehicleType: 'truck' },
      { id: 'demo-car-phase', name: 'Phase 1 — Demo', vehicleType: 'car', moduleNumber: 1 },
    ],
  })
  await prisma.instructor.createMany({
    data: [
      { legalName: 'Samira El-Sayed', displayName: 'Samira El-Sayed', bookletName: 'Samira El-Sayed', teamupSubcalendarId: SAMIRA },
      { legalName: 'Malik Haddad', displayName: 'Malik Haddad', bookletName: 'Malik Haddad', teamupSubcalendarId: MALIK },
    ],
  })

  const expiresAt = new Date(iso(400))
  for (const student of students) {
    await prisma.studentRegistration.create({
      data: {
        id: `demo-reg-${student.key}`,
        status: 'confirmed',
        vehicleType: 'truck',
        fullName: student.name,
        phoneNumber: student.phone,
        externalId: student.externalId,
        expiresAt,
        confirmedAt: new Date(iso(-30)),
      },
    })
    if (!student.groupId) continue
    const contactId = `1${student.phone}@c.us`
    await prisma.contact.create({
      data: { id: contactId, phone: `1${student.phone}`, name: student.name },
    })
    await prisma.groupMember.create({
      data: { groupId: student.groupId, contactId, phone: `1${student.phone}` },
    })
    if (student.transferSchool) {
      await prisma.studentTheoryCredit.create({
        data: {
          id: `demo-credit-${student.key}`,
          externalStudentId: student.externalId,
          previousSchoolName: student.transferSchool,
        },
      })
    }

    let index = 0
    const writeLesson = async (start: string, hours: number, signed: boolean) => {
      const eventId = `demo-${student.key}-${index}`
      index += 1
      const classLabel = hours === 4 ? '1-2' : '1'
      await prisma.teamupEventSnapshot.create({
        data: {
          eventId,
          title: `Truck Class ${classLabel} (Auto) - ${student.name}`,
          startDt: start,
          endDt: endIso(start, hours),
          subcalendarId: student.subcalendarId,
          notes: [
            'TruckClass: yes',
            `Student: ${student.name}`,
            `Phone: 1${student.phone}`,
            'Transmission: Automatic',
          ].join('\n'),
        },
      })
      if (signed) {
        await prisma.classSignature.create({
          data: {
            eventId,
            studentPhone: `1${student.phone}`,
            studentName: student.name,
            sessionLabel: 'Practical class',
            signatureDataUrl: TINY_PNG,
            signedAt: new Date(start),
          },
        })
      }
    }
    for (const lesson of student.past) await writeLesson(iso(-lesson.daysAgo), lesson.hours, true)
    for (const lesson of student.future) await writeLesson(iso(lesson.daysAhead), lesson.hours, false)
    if (student.roadTestDays != null) {
      const start = iso(student.roadTestDays, 14)
      const eventId = `demo-${student.key}-${index}`
      index += 1
      await prisma.teamupEventSnapshot.create({
        data: {
          eventId,
          title: `Truck Exam (Auto) - ${student.name}`,
          startDt: start,
          endDt: endIso(start, 1),
          subcalendarId: student.subcalendarId,
          notes: [
            'TruckClass: yes',
            `Student: ${student.name}`,
            `Phone: 1${student.phone}`,
            'Exam: Laval',
            'ExamPart: both',
          ].join('\n'),
        },
      })
      if (student.passedRoadTest && student.roadTestDays != null && student.roadTestDays < 0) {
        await prisma.truckExamAttempt.create({
          data: {
            eventId,
            studentPhone: student.phone,
            studentName: student.name,
            examDate: start.slice(0, 10),
            inspectionPassed: true,
            practicalPassed: true,
            externalStudentId: student.externalId,
          },
        })
      }
    }
    if (student.pastExam) {
      const start = iso(-student.pastExam.daysAgo, 14)
      const eventId = `demo-${student.key}-${index}`
      index += 1
      await prisma.teamupEventSnapshot.create({
        data: {
          eventId,
          title: `Truck Exam (Auto) - ${student.name}`,
          startDt: start,
          endDt: endIso(start, 1),
          subcalendarId: student.subcalendarId,
          notes: [
            'TruckClass: yes',
            `Student: ${student.name}`,
            `Phone: 1${student.phone}`,
            'Exam: Laval',
            'ExamPart: both',
          ].join('\n'),
        },
      })
      if (student.pastExam.recordAttempt !== false) {
        await prisma.truckExamAttempt.create({
          data: {
            eventId,
            studentPhone: student.phone,
            studentName: student.name,
            examDate: start.slice(0, 10),
            inspectionPassed: student.pastExam.inspection,
            practicalPassed: student.pastExam.practical,
            externalStudentId: student.externalId,
          },
        })
      }
    }
    if (student.retakeExamDays != null) {
      const start = iso(student.retakeExamDays, 13)
      const eventId = `demo-${student.key}-${index}`
      index += 1
      await prisma.teamupEventSnapshot.create({
        data: {
          eventId,
          title: `Truck Exam (Auto) - ${student.name}`,
          startDt: start,
          endDt: endIso(start, 1),
          subcalendarId: student.subcalendarId,
          notes: [
            'TruckClass: yes',
            `Student: ${student.name}`,
            `Phone: 1${student.phone}`,
            'Exam: Laval',
          ].join('\n'),
        },
      })
    }
  }

  await prisma.studentRegistration.create({
    data: {
      id: 'demo-reg-pending',
      status: 'submitted',
      vehicleType: 'truck',
      fullName: 'Pending Demo',
      phoneNumber: '5145550197',
      expiresAt,
    },
  })
  await prisma.studentRegistration.create({
    data: {
      id: 'demo-reg-hidden',
      status: 'confirmed',
      vehicleType: 'truck',
      fullName: 'Hidden Demo',
      phoneNumber: '5145550198',
      externalId: 91098,
      expiresAt,
      confirmedAt: new Date(iso(-10)),
    },
  })
  await prisma.dismissedStudent.create({
    data: { studentKey: 'reg:demo-reg-hidden', name: 'Hidden Demo', phone: '5145550198' },
  })
  await prisma.contact.create({
    data: { id: '15145550199@c.us', phone: '15145550199', name: 'Pat Carrow' },
  })
  await prisma.groupMember.create({
    data: { groupId: 'demo-car-phase', contactId: '15145550199@c.us', phone: '15145550199' },
  })
  await prisma.studentRegistration.create({
    data: {
      id: 'demo-reg-car',
      status: 'confirmed',
      vehicleType: 'car',
      fullName: 'Pat Carrow',
      phoneNumber: '5145550199',
      externalId: 91999,
      expiresAt,
      confirmedAt: new Date(iso(-20)),
    },
  })

  await prisma.studentPracticalPace.create({
    data: { externalStudentId: 91007, hoursPerWeek: 8, updatedBy: 'demo' },
  })
  const holidayStart = iso(30).slice(0, 10)
  const holidayEnd = iso(36).slice(0, 10)
  await prisma.schoolClosure.create({
    data: { startDate: holidayStart, endDate: holidayEnd, label: 'Holiday week' },
  })

  console.log(`Seeded ${students.length} fictional Class 1 students into ${url}`)
}

main()
  .catch(error => {
    console.error(error)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
