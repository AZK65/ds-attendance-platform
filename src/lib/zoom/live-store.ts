// In-memory store for live Zoom meeting participants + change notification.
// Backed by a single AppPreference row so state survives server restarts.

import { prisma } from '@/lib/db'

interface LiveParticipant {
  user_name: string
  user_id: string
  join_time: string
  email?: string
  // For SDK observations this is the last confirmed sighting, not an
  // invented departure time. join_time is first observation, not true join.
  last_seen?: string
}

export interface ManualOverride {
  phone: string
  zoomName: string
  setBy: string
  setAt: string
}

interface LiveMeetingState {
  meetingId: string
  meetingUUID: string
  topic: string
  startTime: string
  participants: Map<string, LiveParticipant>
  isLive: boolean
  endedAt?: string // ISO timestamp when meeting.ended fired; used for the 3h post-end wipe
}

export type StateChangeListener = () => void

// Module-level singleton
let currentMeeting: LiveMeetingState | null = null
type SdkRosterMember = { sessionId: number; name: string; staffRole: boolean }
let lastSdkSnapshot: {
  meetingUUID: string
  runId: string
  receivedAt: number
  participants: SdkRosterMember[]
} | null = null

// Listeners notified on every state change
const listeners: Set<StateChangeListener> = new Set()

// Manual overrides keyed by groupId → phone → override
const manualOverrides: Map<string, Map<string, ManualOverride>> = new Map()

// ── Persistence ──────────────────────────────────────────────────────────
//
// We store everything in a single AppPreference row keyed `zoom:live-state`.
// The value is JSON containing the current meeting (participants flattened
// to an array) and the manual overrides. Writes are debounced so a burst
// of webhook events doesn't hammer SQLite.

const PERSIST_KEY = 'zoom:live-state'
const POST_END_WIPE_MS = 3 * 60 * 60 * 1000 // 3 hours

let persistTimer: NodeJS.Timeout | null = null
let hydrated = false
let hydration: Promise<void> | null = null
let persistence: Promise<void> = Promise.resolve()
let wipeTimer: ReturnType<typeof setTimeout> | null = null

function cancelWipe() { if (wipeTimer) clearTimeout(wipeTimer); wipeTimer = null }

function scheduleWipe(remaining: number) {
  cancelWipe()
  const endedMeeting = currentMeeting
  const endedAt = endedMeeting?.endedAt
  wipeTimer = setTimeout(() => {
    if (currentMeeting !== endedMeeting || currentMeeting?.isLive || currentMeeting?.endedAt !== endedAt) return
    currentMeeting = null
    manualOverrides.clear()
    wipeTimer = null
    notifyListeners()
  }, remaining)
  wipeTimer.unref?.()
}

function snapshot(): string {
  return JSON.stringify({
    currentMeeting: currentMeeting
      ? {
          meetingId: currentMeeting.meetingId,
          meetingUUID: currentMeeting.meetingUUID,
          topic: currentMeeting.topic,
          startTime: currentMeeting.startTime,
          isLive: currentMeeting.isLive,
          endedAt: currentMeeting.endedAt,
          participants: Array.from(currentMeeting.participants.values()),
        }
      : null,
    manualOverrides: Array.from(manualOverrides.entries()).map(([groupId, overrides]) => ({
      groupId,
      overrides: Array.from(overrides.values()),
    })),
  })
}

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = setTimeout(() => { void flushLiveState().catch(err => console.error('[Live Store] Failed to persist:', err)) }, 250)
  persistTimer.unref?.()
}

/** Serialize writes and finish saving webhook state before acknowledging it. */
export function flushLiveState(): Promise<void> {
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = null
  const value = snapshot()
  persistence = persistence.catch(() => {}).then(async () => {
    await prisma.appPreference.upsert({ where: { key: PERSIST_KEY }, update: { value }, create: { key: PERSIST_KEY, value } })
  })
  return persistence
}

