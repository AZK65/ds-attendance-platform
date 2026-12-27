// Independent attendance worker. It only sends positive SDK observations to
// the platform's internal roster endpoint, never replaces attendance.
import { createHmac, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { readVault } from './zoom-sdk-vault.mjs'
import { getObfToken } from './zoom-sdk-token-check.mjs'

export function makeSdkJwt(clientId, clientSecret, meetingNumber, now = Date.now()) {
  const iat = Math.floor(now / 1000) - 30
  const exp = iat + 7200
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const payload = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ appKey: clientId, mn: meetingNumber, role: 0, iat, exp, tokenExp: exp })}`
  return `${payload}.${createHmac('sha256', clientSecret).update(payload).digest('base64url')}`
}

export function validateTarget(target, allowedMeetingId) {
  return Boolean(target && target.isLive === true && target.meetingId === allowedMeetingId &&
    typeof target.meetingUUID === 'string' && target.meetingUUID.length > 0 && target.meetingUUID.length <= 256)
}

async function worker() {
  const vaultDir = process.env.ZOOM_SDK_VAULT_DIR || '/var/lib/qazi-zoom-attendance'
  const { internalAuthSecret: secret } = await readVault(vaultDir)
  if (typeof secret !== 'string' || secret.trim() !== secret || secret.length < 16 || /[\r\n]/.test(secret)) throw new Error('Internal authentication is not configured')
  const allowed = process.env.ZOOM_ATTENDANCE_MEETING_ID || ''
  if (!/^\d{9,15}$/.test(allowed)) throw new Error('Configure the approved Zoom meeting number')
  const workerImage = process.env.ZOOM_ATTENDANCE_IMAGE || 'qazi-zoom-attendance:1.1.0'
  if (!/^qazi-zoom-attendance:1\.[01]\.0$/.test(workerImage)) throw new Error('Invalid attendance worker image')
  const endpoint = new URL(process.env.ZOOM_ATTENDANCE_ENDPOINT || 'https://qazidrivingschool.ca/api/zoom/sdk-roster')
  if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'qazidrivingschool.ca' || endpoint.pathname !== '/api/zoom/sdk-roster' || endpoint.search || endpoint.hash || endpoint.username || endpoint.password) throw new Error('Invalid attendance endpoint')
  const headers = { 'x-internal-secret': secret, 'content-type': 'application/json' }
  const call = async (method, body) => fetch(endpoint, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000), redirect: 'error' })
  let current = null
  let lastAttempt = 0
  let stopping = false
  const shutdown = new AbortController()
  const stop = () => { stopping = true; shutdown.abort(); if (current) current.process.kill('SIGTERM') }
  process.once('SIGINT', stop); process.once('SIGTERM', stop)

  async function start(target) {
    lastAttempt = Date.now()
    const stored = await readVault(vaultDir)
    if (typeof stored.meetingPassword !== 'string' || /[\r\n]/.test(stored.meetingPassword)) throw new Error('Meeting passcode not configured')
    const obf = await getObfToken(vaultDir)
    const jwt = makeSdkJwt(stored.clientId, stored.clientSecret, target.meetingId)
    const runId = randomUUID()
    const child = spawn('docker', ['run', '--rm', '--init', '-i', '--log-driver', 'none', '--name', 'qazi-zoom-attendance-live', '--cpus=.35', '--memory=512m', '--pids-limit=256', workerImage], { stdio: ['pipe', 'pipe', 'pipe'] })
    current = { process: child, meetingId: target.meetingId, meetingUUID: target.meetingUUID, runId }
    const run = current
    child.stdin.on('error', () => {})
    child.stdin.end(`${target.meetingId}\n${stored.meetingPassword}\n${jwt}\n${obf}\n`)
    let pending = '', sending = false, latest = null
    async function sendLatest() {
      if (sending || !latest || stopping || current !== run) return
      sending = true
      const participants = latest; latest = null
      try {
        const res = await call('POST', { meetingId: run.meetingId, meetingUUID: run.meetingUUID, runId, participants })
        if (!res.ok) console.error(`Attendance snapshot rejected (HTTP ${res.status})`)
      } catch { console.error('Attendance snapshot could not be delivered') }
      finally { sending = false; if (latest) void sendLatest() }
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', data => {
      pending += data
      if (pending.length > 1024 * 1024) { console.error('SDK output exceeded limit'); child.kill('SIGTERM'); return }
      for (;;) {
        const end = pending.indexOf('\n'); if (end < 0) break
        const line = pending.slice(0, end); pending = pending.slice(end + 1)
        try {
          const event = JSON.parse(line)
          if (event.type === 'roster' && Array.isArray(event.participants) && event.participants.length <= 1000) {
            latest = event.participants; void sendLatest()
          }
        } catch { /* Never log Zoom participant data or SDK diagnostics. */ }
      }
    })
    child.stderr.resume() // SDK logs may contain meeting/participant details.
    child.on('error', () => { console.error('Could not start the Zoom attendance process'); if (current === run) current = null })
    child.on('close', () => { if (current === run) current = null; if (!stopping) console.error('Zoom attendance process ended; will retry') })
  }

  while (!stopping) {
    try {
      const res = await call('GET')
      if (!res.ok) throw new Error('Live status unavailable')
      const target = await res.json()
      if (current && (!validateTarget(target, allowed) || current.meetingUUID !== target.meetingUUID)) {
        current.process.kill('SIGTERM')
      } else if (!current && validateTarget(target, allowed) && Date.now() - lastAttempt >= 60000) {
        await start(target)
      }
    } catch { console.error('Could not check or start Zoom attendance; will retry') }
    if (!stopping) await delay(15000, undefined, { signal: shutdown.signal }).catch(() => {})
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  worker().catch(() => { console.error('Zoom attendance worker could not start; check configuration'); process.exitCode = 1 })
}
