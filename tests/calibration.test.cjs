'use strict'
const { cards } = require('./wink-fixture.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const script = (name) => fs.readFileSync(path.resolve(__dirname, '../src/' + name + '.js'), 'utf8')
const Eye = vm.runInNewContext(script('gaze') + '\nEyeInput')
const hasModule = fs.existsSync(path.resolve(__dirname, '../src/calibration.js'))
const Cal = hasModule
  ? vm.runInNewContext(script('fusion') + '\n' + script('calibration') + '\nEyeCalibration', { EyeInput: Eye })
  : null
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
const original = Array.from({ length: 12 }, (_, i) => i)
function point(x, y, bias = 0, scale = 1) {
  const lx = 0.5 - (x > 0 ? 0.028 : 0.12) * x * scale + bias,
    ly = 0.05 + 0.045 * y * scale
  return {
    x: lx,
    y: ly,
    lx,
    rx: lx,
    ly,
    ry: ly,
    le: 0.35,
    re: 0.35,
    lb: 0.01,
    rb: 0.01,
    faceX: 0.5,
    faceY: 0.4,
    tilt: 0,
    yaw: 0,
    pitch: 0.4,
    scale: 0.3 * scale,
  }
}
function frames(steps, offset = 0, warp = (x, y) => [x, y]) {
  const out = []
  steps.forEach((key, i) => {
    const [x, y] = warp(...points[key])
    out[key] = Array.from({ length: 15 }, () => point(x, y, (offset * i) / (steps.length - 1)))
  })
  return out
}
function lock(profile, p, n = 4) {
  const tracker = new Eye.Tracker(profile)
  const guide = cards(n)
  let event
  for (let t = 40; t < 1000; t += 40) event = tracker.update(p, t, 240, guide)
  return event.idx
}
function locks(profile, d, scale = 1) {
  return points.slice(7, 11).map(([x, y]) => lock(profile, point(x, y, d, scale)))
}
test('a weak right eye signal and gradual drift reproduce the legacy miss; one pass must now suffice', () => {
  const drift = 0.025
  const before = frames(original, drift)
  const old = Eye.calibrate(before)
  assert.equal(old.drift, false)
  assert.deepEqual(locks(old, drift), [0, -1, 2, -1])
  const merged = before.slice()
  for (const id of [0, 2, 4, 6, 8, 10, 11]) merged[id] = Array(16).fill(point(...points[id], drift))
  assert.deepEqual(locks(Eye.tuneRight(old, Eye.calibrate(merged)), drift), [0, 1, 2, 3])
  const current = Cal ? Cal.fit(frames(Cal.steps.full, drift)) : old
  assert.deepEqual(locks(current, drift), [0, 1, 2, 3])
  assert.equal(lock(current, point(0, 0, drift)), -1)
  assert.deepEqual(Array.from(current.issues), [])
})
test('scale changes preserve text position, protect reading and reject a large change', () => {
  const profile = Cal ? Cal.fit(frames(Cal.steps.full)) : Eye.calibrate(frames(original))
  for (const z of [0.8, 0.92, 1, 1.12, 1.2]) {
    assert.deepEqual(locks(profile, 0, z), [0, 1, 2, 3])
    assert.ok(Math.abs(profile.project(point(0.5, 0.8, 0, z))[1] - 0.8) < 0.055)
    assert.equal(lock(profile, point(0.82, 0.17, 0, z)), -1)
  }
  assert.equal(lock(profile, point(1, -1, 0, 1.45)), -1)
})
test('unstable right-eye measurements reduce only their own weight', () => {
  assert.ok(Cal)
  const samples = frames(Cal.steps.full)
  for (const group of samples)
    for (const [i, p] of group.entries()) {
      p.rx += 0.016 * ((i % 3) - 1)
      p.x = (p.lx + p.rx) / 2
    }
  const profile = Cal.fit(samples)
  const p = point(0.5, -0.8)
  p.rx += 0.023
  p.x = (p.lx + p.rx) / 2
  assert.equal(lock(profile, p), 1)
  assert.equal(lock(profile, point(0, 0)), -1)
})
test('four independent fine adjustments compose and cannot move the center', () => {
  assert.ok(Cal)
  const base = Cal.fit(frames(Cal.steps.full))
  const adjusted = Cal.trim(base, { left: 10, right: 20, top: -10, bottom: 5 })
  assert.ok(adjusted.project(point(0, 0)).every((v) => Math.abs(v) < 1e-9))
  for (const [x, y, wantX, wantY] of [
    [-1, -1, -1.1, -0.9],
    [1, 1, 1.2, 1.05],
  ]) {
    const [u, v] = adjusted.project(point(x, y))
    assert.ok(Math.abs(u - wantX) < 0.01 && Math.abs(v - wantY) < 0.01)
  }
  assert.deepEqual(locks(base, 0), [0, 1, 2, 3])
})
test('recalibration of each direction preserves the opposite and composes with previous corrections', () => {
  assert.ok(Cal)
  let profile = Cal.fit(frames(Cal.steps.full))
  for (const [dir, axis, sign] of [
    ['left', 0, -1],
    ['right', 0, 1],
    ['top', 1, -1],
    ['bottom', 1, 1],
  ]) {
    const opposite = axis === 0 ? point(-sign, 0.65) : point(0.37, -sign)
    const saved = profile.project(opposite)
    const samples = frames(Cal.steps[dir], 0, (x, y) => (axis === 0 ? [x * 0.7, y] : [x, y * 0.7]))
    const updated = Cal.refine(profile, dir, samples)
    assert.ok(updated, dir)
    assert.deepEqual(updated.project(opposite), saved)
    const p = axis === 0 ? point(0.7 * sign, 0) : point(0.35, 0.7 * sign)
    assert.ok(Math.abs(updated.project(p)[axis] - sign) < 0.09, dir)
    profile = updated
  }
  assert.deepEqual(
    points.slice(7, 11).map(([x, y]) => lock(profile, point(x * 0.7, y * 0.7))),
    [0, 1, 2, 3],
  )
})
test('unusable directions, unstable centres and stale fixations cannot replace a working profile', () => {
  assert.ok(Cal)
  const base = Cal.fit(frames(Cal.steps.full))
  for (const dir of ['left', 'right', 'top', 'bottom']) {
    const blank = frames(Cal.steps[dir], 0, () => [0, 0])
    assert.equal(Cal.refine(base, dir, blank), null)
    assert.equal(Cal.refine(base, dir, frames(Cal.steps[dir], 0.08)), null)
  }
  const invalid = frames(Cal.steps.full)
  invalid[8] = invalid[12]
  assert.ok(Cal.fit(invalid).issues.includes(8))
})

test('retraining the right edge after the top cannot erase an intentional vertical correction', () => {
  const base = Cal.fit(frames(Cal.steps.full))
  const up = Cal.refine(
    base,
    'top',
    frames(Cal.steps.top, 0, (x, y) => [x, y * 0.5]),
  )
  const both = Cal.refine(
    up,
    'right',
    frames(Cal.steps.right, 0, (x, y) => [x * 0.75, y]),
  )
  assert.equal(lock(both, point(0.375, -0.4)), 1)
  assert.equal(lock(both, point(-0.5, -0.4)), 0)
  assert.equal(lock(both, point(0.375, 0.8)), 3)
})
test('two similarly misplaced centers cannot silently move the working side into the opposite half', () => {
  const base = Cal.fit(frames(Cal.steps.full))
  for (const dir of ['left', 'right', 'top', 'bottom']) {
    const recapture = frames(Cal.steps[dir])
    for (const group of recapture.filter(Boolean))
      for (const p of group) {
        for (const key of ['x', 'lx', 'rx']) p[key] -= 0.05
      }
    assert.equal(Cal.refine(base, dir, recapture) === null, true)
    assert.deepEqual(locks(base, 0), [0, 1, 2, 3])
  }
})

test('late targeted resamples are already measured at the final centre', () => {
  const drift = 0.06
  for (const id of [1, 6, 8, 10]) {
    const full = frames(Cal.steps.full, drift)
    Cal.steps.full.forEach((k, i) => full[k].forEach((p, j) => (p.timestamp = 1000 * (i + 1) + 16 * j)))
    full[id] = Array.from({ length: 15 }, (_, j) => ({
      ...point(...points[id], drift),
      timestamp: 14000 + j * 16,
    }))
    const profile = Cal.fit(full)
    assert.equal(profile.mode, 'grid')
    assert.deepEqual(locks(profile, drift), [0, 1, 2, 3])
    const pos = profile.project(point(...points[id], drift))
    assert.ok(Math.abs(pos[0] - points[id][0]) < 0.05)
  }
})

test('a stable one-point recenter follows a changed seat without compounding the zoom correction', () => {
  const base = Cal.fit(frames(Cal.steps.full))
  const shifted = (x, y) => ({ ...point(x, y, 0.009, 1.28), faceX: 0.6 })
  assert.equal(lock(base, shifted(0.5, -0.8)), -1)
  assert.equal(typeof Cal.recenter, 'function')
  const centered = Cal.recenter(
    base,
    Array.from({ length: 16 }, () => shifted(0, 0)),
  )
  assert.ok(centered)
  for (const [i, [x, y]] of points.slice(7, 11).entries()) {
    const p = shifted(x, y)
    assert.equal(lock(centered, p), i)
    const [u, v] = centered.project(p)
    assert.ok(Math.abs(u - x) < 0.04 && Math.abs(v - y) < 0.04)
  }
  assert.equal(lock(centered, shifted(0, 0)), -1)
  const eyeMoved = Array(15)
    .fill(shifted(0, 0))
    .map((p, i) => (i < 8 ? p : shifted(-1, 1)))
  assert.equal(Cal.recenter(base, eyeMoved), null)
  assert.equal(Cal.recenter(base, Array(16).fill(point(1, 1))), null)
  assert.equal(Cal.recenter(base, Array(16).fill(point(0, 0, 0, 1.8))), null)
})

test('poor elevation on both sides disables selection without spurious retakes', () => {
  const profile = Cal.fit(frames(Cal.steps.full, 0, (x) => [x, 0]))
  assert.equal(profile.mode, 'unavailable')
  assert.deepEqual(locks(profile, 0), [-1, -1, -1, -1])
  assert.deepEqual(Array.from(profile.issues), [])
})
