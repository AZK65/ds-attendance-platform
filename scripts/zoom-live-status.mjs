// Prints health metadata only, never participant names or credentials.
const controller = new AbortController()
const timeout = setTimeout(() => controller.abort(), 10000)
try {
  const response = await fetch('http://127.0.0.1:3000/api/zoom/live-stream', {
    headers: { 'x-internal-secret': process.env.INTERNAL_AUTH_SECRET }, signal: controller.signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const reader = response.body.getReader()
  const raw = new TextDecoder().decode((await reader.read()).value)
  const line = raw.split('\n').find(item => item.startsWith('data: '))
  if (!line) throw new Error('No attendance state')
  const state = JSON.parse(line.slice(6))
  console.log(JSON.stringify({ isLive: state.isLive === true, sdkRosterConnected: state.sdkRosterConnected === true, participantCount: state.participantCount }))
} finally { clearTimeout(timeout); controller.abort() }
