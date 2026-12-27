import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { writeVault, readVault } from './zoom-sdk-vault.mjs'
import { checkObfCapability } from './zoom-sdk-token-check.mjs'

test('persists rotated refresh token even if the subsequent OBF request fails', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qazi-token-'))
  try {
    await writeVault(dir, { clientId: 'client', clientSecret: 'secret', refreshToken: 'old' })
    let calls = 0
    const request = async () => ++calls === 1
      ? { ok: true, json: async () => ({ access_token: 'access', refresh_token: 'new' }) }
      : { ok: false, status: 403 }
    await assert.rejects(checkObfCapability(dir, request), /HTTP 403/)
    assert.equal((await readVault(dir)).refreshToken, 'new')
  } finally { await rm(dir, { recursive: true, force: true }) }
})
