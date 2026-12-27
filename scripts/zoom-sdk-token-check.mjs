// One-time credential capability check; never joins a meeting or logs tokens.
import { readVault, writeVault } from './zoom-sdk-vault.mjs'

export async function getObfToken(dir, request = fetch) {
  const stored = await readVault(dir)
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: stored.refreshToken })
  const auth = Buffer.from(`${stored.clientId}:${stored.clientSecret}`).toString('base64')
  const refreshed = await request('https://zoom.us/oauth/token', {
    method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body,
    signal: AbortSignal.timeout(15000),
  })
  if (!refreshed.ok) throw new Error(`Zoom token refresh failed (HTTP ${refreshed.status})`)
  const tokens = await refreshed.json()
  if (!tokens.access_token || !tokens.refresh_token) throw new Error('Zoom returned incomplete refreshed credentials')
  // Store a rotated refresh token before making any subsequent API request.
  await writeVault(dir, { ...stored, refreshToken: tokens.refresh_token })
  const response = await request('https://api.zoom.us/v2/users/me/token?type=onbehalf', {
    headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Zoom OBF token request failed (HTTP ${response.status})`)
  const result = await response.json()
  if (!result.token) throw new Error('Zoom did not return an OBF token')
  return result.token
}

export async function checkObfCapability(dir, request = fetch) {
  await getObfToken(dir, request)
  return { obfAvailable: true }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  checkObfCapability(process.env.ZOOM_SDK_VAULT_DIR || '/var/lib/qazi-zoom-attendance')
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error.message); process.exitCode = 1 })
}
