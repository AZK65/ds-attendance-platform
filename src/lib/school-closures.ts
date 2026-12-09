import { prisma } from '@/lib/db'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MAX_SPAN_DAYS = 120

export class SchoolClosureError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export interface SchoolClosureRow {
  id: string
  startDate: string
  endDate: string
  label: string
}

function spanDays(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00Z`)
  const end = Date.parse(`${endDate}T00:00:00Z`)
  return Math.round((end - start) / 86_400_000)
}

export function parseClosureFields(body: unknown): { startDate: string; endDate: string; label: string } {
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const startDate = typeof record.startDate === 'string' ? record.startDate.trim() : ''
  const endDate = typeof record.endDate === 'string' && record.endDate.trim() ? record.endDate.trim() : startDate
  const label = typeof record.label === 'string' ? record.label.trim().slice(0, 80) : ''
  if (!DAY.test(startDate) || !DAY.test(endDate) || startDate > endDate) {
    throw new SchoolClosureError(400, 'invalid_dates', 'Enter a start date and an end date on or after it')
  }
  if (spanDays(startDate, endDate) > MAX_SPAN_DAYS) {
    throw new SchoolClosureError(400, 'range_too_long', 'A closure can cover at most 120 days')
  }
  return { startDate, endDate, label }
}

export async function listSchoolClosures(): Promise<SchoolClosureRow[]> {
  return prisma.schoolClosure.findMany({
    orderBy: [{ startDate: 'asc' }, { endDate: 'asc' }],
    select: { id: true, startDate: true, endDate: true, label: true },
  })
}

export async function createSchoolClosure(fields: { startDate: string; endDate: string; label: string }): Promise<SchoolClosureRow> {
  return prisma.schoolClosure.create({
    data: fields,
    select: { id: true, startDate: true, endDate: true, label: true },
  })
}

export async function deleteSchoolClosure(id: string): Promise<boolean> {
  const existing = await prisma.schoolClosure.findUnique({ where: { id }, select: { id: true } })
  if (!existing) return false
  await prisma.schoolClosure.delete({ where: { id } })
  return true
}
