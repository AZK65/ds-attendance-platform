import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  THEORY_ELSEWHERE_GRADES,
  externalStudentIdOf,
  formatTheoryCreditDate,
  isTransferStudent,
  theoryElsewhereProgress,
  theoryProgressLabel,
} from './display'
import { TheoryCreditError } from './errors'
import { parseTheoryCreditFields } from './validate'
import { emptyManual, getEffectiveRsep1Values, isSheetComplete } from '../rsep1/values'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const dbDir = mkdtempSync(path.join(tmpdir(), 'theory-credit-db-'))
const fileDir = mkdtempSync(path.join(tmpdir(), 'theory-credit-files-'))
process.env.DATABASE_URL = `file:${path.join(dbDir, 'test.db')}`

const jpeg = () => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from('sample-proof'.padEnd(16, ' ')),
  Buffer.from([0xff, 0xd9]),
])

let store: typeof import('./store')
let prisma: typeof import('../db').prisma

before(async () => {
  execSync('npx prisma db push --skip-generate --accept-data-loss', {
    cwd: root,
    env: process.env,
    stdio: 'pipe',
  })
  store = await import('./store')
  store.setTheoryCreditsRoot(fileDir)
  prisma = (await import('../db')).prisma
})

test('the migration only adds the theory-credit tables', () => {
  const sql = readFileSync(
    path.join(root, 'prisma/migrations/20261202140000_add_student_theory_credit/migration.sql'),
    'utf8',
  )
  assert.match(sql, /CREATE TABLE "StudentTheoryCredit"/)
  assert.match(sql, /CREATE TABLE "StudentTheoryCreditFile"/)
  assert.equal(/DROP|RENAME|ALTER TABLE/i.test(sql), false)
})

test('progress wording names the school and date, and grades stay a display sentence', () => {
  assert.equal(formatTheoryCreditDate('2026-08-15'), 'Aug 15, 2026')
  assert.equal(
    theoryElsewhereProgress('Northline Driving School', '2026-08-15'),
    'Completed at another school (Northline Driving School, Aug 15, 2026)',
  )
  assert.equal(THEORY_ELSEWHERE_GRADES, 'Completed at another school – grades not on file')
  assert.equal(theoryProgressLabel({ credit: null, hoursLabel: '0 / 75 h' }), '0 / 75 h')
  assert.equal(
    theoryProgressLabel({
      credit: { previousSchoolName: 'Northline Driving School', theoryCompletedOn: '2026-08-15' },
      hoursLabel: '0 / 75 h',
    }),
    'Completed at another school (Northline Driving School, Aug 15, 2026)',
  )
})

test('a theory credit does not complete the sheet or invent mastery', () => {
  const effective = getEffectiveRsep1Values(emptyManual('Jordan Hale'), [], new Date('2026-12-02T15:00:00Z'))
  assert.equal(isSheetComplete(effective), false)
  assert.equal(effective.competencies.c1.mastery, null)
  assert.equal(effective.competencies.c6.mastery, null)
  assert.equal(effective.competencies.c7.mastery, null)
})

test('field checks reject a blank school, a bad date, and a future date', () => {
  const now = new Date('2026-12-02T15:00:00Z')
  assert.throws(
    () => parseTheoryCreditFields({
      previousSchoolName: '  ',
      previousSchoolNumber: '',
      theoryCompletedOn: '2026-08-15',
      note: '',
    }, now),
    (error: unknown) => (error as TheoryCreditError).code === 'school_required',
  )
  assert.throws(
    () => parseTheoryCreditFields({
      previousSchoolName: 'Northline',
      previousSchoolNumber: '',
      theoryCompletedOn: '2026-13-01',
      note: '',
    }, now),
    (error: unknown) => (error as TheoryCreditError).code === 'invalid_date',
  )
  assert.throws(
    () => parseTheoryCreditFields({
      previousSchoolName: 'Northline',
      previousSchoolNumber: '',
      theoryCompletedOn: '2027-01-01',
      note: '',
    }, now),
    (error: unknown) => (error as TheoryCreditError).code === 'future_date',
  )
  const parsed = parseTheoryCreditFields({
    previousSchoolName: ' Northline Driving School ',
    previousSchoolNumber: '  ',
    theoryCompletedOn: '2026-08-15',
    note: ' Practical only. ',
  }, now)
  assert.equal(parsed.previousSchoolName, 'Northline Driving School')
  assert.equal(parsed.previousSchoolNumber, null)
  assert.equal(parsed.note, 'Practical only.')
})

