import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rankStudentSuggestions } from './truck-student-suggest'
import { summarizeExamAttempts } from './truck-exam-result'

test('truck students are suggested before car students', () => {
  const ranked = rankStudentSuggestions('pat', [
    { name: 'Pat Carrow', phone: '5145550199', vehicleType: 'car', externalStudentId: 91999 },
    { name: 'Quinn Patel', phone: '15145550108', vehicleType: 'truck', externalStudentId: 91008 },
  ])
  assert.deepEqual(ranked.map(row => row.name), ['Quinn Patel', 'Pat Carrow'])
  assert.equal(ranked[0].phone, '15145550108')
  assert.equal(ranked[1].phone, '5145550199')
})

test('a formatted saved number is filled without adding or dropping digits', () => {
  const ranked = rankStudentSuggestions('quinn', [
    { name: 'Quinn Patel', phone: '+1 (514) 555-0108', vehicleType: 'truck', externalStudentId: 91008 },
    { name: 'Quinn Patel', phone: '5145550108', vehicleType: 'truck', externalStudentId: null },
  ])
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].phone, '15145550108')
})

test('a partial exam result names the missing part', () => {
  const outcome = summarizeExamAttempts([{
    eventId: 'e1',
    examDate: '2026-11-01',
    inspectionPassed: true,
    practicalPassed: false,
    recordedAt: '2026-11-01T18:00:00.000Z',
  }])
  assert.equal(outcome.badge, 'Retake: Practical')
  assert.equal(outcome.nextPart, 'practical')
  assert.equal(outcome.passed, false)
})
