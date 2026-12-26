// Run with node tests/asymmetric.cjs.
// Synthetic eye features, no camera or recorded faces. 25 Hz, short and full calibration.
'use strict'
const { cards } = require('./wink-fixture.cjs')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const input = path.resolve(__dirname, '../src/gaze.js')
const src = fs.readFileSync(input, 'utf8')
const Eye = vm.runInNewContext(src + '\nEyeInput', {}, { filename: input })
const anchors = [
  [0, 0],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
  [-1, 0],
  [1, 0],
  [0, 0],
]
const pose = { faceX: 0.5, faceY: 0.45, scale: 0.31, tilt: 0, yaw: 0, pitch: 0.4 }
const cases = [
  { name: 'Symmetric' },
  { name: 'R top weaker', right: [0.03, 0.105, 0.13] },
  { name: 'R bottom weaker', right: [0.13, 0.105, 0.03] },
  { name: 'R extreme ratio', right: [0.018, 0.11, 0.135] },
  { name: 'R small travel', right: [0.021, 0.021, 0.021] },
  { name: 'R small + drift', right: [0.021, 0.021, 0.021], drift: 0.009 },
  { name: 'One eye narrow', ear: [0.185, 0.185] },
  { name: 'Narrow on R', ear: [0.35, 0.185] },
  { name: 'Narrow on L', ear: [0.35, 0.185], left: true },
  { name: 'Second eye on R', ear: [0.35, 0.185], otherEye: true },
  { name: 'R vertical weak', rightUp: 0.009 },
  { name: 'R low opening + weak top', right: [0.03, 0.105, 0.13], ear: [0.35, 0.185] },
]
// x and y refer to screen direction. Camera iris x moves in the opposite direction.
// right=[up,level,down] contains excursions relative to eye width.
// ear=[center,edge] models gaze-dependent opening in one eye, with a second
// fully open eye. Drift is a common offset introduced only during replay.
function sample(c, x, y, { blink = false, replay = false } = {}) {
  const [up, mid, down] = c.right || [0.13, 0.13, 0.13]
  const horizontal = x <= 0 ? 0.13 : mid + Math.abs(y) * ((y < 0 ? up : down) - mid)
  const vertical = y < 0 && x > 0 && c.rightUp ? 0.04 + x * (c.rightUp - 0.04) : 0.04
  const [base, edge] = c.ear || [0.35, 0.35]
  const aperture = base + (edge - base) * Math.max(c.left ? -x : x, 0)
  return {
    ...pose,
    x: 0.5 - x * horizontal + (replay ? c.drift || 0 : 0),
    y: 0.05 + y * vertical,
    le: blink ? 0.045 : c.otherEye ? 0.35 : aperture,
    re: blink ? 0.06 : c.otherEye ? aperture : 0.35,
    lb: blink ? 0.85 : 0.01,
    rb: blink ? 0.85 : 0.01,
  }
}

function evaluate(c, full) {
  const marks = full
    ? [...anchors.slice(0, -1), [-0.5, -0.8], [0.5, -0.8], [-0.5, 0.8], [0.5, 0.8], [0, 0]]
    : anchors
  const groups = marks.map(([x, y]) => Array.from({ length: 17 }, () => sample(c, x, y)))
  const profile = Eye.calibrate(groups)
  const project = (x, y) => profile.project(sample(c, x, y, { replay: true }))
  const projections = [project(1, -1), project(1, 1)].map(([x, y]) => x.toFixed(2) + ',' + y.toFixed(2))
  const result = { sample: c.name, mode: profile.mode, B: projections[0], D: projections[1] }
  if (profile.mode !== 'grid') return result
  function trial(x, y, gesture = 'slow') {
    const guide = cards()
    const tracker = new Eye.Tracker(profile),
      actions = []
    let time = 0,
      lock = -1
    function hold(n, u, v, blink = false) {
      for (let k = 0; k < n; k++) {
        const input = sample(c, u, v, { blink, replay: true })
        if (blink && gesture === 'wink') {
          input.re = 0.35
          input.rb = 0.01
        }
        const e = tracker.update(input, (time += 40), 240, guide)
        if (e.ready && !blink) lock = e.idx
        if (e.choose) actions.push(e.idx)
      }
    }
    hold(14, 0, 0)
    hold(30, x, y)
    if (gesture !== 'none') hold(gesture === 'short' ? 3 : 10, x, y, true)
    hold(6, x, y)
    return { lock, actions }
  }
  let wrong = 0,
    natural = 0,
    read = 0,
    wink = 0
  const correct = [0, 0, 0, 0]
  const outside = []
  for (const [i, [x, y]] of anchors.slice(1, 5).entries()) {
    for (const u of [1, 0.9, 0.8])
      for (const v of [1, 0.9, 0.8]) {
        const a = trial(x * u, y * v).actions
        const [px, py] = project(x * u, y * v)
        if (Math.abs(px) > 1.25 || Math.abs(py) > 5 / 3) {
          assert.deepEqual(a, [], 'Cannot submit an off-screen estimate')
          outside.push([x * u, y * v])
        }
        if (a.length === 1 && a[0] === i) correct[i]++
        wrong += a.filter((j) => j !== i).length
        natural += trial(x * u, y * v, 'short').actions.length
        wink += trial(x * u, y * v, 'wink').actions.length
      }
  }
  for (const x of [-1, -0.8, -0.6, 0, 0.6, 0.8, 1])
    for (const y of [-0.2, 0, 0.2]) {
      if (trial(x, y, 'none').lock >= 0) read++
    }
  return {
    ...result,
    ABCD: correct.join('/'),
    outside,
    L: correct[0] + correct[2],
    R: correct[1] + correct[3],
    wrong,
    natural,
    wink,
    read,
  }
}
const assert = require('node:assert/strict')
// With no inner marks one weak vertical channel extrapolates just beyond
// the display (-1.689, less than -5/3). This must be a miss. Full calibration
// must still recover all 36 target positions on every synthetic profile.
const short = cases.map((c) => evaluate(c, false))
for (const r of short) {
  assert.equal(r.mode, 'grid', r.sample)
  const weak = r.sample === 'R vertical weak'
  assert.deepEqual(r.outside, weak ? [[0.8, -1]] : [])
  assert.equal(r.ABCD, weak ? '9/8/9/9' : '9/9/9/9', r.sample + ' short calibration')
  for (const metric of ['wrong', 'natural', 'wink', 'read'])
    assert.equal(r[metric], 0, r.sample + ' ' + metric)
}
const rows = cases.map((c) => evaluate(c, true))
console.table(rows)
for (const r of rows) {
  assert.equal(r.mode, 'grid', r.sample)
  assert.equal(r.ABCD, '9/9/9/9', r.sample + ' target hits')
  for (const metric of ['wrong', 'natural', 'wink', 'read'])
    assert.equal(r[metric], 0, r.sample + ' ' + metric)
}
