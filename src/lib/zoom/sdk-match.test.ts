import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchZoomToWhatsApp } from './client'

test('SDK evidence and webhook evidence do not double-count attendance time', () => {
  const participants = [
    { id: 'webhook', name: 'Amira Bennett', join_time: '2026-01-01T10:00:00Z', leave_time: '2026-01-01T11:00:00Z', duration: 3600 },
    { id: 'sdk:run:123', name: 'Amira Bennett', join_time: '2026-01-01T10:10:00Z', leave_time: '2026-01-01T11:00:00Z', duration: 3000 },
  ]
  const members = [{ name: 'Amira Bennett', pushName: null, phone: '15145550101' }]
  const result = matchZoomToWhatsApp(participants, members)
  assert.equal(result.matched.length, 1)
  assert.equal(result.matched[0].duration, 3600)
  assert.equal(matchZoomToWhatsApp(participants.slice().reverse(), members).matched[0].duration, 3600)
})

test('unknown SDK names are never automatically matched as empty device names', () => {
  const participants = [{ id: 'sdk:run:1', name: '(unknown)', join_time: '2026-01-01T10:00:00Z', leave_time: '', duration: 1 }]
  const result = matchZoomToWhatsApp(participants, [{ name: 'iPhone', pushName: null, phone: '15145550101' }])
  assert.equal(result.matched.length, 0)
  assert.equal(result.absent.length, 1)
  assert.equal(result.unmatchedZoom.length, 1)
  const learned = matchZoomToWhatsApp(
    [{ ...participants[0], name: 'iPhone' }],
    [{ name: 'Amira Bennett', pushName: null, phone: '15145550101' }],
    [{ zoomName: 'iPhone', whatsappPhone: '15145550101', whatsappName: 'Amira Bennett' }],
  )
  assert.equal(learned.matched.length, 0)
})

test('attendance matching never writes participant names or phone numbers to logs', () => {
  const original = console.log
  const logs: string[] = []
  console.log = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
  try {
    matchZoomToWhatsApp(
      [{ id: '1', name: 'Private Example', join_time: '2026-01-01T10:00:00Z', leave_time: '', duration: 1 }],
      [{ name: 'Private Example', pushName: null, phone: '15145550101' }],
    )
  } finally { console.log = original }
  assert.ok(logs.every(line => !line.includes('Private Example') && !line.includes('15145550101')))
})
