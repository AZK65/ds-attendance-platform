import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchTruncatedPhone, phoneToJid, scheduledMemberPhonesJson, stripPhoneFormatting } from './phone-normalize'

test('formatting is removed and a 10-digit number is not given a country code', () => {
  assert.equal(stripPhoneFormatting('+1 (514) 929-0118'), '15149290118')
  assert.equal(stripPhoneFormatting('514-929-0118'), '5149290118')
  assert.equal(stripPhoneFormatting('5149290118'), '5149290118')
  assert.equal(phoneToJid('5149290118'), '5149290118@c.us')
  assert.equal(phoneToJid('(514) 929-0118'), '5149290118@c.us')
  assert.equal(phoneToJid('+44 20 7946 0958'), '442079460958@c.us')
})

test('an already complete saved number is unchanged', () => {
  assert.equal(phoneToJid('15149290118'), '15149290118@c.us')
  assert.equal(scheduledMemberPhonesJson(['5149290118', '+1 (514) 555-0101']), '["5149290118","15145550101"]')
})

test('a truncated reminder phone is replaced only by the saved number that ends with it', () => {
  assert.deepEqual(
    matchTruncatedPhone('5149290118', ['+1 (514) 929-0118']),
    { kind: 'replace', from: '5149290118', to: '15149290118' },
  )
  assert.deepEqual(
    matchTruncatedPhone('5149290118', ['5149290118']),
    { kind: 'same', from: '5149290118', to: '5149290118' },
  )
  assert.deepEqual(
    matchTruncatedPhone('5149290118', []),
    { kind: 'unmatched', from: '5149290118' },
  )
  assert.deepEqual(
    matchTruncatedPhone('5149290118', ['15149290118', '4420794609585149290118']),
    { kind: 'ambiguous', from: '5149290118', options: ['15149290118', '4420794609585149290118'] },
  )
})
