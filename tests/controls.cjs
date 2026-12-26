// Exercise the real eye-mode controller with fake video, measurements and a
// virtual clock. No camera permission, detector assets or user data required.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')

const full = [0, 5, 1, 7, 9, 3, 12, 6, 2, 8, 10, 4, 11]
const top = [0, 1, 7, 8, 2, 11]
const corners = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
]
const poses = [
  [0, 0],
  ...corners,
  [-1, 0],
  [1, 0],
  [-0.5, -0.8],
  [0.5, -0.8],
  [-0.5, 0.8],
  [0.5, 0.8],
  [0, 0],
  [0, 0],
]

function syntheticInput(poses) {
  const video = document.getElementById('eyeCam')
  const mock = (window.eyeTest = {
    frames: 0,
    started: 0,
    stopped: 0,
    closed: 0,
    gaze: [0, 0, false],
    points: [],
  })
  const track = new EventTarget()
  track.stop = () => {
    mock.stopped++
  }
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] }
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (constraints.audio !== false || !constraints.video) throw Error('Expected video only')
    mock.started++
    return stream
  }
  // Vary frame intervals from 18 to 33 fps. Advancing the virtual clock
  // drives the public video callbacks, including calibration and timeout UI.
  const cadence = [33, 45, 55, 38, 30, 39]
  Object.defineProperties(video, {
    srcObject: { writable: true, value: null },
    play: { value: async () => {} },
    pause: { value: () => {} },
    videoWidth: { value: 1280 },
    videoHeight: { value: 720 },
    readyState: { value: 4 },
    currentTime: { get: () => performance.now() / 1000 },
    requestVideoFrameCallback: {
      value: (callback) =>
        setTimeout(
          () => {
            callback(performance.now(), { mediaTime: video.currentTime, presentedFrames: mock.frames })
          },
          mock.period || cadence[mock.frames % cadence.length],
        ),
    },
    cancelVideoFrameCallback: { value: (id) => clearTimeout(id) },
  })
  EyeDetail.openPipeline = async () => ({
    backend: 'main',
    detect: async () => {
      mock.frames++
      if (mock.stale) return null
      return { result: { faceLandmarks: [[]] }, fine: { quality: 0, eyePixels: 48 } }
    },
    close: () => {
      mock.closed++
    },
  })
  EyeInput.read = () => {
    const dot = document.getElementById('eyeDot')
    const id = dot && Number(dot.dataset.point)
    if (dot && mock.points.at(-1) !== id) {
      const r = dot.getBoundingClientRect()
      if (
        r.width <= 0 ||
        r.height <= 0 ||
        r.left < 0 ||
        r.top < 0 ||
        r.right > innerWidth ||
        r.bottom > innerHeight
      ) {
        mock.clipped = { id, rect: r.toJSON() }
      }
      mock.points.push(id)
    }
    const [u, v, blink] = dot ? poses[id] : mock.gaze
    const x = 0.5 - (u > 0 ? 0.065 : 0.12) * u
    const y = 0.05 + 0.045 * v
    // Camera landmark order is mirrored relative to the participant.
    const left = blink === true || blink === 'left'
    const right = blink === true || blink === 'right'
    return {
      x,
      y,
      lx: x,
      rx: x,
      ly: y,
      ry: y,
      le: right ? 0.055 : 0.35,
      re: left ? 0.055 : 0.35,
      lb: right ? 0.9 : 0.01,
      rb: left ? 0.9 : 0.01,
      faceX: 0.5,
      faceY: 0.45,
      yaw: 0,
      tilt: 0,
      pitch: 0.4,
      scale: 0.3,
      eyePixels: 48,
      timestamp: performance.now(),
    }
  }
}

