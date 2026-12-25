// Run with node --test tests/tracker.cjs. No browser or camera.
'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const vm = require('node:vm')
const source = path.resolve(__dirname, '../src/gaze.js')
const Eye = vm.runInNewContext(fs.readFileSync(source, 'utf8') + '\nEyeInput', {}, { filename: source })

const open = { le: 0.35, re: 0.35, lb: 0, rb: 0 }
const at = (x, y) => ({ ...open, x: 0.5 - 0.15 * x, y: 0.05 + 0.03 * y })
const center = at(0, 0)
const targets = [at(-1, -1), at(1, -1), at(-1, 1), at(1, 1)]
const closed = { ...center, le: 0.06, re: 0.06, lb: 0.84, rb: 0.84 }
const half = { ...center, le: 0.14 }
const calibrate = (points) => Eye.calibrate(points.map((p) => Array(12).fill(p)))
const grid = calibrate([center, ...targets])
const sides = calibrate([center, ...targets].map((p) => ({ ...p, y: center.y })))
const scan = calibrate(Array(5).fill(center))
const frameMs = 40

// Tests use only the public read, calibrate, update and clear methods.
function session(profile = grid, count = 4, minBlink = 240) {
  const tracker = new Eye.Tracker(profile)
  let time = 0
  const events = []
  function frame(point, dt = frameMs) {
    time += dt
    const e = tracker.update(point, time, count, profile.mode, minBlink)
    if (e.choose) events.push(e.idx)
    if (e.menu) events.push('menu')
    return e
  }
  function hold(point, ms) {
    assert.equal(ms % frameMs, 0)
    let last
    for (let i = 0; i < ms; i += frameMs) last = frame(point)
    return last
  }
  return { events, frame, hold, clear: (delay) => tracker.clear(time + delay) }
}

test('All four targets require dwell, freeze on blink onset and confirm once on reopening', () => {
  assert.equal(grid.mode, 'grid')
  targets.forEach((target, i) => {
    const s = session()
    assert.ok(!s.hold(target, 280).ready)
    assert.ok(s.hold(target, 200).ready)
    s.hold(closed, 400)
    assert.deepEqual(s.events, [])
    s.hold(targets[3 - i], 600)
    assert.deepEqual(s.events, [i])
  })
})

test('No confirmation from center, insufficient dwell or a blink held across a screen change', () => {
  for (const [point, duration] of [
    [center, 800],
    [targets[1], 200],
  ]) {
    const s = session()
    s.hold(point, duration)
    s.hold(closed, 400)
    s.frame(center)
    assert.deepEqual(s.events, [])
  }
  const s = session()
  s.hold(targets[0], 640)
  s.hold(closed, 320)
  s.clear(380)
  s.hold(closed, 1440)
  s.frame(center)
  assert.deepEqual(s.events, [])
})

test('A 120 ms natural blink cannot grow into a selection through partial reopening', () => {
  for (const duration of [0, 80, 160, 400, 1200]) {
    const s = session()
    s.hold(targets[3], 480)
    s.hold(closed, 120)
    s.hold(half, duration)
    s.frame(center)
    assert.deepEqual(s.events, [])
  }
})

test('A single eye closing or a single closed frame followed by a 255 ms stall is ignored', () => {
  const s = session()
  s.hold(targets[3], 520)
  s.frame(closed)
  s.frame(center, 255)
  s.hold(targets[3], 640)
  s.hold(half, 1400)
  s.frame(center)
  assert.deepEqual(s.events, [])
})

test('Blink thresholds and the gap between confirm and menu are respected', () => {
  for (const [threshold, ms, expected] of [
    [110, 160, [1]],
    [240, 160, []],
    [240, 320, [1]],
    [370, 320, []],
    [370, 480, [1]],
    [240, 1040, []],
  ]) {
    const s = session(grid, 4, threshold)
    s.hold(targets[1], 480)
    s.hold(closed, ms)
    s.frame(center)
    assert.deepEqual(s.events, expected)
  }
})

test('A sustained blink opens the menu once, even without a target, and never answers', () => {
  for (const point of [center, targets[0]]) {
    const s = session()
    s.hold(point, 560)
    s.hold(closed, 1320)
    assert.deepEqual(s.events, [])
    s.hold(center, 520)
    assert.deepEqual(s.events, ['menu'])
  }
})

