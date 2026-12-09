/**
 * Projected finish date for the Class 1 practical program.
 *
 * The program is 50 hours: CLASS1_PRACTICAL_CLASS_COUNT classes of 2 hours.
 * Signed classes count as hours already done. Future classes that are booked
 * and not signed keep their real calendar dates. Hours still left after those
 * bookings are spread at a pace (hours per open day = pace / 7), starting the
 * day after the last booked lesson, or tomorrow when nothing is booked ahead.
 *
 * A staff closure (a date range) is not an open day. Booked lessons are not
 * moved off a closure; only the unbooked remainder skips those dates.
 *
 * Current pace is the signed hours in the last 28 days, divided by the weeks
 * from the earliest of those classes to now. Fewer than 7 days of that span,
 * or no signed class in the window, is not enough data.
 */

import { CLASS1_PRACTICAL_CLASS_HOURS, CLASS1_PRACTICAL_HOURS } from '@/lib/practical-classes'

export const TRUCK_PROGRAM_HOURS = CLASS1_PRACTICAL_HOURS
export const TRUCK_CLASS_HOURS = CLASS1_PRACTICAL_CLASS_HOURS
export const CURRENT_PACE_DAYS = 28
export const CURRENT_PACE_MIN_DAYS = 7
export const PACE_PRESETS = [4, 6, 8, 10, 12] as const
export const MIN_PACE_HOURS = 0.5
export const MAX_PACE_HOURS = 40

export interface ClosureRange {
  startDate: string
  endDate: string
}

export interface FinishProjection {
  signedHours: number
  bookedHours: number
  /** Hours of the 50 that future bookings cover. */
  bookedHoursCounted: number
  remainingHours: number
  /** YYYY-MM-DD in America/Toronto. Null when a pace is required and missing. */
  finishDate: string | null
  finished: boolean
  /** Unbooked hours divided by the pace. Null when there is no pace or nothing left to schedule. */
  weeksLeft: number | null
  paceHoursPerWeek: number | null
  afterRoadTest: boolean
}

