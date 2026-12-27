import { writeFile } from 'node:fs/promises'

globalThis.fetch = async (input, options = {}) => {
  const url = String(input)
  if (url === 'https://zoom.us/oauth/token') return { ok: true, json: async () => ({ access_token: 'test-access', refresh_token: 'rotated' }) }
  if (url === 'https://api.zoom.us/v2/users/me/token?type=onbehalf') return { ok: true, json: async () => ({ token: 'test-obf' }) }
  if (url === 'https://qazidrivingschool.ca/api/zoom/sdk-roster' && options.method === 'GET') {
    return { ok: true, json: async () => ({ isLive: true, meetingId: '123456789', meetingUUID: 'test-instance' }) }
  }
  if (url === 'https://qazidrivingschool.ca/api/zoom/sdk-roster' && options.method === 'POST') {
    await writeFile(process.env.QAZI_TEST_EVENT_FILE, options.body, { mode: 0o600 })
    return { ok: true }
  }
  throw new Error('Unexpected test request')
}
