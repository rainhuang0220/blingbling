// Run with node tests/detail.cjs for camera-free fallbacks. An optional argument
// points to an offline HTML build and exercises the real detector in a worker.
'use strict'
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { gunzipSync } = require('node:zlib')
const { pathToFileURL } = require('node:url')
const root = path.join(__dirname, '..')

// Exercise cancellation at the fetch boundary without issuing any requests.
async function testCancellation(page) {
  const report = await page.evaluate(async () => {
    const real = window.fetch,
      signals = []
    window.fetch = (_, options) =>
      new Promise((resolve, reject) => {
        signals.push(options.signal)
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      })
    const pending = (controller) =>
      EyeDetail.openPipeline(controller.signal).then(
        (pipe) => {
          pipe.close()
          return 'opened'
        },
        (e) => e.name,
      )
    try {
      const first = new AbortController(),
        next = new AbortController()
      const old = pending(first),
        active = pending(next)
      first.abort()
      if ((await old) !== 'AbortError' || signals.length !== 5 || signals.some((s) => s.aborted))
        throw Error('Cancelled a replacement startup')
      next.abort()
      if ((await active) !== 'AbortError' || signals.some((s) => !s.aborted))
        throw Error('Request survived last user')
      const retry = new AbortController(),
        wait = pending(retry)
      if (signals.length !== 10 || signals.slice(5).some((s) => s.aborted))
        throw Error('Reused cancelled downloads')
      retry.abort()
      if ((await wait) !== 'AbortError' || signals.some((s) => !s.aborted))
        throw Error('Failed cancellation after retry')
      if ((await pending(retry)) !== 'AbortError' || signals.length !== 10)
        throw Error('Pre-cancelled startup issued a request')
      return signals.filter((s) => s.aborted).length
    } finally {
      window.fetch = real
    }
  })
  assert.equal(report, 10)
  console.log('PASS overlapping, cancelled and restarted downloads')
}

// The camera is entirely synthetic. Exercise the real UI event plumbing: a
// user can exit while resources are downloading and immediately try again.
async function testQuickExit(page) {
  await page.addScriptTag({ path: path.join(__dirname, 'vision/fake-camera.js') })
  await page.evaluate(() => {
    window.inFlight = []
    window.fetch = (_, options) =>
      new Promise((_, reject) => {
        inFlight.push(options.signal)
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      })
  })
  await page.click('[data-ui="open"][data-id="sample-0"]')
  for (const attempt of [1, 2]) {
    await page.click('#eyeStart')
    await page.click('[data-eye=start]')
    await page.waitForFunction((n) => inFlight.length === 5 * n, attempt, { timeout: 4000 })
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => inFlight.every((signal) => signal.aborted) && !testStream.active,
      null,
      { timeout: 1500 },
    )
    assert.equal(await page.evaluate(() => captureCount), attempt)
    assert.equal(await page.isVisible('#eye'), false)
  }
  await page.reload()
  console.log('PASS quick exit and reopen cancel startup and release video tracks')
}

