// Create the worker's non-secret meeting allowlist. Never overwrite a config.
import { constants } from 'node:fs'
import { open, readFile } from 'node:fs/promises'

const source = await readFile('/root/ds-attendance-platform/src/app/api/zoom/live-meeting/route.ts', 'utf8')
const match = source.match(/\|\|\s*'([0-9]{9,15})'/)
if (!match) throw new Error('The school meeting number could not be identified')
const config = await open('/etc/qazi-zoom-attendance.conf', constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
try { await config.writeFile(`ZOOM_ATTENDANCE_MEETING_ID=${match[1]}\n`); await config.sync() }
finally { await config.close() }
console.log('Meeting allowlist configured')
