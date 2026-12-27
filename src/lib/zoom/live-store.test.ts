import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { mkdtempSync, openSync, closeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { NextRequest } from 'next/server'

const file = path.join(mkdtempSync(path.join(tmpdir(), 'zoom-preserve-')), 'test.db')
closeSync(openSync(file, 'wx')); process.env.DATABASE_URL = `file:${file}`
let prisma: typeof import('../db').prisma
let store: typeof import('./live-store')
before(async () => {
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { env: process.env, stdio: 'pipe' })
  prisma = (await import('../db')).prisma
  await prisma.appPreference.create({ data: { key: 'zoom:live-state', value: JSON.stringify({ currentMeeting: {
    meetingId: 'room', meetingUUID: 'instance-1', topic: 'Theory', startTime: new Date().toISOString(), isLive: true,
    participants: [{ user_id: 'student-1', user_name: 'Amira Bennett', join_time: new Date().toISOString() }],
  }, manualOverrides: [{ groupId: 'group', overrides: [{ phone: '15145550147', zoomName: 'Amira', setBy: 'Staff', setAt: new Date().toISOString() }] }] }) } })
  store = await import('./live-store')
})
after(async () => { await store.flushLiveState(); await prisma.$disconnect() })

test('concurrent cold-start readers restore participants and manual matches before serving', async () => {
  await Promise.all([store.hydrateFromDb(), store.hydrateFromDb()])
  assert.equal(store.getCurrentState().participants.length, 1)
  assert.equal(store.getManualOverrides('group').length, 1)
  await store.flushLiveState()
})

test('an ended meeting timer cannot clear a restarted live class or its matches', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  store.handleMeetingEnded({ object: { id: 'room', uuid: 'instance-1' } })
  store.handleMeetingStarted({ object: { id: 'room', uuid: 'instance-2', topic: 'Theory continued', start_time: new Date().toISOString() } })
  t.mock.timers.tick(3 * 60 * 60 * 1000)
  assert.equal(store.getCurrentState().isLive, true)
  assert.equal(store.getCurrentState().participants.length, 1)
  assert.equal(store.getManualOverrides('group').length, 1)
  store.handleMeetingEnded({ object: { id: 'room', uuid: 'instance-1' } })
  assert.equal(store.getCurrentState().isLive, true, 'late ended event from previous instance ignored')
  const { autoSaveAttendanceOnMeetingEnd } = await import('./auto-save-attendance')
  assert.equal((await autoSaveAttendanceOnMeetingEnd({ meetingId: 'room', meetingUUID: 'instance-1' })).saved, false)
  await store.flushLiveState()
  const saved = JSON.parse((await prisma.appPreference.findUniqueOrThrow({ where: { key: 'zoom:live-state' } })).value)
  assert.equal(saved.currentMeeting.meetingUUID, 'instance-2')
  assert.equal(saved.currentMeeting.participants.length, 1)
  assert.equal(saved.manualOverrides.length, 1)
})

test('API resume without new participants persists metadata and cancels ended cleanup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  store.handleMeetingEnded({ object: { id: 'room', uuid: 'instance-2' } })
  store.hydrateFromApi({ meetingId: 'room', meetingUUID: 'instance-3', participants: [] })
  await store.flushLiveState()
  t.mock.timers.tick(3 * 60 * 60 * 1000)
  assert.equal(store.getCurrentState().isLive, true)
  const saved = JSON.parse((await prisma.appPreference.findUniqueOrThrow({ where: { key: 'zoom:live-state' } })).value)
  assert.equal(saved.currentMeeting.endedAt, undefined)
  assert.equal(saved.currentMeeting.participants.length, 1)
})

test('attendance stream serves the restored roster and closes cleanly on abort and cancel', async () => {
  const { GET } = await import('../../app/api/zoom/live-stream/route')
  const abort = new AbortController()
  const response = await GET(new NextRequest('http://school.test/api/zoom/live-stream', { signal: abort.signal }))
  const reader = response.body!.getReader()
  const frame = new TextDecoder().decode((await reader.read()).value)
  const data = JSON.parse(frame.replace(/^data: /, '').trim())
  assert.equal(data.participantCount, 1)
  assert.equal(data.isLive, true)
  abort.abort()
  assert.equal((await reader.read()).done, true)
  const second = await GET(new NextRequest('http://school.test/api/zoom/live-stream'))
  await second.body!.cancel()
  assert.equal(store.getCurrentState().participants.length, 1)
})

