import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import {
  createSchoolClosure,
  listSchoolClosures,
  parseClosureFields,
  SchoolClosureError,
} from '@/lib/school-closures'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function closureError(error: unknown) {
  if (error instanceof SchoolClosureError) {
    return NextResponse.json({ error: error.code, message: error.message }, { status: error.status })
  }
  console.error('[school-closures] failed')
  return NextResponse.json({ error: 'closure_failed', message: 'Could not update closed dates' }, { status: 500 })
}

// Closed dates the practical finish date skips. Does not move booked lessons.
export async function GET(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    return NextResponse.json({ closures: await listSchoolClosures() })
  } catch (error) {
    return closureError(error)
  }
}

export async function POST(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const body = await request.json().catch(() => ({}))
    const closure = await createSchoolClosure(parseClosureFields(body))
    return NextResponse.json({ closure }, { status: 201 })
  } catch (error) {
    return closureError(error)
  }
}
