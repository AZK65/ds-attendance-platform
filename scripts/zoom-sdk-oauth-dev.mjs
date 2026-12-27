// Local-only Zoom OAuth proof of connection. This does not store tokens or attendance.
import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const CALLBACK_PATH = '/api/zoom-sdk/callback'
const DEFAULT_PORT = 43991

function sameSecret(actual, expected) {
  const a = Buffer.from(actual || '')
  const b = Buffer.from(expected || '')
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b)
}

export function createOAuthTest({ clientId, clientSecret, port = DEFAULT_PORT, redirectUri: configuredRedirect, fetchImpl = fetch, onAuthorized }) {
  if (!clientId || !clientSecret) throw new Error('Zoom SDK client ID and secret are required')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port')
  const redirectUri = configuredRedirect || `http://127.0.0.1:${port}${CALLBACK_PATH}`
  const parsedRedirect = new URL(redirectUri)
  const isLoopback = parsedRedirect.protocol === 'http:' && parsedRedirect.hostname === '127.0.0.1' && parsedRedirect.port === String(port)
  const isTestTunnel = parsedRedirect.protocol === 'https:' && parsedRedirect.hostname.endsWith('.trycloudflare.com') && !parsedRedirect.port
  if ((!isLoopback && !isTestTunnel) || parsedRedirect.pathname !== CALLBACK_PATH || parsedRedirect.search || parsedRedirect.hash || parsedRedirect.username || parsedRedirect.password) {
    throw new Error('Redirect must be the local listener or an HTTPS Cloudflare test tunnel callback')
  }
  const entryKey = randomBytes(32).toString('base64url')
  const state = randomBytes(32).toString('base64url')
  let started = false
  let consumed = false

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    const address = new URL(req.url || '/', 'http://127.0.0.1')
    if (req.method !== 'GET') { res.writeHead(405).end('Method not allowed'); return }
    if (address.pathname === '/start') {
      if (started || !sameSecret(address.searchParams.get('key'), entryKey)) {
        res.writeHead(403).end('Invalid or already used test link'); return
      }
      started = true
      const authorize = new URL('https://zoom.us/oauth/authorize')
      for (const [key, value] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state })) authorize.searchParams.set(key, value)
      res.writeHead(302, { Location: authorize.toString() }).end()
      return
    }
    if (address.pathname !== CALLBACK_PATH) { res.writeHead(404).end('Not found'); return }
    if (!started || consumed || !sameSecret(address.searchParams.get('state'), state)) {
      res.writeHead(403).end('Invalid, expired, or already used authorization state'); return
    }
    consumed = true
    const code = address.searchParams.get('code')
    if (!code) { res.writeHead(400).end('Zoom authorization did not return a code'); return }
    try {
      const response = await fetchImpl('https://zoom.us/oauth/token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
        signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) { res.writeHead(502).end(`Zoom token exchange failed (HTTP ${response.status}).`); return }
      const token = await response.json()
      if (!token.access_token) { res.writeHead(502).end('Zoom did not return an access token.'); return }
      if (onAuthorized) await onAuthorized(token, { clientId, clientSecret })
      res.writeHead(200).end(onAuthorized ? 'Zoom authorization succeeded and credentials were stored for the attendance service. Attendance was not changed.' : 'Zoom authorization succeeded. This test did not save credentials or change attendance.')
    } catch {
      res.writeHead(502).end('Could not complete the Zoom token exchange.')
    }
  })
  return { server, redirectUri, startPath: `/start?key=${entryKey}` }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const test = createOAuthTest({ clientId: process.env.ZOOM_SDK_CLIENT_ID, clientSecret: process.env.ZOOM_SDK_CLIENT_SECRET, redirectUri: process.env.ZOOM_SDK_REDIRECT_URI })
    test.server.listen(DEFAULT_PORT, '127.0.0.1', () => {
      process.stdout.write(`Zoom callback: ${test.redirectUri}\nOpen this one-time local test link: http://127.0.0.1:${DEFAULT_PORT}${test.startPath}\n`)
    })
    test.server.on('error', () => { process.stderr.write('Could not start the local test listener.\n'); process.exitCode = 1 })
    const timeout = setTimeout(() => test.server.close(), 10 * 60 * 1000)
    timeout.unref()
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}
