// A calibration lives only as long as its camera session. Raw samples and
// the fitted eye weights are never part of the quiz state or a trial report.
const EyeCalibration = (() => {
  'use strict'
  // IDs 1..6 are the outer marks and 7..10 are nearer the answer text.
  // 0, 12 and 11 are separate observations of the same central target.
  const steps = {
    center: [12],
    full: [0, 5, 1, 7, 9, 3, 12, 6, 2, 8, 10, 4, 11],
    left: [0, 5, 1, 7, 9, 3, 11],
    right: [0, 6, 2, 8, 10, 4, 11],
    top: [0, 1, 7, 8, 2, 11],
    bottom: [0, 3, 9, 10, 4, 11],
  }
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
  const median = (values) => {
    const v = values.filter(Number.isFinite).sort((a, b) => a - b)
    return v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : NaN
  }
  const xKeys = ['x', 'lx', 'rx', 'darkX']
  const yKeys = ['y', 'ly', 'ry', 'lookY', 'darkY']
  const signals = [...xKeys, ...yKeys]
  const middle = (group) =>
    Object.fromEntries(
      [...signals, 'scale', 'timestamp', 'faceX', 'faceY', 'tilt', 'pitch', 'yaw'].map((key) => [
        key,
        median(group.map((p) => p[key])),
      ]),
    )
  // Learn a separate horizontal and vertical weight. An eye with small useful
  // travel relative to its within-target jitter should not dominate the pair.
  function eyeWeight(groups, axis) {
    const score = (key) => {
      const centers = groups.map((g) => median(g.map((p) => p[key])))
      if (!centers.every(Number.isFinite)) return NaN
      const variation = median(groups.map((g, i) => median(g.map((p) => Math.abs(p[key] - centers[i])))))
      const sorted = centers.sort((a, b) => a - b)
      const range = sorted.at(-2) - sorted[1]
      return range / Math.max(axis === 'x' ? 0.002 : 0.001, variation)
    }
    const a = score('l' + axis),
      b = score('r' + axis)
    return Number.isFinite(a + b) && a + b > 0 ? clamp(a / (a + b), 0.12, 0.88) : 0.5
  }
  function combine(p, weights) {
    const r = { ...p }
    for (const axis of ['x', 'y']) {
      const a = p['l' + axis],
        b = p['r' + axis]
      if (Number.isFinite(a + b)) r[axis] = a * weights[axis] + b * (1 - weights[axis])
    }
    return r
  }
  // Scale is a relative inter-eye span, never a distance estimate in metres.
  // Ignore tiny changes and bound the correction. Large pose changes remain
  // the responsibility of the tracker's away() gate.
  function normalize(p, anchor, target, keys = signals) {
    const ratio = target.scale / p.scale
    const factor = Number.isFinite(ratio) && Math.abs(ratio - 1) > 0.035 ? clamp(ratio, 0.71, 1.41) : 1
    const r = { ...p }
    for (const k of keys) {
      if (Number.isFinite(p[k]) && Number.isFinite(anchor[k]) && Number.isFinite(target[k])) {
        r[k] = target[k] + (p[k] - anchor[k]) * factor
      }
    }
    return r
  }
  // Infer the centre locally in time, then express all targets relative to
  // the latest centre. An average of the first and last samples can consume
  // most of the usable travel of a weak eye direction.
  function align(raw, order, weights, target) {
    const groups = raw.map((g) => g.map((p) => combine(p, weights)))
    const refs = groups.map(middle)
    const result = []
    const sections = order.includes(12)
      ? [
          [0, 12],
          [12, 11],
        ]
      : [[0, 11]]
    let unstable = false
    for (const [start, end] of sections) {
      const a = refs[start],
        b = refs[end]
      if (
        EyeInput.moved(groups[start][0], groups[end][0]) ||
        Math.abs(a.x - b.x) > 0.038 ||
        Math.abs(a.y - b.y) > 0.023
      )
        unstable = true
      const i = order.indexOf(start),
        j = order.indexOf(end)
      for (let k = i; k <= j; k++) {
        const id = order[k]
        const fraction = (refs[id].timestamp - a.timestamp) / (b.timestamp - a.timestamp)
        const t = Number.isFinite(fraction) && fraction >= 0 && fraction <= 1 ? fraction : (k - i) / (j - i)
        // A point collected after the final centre was a targeted resample.
        // It is already on the latest baseline, even if its original slot
        // was at the beginning of the sequence.
        const anchor =
          refs[id].timestamp > refs[11].timestamp
            ? refs[11]
            : Object.fromEntries([...signals, 'scale'].map((key) => [key, a[key] + (b[key] - a[key]) * t]))
        result[id] = groups[id].map((p) => normalize(p, anchor, target || refs[11]))
      }
    }
    return { groups: result.slice(0, 12), unstable, reference: refs[11] }
  }
  function suspect(groups, profile) {
    const mid = groups.map(middle),
      center = mid[11],
      issues = []
    // Poor elevation across the entire image is a reason to use grouped
    // horizontal selection. It does not make four good X targets invalid.
    const heightSignal = median([1, 2, 3, 4].map((i) => Math.abs(mid[i].y - mid[i % 2 ? 5 : 6].y)))
    // Check the *measured* sign and order, not just sample variance. A
    // perfectly still eye on the preceding target is a bad fixation too.
    for (const [sign, side, top, bottom, nearTop, nearBottom] of [
      [-1, 5, 1, 3, 7, 9],
      [1, 6, 2, 4, 8, 10],
    ]) {
      const extent = (id) => (mid[id].x - center.x) * sign * profile.dir
      if (extent(side) < 0.009) issues.push(side)
      for (const [outer, inner, vertical] of [
        [top, nearTop, -1],
        [bottom, nearBottom, 1],
      ]) {
        if (extent(outer) < 0.005) issues.push(outer)
        if (extent(inner) < Math.max(0.003, extent(outer) * 0.13)) issues.push(inner)
        if (profile.mode === 'scan' || (profile.mode === 'sides' && heightSignal <= 0.01)) continue
        const height = (mid[outer].y - mid[side].y) * vertical
        if (height < 0.004) issues.push(outer)
        if (height > 0.006 && (mid[inner].y - (center.y + mid[side].y) * 0.5) * vertical < height * 0.18)
          issues.push(inner)
      }
    }
    return [...new Set(issues)]
  }
  function build(aligned, weights) {
    const { groups, reference, unstable } = aligned
    const native = EyeInput.calibrate(groups)
    const center = middle(groups[11])
    const process = (p) => normalize(combine(p, weights), reference, center)
    return {
      ...native,
      weights,
      groups,
      referencePoint: reference,
      tuned: {},
      issues: suspect(groups, native),
      drift: unstable || native.drift,
      project: (p) => native.project(process(p)),
      reference: (p) => native.reference(process(p)),
      away: (p) =>
        (EyeInput.moved(p, reference) && native.away(p)) ||
        Math.abs(p.scale / reference.scale - 1) > 0.24 ||
        Math.abs(p.scale / center.scale - 1) > 0.41,
    }
  }
  function fit(groups) {
    const weights = { x: eyeWeight(groups, 'x'), y: eyeWeight(groups, 'y') }
    return build(align(groups, steps.full, weights), weights)
  }
  function refine(base, dir, samples) {
    if (!Object.hasOwn(steps, dir) || dir === 'full' || dir === 'center') return null
    const order = steps[dir]
    if (order.some((i) => !samples[i] || !EyeInput.fixation(samples[i]).stable)) return null
    const update = align(samples, order, base.weights, middle(base.groups[11]))
    if (update.unstable || EyeInput.moved(samples[11][0], base.referencePoint)) return null
    // A consistent but off-centre stare can pass the internal drift check.
    // Measure movement against the weaker direction of the working map too.
    const weak = Math.min(...base.maps.map((m) => m.span))
    const spanY = median(
      [1, 2, 3, 4].map((i) => Math.abs(middle(base.groups[i]).y - middle(base.groups[11]).y)),
    )
    for (const id of [0, 11]) {
      const captured = middle(samples[id].map((p) => combine(p, base.weights)))
      if (
        Math.abs(captured.x - base.referencePoint.x) > clamp(0.38 * weak, 0.009, 0.03) ||
        Math.abs(captured.y - base.referencePoint.y) > clamp(0.38 * spanY, 0.006, 0.018)
      )
        return null
    }
    const groups = base.groups.slice()
    for (const i of order.slice(1, -1)) {
      if (dir === 'top' || dir === 'bottom') {
        // Vertical tuning must not overwrite prior left/right adjustments.
        groups[i] = update.groups[i].map((p, k) => {
          const copy = { ...base.groups[i][k % base.groups[i].length] }
          for (const key of yKeys) copy[key] = p[key]
          return copy
        })
      } else {
        const vertical = [1, 2, 7, 8].includes(i) ? 'top' : [3, 4, 9, 10].includes(i) ? 'bottom' : null
        groups[i] = update.groups[i].map((p, k) => {
          if (!vertical || !base.tuned[vertical]) return p
          const copy = { ...p }
          for (const key of yKeys) copy[key] = base.groups[i][k % base.groups[i].length][key]
          return copy
        })
      }
    }
    const proposed = build({ ...update, groups }, base.weights)
    const ranks = { scan: 0, sides: 1, grid: 2 }
    if (
      proposed.drift ||
      proposed.mode === 'scan' ||
      ranks[proposed.mode] < ranks[base.mode] ||
      (base.mode !== 'scan' && proposed.dir !== base.dir) ||
      (proposed.noisy && !base.noisy) ||
      proposed.issues.some((i) => order.includes(i))
    )
      return null
    proposed.tuned = { ...base.tuned, [dir]: true }
    return proposed
  }
  // Explicitly observed centre only. Never learn a new neutral pose from
  // a presumed answer, a reading pause or the user's answer key.
  function recenter(base, samples) {
    if (!EyeInput.fixation(samples).stable) return null
    const reference = middle(samples.map((p) => combine(p, base.weights)))
    const origin = middle(base.groups[11])
    const zoom = reference.scale / origin.scale
    if (
      !Number.isFinite(zoom) ||
      zoom < 0.72 ||
      zoom > 1.38 ||
      Math.abs(reference.faceX - origin.faceX) > 0.15 ||
      Math.abs(reference.faceY - origin.faceY) > 0.15 ||
      Math.abs(reference.yaw - origin.yaw) > 0.15 ||
      Math.abs(reference.pitch - origin.pitch) > 0.14 ||
      Math.abs(reference.tilt - origin.tilt) > 0.15
    )
      return null
    const weak = Math.min(...base.maps.map((m) => m.span))
    const height = median([1, 2, 3, 4].map((i) => Math.abs(middle(base.groups[i]).y - origin.y)))
    if (
      Math.abs(reference.x - origin.x) > clamp(0.52 * weak, 0.012, 0.046) ||
      Math.abs(reference.y - origin.y) > clamp(0.55 * height, 0.008, 0.023)
    )
      return null
    const next = build({ groups: base.groups, reference, unstable: false }, base.weights)
    next.tuned = base.tuned
    next.noisy = base.noisy
    next.mode = base.mode
    return next
  }
  function trim(base, settings) {
    const gain = (key) => 1 + clamp(Number(settings[key]) || 0, -20, 20) / 100
    return {
      ...base,
      project(p) {
        const [x, y] = base.project(p)
        return [x * gain(x < 0 ? 'left' : 'right'), y * gain(y < 0 ? 'top' : 'bottom')]
      },
    }
  }
  return { fit, steps, refine, trim, recenter }
})()
