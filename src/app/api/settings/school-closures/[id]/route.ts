import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { deleteSchoolClosure, SchoolClosureError } from '@/lib/school-closures'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Removes one closed-date range. Does not delete lessons.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const { id } = await params
    const removed = await deleteSchoolClosure(id)
    if (!removed) {
      return NextResponse.json({ error: 'not_found', message: 'That closure is already gone' }, { status: 404 })
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof SchoolClosureError) {
      return NextResponse.json({ error: error.code, message: error.message }, { status: error.status })
    }
    console.error('[school-closures] delete failed')
    return NextResponse.json({ error: 'closure_failed', message: 'Could not remove the closed dates' }, { status: 500 })
  }
}
