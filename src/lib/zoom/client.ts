// Zoom API Client using Server-to-Server OAuth

interface ZoomTokenResponse {
  access_token: string
  token_type: string
  expires_in: number
}

export interface ZoomParticipant {
  id: string
  name: string
  user_email?: string
  join_time: string
  leave_time: string
  duration: number
  attentiveness_score?: string
}

interface ZoomParticipantsResponse {
  page_count: number
  page_size: number
  total_records: number
  next_page_token?: string
  participants: ZoomParticipant[]
}

interface ZoomPastMeeting {
  uuid: string
  id: number
  host_id: string
  topic: string
  start_time: string
  end_time: string
  duration: number
  total_minutes: number
  participants_count: number
}

interface ZoomPastMeetingsResponse {
  page_count: number
  page_size: number
  total_records: number
  next_page_token?: string
  meetings: ZoomPastMeeting[]
}

// Cache for access token
let cachedToken: { token: string; expiresAt: number } | null = null

async function getAccessToken(): Promise<string> {
  // Check if we have a valid cached token
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token
  }

  const accountId = process.env.ZOOM_ACCOUNT_ID
  const clientId = process.env.ZOOM_CLIENT_ID
  const clientSecret = process.env.ZOOM_CLIENT_SECRET

  if (!accountId || !clientId || !clientSecret) {
    throw new Error('Zoom credentials not configured')
  }

  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')

  const response = await fetch(
    `https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${accountId}`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    }
  )

  if (!response.ok) {
    const error = await response.text()
    console.error('Zoom token error:', error)
    throw new Error(`Failed to get Zoom access token: ${response.status}`)
  }

  const data: ZoomTokenResponse = await response.json()

  // Cache the token (expires_in is in seconds, subtract 60 seconds for safety)
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000
  }

  return data.access_token
}

// Live participants via the Dashboard / Metrics API — only works on
// Business+ Zoom plans. Returns null if the endpoint isn't available
// (403/404/401), so callers can fall back gracefully.
export async function getLiveMeetingParticipants(meetingId: string): Promise<
  Array<{ id: string; user_name: string; join_time: string; email?: string }> | null
> {
  const token = await getAccessToken()
  try {
    const url = `https://api.zoom.us/v2/metrics/meetings/${meetingId}/participants?type=live&page_size=300`
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      // Plan doesn't include Dashboard API, or meeting not currently live.
      return null
    }
    if (!response.ok) {
      console.warn(`[getLiveMeetingParticipants] Zoom returned ${response.status}`)
      return null
    }
    const data = await response.json()
    const participants = (data.participants || []) as Array<{
      id?: string
      user_id?: string
      participant_user_id?: string
      user_name: string
      join_time: string
      email?: string
    }>
    return participants.map((p) => ({
      id: p.user_id || p.participant_user_id || p.id || p.user_name,
      user_name: p.user_name || 'Unknown',
      join_time: p.join_time,
      email: p.email,
    }))
  } catch (err) {
    console.warn('[getLiveMeetingParticipants] error:', err)
    return null
  }
}

export async function getMeetingDetails(meetingId: string): Promise<{
  uuid?: string
  id: number
  topic: string
  status: string // "waiting" | "started" | "finished"
  start_time?: string
  duration?: number
  timezone?: string
}> {
  const token = await getAccessToken()

  const response = await fetch(
    `https://api.zoom.us/v2/meetings/${meetingId}`,
    {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    }
  )

  if (!response.ok) {
    const error = await response.text()
    console.error('Zoom meeting details error:', error)
    throw new Error(`Failed to get meeting details: ${response.status}`)
  }

  return response.json()
}

