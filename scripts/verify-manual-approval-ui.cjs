// All APIs mocked: no real approvals, card charges, emails or DB writes.
const assert = require('node:assert/strict')
const puppeteer = require('puppeteer')
const fs = require('node:fs/promises')
const origin = 'http://127.0.0.1:3102'
async function main() {
  const browser = await puppeteer.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.setExtraHTTPHeaders({ 'x-internal-secret': 'synthetic-local-ui-test-only' })
    const writes = [], errors = []
    let paymentStatus = 'checkout_pending'
    page.on('pageerror', error => errors.push(error.message))
    await page.setRequestInterception(true)
    page.on('request', req => {
      const url = new URL(req.url()), path = url.pathname
      if (!path.startsWith('/api/')) return void (url.origin === origin || url.protocol === 'data:' ? req.continue() : req.abort())
      let data = {}
      if (req.method() === 'POST') writes.push({ path, body: JSON.parse(req.postData() || '{}') })
      if (path === '/api/registrations') data = { registrations: url.searchParams.get('status') === 'submitted' ? [{ id: 'synthetic-student', fullName: 'Test Student', phoneNumber: '5145550100', status: 'submitted', vehicleType: 'car', paymentStatus, paymentAmount: 25000, createdAt: new Date().toISOString(), submittedAt: new Date().toISOString() }] : [] }
      else if (path.endsWith('/confirm')) data = { success: true, studentId: 12345 }
      else if (path === '/api/auth') data = { valid: true, authenticated: true }
      else if (path === '/api/groups/participants') data = { participants: [], groups: [] }
      else if (path === '/api/groups') data = { groups: [] }
      else if (path === '/api/students/dismissed') data = { dismissed: [] }
      else if (path === '/api/whatsapp/status') data = { isConnected: true }
      else if (path === '/api/message-log') data = { messages: [] }
      else if (path === '/api/notifications') data = { notifications: [] }
      req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
    })
    await fs.mkdir('output/manual-approval-ui', { recursive: true })
    for (const [name, width, height, status] of [['desktop', 1280, 900, 'checkout_pending'], ['mobile', 390, 844, 'failed']]) {
      paymentStatus = status
      await page.setViewport({ width, height })
      await page.goto(origin + '/students?review=synthetic-student', { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('section[aria-label="Manual approval"]')
      await page.click('section[aria-label="Manual approval"] input[type="checkbox"]')
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Approve manually').disabled), true)
      await page.select('#approval-reason', 'etransfer')
      await page.type('#approval-note', 'Transfer received by office')
      const button = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Approve manually'))
      await button.asElement().scrollIntoView()
      await page.screenshot({ path: `output/manual-approval-ui/${name}.png`, fullPage: true })
      await button.asElement().click()
      await page.waitForFunction(() => document.body.textContent.includes('Student confirmed and added'))
      const approval = writes.filter(x => x.path.endsWith('/confirm')).at(-1)
      assert.equal(approval.body.manualApproval, true)
      assert.equal(approval.body.approvalReason, 'etransfer')
      assert.equal(approval.body.approvalNote, 'Transfer received by office')
      assert.equal(writes.some(x => x.path.endsWith('/capture') || x.path.endsWith('/void')), false)
    }
    assert.deepEqual(errors, [])
    console.log('Desktop and mobile: pending/failed checkout manually approved with reason; no charge or void requested.')
  } finally { await browser.close() }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
