import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NextRequest } from 'next/server'
import { POST } from '../app/api/scheduling/truck-classes/route'

test('preview and booking fail closed on missing history; preview never creates events', async () => {
  const original = global.fetch
  const previousKey = process.env.TEAMUP_API_KEY, previousCalendar = process.env.TEAMUP_CALENDAR_KEY
  process.env.TEAMUP_API_KEY = 'test'; process.env.TEAMUP_CALENDAR_KEY = 'test'
  const body = { studentName: 'ANIL', studentPhone: '15144499741', subcalendarId: 1, previewOnly: true,
    classes: [{ date: '2026-12-01', startTime: '14:00', endTime: '18:00', isExam: false, classNumber: 99 }] }
  const request = (overrides = {}) => new NextRequest('http://localhost/api/scheduling/truck-classes', { method: 'POST', body: JSON.stringify({ ...body, ...overrides }) })
  let writes = 0
  try {
    global.fetch = async (_url, init) => { if (init?.method && init.method !== 'GET') writes++; return new Response('unavailable', { status: 503 }) }
    assert.equal((await POST(request())).status, 503)
    assert.equal((await POST(request({ previewOnly: false }))).status, 503, 'lock released after error')
    assert.equal(writes, 0)
    global.fetch = async (_url, init) => {
      if (init?.method && init.method !== 'GET') writes++
      assert.equal(init?.cache, 'no-store')
      return Response.json({ events: [{ id: '1', title: 'Truck Class 1 - ANIL', notes: 'Phone: 15144499741', start_dt: '2026-11-08T14:00:00-05:00', end_dt: '2026-11-08T18:00:00-05:00', subcalendar_ids: [1] }] })
    }
    const result = await POST(request())
    assert.equal(result.status, 200)
    assert.deepEqual((await result.json()).classes.map((c: { classNumber: number; classNumberEnd: number }) => [c.classNumber, c.classNumberEnd]), [[3, 4]])
    assert.equal(writes, 0)
  } finally {
    global.fetch = original
    if (previousKey === undefined) delete process.env.TEAMUP_API_KEY; else process.env.TEAMUP_API_KEY = previousKey
    if (previousCalendar === undefined) delete process.env.TEAMUP_CALENDAR_KEY; else process.env.TEAMUP_CALENDAR_KEY = previousCalendar
  }
})
