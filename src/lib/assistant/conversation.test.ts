import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterSearch, beginTurn } from './conversation'
import { emptySession, type StudentCard } from './types'

const amira: StudentCard = {
  id: 'local-amira',
  name: 'Amira Bennett',
  phone: '15145550147',
  detail: 'Saved in the app',
  source: 'local',
}
const other: StudentCard = {
  id: 'local-other',
  name: 'Amira Khan',
  phone: '15145550199',
  detail: 'Saved in the app',
  source: 'local',
}

test('a certificate request shows the one matching student and asks one follow-up', () => {
  const started = beginTurn('make a new certificate for Amira Bennett', emptySession())
  assert.equal(started.searchQuery, 'Amira Bennett')
  assert.equal(started.confirmation, null)
  const turn = afterSearch(started, [amira], [])
  assert.equal(turn.students.length, 1)
  assert.equal(turn.students[0].name, 'Amira Bennett')
  assert.equal(turn.session.waiting, 'certificate_type')
  assert.equal(turn.choices.length, 2)
  assert.equal(turn.confirmation, null)
  assert.match(turn.text, /Phase 1/)
})

test('two matches ask which person and do not pick one', () => {
  const started = beginTurn('certificate for Amira', emptySession())
  const turn = afterSearch(started, [amira, other], [])
  assert.equal(turn.session.waiting, 'which_student')
  assert.equal(turn.students.length, 2)
  assert.equal(turn.session.student, null)
  assert.equal(turn.confirmation, null)
  assert.match(turn.text, /Which one/)
})

test('no match asks for more detail and invents nobody', () => {
  const started = beginTurn('make a certificate for Nobody Special', emptySession())
  const turn = afterSearch(started, [], [])
  assert.deepEqual(turn.students, [])
  assert.equal(turn.confirmation, null)
  assert.match(turn.text, /could not find/i)
})

test('the certificate is not created until the follow-up is answered and confirmed', () => {
  const started = beginTurn('make a new certificate for Amira Bennett', emptySession())
  const asked = afterSearch(started, [amira], [])
  const confirmed = beginTurn('full', asked.session)
  assert.equal(confirmed.confirmation?.action, 'create_certificate')
  assert.equal(confirmed.confirmation?.args.certificateType, 'full')
  assert.equal(confirmed.session.waiting, 'confirm')
  const yes = beginTurn('yes', confirmed.session)
  assert.equal(yes.confirmation?.action, 'create_certificate')
  assert.equal(yes.session.pending?.action, 'create_certificate')
})

test('leads and groups do not ask for a student or change anything', () => {
  const leads = beginTurn('any new leads?', emptySession())
  assert.equal(leads.session.task, 'leads')
  assert.equal(leads.searchQuery, null)
  assert.equal(leads.confirmation, null)
  const groups = beginTurn('show groups', emptySession())
  assert.equal(groups.session.task, 'groups')
  assert.equal(groups.confirmation, null)
})

test('urdu speech asks the follow-up in urdu', () => {
  const started = beginTurn('امیرہ بینیٹ کے لیے سرٹیفکیٹ بناؤ', emptySession(), 'ur-PK')
  assert.equal(started.language, 'ur')
  const turn = afterSearch(started, [amira], [])
  assert.equal(turn.language, 'ur')
  assert.match(turn.text, /فیز ون/)
  assert.equal(turn.confirmation, null)
})
