'use client'

import { AnimatePresence, motion } from 'motion/react'
import { ArrowUpRight, Ban, FileText, ImageIcon, Volume2, VolumeX } from 'lucide-react'
import { ThinkingLoader } from '@/components/affectui/thinking-loader'
import { ToolCallCard, ToolCallGroup } from '@/components/affectui/tool-call-card'
import { ActionCard } from './action-card'
import { AgentDashboard } from './agent-dashboard'
import { AnswerMarkdown } from './answer-markdown'
import { ConfirmCard } from './confirm-card'
import { FileCard } from './file-card'
import { TaskStepsCard } from './task-steps-card'
import { ToolIcon } from './tool-icon'
import { fileOf, toTranscript, type ToolStep } from '@/lib/agent/transcript'
import { directionOf } from '@/lib/agent/language'
import type { AgentRunState, AgentStep } from '@/lib/agent/types'

const EASE = [0.22, 1, 0.36, 1] as const

/** A function, not a component: ToolCallGroup reads its children's props directly. */
function toolCard(step: ToolStep) {
  return (
    <ToolCallCard
      key={step.id}
      name={step.name}
      summary={step.summary}
      icon={<ToolIcon icon={step.icon} />}
      status={step.status === 'running' ? 'running' : step.status === 'error' ? 'error' : 'success'}
      args={step.args}
      result={step.result}
      error={step.error}
      startedAt={step.startedAt}
      duration={step.duration}
      openOnError
    />
  )
}

function UserTurn({ step }: { step: Extract<AgentStep, { kind: 'user' }> }) {
  return (
    <div className="flex justify-end">
      {/* text-white explicitly: the surface is brand-red, and relying on a
          *-foreground token here is how this goes invisible. */}
      <div
        dir={directionOf(step.text)}
        className="max-w-[min(85%,520px)] rounded-2xl rounded-br-md bg-brand-red px-4 py-2.5 text-[14.5px] leading-[1.5] text-white"
      >
        {step.text}
        {step.attachments && step.attachments.length > 0 ? (
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Attached files">
            {step.attachments.map((file, index) => (
              <li
                key={`${file.name}-${index}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-white/15 px-2 py-1 text-[12px]"
              >
                {file.kind === 'image' ? <ImageIcon className="h-3 w-3 shrink-0" /> : <FileText className="h-3 w-3 shrink-0" />}
                <span className="truncate">{file.name}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  )
}

function AnswerTurn({
  step,
  speakEnabled,
  speaking,
  onSpeak,
  onStopSpeaking,
  onAction,
}: {
  step: Extract<AgentStep, { kind: 'answer' }>
  speakEnabled: boolean
  speaking: boolean
  onSpeak: (text: string) => void
  onStopSpeaking: () => void
  onAction: (text: string) => void
}) {
  return (
    <div className="space-y-3">
      <div
        dir={directionOf(step.markdown)}
        className="rounded-2xl border border-border bg-card px-4 py-3 text-[14.5px] text-card-foreground"
      >
        <AnswerMarkdown markdown={step.markdown} />
        {step.streaming ? null : (
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={() => (speaking ? onStopSpeaking() : onSpeak(step.markdown))}
              aria-label={speaking ? 'Stop reading aloud' : 'Read this answer aloud'}
              className="inline-flex h-7 items-center gap-1.5 rounded-full px-2 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red"
            >
              {speaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              {speaking ? 'Stop' : speakEnabled ? 'Replay' : 'Read aloud'}
            </button>
          </div>
        )}
      </div>

      {step.suggestions && step.suggestions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {step.suggestions.map(suggestion => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onAction(suggestion)}
              className="group inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-card-foreground transition-colors duration-200 hover:border-brand-red hover:text-brand-red active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              {suggestion}
              <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function AgentRunView({
  state,
  busy,
  speakEnabled,
  speaking,
  onSpeak,
  onStopSpeaking,
  onAction,
  onDecide,
}: {
  state: AgentRunState
  busy: boolean
  speakEnabled: boolean
  speaking: boolean
  onSpeak: (text: string) => void
  onStopSpeaking: () => void
  onAction: (text: string) => void
  onDecide: (token: string, decision: 'approved' | 'rejected') => void
}) {
  const transcript = toTranscript(state.steps)

  return (
    <div className="space-y-4">
      <AnimatePresence initial={false}>
        {transcript.map(item =>
          item.kind === 'tools' ? (
            <motion.div
              key={item.id}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: EASE }}
            >
              <ToolCallGroup
                label={`Checked ${item.steps.length} things`}
                runningLabel={item.steps.find(step => step.status === 'running')?.summary || 'Working…'}
              >
                {item.steps.map(toolCard)}
              </ToolCallGroup>
            </motion.div>
          ) : (
            <TranscriptStep
              key={item.step.id}
              step={item.step}
              busy={busy}
              speakEnabled={speakEnabled}
              speaking={speaking}
              onSpeak={onSpeak}
              onStopSpeaking={onStopSpeaking}
              onAction={onAction}
              onDecide={onDecide}
            />
          ),
        )}
      </AnimatePresence>
    </div>
  )
}

function TranscriptStep({
  step,
  busy,
  speakEnabled,
  speaking,
  onSpeak,
  onStopSpeaking,
  onAction,
  onDecide,
}: {
  step: AgentStep
  busy: boolean
  speakEnabled: boolean
  speaking: boolean
  onSpeak: (text: string) => void
  onStopSpeaking: () => void
  onAction: (text: string) => void
  onDecide: (token: string, decision: 'approved' | 'rejected') => void
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: EASE }}
    >
      {step.kind === 'user' ? <UserTurn step={step} /> : null}

      {step.kind === 'thinking' ? (
        <ThinkingLoader
          phases={step.phases}
          done={step.done}
          variant="pill"
          size="sm"
          doneLabel={seconds => `Worked for ${seconds}s`}
        />
      ) : null}

      {step.kind === 'tool' ? (
        <div className="space-y-2">
          {step.status === 'awaiting-confirmation' && step.confirm ? (
            <ConfirmCard
              confirm={step.confirm}
              busy={busy}
              onDecide={decision => onDecide(step.confirm!.token, decision)}
            />
          ) : step.status === 'rejected' ? (
            <p className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-[12.5px] text-muted-foreground">
              <Ban className="h-3.5 w-3.5" />
              You said no{step.confirm?.title ? ` to “${step.confirm.title}”` : ''} — nothing was changed.
            </p>
          ) : fileOf(step) ? (
            <FileCard file={fileOf(step)!} label={step.summary} />
          ) : step.confirm ? (
            <ActionCard step={step} />
          ) : (
            toolCard(step)
          )}
        </div>
      ) : null}

      {step.kind === 'dashboard' ? <AgentDashboard spec={step.spec} /> : null}

      {step.kind === 'plan' ? <TaskStepsCard plan={step.plan} live={busy} /> : null}

      {step.kind === 'answer' ? (
        <AnswerTurn
          step={step}
          speakEnabled={speakEnabled}
          speaking={speaking}
          onSpeak={onSpeak}
          onStopSpeaking={onStopSpeaking}
          onAction={onAction}
        />
      ) : null}
    </motion.div>
  )
}