// Use only the public runtime bytes embedded in an offline sample build.
// All HTTPS responses are intercepted by Playwright in an offline context.
async function testPinnedLoader(browser, file) {
  const source = fs.readFileSync(path.join(root, 'src/vision.js'), 'utf8')
  const manifest = JSON.parse(source.split('const assets = ')[1].split(';')[0])
  const packed = JSON.parse(fs.readFileSync(file, 'utf8').split(' embedded = ')[1].split(';')[0])
  const fixtures = new Map(
    Object.entries(manifest).map(([key, asset]) => [
      asset.url,
      gunzipSync(Buffer.from(packed[key], 'base64')),
    ]),
  )
  const page = await browser.newPage({ offline: true, permissions: [] })
  const requests = [],
    unexpected = [],
    errors = []
  const workers = []
  assert.equal(fixtures.size, 5)
  let tamper = false
  page.on('worker', (worker) => workers.push(new Promise((resolve) => worker.once('close', resolve))))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route(/^https?:/, async (route) => {
    const r = route.request()
    const body = fixtures.get(r.url())
    if (!body || r.method() !== 'GET' || r.postData() || r.headers().referer || r.headers().cookie) {
      unexpected.push(r.method())
      return route.abort()
    }
    requests.push(r.url())
    const bytes = Buffer.from(body)
    if (tamper && r.url() === manifest.wasm.url) bytes[100] ^= 1
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: bytes })
  })
  await page.addInitScript({
    content:
      fs.readFileSync(path.join(__dirname, 'vision/face.js'), 'utf8') +
      '\nwindow.drawSyntheticFace=drawSyntheticFace;navigator.mediaDevices.getUserMedia=()=>{throw Error("No physical camera")}',
  })
  try {
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href)
    assert.equal(requests.length, 0)
    const detect = async () => {
      const d = await EyeDetail.openPipeline(),
        canvas = document.createElement('canvas')
      try {
        drawSyntheticFace(canvas)
        const item = await d.detect(canvas, performance.now())
        return [
          d.backend,
          item?.fine?.quality > 0.16,
          item?.result?.faceLandmarks?.[0]?.length,
          item?.fine?.networkActive === true,
        ]
      } finally {
        d.close()
      }
    }
    assert.deepEqual(await page.evaluate(detect), ['worker', true, 478, true])
    assert.deepEqual(await page.evaluate(detect), ['worker', true, 478, true])
    assert.deepEqual(requests.sort(), [...fixtures.keys()].sort())
    assert.equal(workers.length, 2)
    let limit
    try {
      await Promise.race([
        Promise.all(workers),
        new Promise((_, reject) => {
          limit = setTimeout(() => reject(Error('Worker leaked after close')), 2000)
        }),
      ])
    } finally {
      clearTimeout(limit)
    }
    tamper = true
    await page.reload()
    await assert.rejects(page.evaluate(detect), /文件校验失败/)
    assert.equal(workers.length, 2, 'Unverified code ran in a worker')
    assert.deepEqual(unexpected, [])
    assert.deepEqual(errors, [])
    console.log(
      'PASS offline CDN fixtures, cached five assets, workers closed, no unexpected requests, rejected tampered WASM',
    )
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
  const page = await browser.newPage({ offline: true, permissions: [] })
  const errors = [],
    requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) requests.push(req.url())
  })
  await page.addInitScript({
    content:
      fs.readFileSync(path.join(__dirname, 'vision/face.js'), 'utf8') +
      '\nwindow.drawSyntheticFace = drawSyntheticFace; navigator.mediaDevices.getUserMedia = () => {throw Error("No camera access in detail tests")}',
  })
  try {
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href)
    assert.equal(await page.evaluate(() => typeof EyeDetail.openPipeline), 'function')
    await testCancellation(page)
    await testQuickExit(page)
    const checks = await page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      drawSyntheticFace(canvas)
      const events = [],
        checks = []
      const ok = (truth, name) => {
        if (!truth) throw Error(name)
        checks.push(name)
      }
      window.openEyeModel = async () => ({
        detectForVideo() {
          events.push('infer')
          return { faceLandmarks: [] }
        },
        close() {
          events.push('closed')
        },
      })
      // Keep the mocked main backend fully synthetic. The bundled network
      // is tested separately with the verified offline build below.
      window.openGazeRuntime = undefined
      const native = window.Worker
      window.Worker = undefined
      const oldModel = window.openEyeModel
      let finish,
        closed = false
      window.openEyeModel = () =>
        new Promise((resolve) => {
          finish = resolve
        })
      const gone = new AbortController()
      const loading = EyeDetail.openPipeline(gone.signal)
      gone.abort()
      finish({
        close() {
          closed = true
        },
      })
      const reason = await loading.then(
        () => 'opened',
        (error) => error.name,
      )
      ok(closed && reason === 'AbortError', 'late main detector disposed after cancellation')
      window.openEyeModel = oldModel
      let pipe = await EyeDetail.openPipeline()
      const fallback = await pipe.detect(canvas, 10)
      ok(
        pipe.backend === 'main' && !fallback.result.faceLandmarks.length && fallback.fine.quality === 0,
        'no worker fallback',
      )
      pipe.close()
      ok(
        events.join(',') === 'infer,closed' && (await pipe.detect(canvas, 11)) === null,
        'close stops inference',
      )
      window.Worker = native
      const response = { result: { faceLandmarks: [] }, fine: { quality: 0 } }
      let releases = 0,
        started = 0,
        release
      window.openEyeWorker = async () => ({
        detect() {
          started++
          return new Promise((resolve) => {
            release = resolve
          })
        },
        close() {
          releases++
          release?.(response)
        },
      })
      const originalCreate = window.createImageBitmap
      let recycled = 0
      window.createImageBitmap = async (source) => ({
        width: source.width,
        height: source.height,
        close() {
          recycled++
        },
      })
      const waitForStart = async () => {
        await Promise.resolve()
        await Promise.resolve()
        if (!release) throw Error('Pending frame not observed')
      }
      pipe = await EyeDetail.openPipeline()
      const one = pipe.detect(canvas, 10)
      await waitForStart()
      ok(started === 1 && (await pipe.detect(canvas, 11)) === null, 'single frame in flight')
      release(response)
      ok((await one).fine.quality === 0 && recycled === 1, 'completed frame recycled')
      ok(
        (await pipe.detect(canvas, 10)) === null && (await pipe.detect(canvas, 9)) === null,
        'monotonic frame timestamps',
      )
      release = null
      const two = pipe.detect(canvas, 12)
      await waitForStart()
      canvas.width += 1
      release(response)
      ok((await two) === null && recycled === 2, 'resize discards old frame')
      const now = performance.now.bind(performance)
      let clock = 10
      performance.now = () => clock
      release = null
      const three = pipe.detect(canvas, 13)
      await waitForStart()
      clock += 301
      release(response)
      ok((await three) === null && recycled === 3, 'stale result dropped')
      performance.now = now
      release = null
      const four = pipe.detect(canvas, 14)
      await waitForStart()
      pipe.close()
      pipe.close()
      ok((await four) === null && releases === 1 && recycled === 4, 'no late result after exit')
      let delayed
      window.createImageBitmap = () =>
        new Promise((resolve) => {
          delayed = resolve
        })
      pipe = await EyeDetail.openPipeline()
      const five = pipe.detect(canvas, 15)
      pipe.close()
      delayed({
        close() {
          recycled++
        },
      })
      ok((await five) === null && recycled === 5, 'late bitmap recycled')
      window.createImageBitmap = originalCreate
      window.openEyeWorker = async () => ({
        detect() {
          throw Error('worker failed')
        },
        close() {
          releases++
        },
      })
      pipe = await EyeDetail.openPipeline()
      ok(
        (await pipe.detect(canvas, 16)) === null && pipe.backend === 'main' && releases === 3,
        'worker failure switches backend',
      )
      ok((await pipe.detect(canvas, 17)).fine.quality === 0, 'fresh frame on main backend')
      pipe.close()
      window.createImageBitmap = () => {
        throw Error('unsupported capture')
      }
      pipe = await EyeDetail.openPipeline()
      ok((await pipe.detect(canvas, 18)) === null && pipe.backend === 'main', 'synchronous capture failure')
      pipe.close()
      window.createImageBitmap = originalCreate
      performance.now = () => clock
      window.openEyeWorker = async () => ({
        detect() {
          clock += 340
          return response
        },
        close() {},
      })
      pipe = await EyeDetail.openPipeline()
      for (const time of [19, 20, 21]) {
        if ((await pipe.detect(canvas, time)) !== null) throw Error('Stale repeated result')
      }
      ok(pipe.backend === 'main', 'repeated slow worker frames recover on main backend')
      pipe.close()
      performance.now = now
      return checks
    })
    console.log('PASS', checks.join(', '))
    if (process.argv[2]) {
      const file = path.resolve(process.argv[2])
      if (fs.readFileSync(file, 'utf8').includes('window.bundledDeck='))
        throw Error('Use an offline build of the public sample decks.')
      await testPinnedLoader(browser, file)
      await page.goto(pathToFileURL(path.resolve(process.argv[2])).href)
      const report = await page.evaluate(async () => {
        if (!window.offlineVision) throw Error('Pass a build with the detector embedded')
        const canvas = document.createElement('canvas')
        drawSyntheticFace(canvas)
        const video = document.createElement('video')
        video.muted = true
        video.srcObject = canvas.captureStream(30)
        await video.play()
        async function bench(mode) {
          const pipe = await EyeDetail.openPipeline()
          if (pipe.backend !== mode) throw Error('Expected ' + mode + ' backend')
          const first = pipe.detect(video, performance.now())
          if (mode === 'worker' && (await pipe.detect(video, performance.now() + 1)) !== null)
            throw Error('Queued a frame')
          await first
          const samples = []
          for (let i = 0; i < 30; i++) {
            const start = performance.now()
            const task = pipe.detect(video, start)
            const sent = performance.now()
            const item = await task
            if (!item || item.result.faceLandmarks?.[0]?.length !== 478 || !(item.fine?.quality > 0.16))
              throw Error('Missing landmark or eye detail on ' + mode + ' at ' + i)
            samples.push([sent - start, performance.now() - start, item.fine.quality])
          }
          if (mode === 'worker') {
            const closed = pipe.detect(video, performance.now())
            pipe.close()
            if ((await closed) !== null) throw Error('Response escaped a closed session')
          } else pipe.close()
          const mean = (i) => samples.reduce((x, s) => x + s[i], 0) / samples.length
          return { mode, frames: samples.length, dispatchMs: mean(0), totalMs: mean(1), quality: mean(2) }
        }
        const native = window.Worker
        try {
          let stopped = 0,
            announce
          const initialized = new Promise((resolve) => {
            announce = resolve
          })
          window.Worker = class {
            postMessage({ files }) {
              if (Object.values(files).every((file) => file instanceof Blob)) announce()
              else throw Error('Unexpected transferable in startup')
            }
            terminate() {
              stopped++
            }
          }
          const cancellation = new AbortController()
          const starting = EyeDetail.openPipeline(cancellation.signal)
          if (!(await Promise.race([initialized.then(() => true), starting.then(() => false)])))
            throw Error('Worker initialization stub was skipped')
          cancellation.abort()
          const status = await starting.then(
            () => 'opened',
            (error) => error.name,
          )
          if (status !== 'AbortError' || stopped !== 1)
            throw Error('Worker initialization survived cancellation')
          window.Worker = native
          const worker = await bench('worker')
          window.Worker = class {
            constructor() {
              throw Error('worker disabled')
            }
          }
          const main = await bench('main')
          // Simulate a hung worker after initialization, then an incorrectly
          // stamped response. The failed frame must not enter the tracker.
          const fallback = []
          for (const failure of ['timeout', 'timestamp']) {
            let ended = false
            window.Worker = class {
              postMessage(data) {
                if (data.files) this.onmessage({ data: { ready: true } })
                else if (failure === 'timestamp')
                  this.onmessage({ data: { time: data.time - 1, result: {}, fine: {} } })
              }
              terminate() {
                ended = true
              }
            }
            const pipe = await EyeDetail.openPipeline()
            if (pipe.backend !== 'worker') throw Error('Worker stub did not initialize')
            const item = await pipe.detect(video, performance.now())
            if (item !== null || !ended || pipe.backend !== 'main')
              throw Error('Failed to discard ' + failure + ' result')
            const retry = await pipe.detect(video, performance.now())
            if (!retry?.fine?.quality) throw Error('Failed to recover after ' + failure)
            fallback.push(failure)
            pipe.close()
          }
          return { worker, main, fallback, cancelledWorkers: stopped }
        } finally {
          window.Worker = native
          video.srcObject.getTracks().forEach((t) => t.stop())
          video.srcObject = null
        }
      })
      console.log('PASS', report)
    }
    assert.deepEqual(requests, [])
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
