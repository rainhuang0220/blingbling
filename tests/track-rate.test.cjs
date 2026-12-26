// Exercise the tracker with timestamped synthetic projections, independent of
// calibration, rendering and camera access.
'use strict'
const { cards } = require('./wink-fixture.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const vm = require('node:vm')
const source = path.resolve(__dirname, '../src/gaze.js')
const { Tracker } = vm.runInNewContext(
  fs.readFileSync(source, 'utf8') + '\nEyeInput',
  {},
  { filename: source },
)

const rates = [5, 6, 10, 15, 25, 30]
const open = { le: 0.35, re: 0.35, lb: 0, rb: 0 }
const at = (x, y) => ({ ...open, x, y })
const center = at(0, 0)
const text = [at(-0.5, -0.8), at(0.5, -0.8), at(-0.5, 0.8), at(0.5, 0.8)]
const shut = { ...center, le: 0.06, re: 0.06, lb: 0.9, rb: 0.9 }
const profile = { mode: 'grid', full: true, away: () => false, project: (p) => [p.x, p.y], reference: () => open }

function session(hz, settings = {}, count = 4) {
  const tracker = new Tracker(profile)
  const guide = cards(count, settings)
  const events = []
  const period = 1000 / hz
  let time = 0
  function frame(p, dt = period) {
    const e = tracker.update(p, (time += dt), 240, guide)
    if (e.menu) events.push('menu')
    if (e.choose) events.push(e.idx)
    if (e.wake) events.push('wake')
    if (e.miss) events.push(e.miss)
    return e
  }
  function hold(p, duration) {
    let e
    for (let i = 0; i < Math.ceil(duration / period); i++) e = frame(p)
    return e
  }
  function blink(duration, phase = 0.5) {
    // Onset is between two samples, so vary the lag to the first closed sample.
    for (let offset = period * phase; offset < duration; offset += period) frame(shut)
    return frame(center)
  }
  return { tracker, events, frame, hold, blink, period }
}

test('Steady text targets lock and a 400 ms blink submits once at 5–30 Hz', () => {
  for (const hz of rates) {
    for (const [idx, target] of text.entries()) {
      for (const phase of [0.05, 0.5, 0.95]) {
        const s = session(hz, { dwell: 460 })
        const tag = hz + ' Hz, target ' + idx + ', phase ' + phase
        s.hold(center, 600)
        assert.equal(s.hold(target, 320).ready, false, tag)
        const lock = s.hold(target, 900)
        assert.equal(lock.idx, idx, tag)
        assert.equal(lock.confirmable, true, tag)
        assert.ok(Math.abs(s.tracker.fps - hz) < 0.1, tag)
        s.blink(400, phase)
        s.hold(center, 600)
        assert.deepEqual(s.events, [idx], tag)
      }
    }
  }
})

test('Natural blinks, deliberate closures and long closures remain distinct across rates', () => {
  for (const hz of rates) {
    for (const phase of [0.05, 0.5, 0.95]) {
      for (const [duration, expected] of [
        [120, []],
        [400, [1]],
        [1300, ['menu']],
      ]) {
        const s = session(hz)
        s.hold(text[1], 1200)
        s.blink(duration, phase)
        s.hold(center, 450)
        assert.deepEqual(s.events, expected, [hz, phase, duration].join('/'))
      }
    }
  }
})

test('Returning to the question or reopening after a short blink immediately disables confirmation', () => {
  for (const hz of rates) {
    const s = session(hz)
    s.hold(text[1], 1000)
    const back = s.frame(center)
    if (s.period < 200) assert.ok(back.ready, 'preserve visual hysteresis')
    assert.equal(back.confirmable, false)
    s.blink(400)
    assert.deepEqual(s.events, ['unlocked'])
    const b = session(hz)
    b.hold(text[3], 1000)
    b.frame(shut)
    const reopened = b.frame(text[3])
    assert.equal(reopened.ready, true)
    assert.equal(reopened.confirmable, false)
    assert.equal(b.hold(text[3], 800).confirmable, true)
    assert.deepEqual(b.events, [])
  }
})

test('Reading never submits, a slow blink wakes quiet mode without counting a miss', () => {
  for (const hz of rates) {
    for (const count of [2, 3, 4]) {
      const settings = { reading: true }
      const s = session(hz, settings, count)
      assert.equal(s.hold(text[3], 1200).idx, -1)
      s.blink(120)
      s.hold(center, 600)
      s.blink(400)
      assert.deepEqual(s.events, ['wake'])
    }
    const s = session(hz)
    for (const x of [-0.9, -0.4, 0, 0.4, 0.9]) assert.equal(s.hold(at(x, 0.15), 1000).idx, -1)
    s.blink(400)
    assert.deepEqual(s.events, ['unlocked'])
  }
})

test('Missing frames cannot turn isolated closed samples into a deliberate blink', () => {
  for (const hz of rates) {
    const s = session(hz)
    s.hold(text[3], 1100)
    s.frame(shut)
    s.frame(shut, Math.max(250, 2 * s.period))
    s.frame(center)
    assert.deepEqual(s.events, [])
    s.hold(text[0], 1100)
    s.hold(shut, 400)
    s.frame(center, 410)
    assert.deepEqual(s.events, [])
  }
})

test('Locking recovers after a frame-rate transition, without accepting a stale lock', () => {
  const s = session(30)
  s.hold(text[0], 1200)
  // A held border may still be visible for one frame during a transition.
  // It must not carry permission to submit the stale answer.
  assert.equal(s.frame(text[1], 200).confirmable, false)
  assert.equal(s.tracker.armed, -1)
  let lock
  for (let i = 0; i < 10; i++) lock = s.frame(text[1], 200)
  assert.equal(lock.idx, 1)
  assert.equal(lock.confirmable, true)
  assert.equal(s.tracker.fps, 5)
  assert.deepEqual(s.events, [])

  for (const lids of [{ le: 0.08, lb: 0.91 }, { re: 0.08, rb: 0.91 }]) {
    const w = session(30, { wink: true, requireStableBlink: true })
    assert.equal(w.hold(text[0], 1200).confirmable, true)
    assert.equal(w.frame(text[1], 200).confirmable, false)
    w.hold({ ...text[1], ...lids }, 200)
    w.hold(text[1], 500)
    assert.ok(!w.events.some(Number.isInteger))
  }
})

test('Uneven capture keeps short and ambiguous long closures from submitting answers', () => {
  let seed = 907
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  for (const hz of rates) {
    for (const duration of [120, 160, 500, 1000, 1300]) {
      for (let i = 0; i < 80; i++) {
        const s = session(hz)
        let t = random() * s.period
        while (t < 3100) {
          const dt = s.period * (0.85 + 0.3 * random())
          t += dt
          s.frame(t < 1500 ? text[1] : t < 1500 + duration ? shut : center, dt)
        }
        const tag = hz + ' Hz ' + duration + ' ms run ' + i
        if (duration === 500) assert.deepEqual(s.events, [1], tag)
        else if (duration === 1300) assert.deepEqual(s.events, ['menu'], tag)
        else assert.ok(!s.events.some(Number.isInteger), tag)
      }
    }
  }
})

test('Reliable cameras retain the conservative blink threshold', () => {
  for (const hz of [15, 25, 30]) {
    const s = session(hz)
    s.hold(text[1], 1000)
    s.blink(220, 0.05)
    assert.deepEqual(s.events, [])
  }
})

test('Measured prompt bounds override the forgiving right edge and three-choice bottom target', () => {
  for (const [count, settings, prompt, target, idx] of [
    [4, { promptY: 0.48 }, at(0.98, -0.48), at(0.98, -0.8), 1],
    [4, { promptY: 0.6 }, at(-1, 0.59), at(-1, 0.82), 2],
    [3, { promptY: 0.48 }, at(1, -0.45), at(1, -0.85), 1],
    [3, { promptY: 0.7 }, at(0, 0.7), at(0, 0.86), 2],
    [2, { promptBottom: 0.31 }, at(1, 0.3), at(1, 0.78), 1],
    [2, { promptBottom: 0.45 }, at(-1, 0.45), at(-1, 0.77), 0],
  ]) {
    for (const hz of [5, 25]) {
      const s = session(hz, settings, count)
      assert.equal(s.hold(prompt, 1400).idx, -1)
      const lock = s.hold(target, 1200)
      assert.equal(lock.idx, idx)
      assert.equal(lock.confirmable, true)
      const leave = s.frame(prompt)
      if (hz === 25) assert.equal(leave.ready, true)
      assert.equal(leave.confirmable, false)
      s.blink(400)
      assert.deepEqual(s.events, ['unlocked'])
    }
  }
})

test('New layout bounds take effect immediately, without relaxing old constraints', () => {
  const settings = { promptY: 0.2 }
  const s = session(25, settings)
  assert.equal(s.hold(text[1], 900).confirmable, true)
  settings.promptY = 0.81
  assert.equal(s.frame(text[1]).confirmable, false)
  const binary = session(25, { promptBottom: -0.5 }, 2)
  assert.equal(binary.hold(at(0.8, 0), 900).idx, 1)
  const tall = session(25, { promptBottom: 0.4 }, 2)
  assert.equal(tall.hold(at(0.8, 0), 900).idx, -1)
  assert.equal(tall.hold(at(0.8, 0.8), 900).idx, 1)
})

test('an isolated 151 ms scheduling gap between two open frames preserves the same fixation only', () => {
  const s = session(25)
  s.hold(text[1], 900)
  assert.equal(s.frame(text[1], 151).confirmable, true)
  s.hold(shut, 440)
  s.frame(center)
  assert.deepEqual(s.events, [1])
  for (const point of [text[2], center, shut]) {
    const t = session(25)
    t.hold(text[1], 900)
    assert.ok(!t.frame(point, 151).confirmable)
    t.hold(shut, 400)
    t.frame(center)
    assert.ok(!t.events.includes(1))
  }
})

test('irregular open frames can reconfirm the same target before a blink', () => {
  const s = session(15)
  for (const step of [65, 63, 33, 86, 100, 80, 112, 134, 98, 82, 70, 64, 64, 72, 83]) s.frame(text[0], step)
  assert.equal(s.frame(text[0], 171).confirmable, true)
  for (const step of [129, 50, 85, 72, 62]) s.frame(shut, step)
  s.frame(center, 47)
  assert.deepEqual(s.events, [0])
})

test('a late frame in a blink signals a retry and cannot submit the old target', () => {
  const s = session(15)
  s.hold(text[3], 1400)
  for (const step of [93, 40, 83]) s.frame(shut, step)
  const gap = s.frame(shut, 200)
  assert.equal(gap.interrupted, true)
  assert.equal(gap.idx, -1)
  s.hold(shut, 350)
  s.frame(center)
  assert.deepEqual(s.events, [])
  assert.equal(s.hold(text[3], 1100).confirmable, true)
  s.hold(shut, 460)
  s.frame(center)
  assert.deepEqual(s.events, [3])
})
