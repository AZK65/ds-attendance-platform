'use client'

import { useEffect, useRef } from 'react'
import { motion } from 'motion/react'
import { ArrowUp, Loader2, Mic, Square, Volume2, VolumeX } from 'lucide-react'
import { AGENT_LANGUAGES, RTL_LANGUAGES, type AgentLanguage } from '@/lib/agent/types'
import type { MicState } from './use-voice'

export const COMPOSER_LAYOUT_ID = 'qazi-agent-composer-bar'

const LANGUAGE_LABELS: Record<AgentLanguage, string> = { en: 'EN', fr: 'FR', ur: 'UR', ar: 'AR' }

const SPRING = { type: 'spring', stiffness: 380, damping: 34 } as const

export function ComposerBar({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
  mic,
  onMicToggle,
  speakEnabled,
  onSpeakToggle,
  language,
  onLanguageChange,
  autoFocus = false,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onStop: () => void
  busy: boolean
  mic: MicState
  onMicToggle: () => void
  speakEnabled: boolean
  onSpeakToggle: () => void
  language: AgentLanguage
  onLanguageChange: (language: AgentLanguage) => void
  autoFocus?: boolean
  placeholder?: string
}) {
  const field = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (autoFocus) field.current?.focus()
  }, [autoFocus])

  // Grow with the text, then scroll.
  useEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`
  }, [value])

  const recording = mic === 'recording'
  const transcribing = mic === 'transcribing'
  const rtl = RTL_LANGUAGES.includes(language)

  return (
    <motion.div
      layoutId={COMPOSER_LAYOUT_ID}
      transition={SPRING}
      className="rounded-2xl border border-border bg-card shadow-lg shadow-black/5 dark:shadow-black/40"
    >
      <div className="flex items-end gap-2 p-2">
        <textarea
          ref={field}
          value={value}
          dir={rtl ? 'rtl' : 'ltr'}
          onChange={event => onChange(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              if (!busy) onSubmit()
            }
          }}
          rows={1}
          placeholder={
            placeholder ||
            (recording ? 'Listening…' : transcribing ? 'Writing that down…' : 'Ask, or tell me what to do')
          }
          aria-label="Message the assistant"
          className="max-h-[168px] min-h-[40px] flex-1 resize-none bg-transparent px-2.5 py-2 text-[14.5px] leading-[1.5] text-card-foreground outline-none placeholder:text-muted-foreground"
        />

        <div className="flex shrink-0 items-center gap-1 pb-0.5">
          <button
            type="button"
            onClick={onMicToggle}
            disabled={transcribing || mic === 'unsupported'}
            aria-label={recording ? 'Stop recording' : 'Speak instead of typing'}
            aria-pressed={recording}
            className={`relative inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-200 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red ${
              recording ? 'bg-brand-red text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {transcribing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : recording ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                <motion.span
                  aria-hidden
                  className="absolute inset-0 rounded-full border-2 border-brand-red"
                  animate={{ opacity: [0.7, 0], scale: [1, 1.45] }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
                />
              </>
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onSpeakToggle}
            aria-label={speakEnabled ? 'Stop reading answers aloud' : 'Read answers aloud'}
            aria-pressed={speakEnabled}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red ${
              speakEnabled ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {speakEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={busy ? onStop : onSubmit}
            disabled={!busy && !value.trim()}
            aria-label={busy ? 'Stop' : 'Send'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-brand-red text-white transition-all duration-200 hover:bg-brand-red-600 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          >
            {busy ? <Square className="h-3.5 w-3.5 fill-current" /> : <ArrowUp className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-1.5">
        <div className="flex items-center gap-0.5" role="group" aria-label="Reply language">
          {AGENT_LANGUAGES.map(code => (
            <button
              key={code}
              type="button"
              onClick={() => onLanguageChange(code)}
              aria-pressed={language === code}
              className={`rounded-full px-2 py-1 text-[10.5px] font-semibold tracking-[0.08em] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red ${
                language === code ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {LANGUAGE_LABELS[code]}
            </button>
          ))}
        </div>
        <span className="text-[10.5px] text-muted-foreground">
          {recording ? 'Recording — tap the square to stop' : 'Enter to send · Shift+Enter for a new line'}
        </span>
      </div>
    </motion.div>
  )
}
