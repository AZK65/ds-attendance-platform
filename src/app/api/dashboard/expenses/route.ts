import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { resolveDateRange } from '@/lib/dashboard/dates'
import { addCategory, expensesPayload } from '@/lib/dashboard/expenses'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  const params = request.nextUrl.searchParams
  const range = resolveDateRange(params.get('preset'), params.get('start'), params.get('end'))
  try {
    const payload = await expensesPayload(range.start, range.end)
    return NextResponse.json({ range, ...payload })
  } catch (error) {
    console.error('[dashboard] expenses failed', error)
    return NextResponse.json({ error: 'Expenses could not be loaded.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const body = await request.json() as { name?: string }
    const category = await addCategory(body.name || '')
    return NextResponse.json({ category })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Category could not be added.' }, { status: 400 })
  }
}
