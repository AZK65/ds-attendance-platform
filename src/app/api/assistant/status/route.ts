import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { assistantModel } from '@/lib/assistant/phrase'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  return NextResponse.json({
    modelConfigured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    model: assistantModel(),
  })
}