test('SDK snapshots supplement only the same live instance and preserve manual matches', async () => {
  const runId = 'e1884439-9c71-471e-9e65-f8b9ec89e8c3'
  const rows = [
    { sessionId: 1, name: 'Student Example', staffRole: false },
    { sessionId: 2, name: 'Teacher Example', staffRole: true },
  ]
  assert.deepEqual(store.mergeSdkRoster({ meetingId: 'room', meetingUUID: 'wrong', runId, participants: rows }), { accepted: false, added: 0 })
  assert.deepEqual(store.mergeSdkRoster({ meetingId: 'room', meetingUUID: 'instance-3', runId, participants: rows }), { accepted: true, added: 1 })
  assert.equal(store.getSdkRosterConnected(), true)
  assert.equal(store.getSdkRosterConnected(Date.now() + 46_000), false)
  assert.deepEqual(store.mergeSdkRoster({ meetingId: 'room', meetingUUID: 'instance-3', runId, participants: [] }), { accepted: true, added: 0 })
  assert.deepEqual(store.mergeSdkRoster({ meetingId: 'room', meetingUUID: 'instance-3', runId, participants: rows }), { accepted: true, added: 0 })
  assert.equal(store.getCurrentState().participants.length, 2)
  assert.equal(store.getManualOverrides('group').length, 1)
  await store.flushLiveState()
  const saved = JSON.parse((await prisma.appPreference.findUniqueOrThrow({ where: { key: 'zoom:live-state' } })).value)
  assert.equal(saved.currentMeeting.participants.length, 2)
  assert.equal(saved.manualOverrides.length, 1)
  await store.restorePersistedLiveState()
  assert.ok(store.getCurrentState().participants.find(p => p.user_id.startsWith('sdk:'))?.last_seen)
})

test('SDK roster route requires internal authentication and rejects invalid input', async () => {
  process.env.INTERNAL_AUTH_SECRET = 'test-sdk-internal-secret-123456'
  const { GET, POST } = await import('../../app/api/zoom/sdk-roster/route')
  const url = 'http://school.test/api/zoom/sdk-roster'
  assert.equal((await GET(new NextRequest(url))).status, 401)
  assert.equal((await POST(new NextRequest(url, { method: 'POST', body: '{}' }))).status, 401)
  const headers = { 'x-internal-secret': process.env.INTERNAL_AUTH_SECRET, 'content-type': 'application/json' }
  assert.equal((await GET(new NextRequest(url, { headers }))).status, 200)
  assert.equal((await POST(new NextRequest(url, { method: 'POST', headers, body: '{}' }))).status, 400)
  const payload = { meetingId: '4170000000', meetingUUID: 'instance-3', runId: 'e1884439-9c71-471e-9e65-f8b9ec89e8c3', participants: [] }
  assert.equal((await POST(new NextRequest(url, { method: 'POST', headers, body: JSON.stringify(payload) }))).status, 409)
  assert.equal(store.getCurrentState().participants.length, 2)
})

test('a name change keeps the earlier SDK observation for staff matching', () => {
  const result = store.mergeSdkRoster({
    meetingId: 'room', meetingUUID: 'instance-3', runId: 'e1884439-9c71-471e-9e65-f8b9ec89e8c3',
    participants: [{ sessionId: 1, name: 'Student Renamed', staffRole: false }],
  })
  assert.equal(result.added, 1)
  const names = store.getCurrentState().participants.map(p => p.user_name)
  assert.ok(names.includes('Student Example'))
  assert.ok(names.includes('Student Renamed'))
  assert.equal(store.getManualOverrides('group').length, 1)
})

test('a departure disappears from the live unmatched list but remains in attendance history', async () => {
  const runId = '11111111-2222-4333-8444-555555555555'
  const current = [
    { sessionId: 91, name: 'Current Example', staffRole: false },
    { sessionId: 92, name: 'Departing Example', staffRole: false },
  ]
  store.mergeSdkRoster({ meetingId: 'room', meetingUUID: 'instance-3', runId, participants: current })
  const { GET } = await import('../../app/api/zoom/live-stream/route')
  async function readFrame() {
    const abort = new AbortController()
    const response = await GET(new NextRequest('http://school.test/api/zoom/live-stream', { signal: abort.signal }))
    const reader = response.body!.getReader()
    const frame = new TextDecoder().decode((await reader.read()).value)
    abort.abort()
    return JSON.parse(frame.replace(/^data: /, '').trim())
  }
  const before = await readFrame()
  assert.deepEqual(before.unmatchedZoom.map((p: { name: string }) => p.name).sort(), ['Current Example', 'Departing Example'])
  store.mergeSdkRoster({ meetingId: 'room', meetingUUID: 'instance-3', runId, participants: [current[0]] })
  const after = await readFrame()
  assert.deepEqual(after.unmatchedZoom.map((p: { name: string }) => p.name), ['Current Example'])
  assert.ok(store.getCurrentState().participants.some(p => p.user_name === 'Departing Example'))
  assert.equal(store.getManualOverrides('group').length, 1)
  await store.flushLiveState()
  const saved = JSON.parse((await prisma.appPreference.findUniqueOrThrow({ where: { key: 'zoom:live-state' } })).value)
  assert.ok(saved.currentMeeting.participants.some((p: { user_name: string }) => p.user_name === 'Departing Example'))
})
