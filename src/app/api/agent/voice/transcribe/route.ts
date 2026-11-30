import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { isAgentLanguage } from '@/lib/agent/types'
import { transcribeForStaff } from '@/lib/agent/voice'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_BYTES = 20 * 1024 * 1024

/**
 * Microphone → text. The recording goes out to OpenRouter from the server, so
 * the API key never reaches the browser.
 *
 * `language` is only sent when staff pinned one. Left out, the provider
 * detects it — and Urdu that comes back in Hindi script is put right.
 */
export async function POST(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Send the recording as multipart form data.' }, { status: 400 })
  }

  const file = form.get('audio')
  if (!(file instanceof Blob)) {
    return NextResponse.json({ error: 'No recording was attached.' }, { status: 400 })
  }
  if (file.size === 0) {
    return NextResponse.json({ error: 'The recording was empty.' }, { status: 400 })
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'That recording is too long. Keep it under about two minutes.' }, { status: 413 })
  }

  const name = typeof form.get('filename') === 'string' ? String(form.get('filename')) : 'speech.webm'

  try {
    const pinned = form.get('language')
    const result = await transcribeForStaff(file, name.slice(0, 80), isAgentLanguage(pinned) ? pinned : undefined)
    if (!result.text) {
      return NextResponse.json({ error: 'Nothing was picked up. Try again a bit closer to the mic.' }, { status: 422 })
    }
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Transcription failed.'
    console.error('[agent] transcription failed:', message)
    return NextResponse.json({ error: 'The microphone text could not be read. You can still type.' }, { status: 502 })
  }
}
