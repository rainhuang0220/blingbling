// Optional integration test. From the project root:
// node tests/vision/practice.cjs ../blingbling-offline.html
// Set BLING_CHROME=1 to use an installed Chrome instead of Playwright Chromium.
// Uses a procedural, synthetic face and the real bundled detector, offline.
'use strict'
const { chromium } = require('playwright')
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')

const points = [
  [0, 0],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
  [-1, 0],
  [1, 0],
  [-0.5, -0.8],
  [0.5, -0.8],
  [-0.5, 0.8],
  [0.5, 0.8],
  [0, 0],
  [0, 0],
]
const fixture = ['face.js', 'fake-camera.js']
  .map((file) => fs.readFileSync(path.join(__dirname, file), 'utf8'))
  .join('\n;\n')

async function run() {
  const rate = Number(process.env.BLING_CAMERA_FPS || 30)
  assert.ok([5, 10, 30].includes(rate), 'Expected a synthetic camera at 5, 10 or 30 fps')
  const file = process.argv[2]
  assert.ok(file && fs.statSync(file).isFile(), 'Pass the generated offline HTML file as an argument')
  const browser = await chromium.launch({
    channel: process.env.BLING_CHROME === '1' ? 'chrome' : undefined,
    headless: true,
    args: ['--use-fake-device-for-media-stream'],
  })
  const errors = [],
    network = []
  const page = await browser.newPage({ offline: true, viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) network.push(r.url())
  })
  const phase = (label) => page.waitForSelector('#eye[data-phase="' + label + '"]')
  const gaze = (x, y, blink = 0) => page.evaluate((args) => setTestGaze(...args), [x, y, blink])
  const wait = (ms) => page.waitForTimeout(ms)
  const stateText = () => page.evaluate(() => JSON.stringify(state))
  async function calibrate(indices, scale = 1) {
    for (const i of indices) {
      await page.waitForSelector('#eyeDot[data-point="' + i + '"]')
      const [x, y] = points[i]
      await gaze(scale * x, y)
    }
  }
  async function target(i, x, y) {
    await gaze(x, y)
    await page.waitForSelector('.eyeTarget.armed[data-confirmable="true"][data-option="' + i + '"]')
  }
  async function blink(ms = 500) {
    // Schedule both edges in the video producer's browser, independent of
    // the duration of a round trip to the test driver.
    await page.evaluate(async (duration) => {
      setTestGaze(0, 0, 1)
      await new Promise((done) => setTimeout(done, duration))
      setTestGaze(0, 0, 0)
    }, ms)
    await wait(300)
  }
  const feedback = (fragment) =>
    page.waitForFunction((text) => document.querySelector('.eyeQ')?.textContent.includes(text), fragment)
  try {
    await page.addInitScript({ content: 'window.syntheticRate=' + rate + ';\n' + fixture })
    console.log('Synthetic video input at', rate, 'fps')
    await page.goto(pathToFileURL(path.resolve(file)).href)
    assert.equal(
      await page.evaluate(() => window.offlineVision),
      true,
      'Use the self-contained offline build',
    )
    await page.click('[data-ui="open"][data-id="sample-0"]')
    assert.deepEqual(await page.evaluate(() => [q.id, q.a]), ['q1', 1])
    await page.click('#eyeStart')
    assert.equal(await page.evaluate(() => captureCount), 0)
    await page.selectOption('#blinkTime', '240')
    await page.click('[data-eye=start]')
    await calibrate([0, 5, 1, 7, 9, 3, 12, 6, 2, 8, 10, 4, 11])
    await phase('question')
    assert.equal(await page.locator('#eye').getAttribute('data-mode'), 'grid')
    assert.equal(await page.evaluate(() => captureCount), 1)
    const before = await stateText()
    console.log('PASS single-pass calibration with midpoint centre reference with synthetic camera')

    await page.click('[data-eye=test]')
    await phase('practice')
    await target(0, -0.5, -0.8)
    await blink()
    await feedback('眨眼命中 1 / 1')
    await target(1, 0.5, -0.8)
    await blink()
    await feedback('眨眼命中 2 / 2')
    await page.click('[data-eye=adjust]')
    await page.click('[data-tune=right]')
    await calibrate([0, 6, 2, 8, 10, 4, 11], 0.78)
    await phase('practice')
    await feedback('右侧已更新')
    await target(3, 0.39, 0.8)
    await blink()
    await feedback('目标 A，选中 D')
    await target(0, -0.5, -0.8)
    await blink()
    await feedback('目标 B，选中 A')
    await page.click('[data-eye=test]')
    await phase('question')
    assert.equal(await stateText(), before)
    console.log('PASS practice scoring, right-only tuning, unchanged left target and quiz progress')

    await target(1, 0.39, -0.8)
    await blink(120)
    // Reopening on the prompt leaves the old cue visible momentarily.
    // Wait for it to clear so the next assertion requires a new fixation.
    await page.waitForSelector('.eyeTarget.armed', { state: 'detached' })
    assert.equal(await stateText(), before, 'Natural blink submitted an answer')
    await target(1, 0.39, -0.8)
    await wait(150)
    await blink()
    await phase('feedback')
    assert.deepEqual(await page.evaluate(() => state.bank.answers.q1), { v: 1, ok: true })
    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => testStream.active || document.getElementById('eye').open), false)
    assert.deepEqual(errors, [])
    assert.deepEqual(network, [])
    console.log(
      'PASS short blink ignored, B confirmed by deliberate blink, tracks released, zero HTTP requests',
    )
  } catch (error) {
    const status = await page
      .evaluate(() => ({
        phase: document.querySelector('#eye')?.dataset.phase,
        mode: document.querySelector('#eye')?.dataset.mode,
        prompt: document.getElementById('trialPrompt')?.textContent,
        message: document.getElementById('trialMessage')?.textContent,
        step: document.querySelector('#eyeStep')?.textContent,
        hint: document.querySelector('#eyeHint')?.textContent,
        target: document.querySelector('.eyeTarget.armed')?.dataset.option,
        signal: document.querySelector('#eyeSignal')?.textContent,
        current: typeof q === 'object' ? q?.id : undefined,
        answer: typeof state === 'object' ? state?.bank?.answers?.q1 : undefined,
        startup: document.querySelector('.eyeError')?.textContent,
      }))
      .catch(() => null)
    console.error({ status, errors, network })
    throw error
  } finally {
    await browser.close()
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
