import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { previewStatement } from '@/lib/dashboard/expenses'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  const form = await request.formData()
  const file = form.get('file')
  const accountName = String(form.get('accountName') || '').trim()
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a statement file.' }, { status: 400 })
  if (!accountName) return NextResponse.json({ error: 'Choose an account.' }, { status: 400 })
  if (file.size > 8_000_000) return NextResponse.json({ error: 'That file is too large.' }, { status: 400 })
  const bytes = Buffer.from(await file.arrayBuffer())
  const preview = await previewStatement({ accountName, fileName: file.name, bytes })
  return NextResponse.json(preview)
}
