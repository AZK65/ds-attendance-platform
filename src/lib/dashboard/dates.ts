/** Calendar helpers for the owner dashboard. Days are America/Toronto. */

export const DASHBOARD_TZ = 'America/Toronto'

export type DatePreset =
  | 'this-month'
  | 'last-month'
  | 'last-3'
  | 'last-6'
  | 'last-12'
  | 'this-year'
  | 'custom'

export interface DateRange {
  preset: DatePreset
  start: string
  end: string
  label: string
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function torontoToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DASHBOARD_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export function monthKey(isoDate: string): string {
  return isoDate.slice(0, 7)
}

export function monthLabel(key: string, withYear = false): string {
  const month = Number(key.slice(5, 7))
  const name = MONTHS[month - 1] || key
  return withYear ? `${name} ${key.slice(0, 4)}` : name
}

export function addMonths(key: string, delta: number): string {
  const year = Number(key.slice(0, 4))
  const month = Number(key.slice(5, 7)) - 1 + delta
  const date = new Date(Date.UTC(year, month, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Calendar day `months` before the given Toronto day. */
export function monthsBefore(isoDate: string, months: number): string {
  const year = Number(isoDate.slice(0, 4))
  const month = Number(isoDate.slice(5, 7))
  const day = Number(isoDate.slice(8, 10))
  const date = new Date(Date.UTC(year, month - 1 - months, day))
  return date.toISOString().slice(0, 10)
}

export function startOfMonth(key: string): string {
  return `${key}-01`
}

export function endOfMonth(key: string): string {
  const next = addMonths(key, 1)
  const date = new Date(`${next}-01T00:00:00Z`)
  date.setUTCDate(0)
  return date.toISOString().slice(0, 10)
}

export function monthsBetween(start: string, end: string): string[] {
  const keys: string[] = []
  let cursor = monthKey(start)
  const last = monthKey(end)
  while (cursor <= last) {
    keys.push(cursor)
    cursor = addMonths(cursor, 1)
    if (keys.length > 36) break
  }
  return keys
}

function shiftDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Monday–Sunday week that contains the given Toronto day. */
export function weekBounds(isoDate: string): { start: string; end: string } {
  const date = new Date(`${isoDate}T12:00:00Z`)
  const weekday = date.getUTCDay()
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday
  const start = shiftDays(isoDate, mondayOffset)
  return { start, end: shiftDays(start, 6) }
}

export function formatDayRange(start: string, end: string): string {
  const startMonth = monthLabel(monthKey(start))
  const endMonth = monthLabel(monthKey(end))
  const startDay = Number(start.slice(8, 10))
  const endDay = Number(end.slice(8, 10))
  if (startMonth === endMonth) return `${startMonth} ${startDay} – ${endMonth} ${endDay}`
  return `${startMonth} ${startDay} – ${endMonth} ${endDay}`
}

export function resolveDateRange(
  preset: string | null,
  customStart: string | null,
  customEnd: string | null,
  now = new Date(),
): DateRange {
  const today = torontoToday(now)
  const thisMonth = monthKey(today)
  const chosen = (preset || 'this-year') as DatePreset

  if (chosen === 'custom' && customStart && customEnd && customStart <= customEnd) {
    return {
      preset: 'custom',
      start: customStart,
      end: customEnd,
      label: `${customStart} – ${customEnd}`,
    }
  }

  if (chosen === 'this-month') {
    return { preset: chosen, start: startOfMonth(thisMonth), end: today, label: monthLabel(thisMonth, true) }
  }
  if (chosen === 'last-month') {
    const key = addMonths(thisMonth, -1)
    return { preset: chosen, start: startOfMonth(key), end: endOfMonth(key), label: monthLabel(key, true) }
  }
  if (chosen === 'last-3' || chosen === 'last-6' || chosen === 'last-12') {
    const count = chosen === 'last-3' ? 3 : chosen === 'last-6' ? 6 : 12
    const startKey = addMonths(thisMonth, -(count - 1))
    return {
      preset: chosen,
      start: startOfMonth(startKey),
      end: today,
      label: `${monthLabel(startKey, true)} – ${monthLabel(thisMonth, true)}`,
    }
  }

  const year = today.slice(0, 4)
  return {
    preset: 'this-year',
    start: `${year}-01-01`,
    end: today,
    label: `Jan – ${monthLabel(thisMonth)} ${year}`,
  }
}

export function inRange(isoDate: string | null | undefined, start: string, end: string): boolean {
  if (!isoDate) return false
  const day = isoDate.slice(0, 10)
  return day >= start && day <= end
}

export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10
}

export function previousMonthRange(now = new Date()): { start: string; end: string; key: string; label: string } {
  const key = addMonths(monthKey(torontoToday(now)), -1)
  return { start: startOfMonth(key), end: endOfMonth(key), key, label: monthLabel(key) }
}

export function currentMonthRange(now = new Date()): { start: string; end: string; key: string; label: string } {
  const today = torontoToday(now)
  const key = monthKey(today)
  return { start: startOfMonth(key), end: today, key, label: monthLabel(key) }
}
