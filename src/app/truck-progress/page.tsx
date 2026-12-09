'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, Search, Truck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TransferBadge } from '@/components/TransferBadge'
import { cn } from '@/lib/utils'
import {
  currentPaceHoursPerWeek,
  formatProjectionDate,
  PACE_PRESETS,
  parsePaceHours,
  projectPracticalFinish,
  weeksLeftLabel,
} from '@/lib/truck-finish-projection'
import {
  practicalBarParts,
  TRUCK_PROGRESS_STATUSES,
  TRUCK_PROGRESS_STATUS_LABEL,
  type TruckPracticalStatus,
  type TruckProgressPayload,
  type TruckProgressStudent,
} from '@/lib/truck-practical-progress'

type SortKey = 'most' | 'least' | 'name' | 'next' | 'finish'
type PaceChoice = 'student' | number

function paceText(hours: number): string {
  return Number.isInteger(hours) ? String(hours) : String(hours)
}

function chosenPace(student: TruckProgressStudent, choice: PaceChoice, now: Date): number | null {
  if (typeof choice === 'number') return choice
  if (student.plannedHoursPerWeek != null) return student.plannedHoursPerWeek
  return currentPaceHoursPerWeek(student.signedClassStarts, now)
}

const statusTone: Record<TruckPracticalStatus, string> = {
  not_started: 'border-border bg-muted text-muted-foreground',
  in_progress: 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200',
  ready_for_road_test: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200',
  retake_needed: 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-100',
  retake_booked: 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100',
  done: 'border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950/30 dark:text-green-200',
}

function torontoDay(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(iso))
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function addDays(ymd: string, days: number): string {
  const [year, month, day] = ymd.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return date.toISOString().slice(0, 10)
}

