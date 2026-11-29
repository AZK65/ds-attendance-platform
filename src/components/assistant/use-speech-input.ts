'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { AssistantLanguage } from '@/lib/assistant/types'

type SpeechResult = { 0?: { transcript: string } }
type SpeechEvent = { results: ArrayLike<SpeechResult> }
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

function subscribe() {
  return () => {}
}

export function useSpeechInput(onTranscript: (transcript: string) => void) {
  const supported = useSyncExternalStore(subscribe, () => Boolean(recognitionCtor()), () => null as boolean | null)
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recognition = useRef<SpeechRec | null>(null)
  const onTranscriptRef = useRef(onTranscript)

  useEffect(() => {
    onTranscriptRef.current = onTranscript
  }, [onTranscript])

  useEffect(() => () => recognition.current?.abort(), [])

  const stop = useCallback(() => {
    recognition.current?.stop()
    setListening(false)
  }, [])

  const start = useCallback(() => {
    const Ctor = recognitionCtor()
    if (!Ctor) {
      setError('This browser cannot use the microphone. You can still type.')
      return
    }
    recognition.current?.abort()
    const next = new Ctor()
    next.continuous = true
    next.interimResults = true
    next.lang = 'ur-PK'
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
      if (event.error === 'language-not-supported') {
        setError('This browser cannot hear Urdu. You can still type in Urdu.')
        return
      }
      setError(event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'The microphone is blocked. You can still type.'
        : 'The microphone stopped. You can still type.')
    }
    next.onend = () => setListening(false)
    recognition.current = next
    setError(null)
    try {
      next.start()
      setListening(true)
    } catch {
      setListening(false)
      setError('The microphone could not start. You can still type.')
    }
  }, [])

  return { supported, listening, error, start, stop }
}

function urduVoice(voices: SpeechSynthesisVoice[]) {
  return voices.find(voice => voice.lang.toLowerCase().replace('_', '-').startsWith('ur') || /urdu/i.test(voice.name)) || null
}

export function useSpokenReply() {
  const [speaking, setSpeaking] = useState(false)
  const [voiceNote, setVoiceNote] = useState<string | null>(null)
  const [spokenText, setSpokenText] = useState('')

  const speak = useCallback(async (text: string, language: AssistantLanguage) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      setVoiceNote(language === 'ur'
        ? 'اس براؤزر میں اردو کی آواز نہیں ہے۔ جواب نیچے لکھا ہوا ہے۔'
        : 'This browser cannot speak. The reply is written below.')
      return
    }
    const synth = window.speechSynthesis
    let voices = synth.getVoices()
    if (voices.length === 0) {
      voices = await new Promise(resolve => {
        const finish = () => {
          synth.removeEventListener('voiceschanged', finish)
          resolve(synth.getVoices())
        }
        synth.addEventListener('voiceschanged', finish)
        window.setTimeout(finish, 500)
      })
    }
    const voice = language === 'ur' ? urduVoice(voices) : null
    if (language === 'ur' && !voice) {
      setSpeaking(false)
      setSpokenText('')
      setVoiceNote('اس براؤزر میں اردو کی آواز نہیں ہے۔ جواب نیچے لکھا ہوا ہے۔')
      return
    }
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = language === 'ur' ? 'ur-PK' : 'en-CA'
    utterance.rate = 0.92
    if (voice) utterance.voice = voice
    utterance.onend = () => setSpeaking(false)
    utterance.onerror = () => {
      setSpeaking(false)
      setVoiceNote(language === 'ur'
        ? 'اس براؤزر میں اردو کی آواز نہیں ہے۔ جواب نیچے لکھا ہوا ہے۔'
        : 'This browser cannot speak. The reply is written below.')
    }
    synth.cancel()
    setVoiceNote(null)
    setSpokenText(text)
    setSpeaking(true)
    synth.speak(utterance)
  }, [])

  return { speak, speaking, voiceNote, spokenText }
}
