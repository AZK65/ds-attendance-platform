import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { callPlatform, classifyRequest, referencesAttachment, sanitiseResult, guideForArea, searchCatalog, AREAS } from './platform-api'
import { PLATFORM_CATALOG } from './platform-catalog.generated'

// classifyRequest is the safety boundary for the agent's access to the whole
// platform. These cases are the contract.

test('logins, student sessions, card charges and streams cannot be called at all', () => {
  const blocked: [Parameters<typeof classifyRequest>[0], string][] = [
    ['POST', '/api/auth'],
    ['DELETE', '/api/auth/sessions'],
    ['POST', '/api/agent/chat'],
    ['POST', '/api/registrations/abc123/capture'],
    ['POST', '/api/registrations/abc123/void'],
    ['POST', '/api/register'],
    ['POST', '/api/register/checkout'],
    ['POST', '/api/register/checkout/verify'],
    ['POST', '/api/book/lookup'],
    ['POST', '/api/leads/webhook'],
    ['GET', '/api/leads/webhook'],
    ['POST', '/api/zoom/webhook'],
    ['POST', '/api/whatsapp/disconnect'],
    ['GET', '/api/whatsapp/qr'],
    ['GET', '/api/kiosk/stream'],
    ['PUT', '/api/enroll/sometoken'],
    ['GET', '/api/payment/config'],
  ]
  for (const [method, path] of blocked) {
    assert.equal(classifyRequest(method, path).tier, 'blocked', `${method} ${path}`)
  }
})

test('anything that is not this platform’s /api is blocked', () => {
  for (const path of ['https://example.com/api/x', '//example.com/api/x', '/login', '/apix/foo', '']) {
    assert.equal(classifyRequest('GET', path).tier, 'blocked', path)
  }
})

test('reads run without approval', () => {
  const reads: [Parameters<typeof classifyRequest>[0], string][] = [
    ['GET', '/api/invoice/list'],
    ['GET', '/api/registrations'],
    ['GET', '/api/leads?status=new'],
    ['GET', '/api/whatsapp/status'],
    ['POST', '/api/ocr'],
    ['POST', '/api/register/ocr-licence'],
    ['POST', '/api/scheduling/batch-classes'],
    ['GET', '/api/register/contract'],
  ]
  for (const [method, path] of reads) {
    assert.equal(classifyRequest(method, path).tier, 'read', `${method} ${path}`)
  }
})

test('everything else stops for a person — including routes nobody has catalogued', () => {
  const writes: [Parameters<typeof classifyRequest>[0], string][] = [
    ['POST', '/api/invoice/save'],
    ['PUT', '/api/invoice/update-payment'],
    ['POST', '/api/groups/create'],
    ['POST', '/api/inbox/chats/123/messages'],
    ['POST', '/api/registrations/abc/confirm'],
    ['POST', '/api/scheduling/rebuild-reminders'],
    ['POST', '/api/some-route-added-next-year'],
    ['PATCH', '/api/another/new/thing'],
    // A GET that sends the outgoing queue is a write, whatever its verb says.
    ['GET', '/api/scheduled-messages/process'],
  ]
  for (const [method, path] of writes) {
    assert.equal(classifyRequest(method, path).tier, 'write', `${method} ${path}`)
  }
})

test('risky writes carry a warning for the approval card', () => {
  assert.match(classifyRequest('DELETE', '/api/invoice/abc').warnings.join(' '), /Deletes data/)
  assert.match(classifyRequest('POST', '/api/groups/g1/message').warnings.join(' '), /WhatsApp/)
  assert.match(classifyRequest('POST', '/api/certificate/next-number').warnings.join(' '), /certificate number/)
  assert.match(classifyRequest('PUT', '/api/certificate/settings').warnings.join(' '), /counter/)
  assert.match(classifyRequest('POST', '/api/invoice/send-email').warnings.join(' '), /email/)
})

