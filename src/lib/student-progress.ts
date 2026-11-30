// Where a Class 5 student stands in the program: 12 theory modules and 15
// in-car road classes. On the calendar a road class is titled "Session N" /
// "Sortie N", so a "session" is a road class, not a theory module.
//
// This logic used to live inside src/app/api/book/lookup/route.ts. It is
// moved here unchanged so the student booking portal and the staff agent
// answer "how many classes are left" from one implementation instead of two
// that could drift apart.

export const TOTAL_SORTIES = 15
export const TOTAL_MODULES = 12

const TEAMUP_BASE = 'https://api.teamup.com'
const TEAMUP_LOOKBACK_DAYS = 365

function isCompleted(date: string | null | undefined): boolean {
  return !!date && date.trim().length > 0
}

type TeamupEvent = {
  id: string
  title?: string
  notes?: string
  start_dt: string
  end_dt: string
  subcalendar_id?: number
  subcalendar_ids?: number[]
}

export type TeamupDebug = { events: Array<{ title?: string; start: string; nums: number[] }> }

// Extract session/road-class numbers from a Teamup event's title + notes.
// Title conventions vary. We look for things like:
//   "Class Session 14 (In-Car)"   → 14
//   "Sortie 9"                    → 9
//   "S6 Abbas" / "6 Abbas"        → 6
//   "Road 12"                     → 12
function extractSessionNumbers(ev: TeamupEvent): number[] {
  const text = `${ev.title || ''} ${ev.notes || ''}`.toLowerCase()
  const nums = new Set<number>()
  // Only explicit keywords — being permissive here caused false positives
  // (times, dates, and phone fragments were getting picked up).
  const patterns = [
    /(?:class\s*)?session\s*#?\s*(\d{1,2})/g, // "Session 14", "Class Session 14"
    /sortie\s*#?\s*(\d{1,2})/g,
    /\bpratique\s*#?\s*(\d{1,2})/g,
    /\broad\s+class\s*#?\s*(\d{1,2})/g,
  ]
  for (const p of patterns) {
    let m: RegExpExecArray | null
    while ((m = p.exec(text)) !== null) {
      const n = parseInt(m[1], 10)
      if (n >= 1 && n <= TOTAL_SORTIES) nums.add(n)
    }
  }
  return Array.from(nums)
}

export type TeamupClassScan = {
  done: number[]
  upcoming: number[]
  doneDates: Record<number, string>
  upcomingDates: Record<number, string>
}

/**
 * Road classes this student has on the Teamup calendar. `lookaheadDays` 0
 * (the default) searches up to today, which is what the booking portal has
 * always done; the staff agent passes a forward window so booked future
 * classes count as scheduled.
 */
export async function teamupClassScan(
  nameLower: string,
  phoneDigits: string,
  options: { lookaheadDays?: number; debugOut?: TeamupDebug } = {},
): Promise<TeamupClassScan> {
  const { lookaheadDays = 0, debugOut } = options
  const apiKey = process.env.TEAMUP_API_KEY || ''
  const calendarKey = process.env.TEAMUP_CALENDAR_KEY || ''
  if (!apiKey || !calendarKey) return { done: [], upcoming: [], doneDates: {}, upcomingDates: {} }

  const today = new Date()
  const rangeStart = new Date(today)
  rangeStart.setDate(rangeStart.getDate() - TEAMUP_LOOKBACK_DAYS)
  const rangeEnd = new Date(today)
  rangeEnd.setDate(rangeEnd.getDate() + Math.max(0, lookaheadDays))
  const formatDate = (d: Date) => d.toISOString().split('T')[0]

  const queries: string[] = []
  if (phoneDigits) {
    const p = phoneDigits
    queries.push(p, p.slice(-7))
    queries.push(`(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`)
    queries.push(`${p.slice(0, 3)}-${p.slice(3, 6)}-${p.slice(6)}`)
  }
  if (nameLower) queries.push(nameLower)

  // The searches do not depend on each other, so they run together: up to
  // five round trips to Teamup cost the time of the slowest one, not the sum.
  const batches = await Promise.all(
    queries.map(async (q): Promise<TeamupEvent[]> => {
      try {
        const url = `${TEAMUP_BASE}/${calendarKey}/events?startDate=${formatDate(rangeStart)}&endDate=${formatDate(rangeEnd)}&query=${encodeURIComponent(q)}`
        const res = await fetch(url, { headers: { 'Teamup-Token': apiKey } })
        if (!res.ok) return []
        const data = (await res.json()) as { events?: TeamupEvent[] }
        return data.events || []
      } catch {
        // best-effort — ignore network errors
        return []
      }
    }),
  )
  const seen = new Set<string>()
  const all: TeamupEvent[] = []
  for (const ev of batches.flat()) {
    if (!seen.has(ev.id)) {
      seen.add(ev.id)
      all.push(ev)
    }
  }

  // Confirm each match is actually this student (prevent false positives from
  // unrelated events that happened to include the query string).
  const mine = all.filter((ev) => {
    const title = (ev.title || '').toLowerCase()
    const notes = (ev.notes || '').toLowerCase()
    if (phoneDigits) {
      const d = `${title} ${notes}`.replace(/\D/g, '')
      if (d.includes(phoneDigits)) return true
    }
    if (nameLower) {
      if (title.includes(nameLower) || notes.includes(nameLower)) return true
      const parts = nameLower.split(/\s+/).filter(Boolean)
      if (parts.length >= 2 && parts.every((p) => title.includes(p) || notes.includes(p))) {
        return true
      }
    }
    return false
  })

  const done = new Set<number>()
  const upcoming = new Set<number>()
  // Track the earliest event per session number (in case of duplicates)
  const doneDates: Record<number, string> = {}
  const upcomingDates: Record<number, string> = {}
  for (const ev of mine) {
    const nums = extractSessionNumbers(ev)
    const end = new Date(ev.end_dt || ev.start_dt)
    const startIso = ev.start_dt
    if (end < today) {
      for (const n of nums) {
        done.add(n)
        if (!doneDates[n] || new Date(startIso) < new Date(doneDates[n])) {
          doneDates[n] = startIso
        }
      }
    } else {
      for (const n of nums) {
        upcoming.add(n)
        if (!upcomingDates[n] || new Date(startIso) < new Date(upcomingDates[n])) {
          upcomingDates[n] = startIso
        }
      }
    }
    if (debugOut) debugOut.events.push({ title: ev.title, start: ev.start_dt, nums })
  }
  return {
    done: Array.from(done).sort((a, b) => a - b),
    upcoming: Array.from(upcoming).sort((a, b) => a - b),
    doneDates,
    upcomingDates,
  }
}

