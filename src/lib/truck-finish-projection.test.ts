import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addDays,
  currentPaceHoursPerWeek,
  projectPracticalFinish,
  torontoDay,
  TRUCK_PROGRAM_HOURS,
  weeksLeftLabel,
} from './truck-finish-projection'

const NOW = new Date('2026-12-04T15:00:00Z')

function hoursAgo(days: number, hourUtc = 15): string {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString().replace(/T\d\d/, `T${String(hourUtc).padStart(2, '0')}`)
}

function hoursAhead(days: number): string {
  return new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000).toISOString()
}

test('50 hours at 8 per week finishes 44 open days after tomorrow', () => {
  const projection = projectPracticalFinish({
    signedStarts: [],
    scheduledStarts: [],
    now: NOW,
    paceHoursPerWeek: 8,
  })
  const tomorrow = addDays(torontoDay(NOW), 1)
  assert.equal(projection.signedHours, 0)
  assert.equal(projection.remainingHours, TRUCK_PROGRAM_HOURS)
  assert.equal(projection.finishDate, addDays(tomorrow, 43))
  assert.equal(projection.weeksLeft, 6.3)
  assert.equal(weeksLeftLabel(6.3, 8), '6.3 weeks left at 8 h/week')
  assert.equal(projection.afterRoadTest, false)
})

test('a closed week pushes the unbooked remainder later and leaves booked dates alone', () => {
  const open = projectPracticalFinish({
    signedStarts: [],
    scheduledStarts: [],
    now: NOW,
    paceHoursPerWeek: 8,
  })
  const tomorrow = addDays(torontoDay(NOW), 1)
  const closed = projectPracticalFinish({
    signedStarts: [],
    scheduledStarts: [],
    now: NOW,
    paceHoursPerWeek: 8,
    closures: [{ startDate: tomorrow, endDate: addDays(tomorrow, 6) }],
  })
  assert.equal(closed.finishDate, addDays(open.finishDate || tomorrow, 7))
})

test('booked lessons are used on their dates before any pace', () => {
  const third = hoursAhead(21)
  const projection = projectPracticalFinish({
    signedStarts: Array.from({ length: 20 }, () => hoursAgo(30)),
    scheduledStarts: [hoursAhead(7), hoursAhead(14), third, hoursAhead(28)],
    now: NOW,
    paceHoursPerWeek: 4,
    roadTestAt: hoursAhead(10),
  })
  // 40 signed + three future classes reach 46, the third class completes? 
  // 20 classes * 2 = 40. Need 10 more hours = 5 classes. Only 4 booked = 8 hours.
  // remaining 2 hours. Finish is after the last booking, not on the third.
  assert.equal(projection.signedHours, 40)
  assert.equal(projection.bookedHoursCounted, 8)
  assert.equal(projection.remainingHours, 2)
  assert.equal(projection.weeksLeft, 0.5)
  assert.ok(projection.finishDate && projection.finishDate > torontoDay(hoursAhead(28)))
  assert.equal(projection.afterRoadTest, true)
})

test('the lesson that completes 50 hours is the finish when bookings cover the rest', () => {
  const completing = hoursAhead(21)
  const projection = projectPracticalFinish({
    signedStarts: Array.from({ length: 22 }, () => hoursAgo(40)),
    scheduledStarts: [hoursAhead(7), hoursAhead(14), completing, hoursAhead(40), hoursAhead(50)],
    now: NOW,
    paceHoursPerWeek: 12,
  })
  assert.equal(projection.remainingHours, 0)
  assert.equal(projection.finishDate, torontoDay(completing))
  assert.equal(projection.weeksLeft, null)
})

test('a full set of signed classes is already finished', () => {
  const last = hoursAgo(3)
  const projection = projectPracticalFinish({
    signedStarts: [...Array.from({ length: 24 }, () => hoursAgo(20)), last],
    scheduledStarts: [hoursAhead(10)],
    now: NOW,
    paceHoursPerWeek: null,
  })
  assert.equal(projection.finished, true)
  assert.equal(projection.finishDate, torontoDay(last))
  assert.equal(projection.remainingHours, 0)
})

test('current pace needs a week of recent signed classes', () => {
  assert.equal(currentPaceHoursPerWeek([], NOW), null)
  assert.equal(currentPaceHoursPerWeek([hoursAgo(3)], NOW), null)
  // 4 classes, earliest 14 days ago: 8 hours / 2 weeks = 4.
  const pace = currentPaceHoursPerWeek([hoursAgo(14), hoursAgo(10), hoursAgo(7), hoursAgo(2)], NOW)
  assert.equal(pace, 4)
})

test('a finish on or before the road test is not a warning', () => {
  const projection = projectPracticalFinish({
    signedStarts: Array.from({ length: 25 }, () => hoursAgo(10)),
    scheduledStarts: [],
    now: NOW,
    paceHoursPerWeek: 8,
    roadTestAt: hoursAhead(30),
  })
  assert.equal(projection.afterRoadTest, false)
})
