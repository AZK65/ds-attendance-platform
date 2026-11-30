'use client'

import { useEffect, useRef } from 'react'
import { motion } from 'motion/react'
import { ArrowUp, FileText, Loader2, Mic, Paperclip, Square, Volume2, VolumeX, X } from 'lucide-react'
import type { LanguageChoice } from '@/lib/agent/language'
import type { MicState } from './use-voice'
import type { PendingAttachment } from './use-agent-run'

export const COMPOSER_LAYOUT_ID = 'qazi-agent-composer-bar'

// "Auto" first and by default: speak or type in any of the four and the
// agent follows. The others pin one language for the mic and the replies.
const LANGUAGE_CHOICES: { code: LanguageChoice; label: string; hint: string }[] = [
  { code: 'auto', label: 'AUTO', hint: 'Follow the language I speak or type' },
  { code: 'en', label: 'EN', hint: 'Always English' },
  { code: 'fr', label: 'FR', hint: 'Always French' },
  { code: 'ur', label: 'UR', hint: 'Always Urdu' },
  { code: 'ar', label: 'AR', hint: 'Always Arabic' },
]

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
  attachments,
  onAddFiles,
  onRemoveAttachment,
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
  language: LanguageChoice
  onLanguageChange: (language: LanguageChoice) => void
  attachments: PendingAttachment[]
  onAddFiles: (files: File[]) => void
  onRemoveAttachment: (index: number) => void
  autoFocus?: boolean
  placeholder?: string
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)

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

  return (
    <motion.div
      layoutId={COMPOSER_LAYOUT_ID}
      transition={SPRING}
      className="rounded-2xl border border-border bg-card shadow-lg shadow-black/5 dark:shadow-black/40"
    >
      {attachments.length > 0 ? (
        <ul className="flex flex-wrap gap-2 px-3 pt-3" aria-label="Attached files">
          {attachments.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="flex items-center gap-2 rounded-lg border border-border bg-muted/60 py-1 pl-1 pr-1.5 text-[12.5px] text-card-foreground"
            >
              {file.kind === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element -- a local data URL preview, not a served asset
                <img src={file.dataUrl} alt="" className="h-8 w-8 rounded-md object-cover" />
              ) : (
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-background text-brand-red">
                  <FileText className="h-4 w-4" />
                </span>
              )}
              <span className="max-w-[160px] truncate">{file.name}</span>
              <button
                type="button"
                onClick={() => onRemoveAttachment(index)}
                aria-label={`Remove ${file.name}`}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-background hover:text-brand-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex items-end gap-2 p-2">
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
          multiple
          className="hidden"
          onChange={event => {
            const files = Array.from(event.target.files || [])
            if (files.length > 0) onAddFiles(files)
            // Reset so picking the same file twice in a row still fires.
            event.target.value = ''
          }}
        />
        <button
          type="button"
          onClick={() => picker.current?.click()}
          aria-label="Attach an image or PDF"
          className="mb-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
        >
          <Paperclip className="h-4 w-4" />
        </button>
        <textarea
          ref={field}
          value={value}
          dir="auto"
          onChange={event => onChange(event.target.value)}
          onPaste={event => {
            // A screenshot on the clipboard attaches instead of pasting nothing.
            const files = Array.from(event.clipboardData.files || [])
            if (files.length > 0) {
              event.preventDefault()
              onAddFiles(files)
            }
          }}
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
            disabled={!busy && !value.trim() && attachments.length === 0}
            aria-label={busy ? 'Stop' : 'Send'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-brand-red text-white transition-all duration-200 hover:bg-brand-red-600 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          >
            {busy ? <Square className="h-3.5 w-3.5 fill-current" /> : <ArrowUp className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-1.5">
        <div className="flex items-center gap-0.5" role="group" aria-label="Reply language">
          {LANGUAGE_CHOICES.map(({ code, label, hint }) => (
            <button
              key={code}
              type="button"
              onClick={() => onLanguageChange(code)}
              aria-pressed={language === code}
              title={hint}
              className={`rounded-full px-2 py-1 text-[10.5px] font-semibold tracking-[0.08em] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red ${
                language === code ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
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
