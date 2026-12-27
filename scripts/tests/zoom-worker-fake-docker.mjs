#!/usr/bin/env node
if (!process.argv.includes('--log-driver') || !process.argv.includes('none')) process.exit(2)
process.stdin.resume()
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'roster', participants: [
    { sessionId: 1, name: 'Test Student', staffRole: false },
    { sessionId: 2, name: 'Test Host', staffRole: true },
  ] }))
})
setInterval(() => {}, 1000)
