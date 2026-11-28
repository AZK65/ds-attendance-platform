import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registrationApprovalDetails } from './registration-approval'

test('pending or failed checkout requires an explicit staff override', () => {
  for (const status of ['checkout_pending', 'failed']) {
    assert.throws(() => registrationApprovalDetails(status, {}), /Approve manually/)
    assert.deepEqual(registrationApprovalDetails(status, { manualApproval: true, approvalReason: 'etransfer', approvalNote: ' received ' }), {
      manualApprovalReason: 'etransfer', manualApprovalNote: 'received',
    })
  }
})
test('manual approval never supplies payment status, amount or paid timestamp', () => {
  for (const approvalReason of ['etransfer', 'cash', 'pay_later', 'other']) {
    const result = registrationApprovalDetails('checkout_pending', { manualApproval: true, approvalReason, approvalNote: 'Staff arrangement', paymentStatus: 'captured', paymentAmount: 25000 })
    assert.deepEqual(Object.keys(result).sort(), ['manualApprovalNote', 'manualApprovalReason'])
  }
})
test('reject missing or forged reasons and invalid notes', () => {
  for (const input of [
    { manualApproval: 'true' }, { manualApproval: true },
    { manualApproval: true, approvalReason: 'toString' },
    { manualApproval: true, approvalReason: 'other' },
    { manualApproval: true, approvalReason: 'cash', approvalNote: 10 },
    { manualApproval: true, approvalReason: 'cash', approvalNote: 'x'.repeat(501) },
  ]) assert.throws(() => registrationApprovalDetails('failed', input))
})
test('a live card hold cannot be silently bypassed or captured by manual approval', () => {
  assert.throws(() => registrationApprovalDetails('authorized', { manualApproval: true, approvalReason: 'etransfer' }), /card hold/)
})
test('existing captured, in-person and no-checkout approval flows stay available', () => {
  for (const status of ['captured', 'cash-pending', 'card-pending', 'cash-paid', 'voided', null]) {
    assert.deepEqual(registrationApprovalDetails(status, {}), { manualApprovalReason: null, manualApprovalNote: null })
  }
})
