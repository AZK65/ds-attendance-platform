import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeStudentProgress } from './student-progress'

// No Teamup keys in the test environment, so the calendar contributes nothing
// and these cases pin the profile-only rules.
delete process.env.TEAMUP_API_KEY
delete process.env.TEAMUP_CALENDAR_KEY

const dates = (prefix: string, numbers: number[]) =>
  Object.fromEntries(numbers.map(n => [`${prefix}${n}Date`, '2026-01-01']))

test('a new student has all 12 modules and 15 road classes left', async () => {
  const progress = await computeStudentProgress({ name: 'Test Student' }, '5145550100')
  assert.deepEqual(progress.completed, [])
  assert.deepEqual(progress.theoryCompleted, [])
  assert.equal(progress.remaining.length, 15)
})

test('road classes 1-7 done with modules 1-9: eight road classes remain', async () => {
  const row = { name: 'Test Student', ...dates('module', [1, 2, 3, 4, 5, 6, 7, 8, 9]), ...dates('sortie', [1, 2, 3, 4, 5, 6, 7]) }
  const progress = await computeStudentProgress(row, '5145550100')
  assert.deepEqual(progress.completed, [1, 2, 3, 4, 5, 6, 7])
  assert.deepEqual(progress.remaining, [8, 9, 10, 11, 12, 13, 14, 15])
  assert.deepEqual(progress.theoryCompleted, [1, 2, 3, 4, 5, 6, 7, 8, 9])
})

test('reaching a road class implies every lower one and the theory that gates it', async () => {
  const progress = await computeStudentProgress({ name: 'Test Student', sortie9Date: '2026-02-01' }, '5145550100')
  assert.deepEqual(progress.completed, [1, 2, 3, 4, 5, 6, 7, 8, 9])
  // 1-5 for the learner's licence, then 6→S1, 7→S3, 8→S5, 9→S7, 10→S9.
  assert.deepEqual(progress.theoryCompleted, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.deepEqual(progress.sources.fromDb, [9])
})
