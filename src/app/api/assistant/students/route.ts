import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { lookupStudents } from '@/lib/assistant/lookup'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  const query = request.nextUrl.searchParams.get('q')?.trim() || ''
  if (query.length < 2) {
    return NextResponse.json({ error: 'Type at least 2 characters.' }, { status: 400 })
  }

  try {
    const students = await lookupStudents(query)
    return NextResponse.json({ students })
  } catch (error) {
    console.error('[assistant] student lookup failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Student lookup failed.' }, { status: 500 })
  }
}
