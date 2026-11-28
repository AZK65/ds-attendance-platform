import assert from 'node:assert/strict'
import { test } from 'node:test'
import { numberTruckBatch, numberTruckEvents, truckClassRange } from './truck-class-numbering'
import { buildTruckReminderMessage, truckSessionFromEvent } from './truck-reminders'
import type { StudentCalendarEvent } from './student-calendar-history'

const event = (id: string, day: number, hours: number, old = 1): StudentCalendarEvent => ({
  id, title: `Truck Class ${old} (Auto) - ANIL`, notes: `TruckClass: yes\nPhone: 15144499741\nClassNumber: ${old}`,
  start_dt: `2026-11-${String(day).padStart(2, '0')}T14:00:00-05:00`,
  end_dt: `2026-11-${String(day).padStart(2, '0')}T${14 + hours}:00:00-05:00`, subcalendar_ids: [1],
})
const row = (date: string, hours = 2, classNumber = 1) => ({ date, startTime: '14:00', endTime: `${14 + hours}:00`, isExam: false, classNumber })

test('Anil: repeated source numbers become chronological 2-hour ranges, without altering bookings', () => {
  const history = [event('1', 8, 4), event('2', 9, 4, 2), event('3', 11, 4, 3), event('4', 17, 2, 2), event('5', 18, 2, 3), event('6', 19, 2, 4), event('7', 22, 4, 5), event('8', 24, 2, 7)]
  const result = numberTruckEvents(history)
  assert.deepEqual(result.map(e => e.title.split(' (')[0]), ['Truck Class 1-2', 'Truck Class 3-4', 'Truck Class 5-6', 'Truck Class 7', 'Truck Class 8', 'Truck Class 9', 'Truck Class 10-11', 'Truck Class 12'])
  result.forEach((e, i) => { assert.equal(e.id, history[i].id); assert.equal(e.start_dt, history[i].start_dt); assert.equal(e.end_dt, history[i].end_dt); assert.deepEqual(e.subcalendar_ids, history[i].subcalendar_ids) })
  assert.deepEqual(numberTruckEvents(result), result, 'idempotent')
})

test('manual or stale batch numbers cannot restart numbering', () => {
  const result = numberTruckBatch([event('1', 8, 4), event('2', 9, 4, 2)], [row('2026-11-17', 4, 2), row('2026-11-18', 2, 3)])
  assert.deepEqual(result.map(e => [e.classNumber, e.classNumberEnd]), [[5, 6], [7, 7]])
})

test('backdated and unordered rows use chronology, not highest old label', () => {
  const result = numberTruckBatch([event('1', 8, 2, 99), event('2', 19, 2, 99)], [row('2026-11-22'), row('2026-11-09')])
  assert.deepEqual(result.map(e => e.classNumber), [4, 2])
})

test('cancelled classes, exams, car and theory do not consume practical numbers', () => {
  const result = numberTruckEvents([event('1', 8, 2), { ...event('2', 9, 4), title: 'Truck Exam' }, { ...event('3', 10, 4), title: 'Session 1 (In-Car)' }, { ...event('4', 11, 4), notes: 'Cancelled: yes' }, event('5', 12, 2)])
  assert.equal(result.at(-1)?.title, 'Truck Class 2 (Auto) - ANIL')
})

test('legacy 3h bookings use the attendance carry-forward rule', () => {
  const result = numberTruckEvents([event('1', 8, 3), event('2', 9, 3)])
  assert.deepEqual(result.map(e => e.title), ['Truck Class 1 (Auto) - ANIL', 'Truck Class 2-3 (Auto) - ANIL'])
})

test('new odd, zero and reversed durations are rejected; exams do not use a number', () => {
  for (const hours of [0, 1, 3, -2]) assert.throws(() => numberTruckBatch([], [row('2026-11-17', hours)]))
  assert.equal(numberTruckBatch([], [{ ...row('2026-11-17', 1), isExam: true }])[0].classNumber, null)
})

test('reminder parsing and wording preserve a range', () => {
  const e = numberTruckEvents([event('1', 8, 4)])[0]
  const session = truckSessionFromEvent({ title: e.title, notes: e.notes, startDt: e.start_dt, endDt: e.end_dt })!
  assert.equal(session.classNumber, '1-2')
  assert.match(buildTruckReminderMessage({ ...session, classDateISO: session.date, sendAt: new Date('2026-11-07T14:00:00-05:00') }), /Truck Class 1-2/)
  assert.equal(truckClassRange(10, 11), '10-11')
})
