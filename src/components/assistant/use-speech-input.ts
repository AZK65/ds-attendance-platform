'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

type SpeechResult = { isFinal: boolean; 0: { transcript: string } }
type SpeechEvent = { resultIndex: number; results: ArrayLike<SpeechResult> }
type SpeechErrorEvent = { error: string }

type SpeechRec = {
  continuous: boolean
  interimResults: boolean
  lang: string
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((event: SpeechEvent) => void) | null
  onerror: ((event: SpeechErrorEvent) => void) | null
  onend: (() => void) | null
}

function recognitionCtor(): (new () => SpeechRec) | null {
  if (typeof window === 'undefined') return null
  const host = window as Window & {
    SpeechRecognition?: new () => SpeechRec
    webkitSpeechRecognition?: new () => SpeechRec
  }
  return host.SpeechRecognition || host.webkitSpeechRecognition || null
}

function subscribeToSpeechSupport() {
  return () => {}
}

function speechSupportSnapshot(): boolean | null {
  return Boolean(recognitionCtor())
}

export function useSpeechInput(onTranscript: (transcript: string) => void) {
  const supported = useSyncExternalStore(subscribeToSpeechSupport, speechSupportSnapshot, (): boolean | null => null)
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recognition = useRef<SpeechRec | null>(null)
  const onTranscriptRef = useRef(onTranscript)

  useEffect(() => {
    onTranscriptRef.current = onTranscript
  }, [onTranscript])

  useEffect(() => {
    return () => recognition.current?.abort()
  }, [])

  const stop = useCallback(() => {
    recognition.current?.stop()
    setListening(false)
  }, [])

  const start = useCallback(() => {
    const Ctor = recognitionCtor()
    if (!Ctor) {
      setError('This browser can’t use the microphone. You can still type your message.')
      return
    }
    recognition.current?.abort()
    const next = new Ctor()
    next.continuous = true
    next.interimResults = true
    next.lang = navigator.language || 'en-CA'
    next.onresult = (event) => {
      let spoken = ''
      for (let index = 0; index < event.results.length; index += 1) {
        spoken += event.results[index]?.[0]?.transcript || ''
      }
      onTranscriptRef.current(spoken.replace(/\s+/g, ' ').trim())
    }
    next.onerror = (event) => {
      if (event.error === 'aborted' || event.error === 'no-speech') return
      setListening(false)
      setError(
        event.error === 'not-allowed' || event.error === 'service-not-allowed'
          ? 'Microphone access was blocked. Allow the mic for this site in the browser, or type your message.'
          : 'The microphone stopped. You can still type your message.',
      )
    }
    next.onend = () => setListening(false)
    recognition.current = next
    setError(null)
    try {
      next.start()
      setListening(true)
    } catch {
      setListening(false)
      setError('The microphone could not start. You can still type your message.')
    }
  }, [])

  return { supported, listening, error, start, stop }
}
