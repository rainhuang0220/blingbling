// Run with node tests/benchmark.cjs [--json]. Synthetic landmarks only. This measures
// calibration + Tracker decisions, not camera or human gaze accuracy.
'use strict'
const { cards } = require('./wink-fixture.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { performance } = require('node:perf_hooks')
const src = (name) => fs.readFileSync(path.join(__dirname, '..', 'src', name + '.js'), 'utf8')
const { EyeInput, EyeCalibration } = vm.runInNewContext(
  src('gaze') + '\n' + src('fusion') + '\n' + src('calibration') + '\n;({EyeInput, EyeCalibration})',
)
const started = performance.now()
const seed = 0x1b11b11
let state = seed
const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
const signed = () => random() * 2 - 1
const noise = () => signed() + signed() // bounded triangular noise
const marks = [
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
const scenarios = [
  { name: 'balanced' },
  { name: 'weak right', right: 0.028 },
  { name: 'weak left', left: 0.028 },
  { name: 'right + drift', right: 0.028, drift: 0.025 },
  { name: 'left + drift', left: 0.028, drift: -0.025 },
  { name: 'farther + pose', scale: 0.82, offset: -0.04 },
  { name: 'nearer + pose', scale: 1.18, offset: 0.04 },
  { name: 'combined', scale: 0.85, offset: 0.035, right: 0.028, drift: 0.025, eyeNoise: 2 },
]
const rates = [5, 10, 25]
const repeats = 6
let frames = 0
// Screen-normalized gaze coordinates. A weak side has 23% of the nominal
// horizontal excursion. Scale is relative eye separation, not metres.
function point(c, x, y, t, shut = false, progress = null) {
  const live = progress === null
  const scale = (live ? (c.scale ?? 1) : 1) * (1 + 0.005 * signed())
  const offset = live ? c.offset || 0 : 0
  const center = 0.5 + (c.drift || 0) * (progress ?? 1)
  const hx = center - scale * x * ((x < 0 ? c.left : c.right) ?? 0.12)
  const vy = 0.05 + scale * (0.045 * y + 0.002 * x)
  const lx = hx + 0.0018 * noise(),
    rx = hx + 0.0018 * noise() * (c.eyeNoise ?? 1)
  const ly = vy + 0.001 * noise(),
    ry = vy + 0.001 * noise() * (c.eyeNoise ?? 1)
  const aperture = shut ? 0.055 : 0.35
  const blink = shut ? 0.86 : 0.01
  return {
    x: (lx + rx) / 2,
    y: (ly + ry) / 2,
    lx,
    rx,
    ly,
    ry,
    le: aperture,
    re: aperture,
    lb: blink,
    rb: blink,
    faceX: 0.5 + offset,
    faceY: 0.4 + offset / 2,
    yaw: offset,
    tilt: offset / 2,
    pitch: 0.4 + offset,
    scale: 0.3 * scale,
    timestamp: t,
  }
}
function calibrate(c, hz) {
  const groups = []
  const n = Math.max(8, Math.round(0.55 * hz))
  const step = 1000 / hz,
    spacing = n * step + 500,
    order = EyeCalibration.steps.full
  for (const [i, id] of order.entries()) {
    groups[id] = Array.from({ length: n }, (_, j) => {
      const t = i * spacing + (j - (n - 1) / 2) * step
      return point(c, ...marks[id], t + 1000, false, t / ((order.length - 1) * spacing))
    })
    assert.ok(EyeInput.fixation(groups[id]).stable, c.name + ' unstable synthetic sample')
  }
  const profile = EyeCalibration.fit(groups)
  assert.equal(profile.mode, 'grid', c.name + ' unexpected fallback')
  assert.ok(!profile.drift && !profile.issues.length, c.name + ' invalid calibration')
  return profile
}
function session(c, hz, profile, reading = false) {
  const tr = new EyeInput.Tracker(profile)
  const settings = cards(4, { reading, quietUntil: 1050, dwell: EyeInput.dwell(profile) })
  const period = 1000 / hz
  let t = random() * period
  return (end, x, y, shut, accept) => {
    while (t < end) {
      const p = point(c, x, y, t, shut)
      const event = tr.update(p, t, 240, settings)
      frames++
      accept(event, t)
      t += period * (1 + 0.12 * signed())
    }
  }
}
const rows = []
let protectedReads = 0,
  reflexes = 0,
  awayTrials = 0
function guards(c, hz, profile) {
  const guard = (e) => {
    assert.ok(!e.ready && !e.choose && !e.menu && !e.wake, c.name + ' reading/pose violation')
  }
  // Read two lines, including the rightmost edge. The second pass exercises
  // explicit quiet mode while looking directly at the answer cards.
  for (const quiet of [false, true]) {
    const run = session(c, hz, profile, quiet)
    let end = 1050
    run(end, 0, 0, false, guard)
    for (const side of [-1, 1])
      for (const x of [-0.98, -0.4, 0.4, 0.98]) {
        run((end += 1050), x, side * (quiet ? 0.82 : 0.315), false, guard)
      }
    protectedReads++
  }
  const away = session({ ...c, scale: 1.48 }, hz, profile)
  away(3000, 0.5, -0.8, false, guard)
  awayTrials++
  for (const [x, y] of marks.slice(7, 11)) {
    const run = session(c, hz, profile)
    let locked = false
    const check = (e) => {
      if (e.confirmable) locked = true
      assert.ok(!e.choose && !e.menu && !e.miss && !e.wake, c.name + ' reflex selected')
    }
    run(1050, 0, 0, false, check)
    run(2600, x, y, false, check)
    assert.ok(locked, c.name + ' failed to arm before reflex')
    run(2720, 0, 0, true, check)
    run(3500, 0, 0, false, check)
    reflexes++
  }
}
function trial(c, hz, profile, id, target, ms) {
  const run = session(c, hz, profile)
  let lock = null,
    choice = null
  const collect = (e, t) => {
    if (e.confirmable && e.idx === id && lock === null) lock = t - 1050
    if (e.choose) {
      assert.equal(choice, null, 'duplicate choice')
      choice = e.idx
    }
    assert.ok(!e.menu && !e.wake)
  }
  const [x, y] = marks[id + (target === 'text' ? 7 : 1)]
  run(1050, 0, 0, false, collect)
  run(2550, x + 0.075 * signed(), y + 0.075 * signed(), false, collect)
  run(2550 + ms, 0, 0, true, collect)
  run(3350 + ms, 0, 0, false, collect)
  const result =
    choice === id ? 'hit' : choice !== null ? 'wrong' : lock === null ? 'noLock' : 'unconfirmed'
  rows.push({ name: c.name, hz, id, target, ms, lock, result })
}
for (const c of scenarios)
  for (const hz of rates)
    for (let repeat = 0; repeat < repeats; repeat++) {
      const profile = calibrate(c, hz)
      guards(c, hz, profile)
      for (const target of ['text', 'letter'])
        for (let id = 0; id < 4; id++) trial(c, hz, profile, id, target, repeat % 2 ? 500 : 400)
    }
function report(group, items) {
  const times = items
    .map((r) => r.lock)
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  const quantile = (q) => Math.round(times[Math.ceil(times.length * q) - 1])
  const count = (key) => items.filter((r) => r.result === key).length
  return {
    group,
    n: items.length,
    hit: count('hit'),
    wrong: count('wrong'),
    noLock: count('noLock'),
    unconfirmed: count('unconfirmed'),
    p50ms: quantile(0.5),
    p95ms: quantile(0.95),
  }
}
const summary = [report('all', rows)]
for (const [side, mod] of [
  ['left', 0],
  ['right', 1],
])
  summary.push(
    report(
      side,
      rows.filter((r) => r.id % 2 === mod),
    ),
  )
for (const target of ['text', 'letter'])
  summary.push(
    report(
      target,
      rows.filter((r) => r.target === target),
    ),
  )
for (const hz of rates)
  for (const target of ['text', 'letter'])
    summary.push(
      report(
        hz + ' Hz ' + target,
        rows.filter((r) => r.hz === hz && r.target === target),
      ),
    )
for (const c of scenarios)
  summary.push(
    report(
      c.name,
      rows.filter((r) => r.name === c.name),
    ),
  )
for (let i = 0; i < 4; i++)
  summary.push(
    report(
      'ABCD'[i],
      rows.filter((r) => r.id === i),
    ),
  )
for (const ms of [400, 500])
  summary.push(
    report(
      ms + ' ms',
      rows.filter((r) => r.ms === ms),
    ),
  )
const elapsed = performance.now() - started
const stats = { protectedReads, reflexes, awayTrials, frames, elapsedMs: Math.round(elapsed) }
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ synthetic: true, seed, rates, repeats, summary, stats }))
} else {
  console.log(
    'Synthetic only. Seed 0x' +
      seed.toString(16) +
      ', ±12% frame intervals. Lock latency from target onset.',
  )
  console.table(summary)
  console.log(stats)
}
// The fixtures are intentionally easier than general real-world use. Count
// every scheduled target, even if a blink or fixation never registered.
assert.equal(rows.length, scenarios.length * rates.length * repeats * 8)
assert.ok(summary[0].hit / rows.length >= 0.98, 'fewer than 98% of all synthetic attempts confirmed')
for (const row of summary) {
  assert.equal(row.wrong, 0, row.group + ' wrong choice')
  if (row.group === '500 ms') assert.ok(row.hit / row.n >= 0.995, '500 ms deliberate blinks missed')
  assert.ok(row.hit / row.n >= 0.95, row.group + ' fewer than 95% confirmed')
  assert.ok(row.noLock / row.n <= 0.02, row.group + ' failed to acquire a target')
  assert.ok(row.p95ms <= 1000, row.group + ' high lock latency')
}
