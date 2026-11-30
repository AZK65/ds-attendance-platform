import { NextRequest, NextResponse } from 'next/server'
import { resolveStaffSession } from '@/lib/admin-auth'

export async function staffOr401(request: NextRequest) {
  const session = await resolveStaffSession(request)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return null
}