export type StudentProgress = {
  /** Road classes 1-15. */
  completed: number[]
  scheduled: number[]
  remaining: number[]
  /** Theory modules 1-12 counted as done. */
  theoryCompleted: number[]
  sortieDates: Record<number, string>
  sortieUpcomingDates: Record<number, string>
  moduleDates: Record<number, string>
  total: number
  sources: { fromDb: number[]; fromTeamupDone: number[]; fromTeamupUpcoming: number[] }
}

/**
 * `row` is a Student record (or any object carrying module1Date..module12Date
 * and sortie1Date..sortie15Date). Missing fields count as not done, so a
 * student with no saved profile still gets an answer from the calendar alone.
 */
export async function computeStudentProgress(
  row: Record<string, unknown> & { name: string },
  phoneDigits: string,
  options: { lookaheadDays?: number; debugOut?: TeamupDebug } = {},
): Promise<StudentProgress> {
  const field = (key: string): string | null => {
    const value = row[key]
    return typeof value === 'string' ? value : null
  }

  const sortieDates: Array<string | null> = Array.from({ length: TOTAL_SORTIES }, (_, i) => field(`sortie${i + 1}Date`))
  const moduleDates: Array<string | null> = Array.from({ length: TOTAL_MODULES }, (_, i) => field(`module${i + 1}Date`))

  const theorySet = new Set<number>()
  for (let i = 0; i < TOTAL_MODULES; i++) {
    if (isCompleted(moduleDates[i])) theorySet.add(i + 1)
  }

  const completedFromDb = new Set<number>()
  for (let i = 0; i < TOTAL_SORTIES; i++) {
    if (isCompleted(sortieDates[i])) completedFromDb.add(i + 1)
  }

  // Also pull completed sessions from Teamup — for many students the Student
  // row's sortieNDate fields aren't kept current, but the calendar is.
  const teamup = await teamupClassScan(row.name.toLowerCase(), phoneDigits.slice(-10), options)
  for (const n of teamup.done) completedFromDb.add(n)

  // If the HIGHEST completed session is N, every lower session is implicitly
  // done too (you can't be on session 14 without having done 1–13).
  if (completedFromDb.size > 0) {
    const highest = Math.max(...completedFromDb)
    for (let i = 1; i <= highest; i++) completedFromDb.add(i)

    // The curriculum (see training device diagram) links each theory module
    // to the sessions that follow it. If a student has reached session N,
    // they must have completed the theory that gated it.
    // Theory 1–5 are prerequisite for the learner's licence (required before
    // any in-car session). Theory 6+ gates: 6→S1, 7→S3, 8→S5, 9→S7, 10→S9,
    // 11→S11, 12→S14.
    for (let m = 1; m <= 5; m++) theorySet.add(m)
    const theoryGate: Record<number, number> = { 6: 1, 7: 3, 8: 5, 9: 7, 10: 9, 11: 11, 12: 14 }
    for (const [mod, gate] of Object.entries(theoryGate)) {
      if (highest >= gate) theorySet.add(Number(mod))
    }
  }

  const theoryCompleted = Array.from(theorySet).sort((a, b) => a - b)
  const upcoming = new Set(teamup.upcoming)

  const completed: number[] = []
  const scheduled: number[] = []
  const remaining: number[] = []
  for (let i = 1; i <= TOTAL_SORTIES; i++) {
    if (completedFromDb.has(i)) completed.push(i)
    else if (upcoming.has(i)) scheduled.push(i)
    else remaining.push(i)
  }

  // Dates: prefer Teamup's timestamps; fall back to the Student DB strings.
  const sortieDateMap: Record<number, string> = {}
  for (let i = 1; i <= TOTAL_SORTIES; i++) {
    if (teamup.doneDates[i]) sortieDateMap[i] = teamup.doneDates[i]
    else if (isCompleted(sortieDates[i - 1])) sortieDateMap[i] = sortieDates[i - 1] as string
  }
  const moduleDateMap: Record<number, string> = {}
  for (let i = 1; i <= TOTAL_MODULES; i++) {
    if (isCompleted(moduleDates[i - 1])) moduleDateMap[i] = moduleDates[i - 1] as string
  }

  return {
    completed,
    scheduled,
    remaining,
    theoryCompleted,
    sortieDates: sortieDateMap,
    sortieUpcomingDates: teamup.upcomingDates,
    moduleDates: moduleDateMap,
    total: TOTAL_SORTIES,
    sources: {
      fromDb: Array.from({ length: TOTAL_SORTIES }, (_, i) => i + 1).filter(n => isCompleted(sortieDates[n - 1])),
      fromTeamupDone: teamup.done,
      fromTeamupUpcoming: teamup.upcoming,
    },
  }
}
