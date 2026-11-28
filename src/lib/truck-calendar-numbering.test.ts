import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectTruckCalendar } from './truck-calendar-numbering'
import { refreshTruckReminder } from './truck-reminder-numbering'

test('a visible week uses full history, isolates students, and refreshes queued numbers', async () => {
  const original = global.fetch
  const key = process.env.TEAMUP_API_KEY, calendar = process.env.TEAMUP_CALENDAR_KEY
  process.env.TEAMUP_API_KEY = 'test'; process.env.TEAMUP_CALENDAR_KEY = 'test'
  const make = (id: string, date: string, phone: string, hours = 2) => ({ id, title: 'Truck Class 2 (Auto) - Student', notes: `Phone: ${phone}\nClassNumber: 2`, start_dt: `${date}T14:00:00-05:00`, end_dt: `${date}T${14 + hours}:00:00-05:00`, subcalendar_ids: [1] })
  const earlier = make('old', '2026-11-08', '15144499741', 4)
  const visible = make('current', '2026-11-29', '15144499741', 4)
  const other = make('other', '2026-11-29', '15145555555')
  try {
    global.fetch = async () => Response.json({ events: [earlier, visible, other] })
    const result = await projectTruckCalendar([visible, other])
    assert.equal(result[0].title, 'Truck Class 3-4 (Auto) - Student')
    assert.equal(result[1].title, 'Truck Class 1 (Auto) - Student')
    const reminder = await refreshTruckReminder({ memberPhones: '["15144499741"]', teamupEventId: 'current', classDateISO: '2026-11-29', classTime: '14:00-18:00' }, new Date('2026-11-28T14:00:00-05:00'))
    assert.match(reminder!.message, /Truck Class 3-4 tomorrow/)
    global.fetch = async () => new Response('unavailable', { status: 503 })
    await assert.rejects(() => projectTruckCalendar([visible]), /unavailable/)
    await assert.rejects(() => refreshTruckReminder({ memberPhones: '["15144499741"]', teamupEventId: 'current', classDateISO: '2026-11-29', classTime: '14:00-18:00' }), /unavailable/)
  } finally {
    global.fetch = original
    if (key === undefined) delete process.env.TEAMUP_API_KEY; else process.env.TEAMUP_API_KEY = key
    if (calendar === undefined) delete process.env.TEAMUP_CALENDAR_KEY; else process.env.TEAMUP_CALENDAR_KEY = calendar
  }
})