/** Load persisted state from DB into memory. Idempotent — only runs once. */
export async function hydrateFromDb(): Promise<void> {
  if (hydrated) return
  if (!hydration) hydration = loadPersistedState().then(() => { hydrated = true }).finally(() => { hydration = null })
  return hydration
}

async function loadPersistedState(): Promise<void> {
  try {
    const row = await prisma.appPreference.findUnique({ where: { key: PERSIST_KEY } })
    if (!row?.value) return
    if (currentMeeting) return // A newer in-memory event must not be overwritten.
    const data = JSON.parse(row.value)

    if (data.currentMeeting) {
      const cm = data.currentMeeting
      // Honour the 3h post-end wipe: if the meeting ended more than 3h ago
      // while we were down, drop the stale data instead of resurrecting it.
      if (cm.endedAt && Date.now() - new Date(cm.endedAt).getTime() > POST_END_WIPE_MS) {
        console.log('[Live Store] Persisted meeting expired (>3h since end) — discarding')
        return
      } else {
        const participantsMap = new Map<string, LiveParticipant>()
        for (const p of cm.participants || []) {
          participantsMap.set(p.user_id, p)
        }
        currentMeeting = {
          meetingId: cm.meetingId,
          meetingUUID: cm.meetingUUID,
          topic: cm.topic,
          startTime: cm.startTime,
          participants: participantsMap,
          isLive: !!cm.isLive,
          endedAt: cm.endedAt,
        }
        // If the meeting was already ended when we restarted, re-schedule
        // the wipe for whatever time remains in the 3h window.
        if (cm.endedAt) {
          const elapsed = Date.now() - new Date(cm.endedAt).getTime()
          const remaining = POST_END_WIPE_MS - elapsed
          if (remaining > 0) {
            scheduleWipe(remaining)
          }
        }
        console.log(`[Live Store] Rehydrated ${participantsMap.size} participant(s)`)
      }
    }

    for (const entry of data.manualOverrides || []) {
      const inner = new Map<string, ManualOverride>()
      for (const o of entry.overrides || []) inner.set(o.phone, o)
      manualOverrides.set(entry.groupId, inner)
    }
    notifyListeners()
  } catch (err) {
    console.error('[Live Store] hydrateFromDb failed:', err)
    throw err // Allow the next request to retry rather than remembering an empty roster.
  }
}

function notifyListeners() {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      listeners.delete(listener)
    }
  }
  // Always persist after a change so the next restart can pick up.
  schedulePersist()
}

function getParticipantsList(): LiveParticipant[] {
  if (!currentMeeting) return []
  return Array.from(currentMeeting.participants.values())
}

export function handleMeetingStarted(payload: {
  object: {
    id: string | number
    uuid: string
    topic: string
    start_time: string
  }
}) {
  const { object } = payload
  const newId = String(object.id)
  cancelWipe()
  // If this is a continuation of the same recurring meeting room (same
  // meeting ID) — e.g. a Zoom Free host hit "End" at the 40-minute limit
  // and restarted — preserve the existing participants Map so students
  // don't all flicker to absent until they each re-join. Only do a full
  // reset when the meeting ID is genuinely different (a different class).
  const sameRoom = currentMeeting && currentMeeting.meetingId === newId
  currentMeeting = {
    meetingId: newId,
    meetingUUID: object.uuid,
    topic: object.topic || currentMeeting?.topic || 'Zoom Meeting',
    startTime: object.start_time,
    participants: sameRoom ? currentMeeting!.participants : new Map(),
    isLive: true,
  }
  console.log(
    `[Live Store] Meeting started` +
    (sameRoom ? ` — same room, preserving ${currentMeeting.participants.size} participants` : ''),
  )
  notifyListeners()
}

