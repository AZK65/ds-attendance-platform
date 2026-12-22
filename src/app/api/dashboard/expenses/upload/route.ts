import { NextRequest, NextResponse } from 'next/server'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { resolveStaffSession } from '@/lib/admin-auth'
import { saveStatement } from '@/lib/dashboard/expenses'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  const form = await request.formData()
  const file = form.get('file')
  const accountName = String(form.get('accountName') || '').trim()
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a statement file.' }, { status: 400 })
  if (!accountName) return NextResponse.json({ error: 'Choose an account.' }, { status: 400 })
  const session = await resolveStaffSession(request)
  const bytes = Buffer.from(await file.arrayBuffer())
  const result = await saveStatement({
    accountName,
    fileName: file.name,
    bytes,
    uploadedBy: session?.label || session?.sid || null,
  })
  if (!result.ok) return NextResponse.json({ error: result.error, preview: result.preview }, { status: 409 })
  return NextResponse.json(result)
}
