'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentLanguage } from '@/lib/agent/types'

// Replaces src/components/assistant/use-speech-input.ts, which used the
// browser SpeechRecognition API hard-coded to 'ur-PK' and a speechSynthesis
// voice that only existed for Urdu and English.
//
// Here the audio is recorded with MediaRecorder and transcribed server-side,
// so the language is detected rather than assumed, and the reply is spoken by
// a real TTS model instead of whatever voice the OS happens to ship.

export type MicState = 'idle' | 'recording' | 'transcribing' | 'unsupported'

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  for (const type of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']) {
    if (MediaRecorder.isTypeSupported(type)) return type
  }
  return ''
}

/** `pinned` is the language staff chose, or null to let the recording decide. */
export function useVoiceInput(onTranscript: (text: string) => void, pinned: AgentLanguage | null = null) {
  const [state, setState] = useState<MicState>('idle')
  const [error, setError] = useState<string | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const stream = useRef<MediaStream | null>(null)
  const callback = useRef(onTranscript)

  const pinnedLanguage = useRef(pinned)

  useEffect(() => {
    callback.current = onTranscript
    pinnedLanguage.current = pinned
  }, [onTranscript, pinned])

  const releaseMic = useCallback(() => {
    stream.current?.getTracks().forEach(track => track.stop())
    stream.current = null
    recorder.current = null
  }, [])

  useEffect(() => () => releaseMic(), [releaseMic])

  const send = useCallback(async (blob: Blob, mime: string) => {
    setState('transcribing')
    const extension = mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : 'webm'
    const form = new FormData()
    form.append('audio', blob, `speech.${extension}`)
    form.append('filename', `speech.${extension}`)
    if (pinnedLanguage.current) form.append('language', pinnedLanguage.current)
    try {
      const response = await fetch('/api/agent/voice/transcribe', { method: 'POST', body: form })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'That could not be transcribed.')
      if (typeof data.text === 'string' && data.text.trim()) callback.current(data.text.trim())
      setState('idle')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That could not be transcribed.')
      setState('idle')
    }
  }, [])

  const start = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setState('unsupported')
      setError('This browser cannot record audio. You can still type.')
      return
    }
    setError(null)
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.current = media
      const mime = pickMimeType()
      const instance = mime ? new MediaRecorder(media, { mimeType: mime }) : new MediaRecorder(media)
      chunks.current = []
      instance.ondataavailable = event => {
        if (event.data.size > 0) chunks.current.push(event.data)
      }
      instance.onstop = () => {
        const type = instance.mimeType || mime || 'audio/webm'
        const blob = new Blob(chunks.current, { type })
        releaseMic()
        if (blob.size > 1000) void send(blob, type)
        else setState('idle')
      }
      recorder.current = instance
      instance.start()
      setState('recording')
    } catch {
      releaseMic()
      setState('idle')
      setError('The microphone is blocked. Allow it in the browser, or type instead.')
    }
  }, [releaseMic, send])

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
    else {
      releaseMic()
      setState('idle')
    }
  }, [releaseMic])

  return { state, error, start, stop, clearError: () => setError(null) }
}

const SPEAK_PREFERENCE_KEY = 'qazi:agent:speak'

export function useSpokenReply() {
  // Read once on first render. The composer only mounts in the browser after
  // hydration, so there is no server render for this to disagree with.
  const [enabled, setEnabled] = useState(
    () => typeof window !== 'undefined' && window.localStorage.getItem(SPEAK_PREFERENCE_KEY) === '1',
  )
  const [speaking, setSpeaking] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const url = useRef<string | null>(null)

  const cleanup = useCallback(() => {
    audio.current?.pause()
    audio.current = null
    if (url.current) {
      URL.revokeObjectURL(url.current)
      url.current = null
    }
  }, [])

  useEffect(() => () => cleanup(), [cleanup])

  const toggle = useCallback(() => {
    setEnabled(previous => {
      const next = !previous
      window.localStorage.setItem(SPEAK_PREFERENCE_KEY, next ? '1' : '0')
      if (!next) {
        cleanup()
        setSpeaking(false)
      }
      return next
    })
  }, [cleanup])

  const speak = useCallback(
    async (text: string, language: AgentLanguage) => {
      if (!text.trim()) return
      cleanup()
      setNote(null)
      setSpeaking(true)
      try {
        const response = await fetch('/api/agent/voice/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, language }),
        })
        // 204 = speech is off or unavailable. The answer is already on screen,
        // so this is not an error worth shouting about.
        if (response.status === 204 || !response.ok) {
          setSpeaking(false)
          setNote('Speech is unavailable right now. The reply is written above.')
          return
        }
        const blob = await response.blob()
        const objectUrl = URL.createObjectURL(blob)
        url.current = objectUrl
        const element = new Audio(objectUrl)
        audio.current = element
        element.onended = () => setSpeaking(false)
        element.onerror = () => setSpeaking(false)
        await element.play()
      } catch {
        setSpeaking(false)
      }
    },
    [cleanup],
  )

  const stop = useCallback(() => {
    cleanup()
    setSpeaking(false)
  }, [cleanup])

  return { enabled, toggle, speak, stop, speaking, note }
}
