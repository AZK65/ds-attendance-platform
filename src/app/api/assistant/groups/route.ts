import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { listAssistantGroups } from '@/lib/assistant/lookup'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  try {
    const groups = await listAssistantGroups()
    return NextResponse.json({ groups })
  } catch (error) {
    console.error('[assistant] group list failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Could not load groups.' }, { status: 500 })
  }
}
