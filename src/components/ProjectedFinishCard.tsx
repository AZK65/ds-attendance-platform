'use client'

import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  currentPaceHoursPerWeek,
  formatProjectionDate,
  PACE_PRESETS,
  parsePaceHours,
  projectPracticalFinish,
  weeksLeftLabel,
  type FinishProjection,
} from '@/lib/truck-finish-projection'
import type { TruckProgressPayload, TruckProgressStudent } from '@/lib/truck-practical-progress'

function paceText(hours: number): string {
  return Number.isInteger(hours) ? String(hours) : String(hours)
}

function shortFinishDate(ymd: string, now: Date): string {
  const [year, month, day] = ymd.split('-').map(Number)
  if (!year || !month || !day) return ymd
  const todayYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric' }).format(now))
  return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-CA', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: year === todayYear ? undefined : 'numeric',
  })
}

function FinishLines({ projection, pace }: { projection: FinishProjection; pace: number | null }) {
  if (projection.finished) {
    return <p className="text-sm text-muted-foreground">Practical hours are complete{projection.finishDate ? ` · last class ${formatProjectionDate(projection.finishDate)}` : ''}.</p>
  }
  if (projection.remainingHours === 0 && projection.finishDate) {
    return <p className="text-sm text-muted-foreground">The remaining hours are already booked.</p>
  }
  if (projection.finishDate && pace != null && projection.weeksLeft != null) {
    return <p className="text-sm text-muted-foreground">{weeksLeftLabel(projection.weeksLeft, pace)}</p>
  }
  return <p className="text-sm text-muted-foreground">Not enough data to project a date.</p>
}

