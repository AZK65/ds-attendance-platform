import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, chmod, copyFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { makeSdkJwt, validateTarget } from './zoom-sdk-worker.mjs'
import { writeVault, readVault } from './zoom-sdk-vault.mjs'

test('only targets the configured live meeting with an instance ID', () => {
  const valid = { isLive: true, meetingId: '123456789', meetingUUID: 'instance' }
  assert.equal(validateTarget(valid, '123456789'), true)
  assert.equal(validateTarget({ ...valid, isLive: false }, '123456789'), false)
  assert.equal(validateTarget({ ...valid, meetingUUID: '' }, '123456789'), false)
  assert.equal(validateTarget(valid, '987654321'), false)
})

test('creates a short-lived participant JWT without placing the secret in its payload', () => {
  const jwt = makeSdkJwt('client-id', 'private-secret', '123456789', 1700000000000)
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())
  assert.equal(payload.appKey, 'client-id')
  assert.equal(payload.role, 0)
  assert.equal(payload.mn, '123456789')
  assert.equal(payload.exp - payload.iat, 7200)
  assert.equal(JSON.stringify(payload).includes('private-secret'), false)
})

test('worker obtains a token and forwards a complete roster for the same live instance', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qazi-worker-'))
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  let child
  try {
    const vaultDir = path.join(dir, 'vault')
    await writeVault(vaultDir, { clientId: 'test-client', clientSecret: 'test-secret', refreshToken: 'old', meetingPassword: 'pass', internalAuthSecret: 'test-internal-secret-value' })
    const docker = path.join(dir, 'docker')
    await copyFile(path.join(scriptDir, 'tests/zoom-worker-fake-docker.mjs'), docker)
    await chmod(docker, 0o700)
    const eventFile = path.join(dir, 'event.json')
    child = spawn(process.execPath, ['--import', path.join(scriptDir, 'tests/zoom-worker-fetch-mock.mjs'), path.join(scriptDir, 'zoom-sdk-worker.mjs')], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ZOOM_SDK_VAULT_DIR: vaultDir, ZOOM_ATTENDANCE_MEETING_ID: '123456789', QAZI_TEST_EVENT_FILE: eventFile },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let captured = ''
    child.stdout.on('data', data => { captured += data })
    child.stderr.on('data', data => { captured += data })
    let event
    for (let i = 0; i < 250 && !event; i++) {
      try { event = JSON.parse(await readFile(eventFile, 'utf8')) } catch { await delay(20) }
    }
    assert.ok(event, `worker did not deliver the roster: ${captured}`)
    assert.equal(event.meetingId, '123456789')
    assert.equal(event.meetingUUID, 'test-instance')
    assert.equal(event.participants.length, 2)
    assert.equal((await readVault(vaultDir)).refreshToken, 'rotated')
    assert.equal(captured.includes('test-secret'), false)
    assert.equal(captured.includes('Test Student'), false)
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM')
      await new Promise(resolve => child.once('close', resolve))
    }
    await rm(dir, { recursive: true, force: true })
  }
})
