import { NextRequest, NextResponse } from 'next/server'
import { isInternalRequest } from '@/lib/admin-token'
import { getCurrentState, hydrateFromDb, mergeSdkRoster } from '@/lib/zoom/live-store'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  if (!isInternalRequest(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  await hydrateFromDb()
  const state = getCurrentState()
  return NextResponse.json({ isLive: state.isLive, meetingId: state.meetingId, meetingUUID: state.meetingUUID }, {
    headers: { 'Cache-Control': 'no-store' },
  })
}

// Only the server-side SDK worker may submit snapshots. This endpoint never
// starts, ends, resets or replaces a meeting and does not accept attendance edits.
export async function POST(request: NextRequest) {
  if (!isInternalRequest(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const length = Number(request.headers.get('content-length') || 0)
  if (length > 262144) return NextResponse.json({ error: 'Roster too large' }, { status: 413 })
  let input: unknown
  try { input = await request.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }
  if (!input || typeof input !== 'object') return NextResponse.json({ error: 'Invalid roster' }, { status: 400 })
  const data = input as Record<string, unknown>
  if (typeof data.meetingId !== 'string' || !/^\d{9,15}$/.test(data.meetingId) ||
      typeof data.meetingUUID !== 'string' || !data.meetingUUID || data.meetingUUID.length > 256 ||
      typeof data.runId !== 'string' || !/^[a-f0-9-]{36}$/.test(data.runId) ||
      !Array.isArray(data.participants) || data.participants.length > 1000 ||
      !data.participants.every((p: unknown) => {
        if (!p || typeof p !== 'object') return false
        const row = p as Record<string, unknown>
        return Number.isSafeInteger(row.sessionId) && Number(row.sessionId) >= 0 &&
          typeof row.name === 'string' && row.name.trim().length > 0 && row.name.length <= 256 &&
          typeof row.staffRole === 'boolean'
      })) return NextResponse.json({ error: 'Invalid roster' }, { status: 400 })
  await hydrateFromDb()
  const state = getCurrentState()
  if (!state.isLive || !state.meetingUUID || state.meetingId !== data.meetingId || state.meetingUUID !== data.meetingUUID) {
    return NextResponse.json({ error: 'Meeting instance does not match live attendance' }, { status: 409 })
  }
  const result = mergeSdkRoster(data as unknown as Parameters<typeof mergeSdkRoster>[0])
  if (!result.accepted) return NextResponse.json({ error: 'Meeting instance does not match live attendance' }, { status: 409 })
  return NextResponse.json({ ok: true, added: result.added })
}
