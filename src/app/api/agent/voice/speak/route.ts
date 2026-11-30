import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { synthesize } from '@/lib/agent/voice'
import { isAgentLanguage } from '@/lib/agent/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Text → mp3. Returns 204 rather than an error when speech is unavailable:
 * the caller then just leaves the answer on screen, which is the old
 * behaviour when a browser had no Urdu voice.
 */
export async function POST(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text) return NextResponse.json({ error: 'Nothing to read out.' }, { status: 400 })

  const language = isAgentLanguage(body.language) ? body.language : 'en'

  try {
    const audio = await synthesize(text, language)
    if (!audio) return new NextResponse(null, { status: 204 })
    return new NextResponse(audio, {
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
        'Content-Length': String(audio.byteLength),
      },
    })
  } catch (error) {
    console.error('[agent] speech failed:', error instanceof Error ? error.message : 'unknown')
    return new NextResponse(null, { status: 204 })
  }
}