test('saving a mark does not write grades or change a signature', async () => {
  await prisma.classSignature.create({
    data: {
      eventId: 'event-keep',
      studentPhone: '5145550108',
      studentName: 'Jordan Hale',
      signatureDataUrl: 'data:image/png;base64,abc',
    },
  })
  const fields = parseTheoryCreditFields({
    previousSchoolName: 'Northline Driving School',
    previousSchoolNumber: 'TR-2048',
    theoryCompletedOn: '2026-08-15',
    note: 'Practical only.',
  }, new Date('2026-12-02T15:00:00Z'))
  const saved = await store.saveTheoryCredit({
    externalStudentId: 900001,
    fields,
    actorLabel: 'Sample staff',
  })
  assert.equal(saved.previousSchoolName, 'Northline Driving School')
  assert.equal(saved.previousSchoolNumber, 'TR-2048')
  assert.equal(saved.createdBy, 'Sample staff')
  assert.equal(saved.proof, null)
  assert.equal(await prisma.rsep1TheoryEvaluation.count(), 0)
  const signature = await prisma.classSignature.findFirst({ where: { eventId: 'event-keep' } })
  assert.equal(signature?.signatureDataUrl, 'data:image/png;base64,abc')

  const edited = await store.saveTheoryCredit({
    externalStudentId: 900001,
    fields: { ...fields, previousSchoolName: 'Northline Truck School' },
    actorLabel: 'Later staff',
  })
  assert.equal(edited.previousSchoolName, 'Northline Truck School')
  assert.equal(edited.createdBy, 'Sample staff')
  assert.equal(await prisma.studentTheoryCredit.count(), 1)

  const withProof = await store.uploadTheoryCreditProof({
    externalStudentId: 900001,
    bytes: jpeg(),
    originalName: 'other-school.jpg',
    actorSessionId: 'session-1',
  })
  assert.equal(withProof.proof?.originalName, 'other-school.jpg')
  assert.equal(withProof.proof?.available, true)
  await assert.rejects(
    () => store.uploadTheoryCreditProof({
      externalStudentId: 900001,
      bytes: jpeg(),
      originalName: 'replacement.jpg',
      actorSessionId: 'session-1',
    }),
    (error: unknown) => (error as TheoryCreditError).code === 'reason_required',
  )
  await assert.rejects(
    () => store.uploadTheoryCreditProof({
      externalStudentId: 900001,
      bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      originalName: 'bad.svg',
      reason: 'Wrong file',
      actorSessionId: 'session-1',
    }),
    (error: unknown) => (error as TheoryCreditError).code === 'unsupported_file',
  )
  const replaced = await store.uploadTheoryCreditProof({
    externalStudentId: 900001,
    bytes: jpeg(),
    originalName: 'replacement.jpg',
    reason: 'Clearer photo',
    actorSessionId: 'session-1',
  })
  assert.equal(replaced.proof?.originalName, 'replacement.jpg')
  assert.equal(await prisma.studentTheoryCreditFile.count({ where: { creditId: { not: '' } } }), 2)
  const first = await prisma.studentTheoryCreditFile.findFirst({ orderBy: { version: 'asc' } })
  assert.ok(first?.storedPath)
  assert.ok(first?.replacedAt)

  const listed = await store.listTheoryCredits()
  assert.deepEqual(listed.map(row => row.externalStudentId), [900001])

  await store.removeTheoryCredit(900001)
  assert.equal(await store.getTheoryCredit(900001), null)
  assert.equal(await prisma.rsep1TheoryEvaluation.count(), 0)
  const stillSigned = await prisma.classSignature.findFirst({ where: { eventId: 'event-keep' } })
  assert.equal(stillSigned?.signatureDataUrl, 'data:image/png;base64,abc')
  assert.equal(await prisma.studentTheoryCredit.count(), 0)
})

test('the transfer list matches a roster id from the registration or the database match', () => {
  const ids = new Set([900001])
  const bySuffix = new Map([['5145550108', 900001]])
  assert.equal(isTransferStudent(900001, ids), true)
  assert.equal(isTransferStudent(900002, ids), false)
  assert.equal(isTransferStudent(null, ids), false)
  assert.equal(
    externalStudentIdOf({ phone: '15145550108', externalStudentId: null }, null, bySuffix),
    900001,
  )
  assert.equal(
    externalStudentIdOf({ phone: '15145550108' }, 42, bySuffix),
    42,
  )
  assert.equal(
    externalStudentIdOf({ phone: '15145550108', externalStudentId: 7 }, 42, bySuffix),
    7,
  )
})