async function testWinks(browser, style) {
  const page = await browser.newPage({
    offline: true,
    permissions: [],
    viewport: { width: 1280, height: 800 },
  })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  page.setDefaultTimeout(3500)
  const wait = (ms) => page.clock.runFor(ms)
  const phase = () => page.locator('#eye').getAttribute('data-phase')
  const grades = () => page.evaluate(() => state.bank.answers)
  const armed = page.locator('.eyeTarget[data-confirmable="true"]')
  async function look(index, translation) {
    // Aim at actual word fragments instead of a button center or a letter.
    await page.evaluate(({ index, translation }) => {
      const option = document.querySelector('.eyeTarget[data-option="' + index + '"] .eyeOpt>span')
      const range = document.createRange()
      range.selectNodeContents((translation ? option.querySelector('small') : option).firstChild)
      const rect = range.getClientRects()[0]
      const body = document.getElementById('eyeBody').getBoundingClientRect()
      const x = rect.left + rect.width * 0.72
      const y = rect.top + rect.height / 2
      eyeTest.gaze = [((x - body.left) / body.width - 0.5) / 0.4, ((y - body.top) / body.height - 0.5) / 0.3]
    }, { index, translation })
    await wait(1150)
  }
  const blink = async (side, ms) => {
    const before = await grades()
    await page.evaluate((lid) => (eyeTest.gaze[2] = lid), side)
    await wait(ms)
    assert.deepEqual(await grades(), before, 'Answer submitted before reopening')
    await page.evaluate(() => (eyeTest.gaze[2] = false))
    await wait(160)
  }
  const prepare = async (idx, action) => {
    if (style === 'quiet') {
      assert.equal(await armed.count(), 0)
      const before = await grades()
      await blink(action, 170)
      assert.deepEqual(await grades(), before, 'Waking quiet mode changed the grade')
      await wait(1150)
    }
    assert.equal(await armed.getAttribute('data-option'), String(idx))
  }
  try {
    const origin = Date.UTC(2025, 0, 1)
    await page.clock.install({ time: new Date(origin) })
    await page.clock.pauseAt(new Date(origin + 1000))
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href)
    await page.evaluate(syntheticInput, poses)
    await page.click('[data-ui="open"][data-id="sample-0"]')
    await page.click('[data-act="translate"]')
    await page.click('#eyeStart')
    assert.equal(await page.inputValue('#blinkTime'), 'wink')
    await page.selectOption('#eyeReading', style)
    await page.click('[data-eye="start"]')
    await wait(16000)
    assert.equal(await phase(), 'question')
    await look(1, true)
    await prepare(1, 'right')
    for (const duration of [120, 460]) {
      await blink(true, duration)
      assert.deepEqual(await grades(), {})
      await wait(820)
      assert.equal(await armed.getAttribute('data-option'), '1')
    }
    await blink('left', 170)
    assert.equal(await phase(), 'feedback')
    assert.deepEqual(await grades(), { q1: { v: 1, ok: true } })
    await wait(1920)
    assert.equal(await phase(), 'question')
    assert.equal(await page.evaluate(() => q.id), 'q2')
    await look(0, false)
    await prepare(0, 'left')
    await blink('right', 170)
    await wait(1920)
    assert.equal(await phase(), 'feedback')
    assert.deepEqual(await grades(), { q1: { v: 1, ok: true }, q2: { v: true, ok: false } })
    assert.ok(await page.evaluate(() => state.marks.q2))
    assert.deepEqual(await page.evaluate(() => state.review.answers), {})
    assert.equal(await page.evaluate(() => EyeArchive.load()), null)
    await page.click('[data-eye="exit"]')
    assert.deepEqual(await page.evaluate(() => [eyeTest.started, eyeTest.stopped, eyeTest.closed]), [1, 1, 1])
    assert.deepEqual(errors, [])
    console.log('PASS', style, 'natural blink ignored, both winks on real text, grading and review isolation')
  } catch (error) {
    console.error(style, errors, await page.locator('#eye').innerText())
    throw error
  } finally {
    await page.close()
  }
}

