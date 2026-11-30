import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { nameFromDisposition, readAgentFile, safeFileName, saveAgentFile, MAX_FILE_BYTES } from './files'
import { fileOf, toTranscript, FOLD_AFTER } from './transcript'
import type { AgentStep } from './types'

const home = mkdtempSync(path.join(tmpdir(), 'agent-files-test-'))
const previous = process.env.DATABASE_URL
process.env.DATABASE_URL = `file:${path.join(home, 'test.db')}`
after(() => {
  rmSync(home, { recursive: true, force: true })
  if (previous === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = previous
})

test('a produced file can be opened again by its link, and only by a real id', async () => {
  const bytes = new TextEncoder().encode('%PDF-1.4 sample')
  const saved = await saveAgentFile(bytes, 'invoice-QAZI-0001.pdf', 'application/pdf; charset=binary')
  assert.match(saved.url, /^\/api\/agent\/files\/[a-f0-9]{32}$/)
  assert.equal(saved.contentType, 'application/pdf')
  assert.equal(saved.sizeBytes, bytes.byteLength)

  const read = await readAgentFile(saved.id)
  assert.ok(read)
  assert.equal(read.meta.name, 'invoice-QAZI-0001.pdf')
  assert.deepEqual(new Uint8Array(read.bytes), bytes)

  assert.equal(await readAgentFile('0'.repeat(32)), null)
  // Nothing but a well-formed id ever reaches the filesystem.
  assert.equal(await readAgentFile('../../../etc/passwd'), null)
  assert.equal(await readAgentFile(`${saved.id}/../${saved.id}`), null)
})

test('a file that is too large is refused', async () => {
  await assert.rejects(saveAgentFile(new Uint8Array(MAX_FILE_BYTES + 1), 'big.pdf', 'application/pdf'), /too large/)
})

test('file names are made safe and get an extension when they lack one', () => {
  assert.equal(safeFileName('invoice-generate', 'application/pdf'), 'invoice-generate.pdf')
  assert.equal(safeFileName('invoice.pdf', 'application/pdf'), 'invoice.pdf')
  assert.equal(safeFileName('../../evil"name\n.pdf', 'application/pdf'), '.. .. evil name .pdf')
  assert.equal(safeFileName('', 'application/octet-stream'), 'file')
  assert.equal(safeFileName('sheet.xlsx', 'application/pdf'), 'sheet.xlsx')
})

test('the name a route gave its download is used', () => {
  assert.equal(nameFromDisposition('attachment; filename="invoice-QAZI-0001.pdf"'), 'invoice-QAZI-0001.pdf')
  assert.equal(nameFromDisposition("attachment; filename*=UTF-8''relev%C3%A9.pdf"), 'relevé.pdf')
  assert.equal(nameFromDisposition('inline'), null)
  assert.equal(nameFromDisposition(null), null)
})

function tool(id: string, result: unknown): AgentStep {
  return { id, kind: 'tool', name: 'platform_read', summary: id, icon: 'search', status: 'success', startedAt: 0, result }
}

test('only a link into this app’s own file store becomes a file card', () => {
  const url = `/api/agent/files/${'a'.repeat(32)}`
  assert.deepEqual(fileOf(tool('ok', { file: { name: 'a.pdf', contentType: 'application/pdf', sizeBytes: 10, url } })), {
    name: 'a.pdf',
    contentType: 'application/pdf',
    sizeBytes: 10,
    url,
  })
  assert.equal(fileOf(tool('offsite', { file: { name: 'a.pdf', url: 'https://example.com/a.pdf' } })), null)
  assert.equal(fileOf(tool('script', { file: { name: 'a', url: 'javascript:alert(1)' } })), null)
  assert.equal(fileOf(tool('old', { file: true, open: '/api/invoice/x' })), null)
  assert.equal(fileOf(tool('none', { count: 2 })), null)
})

test('a step that produced a file is never folded into a group', () => {
  const url = `/api/agent/files/${'b'.repeat(32)}`
  const reads = Array.from({ length: FOLD_AFTER + 1 }, (_, i) => tool(`r${i}`, { count: i }))
  const items = toTranscript([...reads, tool('pdf', { file: { name: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1, url } })])
  assert.deepEqual(
    items.map(item => (item.kind === 'step' ? item.step.id : 'group')),
    ['group', 'pdf'],
  )
})