function landmarks(leftWidth = 0.1, rightWidth = 0.1) {
  const f = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }))
  for (const [start, end, iris, u, v, h, k, origin, width] of [
    [33, 133, 468, 159, 145, 158, 153, 0.28, leftWidth],
    [362, 263, 473, 386, 374, 385, 380, 0.62, rightWidth],
  ]) {
    f[start].x = origin
    f[end].x = origin + width
    for (const p of [iris, u, v, h, k]) f[p].x = origin + width / 2
    for (const p of [u, h]) f[p].y -= width * 0.175
    for (const p of [v, k]) f[p].y += width * 0.175
  }
  return f
}

test('Face loss, multiple faces, small or asymmetric eyes and incomplete landmarks cancel a blink', () => {
  const face = landmarks()
  const sample = (faces) => Eye.read({ faceLandmarks: faces }, 640, 640)
  const p = sample([face])
  assert.equal(p.error, undefined)
  assert.ok(Math.abs(p.le - 0.35) < 1e-6 && Math.abs(p.re - 0.35) < 1e-6 && Math.abs(p.x - 0.5) < 1e-6)
  for (const faces of [
    [],
    [face, face],
    [landmarks(0.1, 0.04)],
    [landmarks(0.01, 0.01)],
    [face.slice(0, 468)],
  ]) {
    const lost = sample(faces)
    assert.ok(lost.error)
    const s = session()
    s.hold(targets[0], 480)
    s.hold(closed, 360)
    assert.equal(s.frame(lost).idx, -1)
    s.hold(closed, 480)
    s.hold(targets[2], 640)
    assert.deepEqual(s.events, [])
    s.hold(closed, 400)
    s.frame(center)
    assert.deepEqual(s.events, [2])
  }
})

test('A long gap in the stream invalidates an already held blink', () => {
  const s = session()
  s.hold(targets[2], 480)
  s.hold(closed, 360)
  s.frame(center, 340)
  assert.deepEqual(s.events, [])
})

test('Insufficient vertical separation falls back to left/right and ignores vertical gaze', () => {
  assert.equal(sides.mode, 'sides')
  targets.forEach((target, i) => {
    const s = session(sides, 2)
    s.hold(target, 520)
    s.hold(closed, 440)
    s.frame(center)
    assert.deepEqual(s.events, [i % 2])
  })
})

test('Natural blinks every four seconds leave all four scan targets reachable', () => {
  assert.equal(scan.mode, 'scan')
  const s = session(scan)
  const reached = new Set()
  for (let t = 40; t <= 40000; t += 40) {
    const e = s.frame(t % 4000 < 120 ? closed : center)
    if (e.ready) reached.add(e.idx)
  }
  assert.deepEqual([...reached], [0, 1, 2, 3])
  assert.deepEqual(s.events, [])
  s.clear(380)
  assert.equal(s.hold(center, 480).idx, 0)
})

test('Scan selection is locked to the highlighted target before the next scan interval', () => {
  const s = session(scan)
  assert.equal(s.hold(center, 6920).idx, 3)
  s.hold(closed, 400)
  s.frame(center)
  assert.deepEqual(s.events, [3])
})

