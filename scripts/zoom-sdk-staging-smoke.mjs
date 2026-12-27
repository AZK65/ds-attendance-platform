// Run only in an isolated staging container using a disposable copy of the backup DB.
import { randomUUID } from 'node:crypto'

const headers = { 'x-internal-secret': process.env.INTERNAL_AUTH_SECRET, 'content-type': 'application/json' }
const url = 'http://127.0.0.1:3000/api/zoom/sdk-roster'
const status = await fetch(url, { headers })
if (!status.ok) throw new Error(`Staging status endpoint failed (${status.status})`)
const meeting = await status.json()
if (!meeting.isLive || !meeting.meetingId || !meeting.meetingUUID) throw new Error('Staging backup does not contain a live meeting')
const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({
  meetingId: meeting.meetingId, meetingUUID: meeting.meetingUUID, runId: randomUUID(),
  participants: [{ sessionId: 999999, name: 'Synthetic Validation Student', staffRole: false }],
}) })
if (!response.ok || (await response.json()).added !== 1) throw new Error(`Staging roster endpoint failed (${response.status})`)
const controller = new AbortController()
const stream = await fetch('http://127.0.0.1:3000/api/zoom/live-stream', { headers, signal: controller.signal })
const reader = stream.body.getReader()
const text = new TextDecoder().decode((await reader.read()).value)
controller.abort()
const line = text.split('\n').find(item => item.startsWith('data: '))
const state = line ? JSON.parse(line.slice(6)) : null
if (!state?.isLive || !state.sdkRosterConnected) throw new Error('Staging attendance stream did not reflect the roster')
console.log(JSON.stringify({ stagingLiveState: true, rosterAccepted: true, streamConnected: true }))
