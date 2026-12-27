import test from 'node:test'
import assert from 'node:assert/strict'
import { createSetup } from './zoom-sdk-oauth-setup.mjs'

test('the setup form is local, rejects invalid origins, and does not echo a secret', async (t) => {
  const setup = createSetup({ clientId: 'test-id', redirectUri: 'https://example.trycloudflare.com/api/zoom-sdk/callback', callbackPort: 43994 })
  await new Promise(resolve => setup.server.listen(0, '127.0.0.1', resolve))
  t.after(setup.close)
  const base = `http://127.0.0.1:${setup.server.address().port}`
  const response = await fetch(base + setup.setupPath)
  assert.equal(response.headers.get('referrer-policy'), 'same-origin')
  assert.equal((await fetch(base + setup.setupPath, { method: 'POST', headers: { origin: 'https://attacker.invalid', 'content-type': 'application/x-www-form-urlencoded' }, body: 'secret=hidden' })).status, 403)
  const accepted = await fetch(base + setup.setupPath, { method: 'POST', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: 'secret=hidden' })
  assert.equal(accepted.status, 200)
  assert.doesNotMatch(await accepted.text(), /hidden/)
})