test('Quiet reading never arms or selects, a deliberate blink only enables interaction', () => {
  for (const profile of [grid, sides, scan]) {
    const tracker = new Eye.Tracker(profile)
    const update = (point, t) =>
      tracker.update(point, t, profile === sides ? 2 : 4, profile.mode, 240, { reading: true })
    for (let t = 40; t <= 8000; t += 40) {
      const e = update(t % 2000 < 120 ? closed : targets[3], t)
      assert.ok(!e.choose && !e.ready && !e.wake && e.idx === -1)
    }
    for (let t = 8040; t <= 8520; t += 40) update(center, t)
    for (let t = 8560; t <= 8960; t += 40) update(closed, t)
    const e = update(center, 9000)
    assert.ok(e.wake && !e.choose)
  }
})
test('Top text and center band never light up. An open-eye departure deauthorizes a lock immediately', () => {
  for (const n of [2, 4]) {
    const s = session(grid, n)
    for (const x of [-0.9, -0.66, 0.5, 0.73, 0.9]) {
      for (let i = 0; i < 34; i++) assert.equal(s.frame(at(x, n === 2 ? -0.7 : 0.23)).idx, -1)
    }
    assert.ok(s.hold(targets[3], 920).ready)
    s.frame(center)
    s.hold(closed, 400)
    s.frame(center)
    assert.deepEqual(s.events, [])
  }
})
test('Stable selection survives brief blinks and single-frame jitter without visual flashes', () => {
  const s = session()
  assert.ok(s.hold(targets[0], 600).ready)
  for (const p of [
    closed,
    closed,
    closed,
    targets[0],
    targets[0],
    targets[0],
    targets[0],
    center,
    targets[0],
  ]) {
    assert.equal(s.frame(p).idx, 0)
  }
  assert.deepEqual(s.events, [])
})

const textTargets = [at(-0.5, -0.8), at(0.5, -0.8), at(-0.5, 0.8), at(0.5, 0.8)]
const anchors = [center, ...targets, at(-1, 0), at(1, 0), ...textTargets, center]
const full = calibrate(anchors)
test('Twelve-point calibration accepts each answer text center and its inner edge', () => {
  assert.ok(full.full)
  for (const [i, [x, y]] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ].entries()) {
    for (const [u, v] of [
      [0.5, 0.8],
      [0.4, 0.72],
      [1, 1],
    ]) {
      const s = session(full)
      const locked = s.hold(at(x * u, y * v), 800)
      assert.equal(locked.idx, i)
      s.hold(closed, 400)
      s.frame(center)
      assert.deepEqual(s.events, [i])
    }
  }
})

test('Three cards have two upper targets and one shared lower target, never index 3', () => {
  for (const [x, y, expected] of [
    [-0.5, -0.8, 0],
    [0.5, -0.8, 1],
    [-0.9, 0.8, 2],
    [0.9, 0.8, 2],
    [0, 0.8, 2],
    [0, 0, -1],
    [0.9, 0, -1],
  ]) {
    const s = session(full, 3)
    assert.equal(s.hold(at(x, y), 800).idx, expected)
    s.hold(closed, 400)
    s.frame(center)
    assert.deepEqual(s.events, expected < 0 ? [] : [expected])
  }
  const s = session(scan, 3),
    seen = new Set()
  for (let n = 0; n < 250; n++) seen.add(s.frame(center).idx)
  assert.deepEqual([...seen], [0, 1, 2])
})

test('A noisy point can be retried without treating one outlier as persistent drift', () => {
  const good = Array(16).fill(center)
  assert.ok(Eye.fixation(good).stable)
  assert.ok(Eye.fixation([...good, targets[3]]).stable)
  assert.ok(!Eye.fixation(good.slice(0, 5)).stable)
  assert.ok(!Eye.fixation(good.map((p, i) => (i < 8 ? p : targets[2]))).stable)
  assert.ok(!Eye.fixation(good.map((p, i) => targets[i % 4])).stable)
  assert.ok(!Eye.fixation(good.map((p, i) => ({ ...p, yaw: i < 8 ? 0 : 0.4 }))).stable)
})

test('Right-only recalibration preserves the left map and rejects center drift', () => {
  const revised = anchors.map((p) => (p.x < center.x ? { ...p, x: center.x + 0.65 * (p.x - center.x) } : p))
  const tuned = Eye.tuneRight(full, calibrate(revised))
  assert.ok(tuned)
  for (const p of [targets[0], targets[2], textTargets[0], textTargets[2]]) {
    assert.deepEqual(tuned.project(p), full.project(p))
  }
  assert.ok(Math.abs(tuned.project(revised[2])[0] - 1) < 0.01)
  revised[11] = targets[3]
  assert.equal(Eye.tuneRight(full, calibrate(revised)), null)
  assert.equal(Eye.tuneRight(full, scan), null)
})

test('Inverted vertical calibration degrades to left/right instead of silently selecting the wrong row', () => {
  assert.equal(calibrate(anchors.map((p) => ({ ...p, y: 2 * center.y - p.y }))).mode, 'sides')
})
