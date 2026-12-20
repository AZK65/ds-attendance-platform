import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runningPaymentBalances, type RunningInvoice } from './invoice-running-balance'

const row = (id: string, date: string, total: number, extra: Partial<RunningInvoice> = {}): RunningInvoice => ({
  id, invoiceNumber: id, invoiceDate: date, paidAt: null, total, paymentStatus: 'paid', billingAccountId: 'account', chargeCents: 0, ...extra,
})
const run = (rows: RunningInvoice[], openingChargesCents = 100000) => runningPaymentBalances({ accountId: 'account', openingChargesCents, invoices: rows })

test('a verified course total steps down by each payment, in cents', () => {
  assert.deepEqual(run([row('b', '2026-02-02', 150), row('a', '2026-01-01', 250), row('c', '2026-03-03', 100.25)]), { startingBalance: 1000, byInvoiceId: { a: 750, b: 600, c: 499.75 } })
})
test('a custom single charge and unpaid invoice use the recorded charge', () => {
  assert.deepEqual(run([row('a', '2026-01-01', 250, { chargeCents: 100000 }), row('b', '2026-02-01', 150, { paymentStatus: 'unpaid' })], 0), { startingBalance: 1000, byInvoiceId: { a: 750 } })
})
test('credits are retained and not falsely rounded to zero', () => {
  assert.deepEqual(run([row('a', '2026-01-01', 1100)]), { startingBalance: 1000, byInvoiceId: { a: -100 } })
})
test('unlinked or different accounts, refunds and extra charges do not invent a timeline', () => {
  for (const rows of [
    [row('a', '2026-01-01', 250, { billingAccountId: null })],
    [row('a', '2026-01-01', 250, { billingAccountId: 'other' })],
    [row('a', '2026-01-01', 250, { paymentStatus: 'refunded' })],
    [row('a', '2026-01-01', 250), row('b', '2026-02-01', 50, { chargeCents: 5000 })],
  ]) assert.equal(run(rows), null)
  assert.equal(run([row('a', '2026-01-01', 250)], 0), null)
})
test('same-day ambiguous payments are withheld; exact times establish order', () => {
  assert.equal(run([row('a', '2026-01-01', 250), row('b', '2026-01-01', 150)]), null)
  assert.deepEqual(run([row('b', '2026-01-01', 150, { paidAt: '2026-01-01T20:00:00Z' }), row('a', '2026-01-01', 250, { paidAt: '2026-01-01T18:00:00Z' })]), { startingBalance: 1000, byInvoiceId: { a: 750, b: 600 } })
})
