import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { loadTruckPracticalRoster } from '@/lib/truck-practical-roster'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Read-only Class 1 practical progress for every truck student.
// Done, booked, and the 25-class total follow the truck journey.
// Nothing on this route creates or edits lessons, attendance, or signatures.
export async function GET(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    return NextResponse.json(await loadTruckPracticalRoster())
  } catch (error) {
    console.error('[truck-progress] failed to load roster')
    return NextResponse.json(
      { error: 'Could not load truck progress', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
