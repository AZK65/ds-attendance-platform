import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { summarizeExamAttempts } from '@/lib/truck-exam-result'
import { actorLabel, listTruckExamAttempts, saveTruckExamAttempt, TruckExamResultError } from '@/lib/truck-exam-result-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function fail(error: unknown) {
  if (error instanceof TruckExamResultError) {
    return NextResponse.json({ error: error.code, message: error.message }, { status: error.status })
  }
  console.error('[truck-exam-result] failed')
  return NextResponse.json({ error: 'exam_result_failed', message: 'Could not save the exam result' }, { status: 500 })
}

// Recorded Inspection and Practical results. Does not change the calendar event.
export async function GET(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const phone = request.nextUrl.searchParams.get('phone') || ''
    const rows = await listTruckExamAttempts(phone)
    const attempts = rows.map(row => ({
      eventId: row.eventId,
      examDate: row.examDate,
      inspectionPassed: row.inspectionPassed,
      practicalPassed: row.practicalPassed,
      recordedAt: row.recordedAt.toISOString(),
      studentName: row.studentName,
    }))
    const outcome = summarizeExamAttempts(attempts)
    return NextResponse.json({ attempts, nextPart: outcome.nextPart, badge: outcome.badge, passed: outcome.passed })
  } catch (error) {
    return fail(error)
  }
}

export async function POST(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const body = await request.json().catch(() => ({})) as {
      eventId?: string
      studentPhone?: string
      studentName?: string
      examDate?: string
      inspectionPassed?: boolean
      practicalPassed?: boolean
      externalStudentId?: number | null
    }
    const saved = await saveTruckExamAttempt({
      eventId: body.eventId || '',
      studentPhone: body.studentPhone || '',
      studentName: body.studentName || '',
      examDate: body.examDate || '',
      inspectionPassed: body.inspectionPassed === true,
      practicalPassed: body.practicalPassed === true,
      externalStudentId: body.externalStudentId,
      recordedBy: await actorLabel(request),
    })
    return NextResponse.json({
      attempt: {
        eventId: saved.eventId,
        examDate: saved.examDate,
        inspectionPassed: saved.inspectionPassed,
        practicalPassed: saved.practicalPassed,
      },
    })
  } catch (error) {
    return fail(error)
  }
}
