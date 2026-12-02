import { NextRequest, NextResponse } from 'next/server'
import { actorFrom, resolveClass1 } from '@/lib/rsep1/access'
import { actorFromRequest, staffUnauthorized } from '@/lib/saaq-attestations/http'
import { theoryCreditJson } from '@/lib/theory-credit/http'
import {
  getTheoryCredit,
  removeTheoryCredit,
  saveTheoryCredit,
  uploadTheoryCreditProof,
} from '@/lib/theory-credit/store'
import { parseTheoryCreditFields } from '@/lib/theory-credit/validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function creditResponse(credit: Awaited<ReturnType<typeof getTheoryCredit>>) {
  return NextResponse.json({ credit })
}

// The theory-completed-elsewhere mark for one Class 1 student.
// Saving it does not create grades, signatures, or attendance.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const { studentId } = await params
    const ctx = await resolveClass1(studentId)
    return creditResponse(await getTheoryCredit(ctx.externalStudentId))
  } catch (error) {
    return theoryCreditJson(error)
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const { studentId } = await params
    const ctx = await resolveClass1(studentId)
    const body = await request.json().catch(() => ({}))
    const fields = parseTheoryCreditFields(body)
    const actor = await actorFrom(request)
    const credit = await saveTheoryCredit({
      externalStudentId: ctx.externalStudentId,
      fields,
      actorLabel: actor.label,
    })
    return creditResponse(credit)
  } catch (error) {
    return theoryCreditJson(error)
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const { studentId } = await params
    const ctx = await resolveClass1(studentId)
    const form = await request.formData()
    const fields = parseTheoryCreditFields({
      previousSchoolName: form.get('previousSchoolName'),
      previousSchoolNumber: form.get('previousSchoolNumber'),
      theoryCompletedOn: form.get('theoryCompletedOn'),
      note: form.get('note'),
    })
    const actor = await actorFrom(request)
    await saveTheoryCredit({
      externalStudentId: ctx.externalStudentId,
      fields,
      actorLabel: actor.label,
    })
    const uploaded = form.get('file')
    if (uploaded instanceof File && uploaded.size > 0) {
      const bytes = Buffer.from(await uploaded.arrayBuffer())
      const proofActor = await actorFromRequest(request)
      const reason = form.get('reason')
      const credit = await uploadTheoryCreditProof({
        externalStudentId: ctx.externalStudentId,
        bytes,
        originalName: uploaded.name || 'document',
        reason: typeof reason === 'string' ? reason : null,
        actorSessionId: proofActor.sessionId,
      })
      return creditResponse(credit)
    }
    return creditResponse(await getTheoryCredit(ctx.externalStudentId))
  } catch (error) {
    return theoryCreditJson(error)
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const { studentId } = await params
    const ctx = await resolveClass1(studentId)
    await removeTheoryCredit(ctx.externalStudentId)
    return creditResponse(null)
  } catch (error) {
    return theoryCreditJson(error)
  }
}