export async function getZoomMeetingParticipants(meetingId: string): Promise<ZoomParticipant[]> {
  const token = await getAccessToken()

  // First, try to get past meeting instances
  // The meeting ID from the URL is the recurring meeting ID
  // We need to get the most recent instance

  const allParticipants: ZoomParticipant[] = []
  let nextPageToken: string | undefined

  do {
    const url = new URL(`https://api.zoom.us/v2/report/meetings/${meetingId}/participants`)
    url.searchParams.set('page_size', '300')
    if (nextPageToken) {
      url.searchParams.set('next_page_token', nextPageToken)
    }

    const response = await fetch(url.toString(), {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    })

    if (!response.ok) {
      const error = await response.text()
      console.error('Zoom participants error:', error)

      // If meeting not found, try with double-encoded UUID
      if (response.status === 404) {
        throw new Error('Meeting not found or no participants data available yet. Make sure the meeting has ended.')
      }

      throw new Error(`Failed to get Zoom participants: ${response.status}`)
    }

    const data: ZoomParticipantsResponse = await response.json()
    allParticipants.push(...data.participants)
    nextPageToken = data.next_page_token
  } while (nextPageToken)

  return allParticipants
}

export async function getPastMeetingInstances(meetingId: string): Promise<ZoomPastMeeting[]> {
  const token = await getAccessToken()

  const response = await fetch(
    `https://api.zoom.us/v2/past_meetings/${meetingId}/instances`,
    {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    }
  )

  if (!response.ok) {
    const error = await response.text()
    console.error('Zoom past meetings error:', error)
    throw new Error(`Failed to get past meeting instances: ${response.status}`)
  }

  const data = await response.json()
  return data.meetings || []
}

export async function getMeetingParticipantsByUUID(meetingUUID: string): Promise<ZoomParticipant[]> {
  const token = await getAccessToken()

  // Always double-encode the UUID as it may contain /, =, + characters
  // Zoom requires double-encoding for UUIDs with special characters
  const encodedUUID = encodeURIComponent(encodeURIComponent(meetingUUID))

  const allParticipants: ZoomParticipant[] = []
  let nextPageToken: string | undefined

  do {
    const url = new URL(`https://api.zoom.us/v2/report/meetings/${encodedUUID}/participants`)
    url.searchParams.set('page_size', '300')
    if (nextPageToken) {
      url.searchParams.set('next_page_token', nextPageToken)
    }

    const response = await fetch(url.toString(), {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    })

    if (!response.ok) {
      const error = await response.text()
      console.error('Zoom participants error:', error)
      throw new Error(`Failed to get Zoom participants: ${response.status}`)
    }

    const data: ZoomParticipantsResponse = await response.json()
    allParticipants.push(...data.participants)
    nextPageToken = data.next_page_token
  } while (nextPageToken)

  return allParticipants
}

// Get recent meetings for a user (to find meeting instances)
export async function getRecentMeetings(userId: string = 'me'): Promise<ZoomPastMeeting[]> {
  const token = await getAccessToken()

  // Get meetings from the last 30 days
  const fromDate = new Date()
  fromDate.setDate(fromDate.getDate() - 30)

  const response = await fetch(
    `https://api.zoom.us/v2/report/users/${userId}/meetings?from=${fromDate.toISOString().split('T')[0]}&to=${new Date().toISOString().split('T')[0]}&page_size=30`,
    {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    }
  )

  if (!response.ok) {
    const error = await response.text()
    console.error('Zoom recent meetings error:', error)
    throw new Error(`Failed to get recent meetings: ${response.status}`)
  }

  const data: ZoomPastMeetingsResponse = await response.json()
  return data.meetings || []
}

export interface ZoomAttendanceResult {
  zoomParticipants: ZoomParticipant[]
  matched: Array<{
    whatsappName: string
    whatsappPhone: string
    zoomName: string
    duration: number
    joinTime: string
    leaveTime: string
  }>
  absent: Array<{
    name: string
    phone: string
  }>
  unmatchedZoom: Array<{
    name: string
    duration: number
  }>
}