async function run() {
  const browser = await chromium.launch({
    channel: process.env.BLING_CHROME === '1' ? 'chrome' : undefined,
    headless: true,
    args: ['--use-fake-device-for-media-stream'],
  })
  const page = await browser.newPage({
    offline: true,
    permissions: [],
    viewport: { width: 1366, height: 768 },
  })
  const errors = [],
    network = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) network.push(r.url())
  })
  page.setDefaultTimeout(3500)
  const advance = (ms) => page.clock.runFor(ms)
  const read = () => page.locator('#eye').innerText()
  const stateText = () => page.evaluate(() => JSON.stringify([state, localStorage.getItem(storageKey)]))
  const phase = async (label) =>
    assert.equal(await page.locator('#eye').getAttribute('data-phase'), label, await read())
  const click = async (selector) => {
    const el = page.locator(selector).first()
    assert.ok(await el.isVisible(), 'Control not visible: ' + selector)
    assert.ok(await el.isEnabled(), 'Control disabled: ' + selector)
    await el.click()
  }
  const action = (name) => click('[data-eye="' + name + '"]')
  const gaze = (x, y, blink = false) =>
    page.evaluate(
      (pose) => {
        window.eyeTest.gaze = pose
      },
      [x, y, blink],
    )
  const calibrate = async (ids) => {
    await phase('calibrate')
    for (let i = 0; i < ids.length * 7 + 6; i++) {
      await advance(400)
      if ((await page.locator('#eye').getAttribute('data-phase')) !== 'calibrate') break
    }
    const track = await page.evaluate(() => window.eyeTest)
    assert.deepEqual(track.points, ids)
    assert.equal(track.clipped, undefined, JSON.stringify(track.clipped))
    await page.evaluate(() => {
      window.eyeTest.points = []
    })
  }
  const gains = () =>
    page
      .locator('[data-offset]')
      .evaluateAll((items) =>
        Object.fromEntries(items.map((el) => [el.dataset.offset, parseInt(el.textContent, 10)])),
      )
  const trim = (dir, delta) => click('[data-trim="' + dir + '"][data-delta="' + delta + '"]')
  const burst = async (i) => {
    const [x, y] = corners[i]
    await gaze(x, y)
    await advance(2000)
    assert.equal(await page.locator('.eyeTarget.armed').getAttribute('data-option'), String(i))
    await gaze(x, y, true)
    await advance(440)
    await gaze(0, 0)
    await advance(140)
  }
  try {
    const origin = Date.UTC(2025, 0, 1)
    await page.clock.install({ time: new Date(origin) })
    await page.clock.pauseAt(new Date(origin + 1000))
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href)
    await page.evaluate(syntheticInput, poses)
    await click('[data-ui="open"][data-id="sample-0"]')
    const original = await stateText()
    await click('#eyeStart')
    assert.equal(await page.evaluate(() => eyeTest.started), 0)
    await page.selectOption('#blinkTime', '240')
    await action('start')
    await calibrate(full)
    await phase('question')
    assert.equal(await page.locator('#eye').getAttribute('data-mode'), 'grid')
    console.log('PASS all 13 targets in bounds, ordered calibration and varying frame times')

    // Stale detection must remove actionable feedback before the full
    // watchdog fires. A subsequent blink cannot commit the expired lock.
    await gaze(0.5, -0.8)
    await advance(2100)
    const active = page.locator('.eyeTarget[data-confirmable="true"]')
    assert.equal(await active.getAttribute('data-option'), '1')
    assert.match(await read(), /已锁定 B/)
    await page.evaluate(() => {
      eyeTest.stale = true
    })
    await advance(450)
    assert.equal(await active.count(), 0)
    assert.doesNotMatch(await read(), /已锁定/)
    await gaze(0, 0, true)
    await page.evaluate(() => {
      eyeTest.stale = false
    })
    await advance(430)
    await gaze(0, 0)
    await advance(500)
    await phase('question')
    assert.equal(await stateText(), original)
    console.log('PASS dropped frames revoke the cue and cannot submit a stale choice')

    await gaze(0.5, -0.8)
    await advance(1200)
    assert.equal(await active.getAttribute('data-option'), '1')
    await gaze(0.5, -0.8, true)
    await advance(130)
    await page.evaluate(() => {
      eyeTest.stale = true
    })
    await advance(240)
    await page.evaluate(() => {
      eyeTest.stale = false
    })
    await gaze(0, 0)
    await advance(200)
    await phase('question')
    assert.match(await read(), /识别中断/)
    assert.equal(await active.count(), 0)
    assert.equal(await stateText(), original)
    console.log('PASS interrupted blink gives actionable retry feedback without grading')

    await action('adjust')
    await phase('adjust')
    await action('recenter')
    await calibrate([12])
    await phase('question')
    await action('adjust')
    const initial = { left: 0, right: 0, top: 0, bottom: 0 }
    assert.deepEqual(await gains(), initial)
    await trim('right', 5)
    assert.deepEqual(await gains(), { ...initial, right: 5 })
    await trim('top', -5)
    assert.deepEqual(await gains(), { ...initial, right: 5, top: -5 })
    await action('undoTrim')
    assert.deepEqual(await gains(), { ...initial, right: 5 })
    await trim('bottom', 5)
    for (let i = 0; i < 4; i++) await trim('left', -5)
    assert.deepEqual(await gains(), { left: -20, right: 5, top: 0, bottom: 5 })
    assert.equal(await page.locator('[data-trim="left"][data-delta="-5"]').isDisabled(), true)
    await action('resetTrim')
    assert.deepEqual(await gains(), initial)
    await action('return')
    await phase('question')
    await action('adjust')
    await trim('right', 5)
    await trim('top', -5)
    await click('[data-tune=top]')
    await calibrate(top)
    await phase('practice')
    assert.match(await read(), /上方已更新/)
    assert.equal(await page.locator('#trialPrompt').textContent(), '请先看这里')
    assert.equal(await stateText(), original)
    console.log('PASS manual direction gain, undo, reset, return and top-only calibration')

    // One missed lock, one lock without a blink, six correct confirmations.
    await click('[data-option="0"]')
    assert.match(await read(), /点击不计入/)
    await advance(1200)
    assert.match(await page.locator('#trialPrompt').textContent(), /quiet morning/)
    await advance(7000)
    await gaze(1, -1)
    await advance(8200)
    await gaze(0, 0)
    for (const i of [2, 3, 1, 0, 3, 2]) await burst(i)
    await phase('report')
    assert.match(await read(), /6\s*\/\s*8/)
    const pending = page.waitForEvent('download')
    await action('exportTrial')
    const download = await pending
    assert.equal(download.suggestedFilename(), 'blingbling-eye-report.json')
    const report = JSON.parse(await fs.readFile(await download.path(), 'utf8'))
    assert.deepEqual(
      [report.total, report.hits, report.wrong, report.noLock, report.unconfirmed],
      [8, 6, 0, 1, 1],
    )
    assert.equal(report.groups.A.noLock, 1)
    assert.equal(report.groups.B.unconfirmed, 1)
    assert.equal(report.groups.letter.hits, 4)
    assert.equal(report.groups.text.hits, 2)
    // Require a complete dwell after the pre-read countdown on every
    // target. The grid now uses a 300 ms dwell for a low-noise profile.
    const dwell = await page.evaluate(() => EyeInput.dwell({}))
    assert.equal(dwell, 300)
    const eligible = report.measurements.rows.filter((r) => r.access.firstReady !== null)
    assert.equal(eligible.length, 7)
    for (const { access } of eligible) {
      assert.ok(access.firstReady >= dwell, 'preview counted toward lock: ' + access.firstReady)
    }
    assert.equal(report.measurements.confirm, 'blink')
    assert.ok(report.medianLockMs >= dwell)
    assert.deepEqual(await page.evaluate(() => EyeArchive.load()), report)
    assert.doesNotMatch(
      JSON.stringify(report),
      /coffee|sample-0|eyePixels|landmarks|faceX|pose|timestamp|q1/i,
    )
    assert.equal(await stateText(), original)
    await action('return')
    await phase('question')
    await action('adjust')
    assert.deepEqual(await gains(), { ...initial, right: 5 })
    await action('undoTrim')
    assert.deepEqual(await gains(), { ...initial, right: 5, top: -5 })
    await click('[data-tune=bottom]')
    await advance(600)
    await phase('calibrate')
    await action('cancelCal')
    await phase('question')
    await action('adjust')
    assert.deepEqual(await gains(), { ...initial, right: 5, top: -5 })
    await action('return')
    await action('exit')
    assert.equal(await page.locator('#eye').isVisible(), false)
    assert.equal(await stateText(), original)
    const stopped = await page.evaluate(() => window.eyeTest)
    assert.equal(stopped.started, 1)
    assert.equal(stopped.stopped, 1)
    assert.equal(stopped.closed, 1)
    await advance(12000)
    assert.equal(await page.evaluate(() => eyeTest.frames), stopped.frames)
    assert.equal(await stateText(), original)
    assert.deepEqual(errors, [])
    assert.deepEqual(network, [])
    console.log('PASS 8 timed trials, 2 timeouts, no grading or stored progress changes, clean exit')

    // The camera keeps feeding frames but the detector discards all of them.
    // Raw video callbacks must not keep an unusable session open indefinitely.
    await page.evaluate(() => {
      eyeTest.stale = true
    })
    await click('#eyeStart')
    await page.selectOption('#blinkTime', '240')
    await action('start')
    await advance(4600)
    const expired = await page.evaluate(() => window.eyeTest)
    assert.ok(expired.frames > stopped.frames, 'Expected a running video stream')
    assert.equal(expired.started, 2)
    assert.equal(expired.stopped, 2, 'No usable detector result after the watchdog, camera still active')
    assert.equal(expired.closed, 2, 'Detector still running after timeout')
    await phase('intro')
    await advance(1200)
    assert.equal(await page.evaluate(() => eyeTest.frames), expired.frames)
    assert.equal(await stateText(), original)
    assert.deepEqual(errors, [])
    assert.deepEqual(network, [])
    console.log('PASS continuous discarded frames release the stream and detector')

    await page.evaluate(() => Object.assign(eyeTest, { stale: false, period: 333, points: [] }))
    await page.selectOption('#blinkTime', '240')
    await action('start')
    await advance(5600)
    await phase('intro')
    assert.equal(await page.evaluate(() => eyeTest.stopped), 3)
    assert.match(await read(), /超时/)

    await page.evaluate(() => Object.assign(eyeTest, { period: 200, points: [] }))
    await page.selectOption('#blinkTime', '240')
    await action('start')
    await calibrate(full)
    await phase('question')
    await gaze(0.5, -0.8)
    await advance(2500)
    assert.equal(await active.getAttribute('data-option'), '1')
    assert.match(await read(), /慢眨约半秒/)
    await gaze(0, 0)
    await advance(220)
    assert.equal(await active.count(), 0)
    assert.doesNotMatch(await read(), /已锁定/)
    await gaze(0.5, -0.8)
    await advance(1500)
    assert.equal(await active.getAttribute('data-option'), '1')
    await gaze(0.5, -0.8, true)
    await advance(500)
    await gaze(0, 0)
    await advance(240)
    await phase('feedback')
    await action('exit')
    assert.equal(await page.evaluate(() => eyeTest.stopped), 4)
    assert.deepEqual(errors, [])
    assert.deepEqual(network, [])
    console.log('PASS below-rate timeout, full calibration, prompt release and right answer at 5 fps')

    // Reload the completed report beside actual saved progress. Deleting it
    // from the intro must leave the graded sample deck byte-for-byte intact.
    const saved = await page.evaluate(() => localStorage.getItem(storageKey))
    await page.reload()
    await page.evaluate(syntheticInput, poses)
    await click('[data-ui="open"][data-id="sample-0"]')
    await click('#eyeStart')
    assert.deepEqual(await page.evaluate(() => EyeArchive.load()), report)
    await click('.storedTrial summary')
    await action('forgetTrial')
    assert.equal(await page.evaluate(() => EyeArchive.load()), null)
    assert.equal(await page.evaluate(() => localStorage.getItem(storageKey)), saved)
    assert.equal(await page.evaluate(() => eyeTest.started), 0)
    await action('exit')
    assert.deepEqual(errors, [])
    assert.deepEqual(network, [])
    console.log('PASS archived trial remains separate from grades on reload and deletion')
    for (const style of ['auto', 'quiet']) await testWinks(browser, style)
  } catch (error) {
    console.error({
      errors,
      network,
      phase: await page.locator('#eye').getAttribute('data-phase'),
      screen: await read(),
    })
    throw error
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
