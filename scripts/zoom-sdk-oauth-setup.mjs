// Local, temporary secret entry for the isolated Zoom OAuth test.
// This listener is NOT exposed by the separate callback tunnel.
import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createOAuthTest } from './zoom-sdk-oauth-dev.mjs'
import { writeVault } from './zoom-sdk-vault.mjs'

function sameKey(actual, expected) {
  const a = Buffer.from(actual || '')
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function createSetup({ clientId, redirectUri, setupPort = 43992, callbackPort = 43991, fetchImpl = fetch, vaultDir }) {
  if (!clientId || !redirectUri) throw new Error('Client ID and callback URL are required')
  const key = randomBytes(32).toString('base64url')
  let used = false
  let oauth
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    // Preserve the Origin header on same-origin form POSTs while preventing
    // the one-time setup URL from being sent as a cross-origin referrer.
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    const uri = new URL(req.url || '/', 'http://127.0.0.1')
    const localOrigin = `http://127.0.0.1:${server.address().port}`
    if (req.headers.host !== `127.0.0.1:${server.address().port}` || uri.pathname !== '/setup' || !sameKey(uri.searchParams.get('key'), key) || used) {
      res.writeHead(403).end('Invalid or expired setup link.'); return
    }
    if (req.method === 'GET') {
      res.writeHead(200).end('<!doctype html><title>Qazi Zoom test setup</title><h1>Zoom test setup</h1><p>Enter the development client secret from your Zoom app. On authorization it will be stored encrypted on the school server.</p><form method="post"><label>Zoom development client secret <input type="password" name="secret" autocomplete="off" required></label> <button type="submit">Prepare test</button></form>')
      return
    }
    if (req.method !== 'POST' || req.headers.origin !== localOrigin || !String(req.headers['content-type'] || '').startsWith('application/x-www-form-urlencoded')) {
      res.writeHead(403).end('Invalid request.'); return
    }
    let body = ''
    for await (const chunk of req) {
      body += chunk.toString()
      if (body.length > 4096) { res.writeHead(413).end('Request too large.'); return }
    }
    const secret = new URLSearchParams(body).get('secret')
    if (!secret || secret.length > 512) { res.writeHead(400).end('A valid secret is required.'); return }
    used = true
    try {
      const onAuthorized = vaultDir ? async (tokens, credentials) => {
        await writeVault(vaultDir, { clientId: credentials.clientId, clientSecret: credentials.clientSecret, refreshToken: tokens.refresh_token })
      } : undefined
      oauth = createOAuthTest({ clientId, clientSecret: secret, port: callbackPort, redirectUri, fetchImpl, onAuthorized })
      await new Promise((resolve, reject) => oauth.server.once('error', reject).listen(callbackPort, '127.0.0.1', resolve))
      res.writeHead(200).end(`<!doctype html><title>Qazi Zoom test ready</title><p>Ready for the Zoom consent screen. No class will be joined.</p><a href="http://127.0.0.1:${callbackPort}${oauth.startPath}">Continue to Zoom</a>`)
      server.close()
    } catch {
      res.writeHead(500).end('Could not start the test listener; no credentials were saved.')
    }
  })
  return { server, setupPath: `/setup?key=${key}`, close: () => { server.close(); oauth?.server.close() } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const setup = createSetup({ clientId: process.env.ZOOM_SDK_CLIENT_ID, redirectUri: process.env.ZOOM_SDK_REDIRECT_URI, vaultDir: process.env.ZOOM_SDK_VAULT_DIR })
    setup.server.listen(43992, '127.0.0.1', () => process.stdout.write(`Local setup: http://127.0.0.1:43992${setup.setupPath}\n`))
    setup.server.on('error', () => { process.stderr.write('Could not start the local setup listener.\n'); process.exitCode = 1 })
    const timeout = setTimeout(() => setup.close(), 10 * 60 * 1000)
    timeout.unref()
  } catch {
    process.stderr.write('Set the Zoom development client ID and temporary HTTPS callback URL first.\n')
    process.exitCode = 1
  }
}
