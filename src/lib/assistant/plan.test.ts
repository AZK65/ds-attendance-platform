import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guardAssistantReply } from './complete'
import { planStaffMessage, scriptedReplyForResults } from './plan'

test('lookup reads a name and does not propose a change', () => {
  const plan = planStaffMessage('look up Amira Bennett')
  assert.deepEqual(plan.proposal, { type: 'lookup', query: 'Amira Bennett' })
  assert.equal(scriptedReplyForResults(plan, 2), 'I found 2 matches for “Amira Bennett”.')
  assert.equal(scriptedReplyForResults(plan, 0), 'I didn\'t find a student matching “Amira Bennett”.')
})

test('add to a group is a proposal with nothing to execute', () => {
  const plan = planStaffMessage('Please add Amira Bennett to the group Qazi Theory #1124.')
  assert.deepEqual(plan.proposal, {
    type: 'add-to-group',
    studentQuery: 'Amira Bennett',
    groupQuery: 'Qazi Theory #1124',
  })
  assert.match(plan.scriptedReply, /after you confirm/i)
  assert.equal('execute' in (plan.proposal || {}), false)
  assert.equal(JSON.stringify(plan).includes('"confirmed":true'), false)
})

test('a request that says send still only drafts', () => {
  const plan = planStaffMessage('whatsapp Amira Bennett that her class moved to 3pm')
  assert.equal(plan.proposal?.type, 'draft')
  if (plan.proposal?.type !== 'draft') return
  assert.equal(plan.proposal.channel, 'whatsapp')
  assert.equal(plan.proposal.audienceQuery, 'Amira Bennett')
  assert.equal(plan.proposal.body, 'her class moved to 3pm')
  assert.match(plan.scriptedReply, /not sent until you confirm/i)
})

test('email and sms drafts say they are not sent', () => {
  const email = planStaffMessage('draft an email to the truck group: road test is Thursday')
  assert.equal(email.proposal?.type, 'draft')
  if (email.proposal?.type === 'draft') {
    assert.equal(email.proposal.channel, 'email')
    assert.equal(email.proposal.body, 'road test is Thursday')
  }
  assert.match(email.scriptedReply, /not sent/i)

  const sms = planStaffMessage('draft an sms to Noah: bring your permit')
  if (sms.proposal?.type === 'draft') assert.equal(sms.proposal.channel, 'sms')
  assert.match(sms.scriptedReply, /not sent/i)
})

test('a trailing please does not become part of the name', () => {
  const plan = planStaffMessage('look up Amira Bennett please')
  assert.deepEqual(plan.proposal, { type: 'lookup', query: 'Amira Bennett' })
})

test('a greeting does not prepare an action', () => {
  const plan = planStaffMessage('hello')
  assert.equal(plan.proposal, null)
  assert.match(plan.scriptedReply, /confirm/i)
})

test('claimed completions are replaced with the safe reply', () => {
  const fallback = 'Nothing has been changed.'
  assert.equal(guardAssistantReply('Done, I added them to the group.', fallback), fallback)
  assert.equal(guardAssistantReply("I've sent the WhatsApp message.", fallback), fallback)
  assert.equal(guardAssistantReply('Message sent.', fallback), fallback)
  assert.equal(
    guardAssistantReply('Review the draft, then confirm on screen.', fallback),
    'Review the draft, then confirm on screen.',
  )
})
