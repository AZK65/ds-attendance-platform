import { prisma } from '@/lib/db'
import { actorFrom } from '@/lib/rsep1/access'
import type { NextRequest } from 'next/server'

export class TruckExamResultError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

function phoneKey(value: string): string {
  const digits = value.replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : digits
}

function day(value: string): string {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})/)
  if (match) return match[1]
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

export async function saveTruckExamAttempt(input: {
  eventId: string
  studentPhone: string
  studentName: string
  examDate: string
  inspectionPassed: boolean
  practicalPassed: boolean
  externalStudentId?: number | null
  recordedBy?: string | null
}) {
  const eventId = input.eventId.trim()
  const studentPhone = phoneKey(input.studentPhone)
  const examDate = day(input.examDate)
  const studentName = input.studentName.trim()
  if (!eventId || studentPhone.length < 10 || !examDate || !studentName) {
    throw new TruckExamResultError(400, 'invalid_attempt', 'Exam, student, phone, and date are required')
  }
  return prisma.truckExamAttempt.upsert({
    where: { eventId_studentPhone: { eventId, studentPhone } },
    create: {
      eventId,
      studentPhone,
      studentName,
      examDate,
      inspectionPassed: input.inspectionPassed,
      practicalPassed: input.practicalPassed,
      externalStudentId: input.externalStudentId ?? null,
      recordedBy: input.recordedBy ?? null,
    },
    update: {
      studentName,
      examDate,
      inspectionPassed: input.inspectionPassed,
      practicalPassed: input.practicalPassed,
      externalStudentId: input.externalStudentId ?? null,
      recordedBy: input.recordedBy ?? null,
      recordedAt: new Date(),
    },
  })
}

export async function listTruckExamAttempts(phone: string) {
  const key = phoneKey(phone)
  if (key.length < 10) return []
  const rows = await prisma.truckExamAttempt.findMany({
    where: { studentPhone: { contains: key } },
    orderBy: [{ examDate: 'desc' }, { recordedAt: 'desc' }],
  })
  return rows.filter(row => phoneKey(row.studentPhone) === key)
}

export async function actorLabel(request: NextRequest): Promise<string | null> {
  const actor = await actorFrom(request)
  return actor.label
}
