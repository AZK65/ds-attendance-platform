import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { theoryCreditJson } from '@/lib/theory-credit/http'
import { listTheoryCredits } from '@/lib/theory-credit/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Staff list of students marked theory-completed at another school.
// Ids only, so the students page can show the Transfer badge and filter.
export async function GET(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const credits = await listTheoryCredits()
    return NextResponse.json({ credits })
  } catch (error) {
    return theoryCreditJson(error)
  }
}
