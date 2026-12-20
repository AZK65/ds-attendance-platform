import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mediaSendOptions, requireMediaSendResult } from './media-send'

test('PDFs are sent as documents without marking the chat read', () => {
  assert.deepEqual(mediaSendOptions('application/pdf', '  Contract  '), {
    caption: 'Contract', sendMediaAsDocument: true, sendSeen: false,
  })
  assert.equal(mediaSendOptions('image/jpeg').sendMediaAsDocument, false)
  assert.equal(mediaSendOptions('video/mp4').sendMediaAsDocument, false)
  assert.equal(mediaSendOptions('audio/ogg').sendMediaAsDocument, false)
})

test('an unconfirmed send is not recorded as success', () => {
  assert.throws(() => requireMediaSendResult(undefined), /Check the chat before trying again/)
  assert.throws(() => requireMediaSendResult(null), /did not confirm/)
  assert.doesNotThrow(() => requireMediaSendResult({ id: { _serialized: 'test' } }))
})
