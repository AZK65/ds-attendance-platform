import assert from 'node:assert/strict'
import { test } from 'node:test'
import { phonesMatch } from './student-match'
import {
  classColumnLabel,
  eventMatchesStudent,
  lastClassWithZoomFallback,
  pickLastAndNextClass,
} from './student-list-classes'

const NOW = new Date('2026-12-18T15:00:00Z').getTime()

test('phones match on the last 10 digits after formatting is removed', () => {
  assert.equal(phonesMatch('5149290118', '15149290118'), true)
  assert.equal(phonesMatch('+1 (514) 929-0118', '514-929-0118'), true)
  assert.equal(phonesMatch('5149290118', '4385550199'), false)
  assert.equal(phonesMatch('', '5149290118'), false)
})

test('a 10-digit Phone line matches an 11-digit student, and the next class is the soonest future one', () => {
  const picked = pickLastAndNextClass([
    { title: 'Truck Class 4', notes: 'Phone: 5149290118', start_dt: '2026-12-13T18:00:00Z' },
    { title: 'Truck Class 6', notes: 'Phone: 5149290118', start_dt: '2027-01-20T18:00:00Z' },
    { title: 'Truck Class 5', notes: 'Phone: 15149290118', start_dt: '2026-12-28T18:00:00Z' },
    { title: 'Someone else', notes: 'Phone: 4385550199', start_dt: '2026-12-20T18:00:00Z' },
  ], NOW, '1 (514) 929-0118', [])
  assert.equal(picked.lastClass?.title, 'Truck Class 4')
  assert.equal(picked.nextClass?.title, 'Truck Class 5')
})

test('a group theory class with no phone attaches by the group name', () => {
  const event = { title: 'Class 1 Theory 11/14 - Qazi Truck #002', notes: '', start_dt: '2026-11-05T22:30:00Z' }
  assert.equal(eventMatchesStudent(event, '15145550102', ['Qazi Truck #002']), true)
  assert.equal(eventMatchesStudent(event, '15145550102', ['Qazi Truck #001']), false)
  assert.equal(eventMatchesStudent(
    { ...event, notes: 'Phone: 5145550199' },
    '15145550102',
    ['Qazi Truck #002'],
  ), false)
})

test('Zoom fills Last Class only when the calendar has no past class', () => {
  const zoom = { date: '2026-12-13T18:00:00Z', title: 'Module 4 (Zoom)' }
  const calendar = { date: '2026-11-05T22:30:00Z', title: 'Truck Class 2' }
  assert.equal(lastClassWithZoomFallback(calendar, zoom)?.title, 'Truck Class 2')
  assert.equal(lastClassWithZoomFallback(null, zoom)?.title, 'Module 4 (Zoom)')
})

test('the column shows the short date and the relative phrase', () => {
  const now = new Date('2026-12-18T15:00:00Z')
  assert.equal(classColumnLabel('2026-12-13T15:00:00Z', now), 'Dec 13 · 5d ago')
  assert.equal(classColumnLabel('2027-01-20T15:00:00Z', now), 'Jan 20 · in 33d')
})