export function handleMeetingEnded(payload: {
  object: {
    id: string | number
    uuid: string
  }
}) {
  if (currentMeeting && currentMeeting.meetingId === String(payload.object.id)
    && (!currentMeeting.meetingUUID || currentMeeting.meetingUUID === payload.object.uuid)) {
    currentMeeting.isLive = false
    currentMeeting.endedAt = new Date().toISOString()
    console.log('[Live Store] Meeting ended')
    notifyListeners()
    // Keep the participant list around for 3 hours after meeting.ended.
    // Two reasons:
    //   1. Zoom occasionally fires a stray meeting.ended during quiet
    //      periods or connectivity blips, even when the class continues.
    //   2. On Zoom Free, the 40-minute meeting limit forces an end+restart;
    //      if the host restarts quickly, students' previous matches stay
    //      visible until the new participant_joined events flow in.
    // 3 hours covers a typical class block (≤2.5h) with margin without
    // bleeding into the next day's classes.
    scheduleWipe(POST_END_WIPE_MS)
  }
}

export function handleParticipantJoined(payload: {
  object: {
    id: string | number
    uuid: string
    participant: {
      user_id: string
      user_name: string
      id?: string
      join_time: string
      email?: string
    }
  }
}) {
  const { object } = payload
  const { participant } = object

  // Initialize meeting state if we missed the meeting.started event
  if (!currentMeeting) {
    currentMeeting = {
      meetingId: String(object.id),
      meetingUUID: object.uuid,
      topic: 'Zoom Meeting',
      startTime: new Date().toISOString(),
      participants: new Map(),
      isLive: true
    }
  }

  // Previously we skipped any participant with an email, assuming only
  // hosts/licensed users have one — but every student who joins Zoom
  // signed into their own account also has an email, so that filter was
  // marking every account-using student as absent. Only skip when the
  // email matches a configured host address (school admin / teacher).
  const hostEmails = (process.env.ZOOM_HOST_EMAILS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (participant.email && hostEmails.includes(participant.email.toLowerCase())) {
    console.log('[Live Store] Skipping configured host')
    return
  }

  currentMeeting.participants.set(participant.user_id, {
    user_name: participant.user_name || 'Unknown',
    user_id: participant.user_id,
    join_time: participant.join_time || new Date().toISOString()
  })

  console.log(`[Live Store] Participant joined (${currentMeeting.participants.size} observations total)`)
  notifyListeners()
}

export function handleParticipantLeft(payload: {
  object: {
    id: string | number
    uuid: string
    participant: {
      user_id: string
      user_name: string
      id?: string
      leave_time: string
      email?: string
    }
  }
}) {
  if (!currentMeeting) return

  const { participant } = payload.object
  // Attendance means "joined at any point", not "still connected right now".
  // Removing someone here made students flip back to absent as soon as they
  // left Zoom, and could leave a completed class showing zero attendees.
  // Keep the first-seen participant in the meeting snapshot instead. If the
  // server restarted after they joined, participant_left is also enough to
  // recover them as an attendee even though their original join was missed.
  const hostEmails = (process.env.ZOOM_HOST_EMAILS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (participant.email && hostEmails.includes(participant.email.toLowerCase())) return

  if (!currentMeeting.participants.has(participant.user_id)) {
    currentMeeting.participants.set(participant.user_id, {
      user_name: participant.user_name || 'Unknown',
      user_id: participant.user_id,
      // The exact join time was in the missed event. Preserve attendance and
      // use leave time as the best available recovery timestamp.
      join_time: participant.leave_time || new Date().toISOString(),
      email: participant.email,
    })
    console.log('[Live Store] Recovered attendee from leave event')
    notifyListeners()
  } else {
    console.log('[Live Store] Participant left (retained for attendance)')
  }
}

export function getCurrentState() {
  return {
    isLive: currentMeeting?.isLive ?? false,
    meetingId: currentMeeting?.meetingId ?? null,
    meetingUUID: currentMeeting?.meetingUUID ?? null,
    topic: currentMeeting?.topic ?? null,
    startTime: currentMeeting?.startTime ?? null,
    participants: getParticipantsList()
  }
}

// An SDK roster is supplemental evidence, never a replacement for webhook
// participants or staff overrides. Only accept an identified live instance;
// recurring meeting numbers alone cannot distinguish different classes.
export function mergeSdkRoster(input: {
  meetingId: string
  meetingUUID: string
  runId: string
  participants: SdkRosterMember[]
}): { accepted: boolean; added: number } {
  if (!currentMeeting?.isLive || !currentMeeting.meetingUUID ||
      currentMeeting.meetingId !== input.meetingId ||
      currentMeeting.meetingUUID !== input.meetingUUID ||
      !/^[a-f0-9-]{36}$/.test(input.runId)) {
    return { accepted: false, added: 0 }
  }
  const wasConnected = getSdkRosterConnected()
  const previousRoster = wasConnected ? JSON.stringify(lastSdkSnapshot?.participants) : null
  const participants = input.participants.map(p => ({ ...p }))
  const rosterChanged = previousRoster !== JSON.stringify(participants) || lastSdkSnapshot?.runId !== input.runId
  lastSdkSnapshot = { meetingUUID: input.meetingUUID, runId: input.runId, receivedAt: Date.now(), participants }
  let changed = false
  let added = 0
  const observedAt = new Date().toISOString()
  for (const p of input.participants) {
    if (p.staffRole) continue
    const base = `sdk:${input.runId}:${p.sessionId}`
    let id = base
    let suffix = 0
    let existing = currentMeeting.participants.get(id)
    // A rename or a reused SDK session ID is new evidence; never overwrite
    // an earlier name that staff may already have matched.
    while (existing && existing.user_name !== p.name) {
      id = `${base}:${++suffix}`
      existing = currentMeeting.participants.get(id)
    }
    if (!existing) {
      currentMeeting.participants.set(id, {
        user_id: id, user_name: p.name, join_time: observedAt, last_seen: observedAt,
      })
      added++
      changed = true
    } else if (existing.last_seen !== observedAt) {
      existing.last_seen = observedAt
      changed = true
    }
  }
  if (changed || rosterChanged || !wasConnected) notifyListeners()
  return { accepted: true, added }
}

export function getSdkRosterConnected(now = Date.now()): boolean {
  return Boolean(currentMeeting?.isLive && currentMeeting.meetingUUID && lastSdkSnapshot &&
    lastSdkSnapshot.meetingUUID === currentMeeting.meetingUUID &&
    now >= lastSdkSnapshot.receivedAt && now - lastSdkSnapshot.receivedAt <= 45_000)
}

// The current roster is deliberately separate from retained attendance. A
// missing or stale snapshot is unknown, not proof that everyone left.
export function getCurrentSdkParticipants(): LiveParticipant[] | null {
  if (!getSdkRosterConnected() || !lastSdkSnapshot) return null
  const snapshot = lastSdkSnapshot
  return snapshot.participants.filter(p => !p.staffRole).map(p => {
    const base = `sdk:${snapshot.runId}:${p.sessionId}`
    const observed = Array.from(currentMeeting?.participants.values() || [])
      .find(row => (row.user_id === base || row.user_id.startsWith(`${base}:`)) && row.user_name === p.name)
    const at = new Date(snapshot.receivedAt).toISOString()
    return observed || { user_id: base, user_name: p.name, join_time: at, last_seen: at }
  })
}

// Used when a meeting is already live but our webhook stream missed
// meeting.started — we hydrate the store from a Zoom API snapshot. Safe
// to call when there's an existing meeting; it merges new participants in
// without dropping anyone.
export function hydrateFromApi(input: {
  meetingId: string
  meetingUUID?: string
  topic?: string
  startTime?: string
  participants: Array<{ id: string; user_name: string; join_time: string; email?: string; last_seen?: string }>
}): number {
  cancelWipe()
  const before = snapshot()
  if (!currentMeeting) {
    currentMeeting = {
      meetingId: input.meetingId,
      meetingUUID: input.meetingUUID || '',
      topic: input.topic || 'Zoom Meeting',
      startTime: input.startTime || new Date().toISOString(),
      participants: new Map(),
      isLive: true,
    }
  } else {
    currentMeeting.isLive = true
    currentMeeting.endedAt = undefined
    if (input.meetingUUID) currentMeeting.meetingUUID = input.meetingUUID
    if (input.topic) currentMeeting.topic = input.topic
    if (input.startTime) currentMeeting.startTime = input.startTime
  }
  const hostEmails = (process.env.ZOOM_HOST_EMAILS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  let added = 0
  for (const p of input.participants) {
    if (p.email && hostEmails.includes(p.email.toLowerCase())) continue
    const existing = currentMeeting.participants.get(p.id)
    if (!existing) added++
    const sdkLastSeen = p.id.startsWith('sdk:')
      ? [existing?.last_seen, p.last_seen].filter((s): s is string => Boolean(s)).sort().at(-1)
      : undefined
    currentMeeting.participants.set(p.id, {
      user_name: p.user_name || 'Unknown',
      user_id: p.id,
      join_time: p.join_time || new Date().toISOString(),
      ...(sdkLastSeen ? { last_seen: sdkLastSeen } : {}),
    })
  }
  if (added > 0) {
    console.log(`[Live Store] Hydrated ${added} participant(s) from Zoom API`)
  }
  if (snapshot() !== before) notifyListeners()
  return added
}

/** Re-merge the persisted participant snapshot after an intentional restart. */
export async function restorePersistedLiveState(): Promise<number> {
  try {
    const row = await prisma.appPreference.findUnique({ where: { key: PERSIST_KEY } })
    if (!row?.value) return 0
    const saved = JSON.parse(row.value)?.currentMeeting
    if (!saved?.isLive || !Array.isArray(saved.participants)) return 0
    if (currentMeeting && currentMeeting.meetingId !== String(saved.meetingId)) return 0

    return hydrateFromApi({
      meetingId: String(saved.meetingId),
      meetingUUID: saved.meetingUUID || '',
      topic: saved.topic || 'Zoom Meeting',
      startTime: saved.startTime || new Date().toISOString(),
      participants: saved.participants.map((participant: LiveParticipant) => ({
        id: participant.user_id,
        user_name: participant.user_name,
        join_time: participant.join_time,
        email: participant.email,
        last_seen: participant.last_seen,
      })),
    })
  } catch (err) {
    console.error('[Live Store] Forced restore failed:', err)
    return 0
  }
}

export function addListener(listener: StateChangeListener) {
  listeners.add(listener)
  console.log(`[Live Store] Listener added (${listeners.size} total)`)
}

export function removeListener(listener: StateChangeListener) {
  listeners.delete(listener)
  console.log(`[Live Store] Listener removed (${listeners.size} remaining)`)
}

// --- Manual Override Functions ---

export function setManualOverride(
  groupId: string,
  phone: string,
  zoomName: string,
  setBy: string = 'unknown'
): void {
  if (!manualOverrides.has(groupId)) {
    manualOverrides.set(groupId, new Map())
  }
  manualOverrides.get(groupId)!.set(phone, {
    phone,
    zoomName,
    setBy,
    setAt: new Date().toISOString()
  })
  console.log('[Live Store] Manual override set')
  notifyListeners()
}

export function removeManualOverride(groupId: string, phone: string): void {
  const groupOverrides = manualOverrides.get(groupId)
  if (groupOverrides) {
    groupOverrides.delete(phone)
    console.log('[Live Store] Manual override removed')
    notifyListeners()
  }
}

export function getManualOverrides(groupId: string): ManualOverride[] {
  const groupOverrides = manualOverrides.get(groupId)
  if (!groupOverrides) return []
  return Array.from(groupOverrides.values())
}

export function clearManualOverrides(groupId: string): void {
  manualOverrides.delete(groupId)
  console.log(`[Live Store] Manual overrides cleared for group ${groupId}`)
  notifyListeners()
}
