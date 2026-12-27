import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readVault, writeVault } from './zoom-sdk-vault.mjs'

test('stores encrypted credentials with restrictive permissions and rejects tampering', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qazi-vault-test-'))
  const record = { clientId: 'test-id', clientSecret: 'test-secret', refreshToken: 'test-refresh' }
  await writeVault(dir, record)
  const content = await readFile(path.join(dir, 'credentials.enc'), 'utf8')
  assert.doesNotMatch(content, /test-secret|test-refresh/)
  assert.equal((await stat(path.join(dir, 'vault.key'))).mode & 0o777, 0o600)
  assert.equal((await stat(path.join(dir, 'credentials.enc'))).mode & 0o777, 0o600)
  assert.deepEqual(await readVault(dir), record)
  const envelope = JSON.parse(content)
  envelope.data = Buffer.from('tampered').toString('base64')
  await writeFile(path.join(dir, 'credentials.enc'), JSON.stringify(envelope))
  await assert.rejects(readVault(dir))
})

test('cannot write an incomplete credential', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qazi-vault-test-'))
  await assert.rejects(writeVault(dir, { clientId: 'a', clientSecret: 'b' }))
})