export function torontoDay(instant: Date | string): string {
  const date = typeof instant === 'string' ? new Date(instant) : instant
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function addDays(ymd: string, days: number): string {
  const [year, month, day] = ymd.split('-').map(Number)
  const date = new Date(Date.UTC(year, (month || 1) - 1, (day || 1) + days))
  return date.toISOString().slice(0, 10)
}

export function formatProjectionDate(ymd: string): string {
  const [year, month, day] = ymd.split('-').map(Number)
  if (!year || !month || !day) return ymd
  return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-CA', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function roundPace(hours: number): number {
  return Math.round(hours * 10) / 10
}

export function parsePaceHours(value: unknown): number | null {
  const hours = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN
  if (!Number.isFinite(hours)) return null
  const rounded = roundPace(hours)
  if (rounded < MIN_PACE_HOURS || rounded > MAX_PACE_HOURS) return null
  return rounded
}

function timeOf(iso: string): number {
  const ms = new Date(iso).getTime()
  return Number.isFinite(ms) ? ms : Number.NaN
}

function dayClosed(ymd: string, closures: ClosureRange[]): boolean {
  return closures.some(range => range.startDate <= ymd && ymd <= range.endDate)
}

/** Signed hours per week over the recent window. Null means not enough data. */
export function currentPaceHoursPerWeek(signedStarts: string[], now: Date): number | null {
  const nowMs = now.getTime()
  const windowStart = nowMs - CURRENT_PACE_DAYS * 24 * 60 * 60 * 1000
  const inWindow = signedStarts
    .map(timeOf)
    .filter(ms => ms <= nowMs && ms >= windowStart)
    .sort((a, b) => a - b)
  if (inWindow.length === 0) return null
  const spanMs = nowMs - inWindow[0]
  if (spanMs < CURRENT_PACE_MIN_DAYS * 24 * 60 * 60 * 1000) return null
  const weeks = spanMs / (7 * 24 * 60 * 60 * 1000)
  const hours = inWindow.length * TRUCK_CLASS_HOURS
  return roundPace(hours / weeks)
}

export function weeksLeftLabel(weeks: number, pace: number): string {
  const shownWeeks = Number.isInteger(weeks) ? String(weeks) : roundPace(weeks).toFixed(1).replace(/\.0$/, '')
  const shownPace = Number.isInteger(pace) ? String(pace) : String(roundPace(pace))
  return `${shownWeeks} ${shownWeeks === '1' ? 'week' : 'weeks'} left at ${shownPace} h/week`
}

export function projectPracticalFinish(input: {
  signedStarts: string[]
  scheduledStarts: string[]
  now: Date
  paceHoursPerWeek: number | null
  closures?: ClosureRange[]
  roadTestAt?: string | null
}): FinishProjection {
  const closures = (input.closures || []).filter(range => /^\d{4}-\d{2}-\d{2}$/.test(range.startDate) && /^\d{4}-\d{2}-\d{2}$/.test(range.endDate) && range.startDate <= range.endDate)
  const signed = input.signedStarts.filter(start => Number.isFinite(timeOf(start)))
  const signedHours = Math.min(TRUCK_PROGRAM_HOURS, signed.length * TRUCK_CLASS_HOURS)
  const scheduled = input.scheduledStarts
    .filter(start => Number.isFinite(timeOf(start)))
    .slice()
    .sort((a, b) => timeOf(a) - timeOf(b))
  const bookedHours = scheduled.length * TRUCK_CLASS_HOURS
  const pace = input.paceHoursPerWeek != null && input.paceHoursPerWeek > 0 ? input.paceHoursPerWeek : null

  const roadDay = input.roadTestAt && Number.isFinite(timeOf(input.roadTestAt)) ? torontoDay(input.roadTestAt) : null
  const after = (finish: string | null) => !!finish && !!roadDay && finish > roadDay

  if (signedHours >= TRUCK_PROGRAM_HOURS) {
    const last = signed.slice().sort((a, b) => timeOf(a) - timeOf(b)).at(-1) || null
    const finishDate = last ? torontoDay(last) : torontoDay(input.now)
    return {
      signedHours,
      bookedHours,
      bookedHoursCounted: 0,
      remainingHours: 0,
      finishDate,
      finished: true,
      weeksLeft: null,
      paceHoursPerWeek: pace,
      afterRoadTest: after(finishDate),
    }
  }

  let needed = TRUCK_PROGRAM_HOURS - signedHours
  let completing: string | null = null
  let counted = 0
  for (const start of scheduled) {
    if (needed <= 0) break
    needed -= TRUCK_CLASS_HOURS
    counted += TRUCK_CLASS_HOURS
    completing = start
  }
  const remainingHours = Math.max(0, needed)

  if (remainingHours === 0 && completing) {
    const finishDate = torontoDay(completing)
    return {
      signedHours,
      bookedHours,
      bookedHoursCounted: counted,
      remainingHours: 0,
      finishDate,
      finished: false,
      weeksLeft: null,
      paceHoursPerWeek: pace,
      afterRoadTest: after(finishDate),
    }
  }

  if (pace == null) {
    return {
      signedHours,
      bookedHours,
      bookedHoursCounted: counted,
      remainingHours,
      finishDate: null,
      finished: false,
      weeksLeft: null,
      paceHoursPerWeek: null,
      afterRoadTest: false,
    }
  }

  const lastScheduled = scheduled.at(-1) || null
  let day = lastScheduled ? addDays(torontoDay(lastScheduled), 1) : addDays(torontoDay(input.now), 1)
  const daily = pace / 7
  let placed = 0
  let finishDate = day
  for (let guard = 0; guard < 366 * 8; guard += 1) {
    if (!dayClosed(day, closures)) {
      placed += daily
      finishDate = day
      if (placed >= remainingHours - 1e-9) break
    }
    day = addDays(day, 1)
  }

  return {
    signedHours,
    bookedHours,
    bookedHoursCounted: counted,
    remainingHours,
    finishDate,
    finished: false,
    weeksLeft: roundPace(remainingHours / pace),
    paceHoursPerWeek: pace,
    afterRoadTest: after(finishDate),
  }
}
