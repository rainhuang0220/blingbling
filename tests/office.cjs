// Local DOCX/XLSX fixtures only. BLING_CHROME=1 selects an installed Chrome.
'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')

async function main() {
  const options = process.env.BLING_CHROME === '1' ? { channel: 'chrome' } : {}
  const browser = await chromium.launch({ headless: true, ...options })
  try {
    const page = await browser.newPage({ offline: true, permissions: [] })
    const errors = [],
      remote = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      const protocol = new URL(request.url()).protocol
      if (!['file:', 'data:', 'blob:'].includes(protocol)) remote.push(protocol)
    })
    await page.goto(pathToFileURL(path.join(__dirname, 'office.html')).href)
    await page.waitForFunction(() => ['pass', 'fail'].includes(document.body.dataset.status), null, {
      timeout: 15000,
    })
    const report = await page.locator('#result').textContent()
    console.log(report.trim())
    assert.equal(await page.locator('body').getAttribute('data-status'), 'pass', report)
    assert.match(report, /^PASS End-to-end /m, 'Importer integration checks were skipped')
    assert.deepEqual(errors, [])
    assert.deepEqual(remote, [])
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
