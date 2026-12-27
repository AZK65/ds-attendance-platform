// Populate the existing encrypted vault from the running app's configuration.
// Does not restart services or print configuration values.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { readVault, writeVault } from './zoom-sdk-vault.mjs'

async function main() {
  const dir = process.env.ZOOM_SDK_VAULT_DIR || '/var/lib/qazi-zoom-attendance'
  const { stdout } = await promisify(execFile)('docker', ['inspect', '--format', '{{json .Config.Env}}', 'ds-attendance-platform-app-1'], { maxBuffer: 1024 * 1024 })
  const env = JSON.parse(stdout)
  const entry = env.find(row => row.startsWith('INTERNAL_AUTH_SECRET='))
  const secret = entry?.slice('INTERNAL_AUTH_SECRET='.length)
  if (!secret || secret.trim() !== secret || secret.length < 16 || /[\r\n]/.test(secret)) throw new Error('The app internal secret is unavailable')
  const schedule = await readFile('/root/ds-attendance-platform/src/lib/group-theory-schedule.ts', 'utf8')
  const match = schedule.match(/Password:\s*([a-zA-Z0-9]+)/)
  if (!match) throw new Error('The school meeting passcode is unavailable')
  const existing = await readVault(dir)
  await writeVault(dir, { ...existing, meetingPassword: match[1], internalAuthSecret: secret })
  console.log('Worker configuration stored in the encrypted vault')
}

main().catch(() => { console.error('Worker configuration could not be stored'); process.exitCode = 1 })
