import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { assistantModel, openRouterKeyConfigured } from '@/lib/assistant/complete'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  return NextResponse.json({
    modelConfigured: openRouterKeyConfigured(),
    model: assistantModel(),
  })
}
