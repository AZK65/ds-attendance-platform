import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { categorizeTransaction } from '@/lib/dashboard/expenses'

export const dynamic = 'force-dynamic'

export async function PATCH(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  try {
    const body = await request.json() as { id?: string; categoryId?: string; alwaysUse?: boolean }
    if (!body.id || !body.categoryId) {
      return NextResponse.json({ error: 'Choose a transaction and a category.' }, { status: 400 })
    }
    const row = await categorizeTransaction({
      id: body.id,
      categoryId: body.categoryId,
      alwaysUse: Boolean(body.alwaysUse),
    })
    return NextResponse.json({ id: row.id, categoryId: row.categoryId })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save the category.' }, { status: 400 })
  }
}
