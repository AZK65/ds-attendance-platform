import test from 'node:test'
import assert from 'node:assert/strict'
import { createOAuthTest } from './zoom-sdk-oauth-dev.mjs'

test('rejects non-local or malformed callback destinations', () => {
  const params = { clientId: 'id', clientSecret: 'secret' }
  assert.throws(() => createOAuthTest({ ...params, redirectUri: 'https://attacker.example/api/zoom-sdk/callback' }))
  assert.throws(() => createOAuthTest({ ...params, redirectUri: 'http://127.0.0.1:43991/api/zoom-sdk/callback?extra=x' }))
  assert.doesNotThrow(() => createOAuthTest({ ...params, redirectUri: 'https://example.trycloudflare.com/api/zoom-sdk/callback' }))
})

test('requires an unguessable start link, validates state, and exchanges only once', async (t) => {
  let calls = 0
  const app = createOAuthTest({ clientId: 'test-client', clientSecret: 'test-secret', fetchImpl: async (_url, options) => {
    calls++
    assert.equal(options.body.get('redirect_uri'), app.redirectUri)
    return new Response(JSON.stringify({ access_token: 'never-expose-this-token' }), { status: 200 })
  } })
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve))
  t.after(() => app.server.close())
  const base = `http://127.0.0.1:${app.server.address().port}`
  assert.equal((await fetch(`${base}/start?key=wrong`)).status, 403)
  const start = await fetch(`${base}${app.startPath}`, { redirect: 'manual' })
  assert.equal(start.status, 302)
  const state = new URL(start.headers.get('location')).searchParams.get('state')
  assert.ok(state)
  assert.equal((await fetch(`${base}/api/zoom-sdk/callback?code=demo&state=wrong`)).status, 403)
  const callback = `${base}/api/zoom-sdk/callback?code=demo&state=${encodeURIComponent(state)}`
  const success = await fetch(callback)
  assert.equal(success.status, 200)
  assert.doesNotMatch(await success.text(), /never-expose-this-token/)
  assert.equal((await fetch(callback)).status, 403)
  assert.equal(calls, 1)
})

test('reports a failed exchange without exposing Zoom response or credentials', async (t) => {
  const app = createOAuthTest({ clientId: 'id', clientSecret: 'secret', fetchImpl: async () => new Response('sensitive details', { status: 401 }) })
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve))
  t.after(() => app.server.close())
  const base = `http://127.0.0.1:${app.server.address().port}`
  const start = await fetch(`${base}${app.startPath}`, { redirect: 'manual' })
  const state = new URL(start.headers.get('location')).searchParams.get('state')
  const result = await fetch(`${base}/api/zoom-sdk/callback?code=demo&state=${encodeURIComponent(state)}`)
  assert.equal(result.status, 502)
  assert.doesNotMatch(await result.text(), /secret|sensitive/)
})
