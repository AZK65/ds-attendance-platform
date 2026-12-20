/* eslint-disable @typescript-eslint/no-require-imports -- Node test for the installed CommonJS dependency. */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const path = require('node:path')

test('WhatsApp group PDF retains its message ID even when media carries a private ID', async () => {
  const originalWindow = global.window
  const clientRoot = path.dirname(require.resolve('whatsapp-web.js'))
  const { LoadUtils } = require(path.join(clientRoot, 'src/util/Injected/Utils.js'))
  let submitted
  class MsgKey {
    constructor() { this._serialized = 'valid-outgoing-message-id' }
    static async newId() { return 'fresh-id' }
  }
  const groupId = { isLid: () => false, isGroup: () => true, isStatus: () => false }
  const chat = { id: groupId, groupMetadata: {} }
  global.window = {
    Store: {
      ChatGetters: { getIsNewsletter: () => false, getIsBroadcast: () => false },
      User: { getMaybeMeLidUser: () => ({ id: 'lid' }), getMaybeMePnUser: () => ({ id: 'phone' }) },
      MsgKey,
      WidFactory: { asUserWidOrThrow: value => value },
      EphemeralFields: { getEphemeralFields: () => ({}) },
      SendMessage: { addAndSendMsgToChat: (_chat, message) => {
        submitted = message
        assert.equal(message.id._serialized, 'valid-outgoing-message-id')
        assert.equal(Object.hasOwn(message, '__x_id'), false)
        return [Promise.resolve(), Promise.resolve()]
      } },
      Msg: { get: id => ({ id }) },
    },
  }
  try {
    LoadUtils()
    window.WWebJS.processMediaData = async () => ({
      __x_id: undefined,
      type: 'document',
      preview: '',
      toJSON: () => ({ __x_id: 'private-media-id', filename: 'test.pdf' }),
    })
    const result = await window.WWebJS.sendMessage(chat, '', {
      media: { mimetype: 'application/pdf', data: 'cGRm', filename: 'test.pdf' },
      sendMediaAsDocument: true,
      caption: 'Example',
    })
    assert.equal(result.id, 'valid-outgoing-message-id')
    assert.equal(submitted.filename, 'test.pdf')
    assert.equal(submitted.caption, 'Example')
    await window.WWebJS.sendMessage(chat, 'ordinary text', {})
    assert.equal(submitted.body, 'ordinary text')
  } finally {
    global.window = originalWindow
  }
})
