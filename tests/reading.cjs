// Reproducible synthetic reading traces, no camera or saved profile.
// Run: node tests/reading.cjs
'use strict'
const { cards } = require('./wink-fixture.cjs')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const input = path.resolve(__dirname, '../src/gaze.js')
const src = fs.readFileSync(input, 'utf8')
const Eye = vm.runInNewContext(src + '\nEyeInput', {}, { filename: input })

const corners = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
]
const frameMs = 40 // 25 Hz
const open = { le: 0.35, re: 0.35, lb: 0.01, rb: 0.01 }
const shut = { le: 0.06, re: 0.06, lb: 0.83, rb: 0.83 }
const rows = []
function run(name, scenario, { offset = [0, 0], count = 4 } = {}) {
  let seed = 696969
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const noise = () => rand() + rand() + rand() - 1.5
  // Nonlinear offset keeps the four calibration corners fixed while moving
  // the true center, e.g. an asymmetric downward vs upward iris response.
  function point(x, y, sigma = 0, blink = false) {
    const u = x + offset[0] * (1 - Math.abs(x)) + sigma * noise()
    const v = y + offset[1] * (1 - Math.abs(y)) + sigma * noise()
    return { ...(blink ? shut : open), x: 0.5 - 0.14 * u + 0.004 * v, y: 0.045 + 0.032 * v + 0.002 * u }
  }
  const groups = [[0, 0], ...corners].map(([x, y]) => Array.from({ length: 17 }, () => point(x, y, 0.03)))
  const profile = Eye.calibrate(groups)
  const guide = cards(count)
  let tracker = new Eye.Tracker(profile)
  let t = 0,
    aim = -1,
    armed = -1,
    pre = 0,
    locks = 0,
    wrong = 0,
    goals = 0,
    hits = 0,
    extra = 0
  let target = -1
  function frame(x, y, sigma = 0, blink = false) {
    t += frameMs
    const e = tracker.update(point(x, y, sigma, blink), t, 240, guide)
    if (e.choose) {
      if (target >= 0 && e.idx === target) {
        hits++
        target = -1
      } else extra++
    }
    // Count transitions into preview and lock, not individual frames.
    // Ignore eyelid closure frames: the deliberately frozen target is not a preview.
    if (blink || e.choose || e.menu) return
    const idx = e.idx ?? -1,
      lock = e.ready ? idx : -1
    if (idx >= 0 && idx !== aim && lock < 0) pre++
    if (lock >= 0 && lock !== armed) {
      locks++
      if (target >= 0 && lock !== target) wrong++
    }
    aim = idx
    armed = lock
  }
  function hold(ms, x = 0, y = 0, sigma = 0, blink = false) {
    for (let i = 0; i < ms; i += frameMs) frame(x, y, sigma, blink)
  }
  function trial(id = -1) {
    tracker = new Eye.Tracker(profile)
    target = id
    aim = armed = -1
    if (id >= 0) goals++
    hold(480)
  }
  scenario({ frame, hold, trial })
  rows.push({ name, mode: profile.mode, pre, locks, wrong, hits, goals, extra })
}

function reading({ frame }) {
  // Two passes over six lines in the central band, 6 fixations of 400 ms each.
  for (let n = 0; n < 2; n++)
    for (const y of [-0.32, -0.19, -0.06, 0.06, 0.19, 0.32]) {
      for (const x of [-0.78, -0.52, -0.26, 0.26, 0.52, 0.78]) {
        for (let i = 0; i < 10; i++) frame(x, y, 0.105)
      }
    }
}
function deliberate({ trial, hold }) {
  for (let n = 0; n < 4; n++)
    corners.forEach(([x, y], i) => {
      trial(i)
      hold(1000, x * 0.9, y * 0.9, 0.08)
      hold(400, 0, 0, 0, true)
      hold(240)
    })
}
run('Read, 4 options', reading)
run('Read, 2 options', reading, { count: 2 })
run('Read, top prompt', ({ frame }) => reading({ frame: (x, y, s) => frame(x, y - 0.43, s) }), { count: 2 })
run(
  'Two targets',
  ({ trial, hold }) => {
    for (let n = 0; n < 8; n++)
      for (const i of [0, 1]) {
        trial(i)
        hold(1000, i ? 0.92 : -0.92, 0.6, 0.08)
        hold(400, 0, 0, 0, true)
        hold(240)
      }
  },
  { count: 2 },
)
run('Noisy center', ({ hold }) => hold(24000, 0, 0, 0.36))
run('Correlated noise', ({ hold }) => {
  // Small bursts of coupled measurement error near the central dead zone.
  for (let n = 0; n < 24; n++) {
    hold(480)
    hold(200, 0.38 * Math.sign(1.5 - (n % 4)), 0.32 * (n % 2 ? -1 : 1), 0.07)
  }
})
run('Brief glances', ({ hold }) => {
  for (const duration of [80, 120, 160, 200])
    for (const [x, y] of corners) {
      hold(480)
      hold(duration, x, y, 0.04)
    }
  hold(480)
})
run('Intentional', deliberate)
run('Natural blinks', ({ trial, hold }) => {
  for (let n = 0; n < 4; n++)
    for (const [x, y] of corners) {
      trial()
      hold(840, x, y, 0.04)
      hold(120, 0, 0, 0, true)
      hold(320)
    }
})
for (const ms of [40, 80, 160])
  run('Leave ' + ms + ' ms', ({ trial, hold }) => {
    for (const [x, y] of corners) {
      trial()
      hold(840, x, y)
      hold(ms)
      hold(400, 0, 0, 0, true)
      hold(240)
    }
  })
run('Offset read', reading, { offset: [-0.32, 0.44] })
run('Offset targets', deliberate, { offset: [-0.32, 0.44] })

const assert = require('node:assert/strict')
console.table(rows)
for (const r of rows) {
  assert.equal(r.hits, r.goals, r.name + ' target hits')
  assert.equal(r.extra, 0, r.name + ' unexpected submissions')
  assert.equal(r.wrong, 0, r.name + ' wrong locks')
  assert.equal(r.pre, 0, r.name + ' premature highlighting')
  if (!r.goals && !/Natural blinks|Leave /.test(r.name)) assert.equal(r.locks, 0, r.name + ' reading locks')
}