// Common name variations mapping (all lowercase)
const NAME_VARIATIONS: Record<string, string> = {
  // Muhammad variations
  'mohammed': 'muhammad',
  'mohammad': 'muhammad',
  'muhammed': 'muhammad',
  'mohamed': 'muhammad',
  'mohamad': 'muhammad',
  // Other common variations
  'mike': 'michael',
  'mick': 'michael',
  'bob': 'robert',
  'rob': 'robert',
  'bill': 'william',
  'will': 'william',
  'jim': 'james',
  'jimmy': 'james',
  'joe': 'joseph',
  'joey': 'joseph',
  'tom': 'thomas',
  'tommy': 'thomas',
  'nick': 'nicholas',
  'alex': 'alexander',
  'sam': 'samuel',
  'sammy': 'samuel',
  'dave': 'david',
  'dan': 'daniel',
  'danny': 'daniel',
  'chris': 'christopher',
  'matt': 'matthew',
  'steve': 'steven',
  'stephen': 'steven',
  'jon': 'jonathan',
  'tony': 'anthony',
  'andy': 'andrew',
  'drew': 'andrew',
  'ben': 'benjamin',
  'benny': 'benjamin',
  'ed': 'edward',
  'eddie': 'edward',
  'ted': 'theodore',
  'rick': 'richard',
  'dick': 'richard',
  'rich': 'richard',
  'harry': 'henry',
  'hank': 'henry',
  'jack': 'john',
  'johnny': 'john',
  'jen': 'jennifer',
  'jenny': 'jennifer',
  'kate': 'katherine',
  'katie': 'katherine',
  'kathy': 'katherine',
  'liz': 'elizabeth',
  'beth': 'elizabeth',
  'betty': 'elizabeth',
  'meg': 'margaret',
  'maggie': 'margaret',
  'peggy': 'margaret',
  'sue': 'susan',
  'suzy': 'susan',
  'susie': 'susan',
  'pam': 'pamela',
  'pat': 'patricia',
  'patty': 'patricia',
  'trish': 'patricia',
  'deb': 'deborah',
  'debbie': 'deborah',
  'becky': 'rebecca',
  'becca': 'rebecca',
  'mandy': 'amanda',
  'cindy': 'cynthia',
  'vicky': 'victoria',
  'tori': 'victoria',
}

// Normalize a single name part (handles variations)
function normalizeNamePart(part: string): string {
  return NAME_VARIATIONS[part] || part
}

// Device/generic words to strip from names during normalization
const DEVICE_WORDS = new Set([
  'iphone', 'ipad', 'android', 'samsung', 'pixel', 'galaxy',
  'phone', 'tablet', 'device', 'mobile', 'macbook', 'laptop'
])

// Zoom display names that belong to the host/admin account and should
// NEVER be matched against any student. Comparison is done against the
// normalized name. Add new admin handles here if you spot more.
const EXCLUDED_ZOOM_NAMES = new Set([
  'qazi driving school',
  'driving school',
  'qazi school',
  'qazi',
  'admin',
  'host',
  'zoom',
])

// Normalize name for matching
function normalizeName(name: string): string {
  const normalized = name
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, '')      // Remove (iPhone), (Android), etc. in parentheses
    .replace(/\s*\[[^\]]*\]/g, '')     // Remove [anything] in brackets
    .replace(/\s*#\d+/g, '')           // Remove #123 patterns
    .replace(/\s*[\(\[]?\d+[\)\]]?\s*$/, '')  // Remove trailing numbers
    .replace(/['']s\b/g, '')            // Remove possessive 's before stripping non-letters
    .replace(/[^a-z\s]/g, '')          // Remove non-letters (apostrophes, etc.)
    .replace(/\s+/g, ' ')              // Normalize spaces
    .trim()
    .split(' ')
    .filter(word => !DEVICE_WORDS.has(word))  // Remove device words like "iphone", "android"
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

  // Apply name variations to each part
  return normalized
    .split(' ')
    .map(part => normalizeNamePart(part))
    .join(' ')
}

// Calculate similarity between two strings (Levenshtein distance based)
function stringSimilarity(s1: string, s2: string): number {
  if (s1 === s2) return 1
  if (s1.length === 0 || s2.length === 0) return 0

  const longer = s1.length > s2.length ? s1 : s2
  const shorter = s1.length > s2.length ? s2 : s1

  // If one contains the other, high similarity
  if (longer.includes(shorter)) {
    return shorter.length / longer.length
  }

  // Simple character overlap similarity
  const chars1 = new Set(s1.split(''))
  const chars2 = new Set(s2.split(''))
  const intersection = [...chars1].filter(c => chars2.has(c)).length
  const union = new Set([...chars1, ...chars2]).size
  return intersection / union
}

