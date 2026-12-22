import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseStatementCsv } from './csv'
import { cleanMerchant, isCloverDeposit, rowFingerprint } from './merchant'
import { resolveDateRange, weekBounds, percentChange, monthsBefore } from './dates'
import { enrolledInLastYear } from './recent'
import { invoicePaidFor, paymentBucket, paymentMethodLabel, programFromInvoiceText, registrationPaymentOpen } from './program'

test('csv reads debit and credit columns', () => {
  const parsed = parseStatementCsv([
    'Date,Description,Debit,Credit',
    '2026-12-01,LOYER IMMEUBLE,3200.00,',
    '2026-12-02,CLOVER DEPOSIT,,4812.40',
  ].join('\n'))
  assert.equal(parsed.rows.length, 2)
  assert.equal(parsed.rows[0].amountCents, -320000)
  assert.equal(parsed.rows[1].amountCents, 481240)
})

test('clover deposits are detected only on money in', () => {
  assert.equal(isCloverDeposit('CLOVER DEPOSIT 120226', 481240), true)
  assert.equal(isCloverDeposit('CLOVER FEE', -1200), false)
})

test('merchant cleaning drops store numbers', () => {
  assert.equal(cleanMerchant('PETRO-CANADA 4412 LAVAL'), 'PETRO-CANADA LAVAL')
})

test('row fingerprints change with the account', () => {
  const base = { postedOn: '2026-12-01', description: 'RENT', amountCents: -100 }
  assert.notEqual(
    rowFingerprint({ ...base, accountName: 'Operating' }),
    rowFingerprint({ ...base, accountName: 'Savings' }),
  )
})

test('this year runs from January through today', () => {
  const range = resolveDateRange('this-year', null, null, new Date('2026-12-22T15:00:00Z'))
  assert.equal(range.start, '2026-01-01')
  assert.equal(range.end, '2026-12-22')
})

test('week bounds are Monday to Sunday', () => {
  assert.deepEqual(weekBounds('2026-12-22'), { start: '2026-12-21', end: '2026-12-27' })
})

test('payment methods map onto the money chart', () => {
  assert.equal(paymentBucket('online'), 'card')
  assert.equal(paymentBucket('cash'), 'cash')
  assert.equal(paymentBucket('e-transfer'), 'etransfer')
})

test('paid-for text comes from invoice line descriptions', () => {
  assert.equal(invoicePaidFor('[{"description":"Class 5 registration","quantity":1}]'), 'Class 5 registration')
  assert.equal(invoicePaidFor('[{"description":"Road test"},{"description":"Extra lesson"}]'), 'Road test · Extra lesson')
  assert.equal(invoicePaidFor('[]'), null)
  assert.equal(invoicePaidFor('[{"description":""}]'), null)
})

test('recent payment labels follow the stored invoice method', () => {
  assert.equal(paymentMethodLabel('card'), 'Card / Clover')
  assert.equal(paymentMethodLabel('online'), 'Card / Clover')
  assert.equal(paymentMethodLabel('cash'), 'Cash')
  assert.equal(paymentMethodLabel(null), null)
  assert.equal(paymentMethodLabel(null, true), 'Card / Clover')
})

test('invoice wording can name the program', () => {
  assert.equal(programFromInvoiceText('Class 1 truck deposit'), 'class1')
  assert.equal(programFromInvoiceText('Class 5 road lesson'), 'class5')
})

test('confirmed registrations stay open until captured or paid', () => {
  assert.equal(registrationPaymentOpen('cash-pending'), true)
  assert.equal(registrationPaymentOpen('failed'), true)
  assert.equal(registrationPaymentOpen('captured'), false)
})

test('percent change is null when the previous month is zero', () => {
  assert.equal(percentChange(100, 0), null)
  assert.equal(percentChange(90, 100), -10)
})

test('twelve months before a day keeps the same day of month', () => {
  assert.equal(monthsBefore('2026-12-22', 12), '2025-12-22')
})

test('old roster rows stay out unless a recent registration enrolls them', () => {
  const since = '2025-12-22'
  assert.equal(enrolledInLastYear({ phone: '5145550101', createdOn: '2023-04-01' }, [], since), false)
  assert.equal(enrolledInLastYear({ phone: '5145550101', createdOn: '2026-03-01' }, [], since), true)
  assert.equal(enrolledInLastYear(
    { phone: '5145550101', createdOn: '2023-04-01' },
    [{ phoneNumber: '15145550101', createdAt: new Date('2026-06-01T15:00:00Z'), confirmedAt: new Date('2026-06-02T15:00:00Z') }],
    since,
  ), true)
})
