import { prisma } from '@/lib/db'
import { parsePaceHours } from '@/lib/truck-finish-projection'

export class PracticalPaceError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** A confirmed or submitted Class 1 registration is enough. Does not read MySQL. */
export async function assertTruckRegistration(externalStudentId: number): Promise<void> {
  if (!Number.isInteger(externalStudentId) || externalStudentId <= 0) {
    throw new PracticalPaceError(400, 'invalid_student', 'Student id is invalid')
  }
  const registration = await prisma.studentRegistration.findFirst({
    where: {
      externalId: externalStudentId,
      vehicleType: 'truck',
      status: { in: ['confirmed', 'submitted'] },
    },
    select: { id: true },
  })
  if (!registration) {
    throw new PracticalPaceError(404, 'not_class1', 'No Class 1 registration for this student')
  }
}

export async function getPracticalPace(externalStudentId: number): Promise<number | null> {
  const row = await prisma.studentPracticalPace.findUnique({
    where: { externalStudentId },
    select: { hoursPerWeek: true },
  })
  return row?.hoursPerWeek ?? null
}

export async function savePracticalPace(input: {
  externalStudentId: number
  hoursPerWeek: unknown
  updatedBy: string | null
}): Promise<number> {
  const hoursPerWeek = parsePaceHours(input.hoursPerWeek)
  if (hoursPerWeek == null) {
    throw new PracticalPaceError(400, 'invalid_pace', 'Pace must be between 0.5 and 40 hours per week')
  }
  const row = await prisma.studentPracticalPace.upsert({
    where: { externalStudentId: input.externalStudentId },
    create: {
      externalStudentId: input.externalStudentId,
      hoursPerWeek,
      updatedBy: input.updatedBy,
    },
    update: { hoursPerWeek, updatedBy: input.updatedBy },
    select: { hoursPerWeek: true },
  })
  return row.hoursPerWeek
}

export async function clearPracticalPace(externalStudentId: number): Promise<void> {
  await prisma.studentPracticalPace.deleteMany({ where: { externalStudentId } })
}