// Check if two name parts match (exact, close prefix, or close edit distance).
// Stricter than before — short prefix matches were creating false pairs
// like "Said" ≈ "Saidul" or "Mohi" ≈ "Mohima".
function partsMatch(a: string, b: string): boolean {
  if (a === b) return true
  // Prefix match only when the shorter name is >= 4 chars AND the length
  // difference is <= 2. So "Mohamed" / "Mohammed" still match, but
  // "Said" / "Saidul" no longer do.
  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  if (shorter.length >= 4 && (longer.length - shorter.length) <= 2 && longer.startsWith(shorter)) {
    return true
  }
  // Edit distance match for names >= 5 chars (1 typo tolerance)
  if (a.length >= 5 && b.length >= 5) {
    const dist = editDistance(a, b)
    if (dist <= 1) return true
  }
  return false
}

// Simple Levenshtein edit distance
function editDistance(a: string, b: string): number {
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  const matrix: number[][] = []
  for (let i = 0; i <= a.length; i++) matrix[i] = [i]
  for (let j = 0; j <= b.length; j++) matrix[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      )
    }
  }
  return matrix[a.length][b.length]
}

// Check if two names match (strict matching)
// Requires first name match. Last-name-only matches are rejected to avoid
// false positives (e.g. "Ahmed Khan" should NOT match "Sara Khan").
function namesMatch(name1: string, name2: string, debug = false): boolean {
  const n1 = normalizeName(name1)
  const n2 = normalizeName(name2)

  if (debug) {
    console.log(`[namesMatch] Comparing "${name1}" (norm: "${n1}") vs "${name2}" (norm: "${n2}")`)
  }

  // Empty normalized names (for example a device-only Zoom name) are not
  // evidence of identity, even when both sides normalize to the same value.
  if (!n1 || !n2) return false

  // Exact match
  if (n1 === n2) {
    if (debug) console.log(`  -> MATCH: exact`)
    return true
  }

  // Split into parts and check overlap
  const parts1 = n1.split(' ').filter(p => p.length > 1)
  const parts2 = n2.split(' ').filter(p => p.length > 1)

  if (debug) {
    console.log(`  parts1: [${parts1.join(', ')}], parts2: [${parts2.join(', ')}]`)
  }

  // If either has no valid parts, can't match
  if (parts1.length === 0 || parts2.length === 0) {
    if (debug) console.log(`  -> NO MATCH: no valid parts`)
    return false
  }

  // Check if sorted parts are identical (handles reversed names like "Rahman Mohima" vs "Mohima Rahman")
  const sorted1 = [...parts1].sort().join(' ')
  const sorted2 = [...parts2].sort().join(' ')
  if (sorted1 === sorted2) {
    if (debug) console.log(`  -> MATCH: same parts in different order`)
    return true
  }

  // CASE 1: Both names have multiple parts (e.g. "Ahmed Khan" vs "Ahmed Khan")
  // Need MAJORITY of parts to match. One shared part is NOT enough —
  // "Ahmed Khan" and "Ahmed Qazi" are different people,
  // "Sara Khan" and "Ahmed Khan" are different people.
  if (parts1.length > 1 && parts2.length > 1) {
    // Count how many parts from name1 match any part in name2
    let matchCount = 0
    const usedParts2 = new Set<number>()

    for (const p1 of parts1) {
      for (let i = 0; i < parts2.length; i++) {
        if (usedParts2.has(i)) continue
        if (partsMatch(p1, parts2[i])) {
          matchCount++
          usedParts2.add(i)
          break
        }
      }
    }

    const minParts = Math.min(parts1.length, parts2.length)
    const maxParts = Math.max(parts1.length, parts2.length)

    // For 2-part names: require BOTH parts to match
    // For 3+ part names: require at least 2 matching parts
    const requiredMatches = minParts <= 2 ? minParts : Math.max(2, Math.ceil(maxParts * 0.6))

    if (debug) {
      console.log(`  matchCount: ${matchCount}, required: ${requiredMatches} (min: ${minParts}, max: ${maxParts})`)
    }

    if (matchCount >= requiredMatches) {
      if (debug) console.log(`  -> MATCH: ${matchCount}/${maxParts} parts matched (needed ${requiredMatches})`)
      return true
    }

    if (debug) console.log(`  -> NO MATCH: only ${matchCount}/${maxParts} parts matched (needed ${requiredMatches})`)
    return false
  }

  // CASE 2: One or both names are single-part (e.g. "Ahmed" vs "Ahmed Khan")
  // Single name must match the FIRST name of the multi-part name.
  const singlePart = parts1.length === 1 ? parts1[0] : parts2[0]
  const multiParts = parts1.length === 1 ? parts2 : parts1

  if (multiParts.length === 1) {
    // Both are single names — just compare them directly
    if (partsMatch(singlePart, multiParts[0])) {
      if (debug) console.log(`  -> MATCH: single names match "${singlePart}" ≈ "${multiParts[0]}"`)
      return true
    }
  } else {
    // Single name must match the first name of the multi-part name
    if (partsMatch(singlePart, multiParts[0])) {
      if (debug) console.log(`  -> MATCH: single name matches first name "${singlePart}" ≈ "${multiParts[0]}"`)
      return true
    }
  }

  if (debug) console.log(`  -> NO MATCH`)
  return false
}

