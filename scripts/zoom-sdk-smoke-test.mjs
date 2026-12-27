// One-off test only: joins a separate meeting, never writes attendance.
import { createHmac } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readVault } from './zoom-sdk-vault.mjs'
import { getObfToken } from './zoom-sdk-token-check.mjs'

const input = await new Promise((resolve, reject) => {
  let text = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', part => { text += part; if (text.length > 4096) reject(new Error('Input too long')) })
  process.stdin.on('end', () => { try { resolve(JSON.parse(text)) } catch { reject(new Error('Invalid input')) } })
})
const { meetingNumber, password } = input
if (!/^\d{9,15}$/.test(meetingNumber) || typeof password !== 'string' || /[\r\n]/.test(password) || password.length > 128) throw new Error('Invalid meeting configuration')
const vaultDir = process.env.ZOOM_SDK_VAULT_DIR || '/var/lib/qazi-zoom-attendance'
const { clientId, clientSecret } = await readVault(vaultDir)
const obf = await getObfToken(vaultDir)
const iat = Math.floor(Date.now() / 1000) - 30
const exp = iat + 7200
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const payload = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ appKey: clientId, mn: meetingNumber, role: 0, iat, exp, tokenExp: exp })}`
const jwt = `${payload}.${createHmac('sha256', clientSecret).update(payload).digest('base64url')}`
const child = spawn('docker', ['run', '--rm', '--init', '-i', '--cpus=.35', '--memory=512m', '--pids-limit=256', 'qazi-zoom-roster-probe:test'], { stdio: ['pipe', 'pipe', 'pipe'] })
child.stdin.end(`${meetingNumber}\n${password}\n${jwt}\n${obf}\n`)
let pending = '', done = false
const timer = setTimeout(() => { if (!done) { console.error('Test timed out before receiving a roster'); child.kill('SIGTERM') } }, 90000)
child.stdout.setEncoding('utf8')
child.stdout.on('data', data => {
  pending += data
  if (pending.length > 1024 * 1024) { child.kill('SIGTERM'); return }
  for (;;) {
    const end = pending.indexOf('\n')
    if (end < 0) break
    const line = pending.slice(0, end); pending = pending.slice(end + 1)
    try {
      const event = JSON.parse(line)
      if (event.type === 'roster' && Array.isArray(event.participants) && !done) {
        done = true
        console.log(JSON.stringify({ joined: true, participantCount: event.participants.length }))
        child.kill('SIGTERM')
      }
    } catch { /* SDK diagnostics can include private data; never print them. */ }
  }
})
child.stderr.setEncoding('utf8')
child.stderr.on('data', data => {
  // Only our own fixed-format numeric diagnostics are safe to display.
  for (const line of data.split('\n')) if (/^(SDK authentication failed|Could not join meeting|Meeting ended or failed): [0-9]+$/.test(line)) console.error(line)
})
child.on('error', () => { clearTimeout(timer); console.error('Could not start isolated Zoom probe'); process.exitCode = 1 })
child.on('close', () => { clearTimeout(timer); if (!done) { console.error('Test ended without a complete roster'); process.exitCode = 1 } })
