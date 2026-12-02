import { randomBytes } from 'crypto'
import { prisma } from '@/lib/db'
import type { TheoryCreditSummary } from './display'
import { TheoryCreditError } from './errors'
import { parseTheoryCreditFields, type TheoryCreditFields } from './validate'

function newId(): string {
  return `c${randomBytes(16).toString('hex').slice(0, 24)}`
}

function present(row: {
  externalStudentId: number
  previousSchoolName: string
  theoryCompletedOn: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}): TheoryCreditSummary & { externalStudentId: number } {
  return {
    externalStudentId: row.externalStudentId,
    previousSchoolName: row.previousSchoolName,
    theoryCompletedOn: row.theoryCompletedOn,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function getTheoryCredit(externalStudentId: number) {
  const row = await prisma.studentTheoryCredit.findUnique({ where: { externalStudentId } })
  return row ? present(row) : null
}

export async function listTheoryCredits() {
  return prisma.studentTheoryCredit.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      externalStudentId: true,
      previousSchoolName: true,
      theoryCompletedOn: true,
    },
  })
}

export async function saveTheoryCredit(input: {
  externalStudentId: number
  fields: TheoryCreditFields
  actorLabel: string | null
}) {
  const existing = await prisma.studentTheoryCredit.findUnique({
    where: { externalStudentId: input.externalStudentId },
  })
  if (existing) {
    await prisma.studentTheoryCredit.update({
      where: { id: existing.id },
      data: { ...input.fields, updatedBy: input.actorLabel },
    })
  } else {
    await prisma.studentTheoryCredit.create({
      data: {
        id: newId(),
        externalStudentId: input.externalStudentId,
        ...input.fields,
        createdBy: input.actorLabel,
        updatedBy: input.actorLabel,
      },
    })
  }
  const saved = await getTheoryCredit(input.externalStudentId)
  if (!saved) throw new TheoryCreditError(500, 'save_failed', 'Could not save the theory mark')
  return saved
}

/** Removes the mark only. Grades, signatures, attendance, and contracts stay. */
export async function removeTheoryCredit(externalStudentId: number) {
  await prisma.studentTheoryCredit.deleteMany({ where: { externalStudentId } })
}

export { parseTheoryCreditFields }
