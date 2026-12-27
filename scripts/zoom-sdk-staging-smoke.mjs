// Run only in an isolated staging container using a disposable backup copy.
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'

const headers = { 'x-internal-secret': process.env.INTERNAL_AUTH_SECRET, 'content-type': 'application/json' }
const url = 'http://127.0.0.1:3000/api/zoom/sdk-roster'
const prisma = new PrismaClient()
const load = async () => JSON.parse((await prisma.appPreference.findUniqueOrThrow({ where: { key: 'zoom:live-state' } })).value)
const original = await load()
const status = await fetch(url, { headers })
if (!status.ok) throw new Error(`Staging status failed (${status.status})`)
const meeting = await status.json()
if (!meeting.isLive || !meeting.meetingId || !meeting.meetingUUID) throw new Error('Staging backup has no live meeting')
const runId = randomUUID()
const current = { sessionId: 999998, name: 'Synthetic Current', staffRole: false }
const departed = { sessionId: 999999, name: 'Synthetic Departed', staffRole: false }
async function send(participants) {
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({
    meetingId: meeting.meetingId, meetingUUID: meeting.meetingUUID, runId, participants,
  }) })
  if (!response.ok) throw new Error(`Staging roster failed (${response.status})`)
}
async function frame() {
  const controller = new AbortController()
  try {
    const stream = await fetch('http://127.0.0.1:3000/api/zoom/live-stream', { headers, signal: controller.signal })
    const reader = stream.body.getReader()
    const text = new TextDecoder().decode((await reader.read()).value)
    const line = text.split('\n').find(item => item.startsWith('data: '))
    return line ? JSON.parse(line.slice(6)) : null
  } finally { controller.abort() }
}
try {
  await send([current, departed])
  const before = await frame()
  if (!before?.sdkRosterConnected || !before.unmatchedZoom.some(p => p.name === departed.name)) throw new Error('Staging current roster missing')
  await send([current])
  const after = await frame()
  if (!after?.sdkRosterConnected || after.unmatchedZoom.some(p => p.name === departed.name) ||
      !after.unmatchedZoom.some(p => p.name === current.name)) throw new Error('Departure did not update the live list')
  let saved
  for (let i = 0; i < 20; i++) {
    await delay(250)
    saved = await load()
    if (saved.currentMeeting.participants.some(p => p.user_name === departed.name)) break
  }
  const oldIds = new Set(original.currentMeeting.participants.map(p => p.user_id))
  const newIds = new Set(saved.currentMeeting.participants.map(p => p.user_id))
  if ([...oldIds].some(id => !newIds.has(id)) ||
      !saved.currentMeeting.participants.some(p => p.user_name === departed.name) ||
      JSON.stringify(saved.manualOverrides) !== JSON.stringify(original.manualOverrides)) throw new Error('Attendance history changed unexpectedly')
  console.log(JSON.stringify({ liveDepartureRemoved: true, attendancePreserved: true, manualMatchesPreserved: true }))
} finally { await prisma.$disconnect() }
