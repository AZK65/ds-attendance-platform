import { NextRequest, NextResponse } from 'next/server'
import { resolveClass1 } from '@/lib/rsep1/access'
import { staffActor } from '@/lib/staff-actor'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { theoryCreditJson } from '@/lib/theory-credit/http'
import { getTheoryCredit, removeTheoryCredit, saveTheoryCredit } from '@/lib/theory-credit/store'
import { parseTheoryCreditFields } from '@/lib/theory-credit/validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function creditResponse(credit: Awaited<ReturnType<typeof getTheoryCredit>>) {
  return NextResponse.json({ credit })
}

// The theory-completed-elsewhere mark for one Class 1 student.
// School name and completion date only. Saving it does not create grades,
// signatures, or attendance. Proof is the learner licence from sign-up.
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
    const actor = await staffActor(request)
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
