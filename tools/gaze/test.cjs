// Supply a full public sample build, no webcam or network needed.
// Exercise the exact same subpixel gaze pipeline in a worker and on
// the main thread. Simulate denied and corrupt release downloads.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { gunzipSync } = require('node:zlib')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')

assert(process.argv[2], 'Usage: node tools/gaze/test.cjs <offline.html>')
const input = path.resolve(process.argv[2])
const root = path.resolve(__dirname, '../..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const script = read('tests/vision/face.js') +
  '\nwindow.face=drawSyntheticFace; navigator.mediaDevices.getUserMedia=()=>{throw Error("No camera in tests")}'
const manifest = JSON.parse(read('src/vision.js').split('const assets = ')[1].split(';')[0])
const payload = JSON.parse(fs.readFileSync(input, 'utf8').split(' embedded = ')[1].split(';')[0])
assert(payload?.gaze, 'Use a full offline build with neural inference')

async function sample() {
  const pipe = await EyeDetail.openPipeline(undefined, { subpixel: true })
  const canvas = document.createElement('canvas')
  const rows = [], predicted = []
  let active = false, faceFrames = 0
  try {
    for (const v of [-.8, 0, .8]) for (const u of [-.8, 0, .8]) {
      face(canvas, u, v)
      // Very slow first frames can expire during WASM warm-up. Retry
      // the same target before moving to another gaze direction.
      let frame
      for (let i = 0; i < 3 && !frame; i++)
        frame = await pipe.detect(canvas, performance.now())
      if (!frame?.fine) continue
      if (frame.result.faceLandmarks.length === 1) faceFrames++
      active = frame.fine.networkActive
      if (frame.fine.embedding) {
        rows.push({ f: frame.fine.embedding, x: .5 + .4 * u, y: .5 + .3 * v })
        predicted.push(frame.fine.neural)
      }
    }
    const fit = rows.length && window.BlingGazeFit?.fit(rows)
    return {
      backend: pipe.backend,
      faceFrames,
      active,
      adapter: !!window.BlingGazeFit,
      dimensions: rows.map(r => r.f.length),
      calibrated: fit ? rows.map(r => fit(r.f)) : [],
      predicted,
    }
  } finally {
    pipe.close()
  }
}

async function check(browser, mode) {
  const page = await browser.newPage({ permissions: [], offline: true })
  const errors = [], requests = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (/^https?:/.test(r.url())) requests.push(r.url()) })
  await page.addInitScript({ content: script })
  if (mode === 'main') await page.addInitScript(() => { window.Worker = undefined })
  const online = mode === 'denied' || mode === 'tamper'
  if (online) await page.route(/^https?:/, async route => {
    const key = Object.keys(manifest).find(k => manifest[k].url === route.request().url())
    if (!key) return route.abort('blockedbyclient')
    if (key === 'gaze' && mode === 'denied') return route.abort('blockedbyclient')
    const data = gunzipSync(Buffer.from(payload[key], 'base64'))
    if (key === 'gaze' && mode === 'tamper') data[110] ^= 1
    await route.fulfill({ body: data, headers: { 'access-control-allow-origin': '*' } })
  })
  try {
    await page.goto(pathToFileURL(online ? path.join(root, 'index.html') : input).href)
    assert.equal(requests.length, 0)
    let report
    if (mode === 'tamper') {
      await assert.rejects(page.evaluate(async () => { await EyeDetail.openPipeline() }), /校验失败/)
      assert.equal(await page.evaluate(() => !!window.BlingGazeFit), false)
      console.log('PASS rejected corrupted gaze attachment before import')
    } else {
      report = await page.evaluate(sample)
      assert.equal(report.faceFrames, 9)
      if (mode === 'denied') {
        assert(!report.active && !report.adapter && !report.dimensions.length)
        console.log('PASS landmarks still run when a cross-origin release download fails')
      } else {
        assert.equal(report.backend, mode)
        assert.deepEqual(report.dimensions, Array(9).fill(518))
        assert(report.active && report.adapter && report.calibrated.length === 9)
        for (const p of report.predicted.concat(report.calibrated))
          assert(p?.length === 2 && p.every(Number.isFinite))
        console.log('PASS', mode, '9 directions with neural features and calibrated estimates')
      }
    }
    assert.deepEqual(requests.sort(), online ? Object.values(manifest).map(a => a.url).sort() : [])
    assert.deepEqual(errors, [])
    return report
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
  try {
    const worker = await check(browser, 'worker')
    const main = await check(browser, 'main')
    assert.deepEqual(main.calibrated, worker.calibrated)
    assert.deepEqual(main.predicted, worker.predicted)
    console.log('PASS calibrated and uncalibrated outputs match across backends')
    await check(browser, 'denied')
    await check(browser, 'tamper')
  } finally {
    await browser.close()
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
