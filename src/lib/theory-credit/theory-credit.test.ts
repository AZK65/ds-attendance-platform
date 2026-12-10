import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  THEORY_CREDIT_HOURS_LABEL,
  THEORY_CREDIT_PROOF,
  THEORY_ELSEWHERE_GRADES,
  THEORY_ELSEWHERE_LABEL,
  programProgressLines,
  programRecorded,
  recordedTheoryHours,
  showsTheoryElsewhereCard,
  theoryTransferProfileControl,
  transferMarkForListRow,
  theoryElsewhereProgress,
} from './display'
import { TheoryCreditError } from './errors'
import { parseTheoryCreditFields } from './validate'
import { emptyManual, getEffectiveRsep1Values, isSheetComplete } from '../rsep1/values'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const dbDir = mkdtempSync(path.join(tmpdir(), 'theory-credit-db-'))
process.env.DATABASE_URL = `file:${path.join(dbDir, 'test.db')}`

let store: typeof import('./store')
let prisma: typeof import('../db').prisma

before(async () => {
  execSync('npx prisma db push --skip-generate --accept-data-loss', {
    cwd: root,
    env: process.env,
    stdio: 'pipe',
  })
  store = await import('./store')
  prisma = (await import('../db')).prisma
})

test('the migration only adds the school name and completion date', () => {
  const sql = readFileSync(
    path.join(root, 'prisma/migrations/20261202140000_add_student_theory_credit/migration.sql'),
    'utf8',
  )
  assert.match(sql, /CREATE TABLE "StudentTheoryCredit"/)
  assert.match(sql, /"previousSchoolName"/)
  assert.match(sql, /"theoryCompletedOn"/)
  assert.equal(/StudentTheoryCreditFile|previousSchoolNumber|currentFileId|DROP|RENAME|ALTER TABLE/i.test(sql), false)
})

test('the theory-elsewhere card is only the saved transfer mark', () => {
  const saved = {
    previousSchoolName: 'Northline Driving School',
    theoryCompletedOn: null,
    createdBy: 'Sample staff',
    createdAt: '2026-12-01T15:00:00.000Z',
    updatedAt: '2026-12-01T15:00:00.000Z',
  }
  assert.equal(showsTheoryElsewhereCard(null), false)
  assert.equal(showsTheoryElsewhereCard(undefined), false)
  assert.equal(showsTheoryElsewhereCard(saved), true)
  assert.equal(theoryTransferProfileControl(null), 'mark')
  assert.equal(theoryTransferProfileControl(saved), 'card')
})

test('a credited student shows 75 of 75 theory hours and those hours count toward 125', () => {
  assert.equal(THEORY_ELSEWHERE_LABEL, 'Completed at another school')
  assert.equal(theoryElsewhereProgress('Northline Driving School'), 'Completed at another school (Northline Driving School)')
  assert.equal(THEORY_CREDIT_HOURS_LABEL, '75 / 75 h')
  assert.equal(THEORY_ELSEWHERE_GRADES, 'Completed at another school – grades not on file')
  assert.equal(THEORY_CREDIT_PROOF, 'Proof: learner licence presented at sign-up.')
  assert.equal(recordedTheoryHours(false, 0), 0)
  assert.equal(recordedTheoryHours(true, 0), 75)
  assert.equal(recordedTheoryHours(true, 12), 75)
  const full = programRecorded(75, 46)
  assert.equal(full.hours, 121)
  assert.equal(full.percent, 97)
  const lines = programProgressLines(recordedTheoryHours(true, 0), 46)
  assert.equal(lines.hoursLine, '121 of 125 h')
  assert.equal(lines.percentLine, '97% of the program recorded')
  const theoryOnly = programProgressLines(recordedTheoryHours(true, 0), 0)
  assert.equal(theoryOnly.hoursLine, '75 of 125 h')
  assert.equal(theoryOnly.percent, 60)
})

test('a theory credit does not complete the sheet or invent mastery', () => {
  const effective = getEffectiveRsep1Values(emptyManual('Jordan Hale'), [], new Date('2026-12-02T15:00:00Z'))
  assert.equal(isSheetComplete(effective), false)
  assert.equal(effective.competencies.c1.mastery, null)
  assert.equal(effective.competencies.c6.mastery, null)
})

test('the mark needs a school name and does not require a completion date', () => {
  assert.throws(
    () => parseTheoryCreditFields({ previousSchoolName: '  ' }),
    (error: unknown) => (error as TheoryCreditError).code === 'school_required',
  )
  const parsed = parseTheoryCreditFields({ previousSchoolName: ' Northline Driving School ' })
  assert.equal(parsed.previousSchoolName, 'Northline Driving School')
  assert.equal(parsed.theoryCompletedOn, null)
})

test('the date column stays and becomes optional', () => {
  const sql = readFileSync(
    path.join(root, 'prisma/migrations/20261202190000_theory_credit_date_optional/migration.sql'),
    'utf8',
  )
  assert.match(sql, /"theoryCompletedOn" TEXT,/)
  assert.match(sql, /INSERT INTO "new_StudentTheoryCredit"/)
  assert.match(sql, /"theoryCompletedOn"/)
  assert.equal(/Rsep1|ClassSignature|DROP TABLE "(?!StudentTheoryCredit")/i.test(sql), false)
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
  })
  const saved = await store.saveTheoryCredit({
    externalStudentId: 900001,
    fields,
    actorLabel: 'Sample staff',
  })
  assert.equal(saved.previousSchoolName, 'Northline Driving School')
  assert.equal(saved.theoryCompletedOn, null)
  assert.equal(saved.createdBy, 'Sample staff')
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

  const listed = await store.listTheoryCredits()
  assert.deepEqual(listed.map(row => row.externalStudentId), [900001])

  await store.removeTheoryCredit(900001)
  assert.equal(await store.getTheoryCredit(900001), null)
  assert.equal(await prisma.rsep1TheoryEvaluation.count(), 0)
  const stillSigned = await prisma.classSignature.findFirst({ where: { eventId: 'event-keep' } })
  assert.equal(stillSigned?.signatureDataUrl, 'data:image/png;base64,abc')
  assert.equal(await prisma.studentTheoryCredit.count(), 0)
})

test('a no-group list row shows the Transfer mark from its registration id', () => {
  const marked = new Set([10071, 10073])
  const sahil = {
    phone: '15145550173',
    needsGroup: true,
    externalStudentId: 10073,
    name: 'Sample No Group',
  }
  assert.equal(transferMarkForListRow(sahil, undefined, new Map(), marked), true)
  assert.equal(transferMarkForListRow({ ...sahil, externalStudentId: null }, undefined, new Map(), marked), false)
  assert.equal(
    transferMarkForListRow(
      { phone: '5145550108', needsGroup: true, externalStudentId: null },
      undefined,
      new Map([['5145550108', 10071]]),
      marked,
    ),
    true,
  )
  assert.equal(transferMarkForListRow(sahil, 10071, new Map(), new Set([10073])), true)
})
