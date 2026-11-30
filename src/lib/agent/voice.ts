// Speech in and out, both through OpenRouter on the same OPENROUTER_API_KEY
// the rest of the app already uses — no second vendor, and voice spend shows
// up in the existing credits widget.
//
// Language is NOT pinned on the way in. The transcription model auto-detects,
// and the agent's system prompt tells it to answer in whatever language the
// person used. That is what makes this work beyond Urdu: the old
// use-speech-input.ts hard-coded lang = 'ur-PK' and only ever spoke 'ur' or
// 'en'.

import { openRouterKey } from './model'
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
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  const key = openRouterKey()
  if (!key) throw new Error('OPENROUTER_API_KEY is not set')

  const form = new FormData()
  const blob = audio instanceof Blob ? audio : new Blob([new Uint8Array(audio)])
  form.append('file', blob, filename)
  form.append('model', sttModel())
  // No `language` field on purpose — the provider auto-detects, which is the
  // whole point of supporting FR / EN / UR / AR from one microphone button.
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
  const language = typeof data?.language === 'string' ? data.language.slice(0, 8) : null
  return { text, language }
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