export interface LearnedMatch {
  zoomName: string
  whatsappPhone: string
  whatsappName: string
}

export function matchZoomToWhatsApp(
  zoomParticipants: ZoomParticipant[],
  whatsappMembers: Array<{ name: string | null; pushName: string | null; phone: string }>,
  learnedMatches: LearnedMatch[] = []
): ZoomAttendanceResult {
  const matched: ZoomAttendanceResult['matched'] = []
  const absent: ZoomAttendanceResult['absent'] = []
  const unmatchedZoom: ZoomAttendanceResult['unmatchedZoom'] = []

  const matchedWhatsAppPhones = new Set<string>()
  const matchedZoomNames = new Set<string>()  // Track by normalized name, not ID

  // Aggregate Zoom participants (same person might join multiple times).
  // Drop the host/admin Zoom account up-front so it never wins a false
  // match against a student — that mismatch used to cascade and push
  // real attendees into the absent list.
  const aggregatedZoom = new Map<string, ZoomParticipant>()
  for (const zp of zoomParticipants) {
    const normalized = normalizeName(zp.name)
    if (EXCLUDED_ZOOM_NAMES.has(normalized)) {
      console.log(`[Zoom Match] Skipping excluded admin/host: "${zp.name}"`)
      continue
    }
    const existing = aggregatedZoom.get(normalized)
    if (existing) {
      // SDK snapshots and webhook events can describe the same connection.
      // Adding both durations would double-count time; use the larger observed
      // interval whenever SDK evidence is involved. Preserve the existing
      // behavior for separate webhook/report entries.
      aggregatedZoom.set(normalized, {
        ...existing,
        duration: existing.id.startsWith('sdk:') || zp.id.startsWith('sdk:')
          ? Math.max(existing.duration, zp.duration)
          : existing.duration + zp.duration,
        join_time: new Date(zp.join_time) < new Date(existing.join_time) ? zp.join_time : existing.join_time,
        leave_time: new Date(zp.leave_time) > new Date(existing.leave_time) ? zp.leave_time : existing.leave_time
      })
    } else {
      aggregatedZoom.set(normalized, { ...zp })
    }
  }

  // Build a list of all Zoom names for debugging
  const zoomNames = [...aggregatedZoom.values()].map(zp => zp.name)
  console.log('[Zoom Match] Zoom participants:', zoomNames)
  console.log('[Zoom Match] Learned matches available:', learnedMatches.length)

  // Build lookup from learned matches: zoomName (lowercase) -> whatsappPhone
  // Store both the raw lowercase name and the normalized name for matching
  const learnedByZoomName = new Map<string, string>()
  for (const lm of learnedMatches) {
    learnedByZoomName.set(lm.zoomName.toLowerCase(), lm.whatsappPhone)
    // Also store by normalized name so "Ahmed (iPhone)" matches learned "Ahmed"
    const normalizedLearned = normalizeName(lm.zoomName)
    if (normalizedLearned && !learnedByZoomName.has(normalizedLearned)) {
      learnedByZoomName.set(normalizedLearned, lm.whatsappPhone)
    }
  }

  // Build lookup from whatsappPhone -> member info
  const memberByPhone = new Map<string, { name: string; phone: string }>()
  for (const wa of whatsappMembers) {
    memberByPhone.set(wa.phone, {
      name: wa.name || wa.pushName || wa.phone,
      phone: wa.phone
    })
  }

  // Phase 1: Apply learned matches first
  for (const [normalizedZoom, zp] of aggregatedZoom) {
    // Generic/device-only display names can be used by different students
    // from class to class; require a fresh manual match instead of learning
    // them as a permanent identity.
    if (!normalizedZoom) continue
    // Try raw name first, then normalized name (handles "Ahmed (iPhone)" matching learned "Ahmed")
    const learnedPhone = learnedByZoomName.get(zp.name.toLowerCase()) || learnedByZoomName.get(normalizedZoom)
    if (!learnedPhone) continue

    const member = memberByPhone.get(learnedPhone)
    if (!member) continue
    if (matchedWhatsAppPhones.has(learnedPhone)) continue
    if (matchedZoomNames.has(normalizedZoom)) continue

    matched.push({
      whatsappName: member.name,
      whatsappPhone: member.phone,
      zoomName: zp.name,
      duration: zp.duration,
      joinTime: zp.join_time,
      leaveTime: zp.leave_time
    })
    matchedWhatsAppPhones.add(member.phone)
    matchedZoomNames.add(normalizedZoom)
    console.log(`[Zoom Match] ✓ LEARNED MATCH: "${zp.name}" -> "${member.name}" (+${member.phone})`)
  }

  // Phase 2: Fuzzy match remaining members
  for (const wa of whatsappMembers) {
    if (matchedWhatsAppPhones.has(wa.phone)) continue

    const waName = wa.name || wa.pushName || ''
    if (!waName) {
      absent.push({ name: wa.phone, phone: wa.phone })
      continue
    }

    let foundMatch = false
    let bestMatch: { zp: ZoomParticipant; normalized: string } | null = null

    console.log(`\n[Zoom Match] Trying to match WhatsApp: "${waName}"`)

    for (const [normalizedZoom, zp] of aggregatedZoom) {
      if (matchedZoomNames.has(normalizedZoom)) {
        continue
      }

      const isMatch = namesMatch(waName, zp.name, true)
      if (isMatch) {
        bestMatch = { zp, normalized: normalizedZoom }
        break
      }
    }

    if (bestMatch) {
      const { zp } = bestMatch
      matched.push({
        whatsappName: waName,
        whatsappPhone: wa.phone,
        zoomName: zp.name,
        duration: zp.duration,
        joinTime: zp.join_time,
        leaveTime: zp.leave_time
      })
      matchedWhatsAppPhones.add(wa.phone)
      matchedZoomNames.add(bestMatch.normalized)
      foundMatch = true
      console.log(`[Zoom Match] ✓ MATCHED: "${waName}" -> "${zp.name}"`)
    }

    if (!foundMatch) {
      console.log(`[Zoom Match] ✗ NO MATCH for: "${waName}"`)
      absent.push({ name: waName, phone: wa.phone })
    }
  }

  // Find unmatched Zoom participants
  for (const [normalizedZoom, zp] of aggregatedZoom) {
    if (!matchedZoomNames.has(normalizedZoom)) {
      unmatchedZoom.push({
        name: zp.name,
        duration: zp.duration
      })
    }
  }

  return {
    zoomParticipants,
    matched,
    absent,
    unmatchedZoom
  }
}