test('no catalogued operation with a body-changing verb is treated as a read by accident', () => {
  const allowedReadPosts = new Set([
    '/api/ocr', '/api/register/ocr-licence', '/api/scheduling/batch-classes', '/api/scheduling/groups-next-theory',
    '/api/phone-change/preview', '/api/students/batch-match', '/api/zoom/participants', '/api/zoom/meetings',
    '/api/certificate/generate', '/api/attendance/zoom-pdf', '/api/scheduling/truck-schedule-pdf', '/api/invoice/generate',
  ])
  for (const entry of PLATFORM_CATALOG) {
    if (entry.method === 'GET') continue
    const { tier } = classifyRequest(entry.method, entry.path)
    if (tier === 'read') assert.ok(allowedReadPosts.has(entry.path), `${entry.method} ${entry.path} must not be a read`)
  }
})

test('file bytes never reach the model and long lists are cut', () => {
  const cleaned = sanitiseResult({
    signature: `data:image/png;base64,${'A'.repeat(5000)}`,
    name: 'A Student',
    rows: Array.from({ length: 200 }, (_, i) => ({ i })),
  }) as { signature: string; name: string; rows: unknown[] }
  assert.match(cleaned.signature, /file data omitted/)
  assert.equal(cleaned.name, 'A Student')
  assert.equal(cleaned.rows.length, 101)
})

test('attachment references are recognised wherever they sit', () => {
  assert.equal(referencesAttachment({ licenceImage: '$attachment:0' }), true)
  assert.equal(referencesAttachment({ a: [{ b: '$attachment_base64:2' }] }), true)
  assert.equal(referencesAttachment({ note: 'see $attachment:0 in text' }), false)
})

test('the catalogue matches the routes on disk — run `npm run agent:catalog` if this fails', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap(name => {
      const full = join(dir, name)
      return statSync(full).isDirectory() ? walk(full) : name === 'route.ts' ? [full] : []
    })
  let handlers = 0
  for (const file of walk('src/app/api')) {
    handlers += (readFileSync(file, 'utf8').match(/^export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/gm) || []).length
  }
  assert.equal(PLATFORM_CATALOG.length, handlers)
})

test('every route belongs to an area the agent is told about', () => {
  const known = new Set([...Object.keys(AREAS), 'agent', 'auth', 'book', 'payment'])
  const missing = new Set(PLATFORM_CATALOG.map(entry => entry.path.split('/')[2]).filter(area => !known.has(area)))
  assert.deepEqual([...missing], [])
  assert.ok(guideForArea('invoice').length > 10)
})

test('the gateway refuses to leave this server, before any request is made', async () => {
  const context = { cookie: 'sid=test', attachments: [] }
  for (const path of ['//example.com/api/x', 'https://example.com/api/x', '/api/../admin', '/login']) {
    await assert.rejects(callPlatform({ method: 'GET', path }, context), /own \/api routes/, path)
  }
})

test('a reference to a file that is not attached fails clearly instead of sending the placeholder', async () => {
  await assert.rejects(
    callPlatform({ method: 'POST', path: '/api/ocr', body: { licenceImage: '$attachment:0' } }, { cookie: '', attachments: [] }),
    /no attachment number 0/,
  )
})

test('search matches word by word, the way staff phrase things', () => {
  const paths = (term: string) => searchCatalog(term).map(entry => `${entry.method} ${entry.path}`)

  // The phrase appears nowhere verbatim; each word has to be matched on its own.
  assert.ok(paths('send message').includes('POST /api/inbox/chats/[chatId]/messages'))
  assert.ok(paths('direct').includes('POST /api/inbox/chats/[chatId]/messages'))
  assert.equal(paths('refund')[0], 'POST /api/invoice/refund')
  assert.equal(paths('licence photo')[0].startsWith('POST /api/'), true)
  assert.ok(paths('licence photo').includes('POST /api/ocr'))
  assert.ok(paths('leads').includes('GET /api/leads'))
})

test('search gives back a short list, and nothing for noise', () => {
  assert.ok(searchCatalog('message').length <= 12)
  assert.deepEqual(searchCatalog('the of to'), [])
  assert.deepEqual(searchCatalog('zzzqqq'), [])
})
