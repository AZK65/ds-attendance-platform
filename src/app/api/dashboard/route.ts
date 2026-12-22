import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { resolveDateRange } from '@/lib/dashboard/dates'
import { parseProgramFilter } from '@/lib/dashboard/program'
import { buildMoney, buildOverview, buildStudents } from '@/lib/dashboard/report'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied

  const params = request.nextUrl.searchParams
  const tab = params.get('tab') || 'overview'
  const range = resolveDateRange(params.get('preset'), params.get('start'), params.get('end'))
  const program = parseProgramFilter(params.get('program'))

  try {
    if (tab === 'money') return NextResponse.json(await buildMoney(range, program))
    if (tab === 'students') return NextResponse.json(await buildStudents(range, program))
    return NextResponse.json(await buildOverview(range, program))
  } catch (error) {
    console.error('[dashboard] read failed', error)
    return NextResponse.json({ error: 'Dashboard data could not be loaded.' }, { status: 500 })
  }
}
