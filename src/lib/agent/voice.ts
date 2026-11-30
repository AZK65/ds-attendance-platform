// Speech in and out, both through OpenRouter on the same OPENROUTER_API_KEY
// the rest of the app already uses — no second vendor, and voice spend shows
// up in the existing credits widget.
//
// Language is not pinned on the way in unless staff pin it: the transcription
// model auto-detects, and the agent answers in whatever language was used.
//
// The one thing auto-detection cannot do is tell spoken Urdu from spoken
// Hindi — they are the same speech in two alphabets — so Urdu regularly came
// back in Hindi script. transcribeForStaff() below catches that and corrects
// it, because Urdu is what this school speaks.

import { hasDevanagari } from './language'
import { agentModel, openRouterKey } from './model'
import type { AgentLanguage } from './types'

const BASE = 'https://openrouter.ai/api/v1'

export const DEFAULT_STT_MODEL = 'elevenlabs/scribe-v2'
export const DEFAULT_TTS_MODEL = 'elevenlabs/eleven-flash-v2.5'
export const DEFAULT_TTS_VOICE = 'brian'

const SLUG = /^[a-zA-Z0-9._:/-]{1,80}$/

export function sttModel(): string {
  const raw = process.env.AGENT_STT_MODEL?.trim() || ''
  return SLUG.test(raw) ? raw : DEFAULT_STT_MODEL
}

export function ttsModel(): string {
  const raw = process.env.AGENT_TTS_MODEL?.trim() || ''
  return SLUG.test(raw) ? raw : DEFAULT_TTS_MODEL
}

export function ttsVoice(): string {
  const raw = process.env.AGENT_TTS_VOICE?.trim() || ''
  return /^[a-zA-Z0-9._-]{1,40}$/.test(raw) ? raw : DEFAULT_TTS_VOICE
}

function headers(key: string): Record<string, string> {
  return {
    Authorization: `Bearer ${key}`,
    'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://qazidrivingschool.ca',
    'X-Title': 'Qazi staff agent',
  }
}

export type TranscriptionResult = {
  text: string
  /** ISO-639-1 if the provider reported one. */
  language: string | null
}

/**
 * `audio` is the raw recording from the browser (webm/opus from MediaRecorder
 * in Chrome, mp4 in Safari). Sent as multipart so we never base64-inflate it.
 */
export async function transcribe(
  audio: Blob | Buffer,
  filename: string,
  options: { language?: AgentLanguage; signal?: AbortSignal } = {},
): Promise<TranscriptionResult> {
  const { language, signal } = options
  const key = openRouterKey()
  if (!key) throw new Error('OPENROUTER_API_KEY is not set')

  const form = new FormData()
  const blob = audio instanceof Blob ? audio : new Blob([new Uint8Array(audio)])
  form.append('file', blob, filename)
  form.append('model', sttModel())
  // Without `language` the provider auto-detects, which is what lets one
  // microphone button take English, French, Urdu and Arabic. With it, the
  // provider is told what to expect (ISO-639-1) and which alphabet to write.
  if (language) form.append('language', language)
  form.append('response_format', 'json')

  const response = await fetch(`${BASE}/audio/transcriptions`, {
    method: 'POST',
    headers: headers(key),
    body: form,
    signal,
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Transcription failed (${response.status}): ${detail.slice(0, 200)}`)
  }

  const data = await response.json()
  const text = typeof data?.text === 'string' ? data.text.trim() : ''
  const detected = typeof data?.language === 'string' ? data.language.slice(0, 8) : null
  return { text, language: detected ?? language ?? null }
}

/**
 * Rewrites Hindi-script text in Urdu script, word for word. Only the alphabet
 * changes — this is the fallback for when asking the recogniser again did not
 * help. Returns null if it could not be done, so the caller keeps what it had.
 */
async function toUrduScript(text: string, signal?: AbortSignal): Promise<string | null> {
  const key = openRouterKey()
  if (!key) return null
  try {
    const response = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { ...headers(key), 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: agentModel(),
        max_tokens: 600,
        messages: [
          {
            role: 'system',
            content:
              'You convert Hindustani written in Devanagari into Urdu script (Perso-Arabic, as written in Pakistan). Keep every word and its order; change only the script. Leave Latin-script words, names and numbers exactly as they are. Do not translate, answer, explain or add anything. Output the converted text only.',
          },
          { role: 'user', content: text.slice(0, 2000) },
        ],
      }),
    })
    if (!response.ok) return null
    const data = await response.json()
    const converted = data?.choices?.[0]?.message?.content
    return typeof converted === 'string' && converted.trim() && !hasDevanagari(converted) ? converted.trim() : null
  } catch {
    return null
  }
}

/**
 * What the microphone button uses. `pinned` is the language staff chose, or
 * undefined when the control is on Auto.
 *
 * On Auto, speech that comes back in Hindi script is taken to be Urdu: it is
 * transcribed again with Urdu named, and if that still is not Urdu script the
 * text itself is converted. Either way the words stay the same.
 */
export async function transcribeForStaff(
  audio: Blob | Buffer,
  filename: string,
  pinned?: AgentLanguage,
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  const first = await transcribe(audio, filename, { language: pinned, signal })
  if (!hasDevanagari(first.text) || (pinned && pinned !== 'ur')) return first

  if (!pinned) {
    try {
      const again = await transcribe(audio, filename, { language: 'ur', signal })
      if (again.text && !hasDevanagari(again.text)) return { text: again.text, language: 'ur' }
    } catch {
      // Fall through to converting the text we already have.
    }
  }
  const converted = await toUrduScript(first.text, signal)
  return converted ? { text: converted, language: 'ur' } : first
}

/** Returns mp3 bytes, or null when TTS is unavailable — callers fall back to text. */
export async function synthesize(
  text: string,
  language: AgentLanguage,
  signal?: AbortSignal,
): Promise<ArrayBuffer | null> {
  const key = openRouterKey()
  if (!key) return null

  const response = await fetch(`${BASE}/audio/speech`, {
    method: 'POST',
    headers: { ...headers(key), 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: ttsModel(),
      input: text.slice(0, 4000),
      voice: ttsVoice(),
      response_format: 'mp3',
      // Slightly under natural pace: this is read aloud to staff mid-task,
      // often in their second language.
      speed: language === 'en' ? 1 : 0.95,
    }),
  })

  if (!response.ok) return null
  return response.arrayBuffer()
}