function formatWhen(iso: string, now: Date): string {
  const day = torontoDay(iso)
  const today = torontoDay(now.toISOString())
  const time = new Date(iso).toLocaleTimeString('en-CA', {
    timeZone: 'America/Toronto',
    hour: 'numeric',
    minute: '2-digit',
  })
  if (day === today) return `Today, ${time}`
  if (day === addDays(today, 1)) return `Tomorrow, ${time}`
  const date = new Date(iso).toLocaleDateString('en-CA', {
    timeZone: 'America/Toronto',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
  return `${date}, ${time}`
}

function ProjectedFinish({
  student,
  choice,
  now,
  closures,
}: {
  student: TruckProgressStudent
  choice: PaceChoice
  now: Date
  closures: TruckProgressPayload['closures']
}) {
  const pace = chosenPace(student, choice, now)
  const projection = projectPracticalFinish({
    signedStarts: student.signedClassStarts,
    scheduledStarts: student.scheduledClassStarts,
    now,
    paceHoursPerWeek: pace,
    closures,
    roadTestAt: student.roadTestAt,
  })
  const usingSaved = choice === 'student' && student.plannedHoursPerWeek != null
  const caption = typeof choice === 'number'
    ? `at ${paceText(choice)} h/week`
    : usingSaved
      ? `saved ${paceText(student.plannedHoursPerWeek || 0)} h/week`
      : pace == null
        ? 'current pace'
        : `current ${paceText(pace)} h/week`
  return (
    <div className="min-w-0 lg:w-56 lg:shrink-0" data-testid="projected-finish">
      <p className="text-xs text-muted-foreground">Projected finish</p>
      <p className="font-medium tabular-nums">{projection.finishDate ? formatProjectionDate(projection.finishDate) : 'Not enough data'}</p>
      <p className="text-xs text-muted-foreground">
        {projection.finished
          ? 'Hours complete'
          : projection.remainingHours === 0 && projection.finishDate
            ? 'Already booked'
            : projection.weeksLeft != null && pace != null
              ? weeksLeftLabel(projection.weeksLeft, pace)
              : caption}
        {choice === 'student' && projection.weeksLeft != null ? (usingSaved ? ' · saved plan' : ' · recent pace') : ''}
      </p>
      {projection.afterRoadTest && (
        <Badge variant="outline" data-testid="after-road-test" className="mt-1 border-amber-300 bg-amber-50 text-amber-950">
          <AlertTriangle className="h-3 w-3" /> After road test
        </Badge>
      )}
    </div>
  )
}

function ProgressBar({ student }: { student: TruckProgressStudent }) {
  const parts = practicalBarParts(student.done, student.booked, student.programTotal)
  const width = (count: number) => `${(count / student.programTotal) * 100}%`
  return (
    <div
      className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={student.programTotal}
      aria-valuenow={Math.min(student.done, student.programTotal)}
      aria-label={`${student.done} done, ${student.booked} booked, of ${student.programTotal} practical classes`}
      data-testid="truck-progress-bar"
    >
      <div className="h-full bg-green-600 dark:bg-green-500" style={{ width: width(parts.shownDone) }} />
      <div className="h-full bg-sky-300 dark:bg-sky-400" style={{ width: width(parts.shownBooked) }} />
    </div>
  )
}

export default function TruckProgressPage() {
  const now = useMemo(() => new Date(), [])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<TruckPracticalStatus | 'all'>('all')
  const [stuckOnly, setStuckOnly] = useState(false)
  const [groupId, setGroupId] = useState('all')
  const [instructorId, setInstructorId] = useState('all')
  const [sort, setSort] = useState<SortKey>('most')
  const [paceChoice, setPaceChoice] = useState<PaceChoice>('student')
  const [customPace, setCustomPace] = useState('')
  const [closureStart, setClosureStart] = useState('')
  const [closureEnd, setClosureEnd] = useState('')
  const [closureLabel, setClosureLabel] = useState('')
  const [closureMessage, setClosureMessage] = useState<string | null>(null)
  const queryClient = useQueryClient()

  const { data, isLoading, isError, refetch, isFetching } = useQuery<TruckProgressPayload>({
    queryKey: ['truck-progress'],
    queryFn: async () => {
      const res = await fetch('/api/students/truck-progress', { cache: 'no-store' })
      if (!res.ok) throw new Error('Could not load truck progress')
      return res.json()
    },
  })

  const scoped = useMemo(() => {
    const students = data?.students || []
    const q = query.trim().toLowerCase()
    const digits = q.replace(/\D/g, '')
    return students.filter(student => {
      if (groupId === '__none__' && student.groups.length > 0) return false
      if (groupId !== 'all' && groupId !== '__none__' && !student.groups.some(group => group.id === groupId)) return false
      if (instructorId !== 'all' && !student.instructorIds.includes(Number(instructorId))) return false
      if (!q) return true
      const groupNames = student.groups.map(group => group.name.toLowerCase()).join(' ')
      return student.name.toLowerCase().includes(q)
        || groupNames.includes(q)
        || (digits.length >= 3 && student.phone.includes(digits))
    })
  }, [data, query, groupId, instructorId])

  const counts = useMemo(() => {
    const tally: Record<TruckPracticalStatus, number> = {
      not_started: 0,
      in_progress: 0,
      ready_for_road_test: 0,
      retake_needed: 0,
      retake_booked: 0,
      done: 0,
    }
    let stuck = 0
    for (const student of scoped) {
      tally[student.status] += 1
      if (student.stuck) stuck += 1
    }
    return { ...tally, stuck }
  }, [scoped])

  const visible = useMemo(() => {
    const rows = scoped.filter(student => {
      if (status !== 'all' && student.status !== status) return false
      if (stuckOnly && !student.stuck) return false
      return true
    })
    const byName = (a: TruckProgressStudent, b: TruckProgressStudent) => a.name.localeCompare(b.name)
    rows.sort((a, b) => {
      if (sort === 'name') return byName(a, b)
      if (sort === 'least') return a.done - b.done || byName(a, b)
      if (sort === 'next') {
        const when = (student: TruckProgressStudent) => student.nextBookingAt ? new Date(student.nextBookingAt).getTime() : Number.POSITIVE_INFINITY
        return when(a) - when(b) || byName(a, b)
      }
      if (sort === 'finish') {
        const closures = data?.closures || []
        const finishOf = (student: TruckProgressStudent) => projectPracticalFinish({
          signedStarts: student.signedClassStarts,
          scheduledStarts: student.scheduledClassStarts,
          now,
          paceHoursPerWeek: chosenPace(student, paceChoice, now),
          closures,
          roadTestAt: student.roadTestAt,
        }).finishDate || '9999-99-99'
        return finishOf(a).localeCompare(finishOf(b)) || byName(a, b)
      }
      return b.done - a.done || byName(a, b)
    })
    return rows
  }, [scoped, status, stuckOnly, sort, paceChoice, data?.closures, now])

  const hasNoGroup = (data?.students || []).some(student => student.groups.length === 0)
  const saveClosure = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/settings/school-closures', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startDate: closureStart, endDate: closureEnd || closureStart, label: closureLabel }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || 'Could not add the closed dates')
    },
    onSuccess: async () => {
      setClosureStart('')
      setClosureEnd('')
      setClosureLabel('')
      setClosureMessage(null)
      await queryClient.invalidateQueries({ queryKey: ['truck-progress'] })
    },
    onError: (error: Error) => setClosureMessage(error.message),
  })
  const removeClosure = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/settings/school-closures/${id}`, { method: 'DELETE' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || 'Could not remove the closed dates')
    },
    onSuccess: async () => {
      setClosureMessage(null)
      await queryClient.invalidateQueries({ queryKey: ['truck-progress'] })
    },
    onError: (error: Error) => setClosureMessage(error.message),
  })

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8" data-testid="truck-progress-page">
      <div className="platform-page-heading">
        <div>
          <h1 className="flex items-center gap-2">
            <Truck className="h-7 w-7" />
            Truck progress
          </h1>
          <p>
            Practical lessons for every Class 1 student.
            {data ? ` ${data.programTotal} classes · ${data.programHours} hours.` : ''}
          </p>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-green-600" /> Done</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-sky-300 dark:bg-sky-400" /> Booked</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-muted ring-1 ring-border" /> Remaining</span>
        <details className="min-w-0">
          <summary className="cursor-pointer text-sm text-foreground">How this is counted</summary>
          <div className="mt-2 max-w-2xl space-y-1 text-sm leading-relaxed">
            <p>Done is a practical class with the student’s signature, the same rule as the truck journey. A 4 hour booking is two classes.</p>
            <p>Booked is a practical class still ahead that is not signed yet. The grey part of the bar is the rest of the {data?.programTotal ?? 25}-class program.</p>
            <p>Not started means nothing signed and nothing booked. A future booking counts as in progress. Ready for road test is all {data?.programTotal ?? 25} signed, with no exam result yet. Done means both Inspection and Practical were passed.</p>
            <p>One part short, with no later exam booked, is Retake needed. A future exam on a day after that attempt is Retake booked, including an exam booked earlier that has no part marked. It counts as covering the outstanding part. That student is not in the Retake needed filter.</p>
            <p>Stuck means the student has started, has no exam result yet, has nothing booked, and has no signed class in the last {data?.stuckDays ?? 14} days. A retake, booked or not, is not stuck.</p>
            <p>Projected finish counts signed hours as done and keeps booked lessons on their dates. Hours still left start the day after the last booked lesson, or tomorrow, at the chosen hours per week. Closed dates are skipped. Current pace needs a signed class in the last 4 weeks with at least 7 days since the first of those classes.</p>
          </div>
        </details>
      </div>

      {data?.liveCalendar === 'unavailable' && (
        <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          The live calendar did not respond. Booked lessons are from the last saved copy.
        </p>
      )}

      <div className="mb-4 flex flex-col gap-2" data-testid="pace-picker">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">Plan at</span>
          <Button
            type="button"
            size="sm"
            variant={paceChoice === 'student' ? 'default' : 'outline'}
            aria-pressed={paceChoice === 'student'}
            onClick={() => { setPaceChoice('student'); setCustomPace('') }}
          >
            Saved or current
          </Button>
          {PACE_PRESETS.map(hours => (
            <Button
              key={hours}
              type="button"
              size="sm"
              variant={paceChoice === hours ? 'default' : 'outline'}
              aria-pressed={paceChoice === hours}
              onClick={() => { setPaceChoice(hours); setCustomPace('') }}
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
            value={customPace}
            aria-label="Custom hours per week for every student"
            placeholder="Custom"
            className="w-28"
            onChange={event => {
              const next = event.target.value
              setCustomPace(next)
              const parsed = parsePaceHours(next)
              if (parsed != null) setPaceChoice(parsed)
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">This pace is only for this screen. It does not change anyone’s saved plan or their bookings.</p>
      </div>

      <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter by status">
        {TRUCK_PROGRESS_STATUSES.map(key => {
          const selected = status === key
          return (
            <button
              key={key}
              type="button"
              aria-pressed={selected}
              data-testid={`status-${key}`}
              onClick={() => setStatus(selected ? 'all' : key)}
              className={cn(
                'inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3 text-sm font-medium transition-colors',
                statusTone[key],
                selected && 'ring-2 ring-foreground',
              )}
            >
              {TRUCK_PROGRESS_STATUS_LABEL[key]}
              <span className="tabular-nums">{counts[key]}</span>
            </button>
          )
        })}
        <button
          type="button"
          aria-pressed={stuckOnly}
          data-testid="status-stuck"
          onClick={() => setStuckOnly(value => !value)}
          className={cn(
            'inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-3 text-sm font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100',
            stuckOnly && 'ring-2 ring-foreground',
          )}
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          Stuck
          <span className="tabular-nums">{counts.stuck}</span>
        </button>
      </div>

      <div className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Search name, phone, or group"
            aria-label="Search truck students"
            className="pl-9"
          />
        </div>
        <Select value={groupId} onValueChange={setGroupId}>
          <SelectTrigger className="w-full" aria-label="Filter by group">
            <SelectValue placeholder="All groups" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All groups</SelectItem>
            {hasNoGroup && <SelectItem value="__none__">No group</SelectItem>}
            {(data?.groups || []).map(group => (
              <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(data?.instructors.length || 0) > 0 && (
          <Select value={instructorId} onValueChange={setInstructorId}>
            <SelectTrigger className="w-full" aria-label="Filter by instructor">
              <SelectValue placeholder="All instructors" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All instructors</SelectItem>
              {data!.instructors.map(instructor => (
                <SelectItem key={instructor.id} value={String(instructor.id)}>{instructor.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={sort} onValueChange={value => setSort(value as SortKey)}>
          <SelectTrigger className="w-full" aria-label="Sort students">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="most">Most done</SelectItem>
            <SelectItem value="least">Least done</SelectItem>
            <SelectItem value="name">Name</SelectItem>
            <SelectItem value="next">Next lesson</SelectItem>
            <SelectItem value="finish">Projected finish</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <details className="mb-5 rounded-xl border bg-card p-4" data-testid="school-closures">
        <summary className="cursor-pointer text-sm font-medium">Closed dates</summary>
        <p className="mt-2 text-sm text-muted-foreground">Unbooked hours skip these days. Lessons already on the calendar stay where they are.</p>
        <ul className="mt-3 space-y-2">
          {(data?.closures || []).length === 0 && <li className="text-sm text-muted-foreground">No closed dates.</li>}
          {(data?.closures || []).map(closure => (
            <li key={closure.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{closure.label || 'Closed'} · {closure.startDate}{closure.endDate !== closure.startDate ? ` to ${closure.endDate}` : ''}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => removeClosure.mutate(closure.id)}>Remove</Button>
            </li>
          ))}
        </ul>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <Input type="date" aria-label="Closure start" value={closureStart} onChange={event => setClosureStart(event.target.value)} />
          <Input type="date" aria-label="Closure end" value={closureEnd} onChange={event => setClosureEnd(event.target.value)} />
          <Input aria-label="Closure label" placeholder="Label" value={closureLabel} onChange={event => setClosureLabel(event.target.value)} />
          <Button type="button" onClick={() => saveClosure.mutate()} disabled={!closureStart || saveClosure.isPending}>Add</Button>
        </div>
        {closureMessage && <p className="mt-2 text-sm text-destructive">{closureMessage}</p>}
      </details>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          Loading truck students…
        </div>
      ) : isError ? (
        <div className="rounded-xl border border-dashed px-4 py-12 text-center">
          <p className="font-medium">Truck progress could not be loaded.</p>
          <Button type="button" variant="outline" className="mt-4" onClick={() => refetch()}>Try again</Button>
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-12 text-center text-muted-foreground">
          {data && data.students.length === 0 ? 'No truck students yet.' : 'No students match these filters.'}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {visible.length} {visible.length === 1 ? 'student' : 'students'}
            {isFetching ? ' · refreshing' : ''}
          </p>
          <ul className="space-y-3">
            {visible.map(student => (
              <li key={student.id} data-testid="truck-progress-row" className="rounded-xl border bg-card p-4">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                  <div className="min-w-0 md:w-72 md:shrink-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {student.profileHref ? (
                        <Link href={student.profileHref} className="font-medium underline-offset-4 hover:underline">
                          {student.name}
                        </Link>
                      ) : (
                        <span className="font-medium">{student.name}</span>
                      )}
                      {student.transfer && <TransferBadge />}
                      {student.stuck && (
                        <Badge
                          variant="outline"
                          data-testid="stuck-flag"
                          title={`Nothing booked, and no signed practical class in the last ${data?.stuckDays ?? 14} days.`}
                          className="border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          Stuck
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 truncate text-sm text-muted-foreground">
                      {student.groups.length ? student.groups.map(group => group.name).join(', ') : 'No group'}
                    </p>
                    {student.status === 'retake_booked' && student.retakeBookedLabel ? (
                      <span className={cn('mt-2 inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', statusTone.retake_booked)} data-testid="retake-booked-badge">
                        {student.retakeBookedLabel}
                      </span>
                    ) : (
                      <span className={cn('mt-2 inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', statusTone[student.status])}>
                        {TRUCK_PROGRESS_STATUS_LABEL[student.status]}
                      </span>
                    )}
                    {student.examBadge && student.status !== 'retake_booked' && (
                      <span className={cn('mt-2 ms-2 inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', student.status === 'done' ? statusTone.done : statusTone.retake_needed)}>
                        {student.examBadge}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <p className="text-sm tabular-nums">
                        <span className="font-medium">{student.done} done</span>
                        <span className="text-muted-foreground"> · {student.booked} booked</span>
                      </p>
                      <p className="text-xs tabular-nums text-muted-foreground">{student.programTotal} classes</p>
                    </div>
                    <ProgressBar student={student} />
                    <div className="mt-2 flex flex-col gap-0.5 text-sm text-muted-foreground sm:flex-row sm:flex-wrap sm:gap-x-4">
                      <p>
                        {student.nextBookingKind === 'retake_exam' && student.nextBookingAt
                          ? `Retake exam ${formatWhen(student.nextBookingAt, now)}`
                          : student.nextLessonAt
                            ? `Next lesson ${formatWhen(student.nextLessonAt, now)}`
                            : 'No lesson booked'}
                        {student.instructorName ? ` · ${student.instructorName}` : ''}
                      </p>
                      {student.roadTestAt && student.nextBookingKind !== 'retake_exam' && (
                        <p>
                          {student.roadTestUpcoming ? 'Road test' : 'Road test held'} {formatWhen(student.roadTestAt, now)}
                        </p>
                      )}
                    </div>
                    {student.unsignedPast > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {student.unsignedPast} past {student.unsignedPast === 1 ? 'lesson has' : 'lessons have'} no signature
                      </p>
                    )}
                  </div>
                  <ProjectedFinish student={student} choice={paceChoice} now={now} closures={data?.closures || []} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </main>
  )
}