export function ProjectedFinishSection({ studentId }: { studentId: string }) {
  const queryClient = useQueryClient()
  const now = useMemo(() => new Date(), [])
  const [open, setOpen] = useState(false)
  const [override, setOverride] = useState<number | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const roster = useQuery<TruckProgressPayload>({
    queryKey: ['truck-progress'],
    queryFn: async () => {
      const res = await fetch('/api/students/truck-progress', { cache: 'no-store' })
      if (!res.ok) throw new Error('Could not load practical progress')
      return res.json()
    },
  })

  const student: TruckProgressStudent | null = useMemo(() => {
    const id = Number(studentId)
    return roster.data?.students.find(row => row.externalStudentId === id) ?? null
  }, [roster.data, studentId])

  const savedPace = student?.plannedHoursPerWeek ?? null
  const pace = override ?? savedPace ?? 8
  const presetSelected = (PACE_PRESETS as readonly number[]).includes(pace) && draft == null
  const closures = roster.data?.closures || []
  const currentPace = student ? currentPaceHoursPerWeek(student.signedClassStarts, now) : null
  const selected = projectPracticalFinish({
    signedStarts: student?.signedClassStarts || [],
    scheduledStarts: student?.scheduledClassStarts || [],
    now,
    paceHoursPerWeek: pace,
    closures,
    roadTestAt: student?.roadTestAt,
  })
  const atCurrent = projectPracticalFinish({
    signedStarts: student?.signedClassStarts || [],
    scheduledStarts: student?.scheduledClassStarts || [],
    now,
    paceHoursPerWeek: currentPace,
    closures,
    roadTestAt: student?.roadTestAt,
  })
  const atSaved = savedPace == null ? null : projectPracticalFinish({
    signedStarts: student?.signedClassStarts || [],
    scheduledStarts: student?.scheduledClassStarts || [],
    now,
    paceHoursPerWeek: savedPace,
    closures,
    roadTestAt: student?.roadTestAt,
  })

  const save = useMutation({
    mutationFn: async (hoursPerWeek: number | null) => {
      const res = await fetch(`/api/students/${studentId}/practical-pace`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hoursPerWeek }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || 'Could not save the planned pace')
      return body as { hoursPerWeek: number | null }
    },
    onSuccess: async (body) => {
      setMessage(body.hoursPerWeek == null ? 'Planned pace cleared.' : `Planned pace saved at ${paceText(body.hoursPerWeek)} h/week.`)
      await queryClient.invalidateQueries({ queryKey: ['truck-progress'] })
    },
    onError: (error: Error) => setMessage(error.message),
  })

  const choose = (hours: number) => {
    setOverride(hours)
    setDraft(null)
    setMessage(null)
  }

  const collapsed = roster.isLoading
    ? 'Projected finish'
    : !student
      ? 'Projected finish'
      : atCurrent.finished && atCurrent.finishDate
        ? `Projected finish: ${shortFinishDate(atCurrent.finishDate, now)} (complete)`
        : currentPace != null && atCurrent.finishDate
          ? `Projected finish: ${shortFinishDate(atCurrent.finishDate, now)} (current pace)`
          : 'Projected finish: not enough data'

  return (
    <section className="border-t pt-4" data-testid="projected-finish-section">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
        data-testid="projected-finish-toggle"
        onClick={() => setOpen(value => !value)}
      >
        <span className="text-sm font-medium">{collapsed}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="mt-4 space-y-4">
          {roster.isLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading practical hours
            </div>
          ) : roster.isError || !student ? (
            <p className="text-sm text-muted-foreground">Practical progress for this student could not be loaded.</p>
          ) : (
            <>
              <div>
                <p className="text-lg font-semibold tabular-nums" data-testid="projected-finish-date">
                  {selected.finishDate ? formatProjectionDate(selected.finishDate) : 'Not enough data'}
                </p>
                <FinishLines projection={selected} pace={pace} />
                {selected.afterRoadTest && (
                  <Badge variant="outline" data-testid="after-road-test" className="mt-2 border-amber-300 bg-amber-50 text-amber-950">
                    <AlertTriangle className="h-3 w-3" /> After the booked road test
                  </Badge>
                )}
              </div>

              <div className="flex flex-wrap gap-2" role="group" aria-label="Hours per week">
                {PACE_PRESETS.map(hours => (
                  <Button
                    key={hours}
                    type="button"
                    size="sm"
                    variant={presetSelected && pace === hours ? 'default' : 'outline'}
                    aria-pressed={presetSelected && pace === hours}
                    onClick={() => choose(hours)}
                  >
                    {hours} h
                  </Button>
                ))}
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0.5}
                  max={40}
                  step={0.5}
                  value={draft ?? (presetSelected ? '' : String(pace))}
                  aria-label="Custom hours per week"
                  placeholder="Custom"
                  className="w-28"
                  onChange={event => {
                    const next = event.target.value
                    setDraft(next)
                    const parsed = parsePaceHours(next)
                    if (parsed != null) setOverride(parsed)
                    setMessage(null)
                  }}
                />
              </div>

              <div className="space-y-1 text-sm">
                <p data-testid="current-pace">
                  {currentPace == null || !atCurrent.finishDate
                    ? 'Current pace: not enough data'
                    : `At current pace (${paceText(currentPace)} h/week): ${formatProjectionDate(atCurrent.finishDate)}`}
                </p>
                {savedPace != null && atSaved?.finishDate && (
                  <p data-testid="saved-pace">
                    Planned pace ({paceText(savedPace)} h/week): {formatProjectionDate(atSaved.finishDate)}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => save.mutate(pace)} disabled={save.isPending}>
                  {save.isPending ? 'Saving…' : 'Save planned pace'}
                </Button>
                {savedPace != null && (
                  <Button type="button" size="sm" variant="outline" onClick={() => save.mutate(null)} disabled={save.isPending}>
                    Clear
                  </Button>
                )}
              </div>
              {message && <p className={cn('text-sm', message.includes('saved') || message.includes('cleared') ? 'text-muted-foreground' : 'text-destructive')}>{message}</p>}
            </>
          )}
        </div>
      )}
    </section>
  )
}
