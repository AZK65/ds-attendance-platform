import { prisma } from '@/lib/db'
import { phoneLast10 } from '@/lib/student-match'
import { loadTruckPracticalRoster } from '@/lib/truck-practical-roster'
import type { TruckProgressStudent } from '@/lib/truck-practical-progress'
import {
  eventDay,
  loadDashboardEvents,
  moduleNumberFromTitle,
  phonesInText,
  sessionNumberFromTitle,
  type DashboardEvent,
} from '@/lib/dashboard/calendar'
import type { DashboardPerson } from '@/lib/dashboard/people'
import { torontoToday } from '@/lib/dashboard/dates'

export interface CarProgress {
  modules: Set<number>
  sessions: Set<number>
  phase1: boolean
  full: boolean
  lastActivity: string | null
  nextBooked: string | null
}

function touch(progress: CarProgress, day: string, today: string, future: boolean) {
  if (!day) return
  if (future || day > today) {
    if (!progress.nextBooked || day < progress.nextBooked) progress.nextBooked = day
    return
  }
  if (!progress.lastActivity || day > progress.lastActivity) progress.lastActivity = day
}

export async function loadTruckProgress(): Promise<TruckProgressStudent[]> {
  try {
    const payload = await loadTruckPracticalRoster()
    return payload.students
  } catch (error) {
    console.error('[dashboard] truck progress unavailable', error instanceof Error ? error.message : error)
    return []
  }
}

export async function buildCarProgress(people: DashboardPerson[], events: DashboardEvent[], today = torontoToday()): Promise<Map<string, CarProgress>> {
  const [zoom, students, certificates] = await Promise.all([
    prisma.zoomAttendance.findMany({ select: { meetingDate: true, moduleNumber: true, matchedRecords: true, groupId: true } }),
    prisma.student.findMany({
      select: {
        phone: true,
        phoneAlt: true,
        module1Date: true, module2Date: true, module3Date: true, module4Date: true,
        module5Date: true, module6Date: true, module7Date: true, module8Date: true,
        module9Date: true, module10Date: true, module11Date: true, module12Date: true,
        sortie1Date: true, sortie2Date: true, sortie3Date: true, sortie4Date: true, sortie5Date: true,
        sortie6Date: true, sortie7Date: true, sortie8Date: true, sortie9Date: true, sortie10Date: true,
        sortie11Date: true, sortie12Date: true, sortie13Date: true, sortie14Date: true, sortie15Date: true,
        certificates: { select: { certificateType: true } },
      },
    }),
    prisma.certificate.findMany({ select: { certificateType: true, student: { select: { phone: true, phoneAlt: true } } } }),
  ])

  const map = new Map<string, CarProgress>()
  const ensure = (phone: string) => {
    const key = phoneLast10(phone)
    if (key.length < 10) return null
    let row = map.get(key)
    if (!row) {
      row = { modules: new Set(), sessions: new Set(), phase1: false, full: false, lastActivity: null, nextBooked: null }
      map.set(key, row)
    }
    return row
  }

  for (const person of people) ensure(person.phone)

  for (const record of zoom) {
    if (!record.moduleNumber) continue
    let matched: Array<{ whatsappPhone?: string }> = []
    try { matched = JSON.parse(record.matchedRecords) } catch { matched = [] }
    const day = record.meetingDate.toISOString().slice(0, 10)
    for (const item of matched) {
      const row = item.whatsappPhone ? ensure(item.whatsappPhone) : null
      if (!row) continue
      row.modules.add(record.moduleNumber)
      touch(row, day, today, false)
    }
  }

  const groups = await prisma.group.findMany({ select: { id: true, name: true, vehicleType: true } })
  const carGroups = groups.filter(group => group.vehicleType !== 'truck')

  for (const event of events) {
    const day = eventDay(event.start)
    const moduleNumber = moduleNumberFromTitle(event.title)
    const sessionNumber = sessionNumberFromTitle(event.title, event.notes)
    const phones = phonesInText(`${event.title}\n${event.notes}`)
    const future = day > today

    if (moduleNumber) {
      const group = carGroups.find(item => item.name && event.title.toLowerCase().includes(item.name.toLowerCase()))
      const targets = new Set(phones)
      if (group) {
        for (const person of people) {
          if (person.groupNames.includes(group.name) && person.phone) targets.add(person.phone)
        }
      }
      for (const phone of targets) {
        const row = ensure(phone)
        if (!row) continue
        if (!future) row.modules.add(moduleNumber)
        touch(row, day, today, future)
      }
    }

    if (sessionNumber) {
      for (const phone of phones) {
        const row = ensure(phone)
        if (!row) continue
        if (!future) row.sessions.add(sessionNumber)
        touch(row, day, today, future)
      }
    }
  }

  for (const student of students) {
    const row = ensure(student.phone || student.phoneAlt || '')
    if (!row) continue
    for (let i = 1; i <= 12; i++) {
      const value = student[`module${i}Date` as keyof typeof student]
      if (typeof value === 'string' && value.trim()) {
        row.modules.add(i)
        touch(row, value.slice(0, 10), today, false)
      }
    }
    for (let i = 1; i <= 15; i++) {
      const value = student[`sortie${i}Date` as keyof typeof student]
      if (typeof value === 'string' && value.trim()) {
        row.sessions.add(i)
        touch(row, value.slice(0, 10), today, false)
      }
    }
    for (const certificate of student.certificates) {
      if (certificate.certificateType === 'phase1') row.phase1 = true
      if (certificate.certificateType === 'full') row.full = true
    }
  }

  for (const certificate of certificates) {
    const row = ensure(certificate.student.phone || certificate.student.phoneAlt || '')
    if (!row) continue
    if (certificate.certificateType === 'phase1') row.phase1 = true
    if (certificate.certificateType === 'full') row.full = true
  }

  return map
}

export function carStage(progress: CarProgress | undefined): 'registered' | 'theory' | 'phase1' | 'incar' | 'full' {
  if (!progress) return 'registered'
  if (progress.full) return 'full'
  if (progress.sessions.size > 0) return 'incar'
  if (progress.phase1) return 'phase1'
  if (progress.modules.size > 0) return 'theory'
  return 'registered'
}

export function truckStage(student: TruckProgressStudent | undefined, theoryDone: number, finished: boolean): 'registered' | 'theory' | 'practical' | 'road' | 'finished' {
  if (finished) return 'finished'
  if (student && (student.done >= 25 || student.status === 'ready_for_road_test' || student.status === 'retake_needed' || student.status === 'retake_booked' || student.status === 'done')) {
    return student.status === 'done' ? 'finished' : 'road'
  }
  if (student && student.done > 0) return 'practical'
  if (theoryDone > 0) return 'theory'
  return 'registered'
}

export async function loadFinishedTruckIds(): Promise<Set<number>> {
  const rows = await prisma.saaqAttestation.findMany({
    where: { kind: 'practical', currentFileId: { not: null } },
    select: { externalStudentId: true },
  })
  return new Set(rows.map(row => row.externalStudentId))
}

export { loadDashboardEvents }
