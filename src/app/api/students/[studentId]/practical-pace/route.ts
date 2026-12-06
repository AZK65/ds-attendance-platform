import { NextRequest, NextResponse } from 'next/server'
import { actorFrom } from '@/lib/rsep1/access'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import {
  assertTruckRegistration,
  clearPracticalPace,
  getPracticalPace,
  PracticalPaceError,
  savePracticalPace,
} from '@/lib/truck-practical-plan'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function paceError(error: unknown) {
  if (error instanceof PracticalPaceError) {
    return NextResponse.json({ error: error.code, message: error.message }, { status: error.status })
  }
  console.error('[practical-pace] failed')
  return NextResponse.json({ error: 'pace_failed', message: 'Could not save the planned pace' }, { status: 500 })
}

// Planned practical hours per week for one Class 1 student.
// Saving a number does not create or change lessons.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const { studentId } = await params
    const externalStudentId = Number(studentId)
    await assertTruckRegistration(externalStudentId)
    return NextResponse.json({ hoursPerWeek: await getPracticalPace(externalStudentId) })
  } catch (error) {
    return paceError(error)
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
    const externalStudentId = Number(studentId)
    await assertTruckRegistration(externalStudentId)
    const body = await request.json().catch(() => ({}))
    const hoursPerWeek = body && typeof body === 'object' ? (body as { hoursPerWeek?: unknown }).hoursPerWeek : undefined
    if (hoursPerWeek == null || hoursPerWeek === '') {
      await clearPracticalPace(externalStudentId)
      return NextResponse.json({ hoursPerWeek: null })
    }
    const actor = await actorFrom(request)
    const saved = await savePracticalPace({
      externalStudentId,
      hoursPerWeek,
      updatedBy: actor.label,
    })
    return NextResponse.json({ hoursPerWeek: saved })
  } catch (error) {
    return paceError(error)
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
    const externalStudentId = Number(studentId)
    await assertTruckRegistration(externalStudentId)
    await clearPracticalPace(externalStudentId)
    return NextResponse.json({ hoursPerWeek: null })
  } catch (error) {
    return paceError(error)
  }
}
