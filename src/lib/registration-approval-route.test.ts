import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NextRequest } from 'next/server'

test('confirmation endpoint rejects unacknowledged unpaid registrations and makes completed retries idempotent', async () => {
  let record = { id: 'test-only', status: 'submitted', externalId: null as number | null, paymentStatus: 'checkout_pending' }
  // Intentionally no write methods: any accidental DB/payment work fails this test.
  Object.assign(globalThis, { prisma: { studentRegistration: { findUnique: async () => record } } })
  const { POST } = await import('../app/api/registrations/[id]/confirm/route')
  const request = (body: unknown) => POST(new NextRequest('http://localhost/api/registrations/test-only/confirm', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'test-only' }) })
  assert.equal((await request({})).status, 400)
  assert.equal((await request({ manualApproval: true, approvalReason: 'invalid' })).status, 400)
  record = { ...record, status: 'draft' }
  assert.equal((await request({ manualApproval: true, approvalReason: 'etransfer' })).status, 400)
  record = { ...record, status: 'confirmed', externalId: 123 }
  const retry = await request({ manualApproval: true, approvalReason: 'etransfer' })
  assert.equal(retry.status, 200)
  assert.deepEqual(await retry.json(), { success: true, studentId: 123, alreadyConfirmed: true })
})
