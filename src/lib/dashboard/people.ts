import { prisma } from '@/lib/db'
import { listRosterStudentsForDashboard, type DashboardRosterStudent } from '@/lib/external-db'
import { phoneLast10 } from '@/lib/student-match'
import { classifyPhone, invoiceLineText, type Program, type ProgramSignals } from '@/lib/dashboard/program'

export interface DashboardPerson {
  key: string
  name: string
  phone: string
  program: Program
  externalStudentId: number | null
  createdOn: string | null
  profileHref: string | null
  groupNames: string[]
}

export async function loadRoster(): Promise<{ students: DashboardRosterStudent[]; available: boolean }> {
  try {
    const students = await Promise.race([
      listRosterStudentsForDashboard(),
      new Promise<DashboardRosterStudent[]>((_, reject) => {
        setTimeout(() => reject(new Error('roster timeout')), 8000)
      }),
    ])
    return { students, available: true }
  } catch (error) {
    console.error('[dashboard] roster unavailable', error instanceof Error ? error.message : error)
    return { students: [], available: false }
  }
}

export async function loadProgramSignals(): Promise<ProgramSignals & {
  registrations: Array<{
    id: string
    status: string
    vehicleType: string
    fullName: string | null
    phoneNumber: string | null
    paymentStatus: string | null
    externalId: number | null
    createdAt: Date
    confirmedAt: Date | null
  }>
  members: Array<{ phone: string; name: string; groupId: string; groupName: string; vehicleType: string; contactId: string }>
}> {
  const [registrations, members] = await Promise.all([
    prisma.studentRegistration.findMany({
      select: {
        id: true,
        status: true,
        vehicleType: true,
        fullName: true,
        phoneNumber: true,
        paymentStatus: true,
        externalId: true,
        createdAt: true,
        confirmedAt: true,
      },
    }),
    prisma.groupMember.findMany({
      select: {
        phone: true,
        contactId: true,
        contact: { select: { name: true, pushName: true } },
        group: { select: { id: true, name: true, vehicleType: true } },
      },
    }),
  ])

  const truckPhones = new Set<string>()
  const carPhones = new Set<string>()
  for (const registration of registrations) {
    const key = phoneLast10(registration.phoneNumber)
    if (key.length < 10) continue
    if (registration.vehicleType === 'truck') truckPhones.add(key)
    else carPhones.add(key)
  }
  const mapped = members.map(member => ({
    phone: member.phone,
    name: member.contact.name || member.contact.pushName || '',
    groupId: member.group.id,
    groupName: member.group.name,
    vehicleType: member.group.vehicleType,
    contactId: member.contactId,
  }))
  for (const member of mapped) {
    const key = phoneLast10(member.phone)
    if (key.length < 10) continue
    if (member.vehicleType === 'truck') truckPhones.add(key)
    else if (!truckPhones.has(key)) carPhones.add(key)
  }

  return { truckPhones, carPhones, registrations, members: mapped }
}

export async function buildPeople(signals: Awaited<ReturnType<typeof loadProgramSignals>>): Promise<{
  people: DashboardPerson[]
  rosterAvailable: boolean
}> {
  const [roster, localStudents, invoices] = await Promise.all([
    loadRoster(),
    prisma.student.findMany({
      select: { id: true, name: true, phone: true, phoneAlt: true, createdAt: true },
    }),
    prisma.invoice.findMany({
      where: { deletedAt: null },
      select: { studentPhone: true, studentName: true, lineItems: true, externalStudentId: true, invoiceDate: true },
    }),
  ])

  const people = new Map<string, DashboardPerson>()

  const upsert = (input: {
    phone: string | null | undefined
    name: string
    externalStudentId?: number | null
    createdOn?: string | null
    groupName?: string
    extraText?: string
    profileHref?: string | null
  }) => {
    const phone = phoneLast10(input.phone)
    const key = phone.length >= 10 ? phone : input.externalStudentId != null ? `id:${input.externalStudentId}` : ''
    if (!key) return
    const existing = people.get(key)
    const program = classifyPhone(input.phone, signals, input.extraText || '')
    if (!existing) {
      people.set(key, {
        key,
        name: input.name || 'Student',
        phone,
        program,
        externalStudentId: input.externalStudentId ?? null,
        createdOn: input.createdOn ?? null,
        profileHref: input.profileHref ?? (input.externalStudentId != null ? `/students/${input.externalStudentId}` : null),
        groupNames: input.groupName ? [input.groupName] : [],
      })
      return
    }
    if (!existing.name || existing.name === 'Student') existing.name = input.name || existing.name
    if (existing.program === 'unknown' && program !== 'unknown') existing.program = program
    if (input.externalStudentId != null && existing.externalStudentId == null) {
      existing.externalStudentId = input.externalStudentId
      existing.profileHref = `/students/${input.externalStudentId}`
    }
    if (input.createdOn && (!existing.createdOn || input.createdOn < existing.createdOn)) existing.createdOn = input.createdOn
    if (input.groupName && !existing.groupNames.includes(input.groupName)) existing.groupNames.push(input.groupName)
    if (!existing.profileHref && input.profileHref) existing.profileHref = input.profileHref
  }

  for (const student of roster.students) {
    upsert({
      phone: student.phone_number,
      name: student.full_name,
      externalStudentId: student.student_id,
      createdOn: student.creation_date,
    })
  }
  for (const registration of signals.registrations) {
    if (registration.status !== 'confirmed' && registration.status !== 'submitted') continue
    const created = (registration.confirmedAt || registration.createdAt).toISOString().slice(0, 10)
    upsert({
      phone: registration.phoneNumber,
      name: registration.fullName || 'Student',
      externalStudentId: registration.externalId,
      createdOn: roster.available ? null : created,
      extraText: registration.vehicleType === 'truck' ? 'class 1' : 'class 5',
    })
  }
  for (const member of signals.members) {
    upsert({
      phone: member.phone,
      name: member.name,
      groupName: member.groupName,
      extraText: member.vehicleType === 'truck' ? 'class 1' : 'class 5',
      profileHref: `/groups/${encodeURIComponent(member.groupId)}/student/${encodeURIComponent(member.contactId)}`,
      createdOn: roster.available ? null : null,
    })
  }
  for (const student of localStudents) {
    upsert({
      phone: student.phone || student.phoneAlt,
      name: student.name,
      createdOn: roster.available ? null : student.createdAt.toISOString().slice(0, 10),
    })
  }
  for (const invoice of invoices) {
    upsert({
      phone: invoice.studentPhone,
      name: invoice.studentName,
      externalStudentId: invoice.externalStudentId,
      extraText: invoiceLineText(invoice.lineItems),
      createdOn: roster.available ? null : invoice.invoiceDate.slice(0, 10),
    })
  }

  // Invoice wording can still fill an unknown program after the person exists.
  for (const invoice of invoices) {
    const key = phoneLast10(invoice.studentPhone)
    const person = people.get(key)
    if (!person || person.program !== 'unknown') continue
    const program = classifyPhone(invoice.studentPhone, signals, invoiceLineText(invoice.lineItems))
    if (program !== 'unknown') person.program = program
  }

  return { people: [...people.values()], rosterAvailable: roster.available }
}
