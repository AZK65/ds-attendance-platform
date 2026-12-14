import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizePhone, phoneToJid, planTenDigitPhoneFix, scheduledMemberPhonesJson } from './phone-normalize'

test('a 10-digit Canadian number becomes a WhatsApp id with the leading 1', () => {
  assert.deepEqual(normalizePhone('5149290118'), { digits: '15149290118', flagged: false })
  assert.deepEqual(normalizePhone('(514) 929-0118'), { digits: '15149290118', flagged: false })
  assert.equal(phoneToJid('5149290118'), '15149290118@c.us')
  assert.equal(phoneToJid('5149290118@c.us'), '15149290118@c.us')
})

test('an 11-digit number that already starts with 1 is kept', () => {
  assert.deepEqual(normalizePhone('15149290118'), { digits: '15149290118', flagged: false })
  assert.equal(phoneToJid('+1 514 929 0118'), '15149290118@c.us')
})

test('anything else is left unchanged and flagged', () => {
  assert.deepEqual(normalizePhone('447911123456'), { digits: '447911123456', flagged: true })
  assert.deepEqual(normalizePhone('25149290118'), { digits: '25149290118', flagged: true })
  assert.equal(phoneToJid('447911123456'), '447911123456@c.us')
})

test('scheduled reminder phones use the same 10-digit rule', () => {
  assert.equal(scheduledMemberPhonesJson(['5149290118', '15145550101']), '["15149290118","15145550101"]')
  assert.deepEqual(planTenDigitPhoneFix(['5149290118', '15145550101', 'not-a-number']), [
    { index: 0, from: '5149290118', to: '15149290118' },
  ])
})
