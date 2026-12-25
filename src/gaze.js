// Normalized eye measurements and calibration live only in this browser session.
const EyeInput = (() => {
  'use strict'
  const mean = (a, b) => (a + b) / 2
  const median = (values) => {
    const v = [...values].sort((a, b) => a - b)
    return mean(v[(v.length - 1) >> 1], v[v.length >> 1])
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  function read(result, width, height) {
    const faces = result.faceLandmarks
    if (faces?.length !== 1)
      return { error: faces?.length ? '画面中有多人，请单独入镜' : '没有看到脸，请正对摄像头' }
    const f = faces[0],
      scores = result.faceBlendshapes?.[0]?.categories || []
    if (f.length < 478) return { error: '请让双眼清晰入镜' }
    const dx = (a, b) => (f[b].x - f[a].x) * width,
      dy = (a, b) => (f[b].y - f[a].y) * height
    const dist = (a, b) => Math.hypot(dx(a, b), dy(a, b))
    function eye(a, b, iris, top, bottom, end, low, side) {
      const u = dx(a, b),
        v = dy(a, b),
        len = u * u + v * v
      const vert = (i, j) => (dy(i, j) * u - dx(i, j) * v) / len
      const x = (dx(a, iris) * u + dy(a, iris) * v) / len
      const y = vert(a, iris) * 0.68 + vert(top, iris) * 0.32
      const ear = mean(dist(top, bottom), dist(end, low)) / Math.sqrt(len)
      const blink = scores.find((c) => c.categoryName === 'eyeBlink' + side)?.score || 0
      return { x, y, ear, blink, size: Math.sqrt(len) }
    }
    const l = eye(33, 133, 468, 159, 145, 158, 153, 'Right'),
      r = eye(362, 263, 473, 386, 374, 385, 380, 'Left')
    if (
      !(Math.min(l.size, r.size) > Math.max(12, width * 0.01)) ||
      Math.max(l.size, r.size) > Math.min(l.size, r.size) * 1.85
    )
      return { error: '稍靠近一点，保持正脸' }
    if (![l.x, r.x, l.y, r.y, l.ear, r.ear].every(Number.isFinite)) return { error: '请让双眼清晰入镜' }
    const span = dist(33, 263)
    const score = (k) => scores.find((c) => c.categoryName === k)?.score || 0
    const lookY = mean(
      score('eyeLookDownRight') - score('eyeLookUpRight'),
      score('eyeLookDownLeft') - score('eyeLookUpLeft'),
    )
    return {
      x: mean(l.x, r.x),
      y: mean(l.y, r.y),
      lx: l.x,
      rx: r.x,
      ly: l.y,
      ry: r.y,
      lookY,
      eyePixels: Math.min(l.size, r.size),
      le: l.ear,
      re: r.ear,
      lb: l.blink,
      rb: r.blink,
      faceX: mean(f[33].x, f[263].x),
      faceY: mean(f[33].y, f[263].y),
      scale: span / width,
      tilt: dy(33, 263) / span,
      yaw: (dx(33, 1) - dx(1, 263)) / span,
      pitch: (dy(33, 1) + dy(263, 1)) / span,
    }
  }
  const summary = (samples) =>
    Object.fromEntries(Object.keys(samples[0]).map((k) => [k, median(samples.map((s) => s[k]))]))
  function moved(p, ref) {
    return (
      Math.abs(p.tilt - ref.tilt) > 0.15 ||
      Math.abs(p.yaw - ref.yaw) > 0.16 ||
      Math.abs(p.pitch - ref.pitch) > 0.14 ||
      Math.abs(p.faceX - ref.faceX) > 0.09 ||
      Math.abs(p.faceY - ref.faceY) > 0.1 ||
      Math.abs(p.scale / ref.scale - 1) > 0.24
    )
  }
  // Median spread rejects sustained jitter. Comparing the two halves catches
  // late changes of fixation without treating one dropped landmark as movement.
  function fixation(samples) {
    if (samples.length < 8) return { stable: false, reason: '有效帧不足' }
    const midpoint = Math.floor(samples.length / 2)
    let unstable = 0
    for (const [k, mad, step] of [
      ['x', 0.015, 0.036],
      ['y', 0.008, 0.019],
    ]) {
      const v = samples.map((s) => s[k])
      if (!v.every(Number.isFinite)) return { stable: false, reason: '未看清双眼' }
      const mid = median(v)
      const spread = median(v.map((x) => Math.abs(x - mid)))
      const change = Math.abs(median(v.slice(0, midpoint)) - median(v.slice(midpoint)))
      unstable = Math.max(unstable, spread / mad, change / step)
    }
    const shifted = moved(summary(samples.slice(0, midpoint)), summary(samples.slice(midpoint)))
    return { stable: !shifted && unstable <= 1, reason: shifted ? '头部移动' : '视线波动', unstable }
  }
  // Twelve fixations: center, four outer targets, two reading-line ends,
  // four text centers and a final center. The short form also supports
  // calibration without a separate measurement of the text positions.
  function calibrate(groups) {
    const all = groups.map(summary)
    const [first, tl, tr, bl, br, ml, mr] = all
    const full = groups.length === 12,
      last = groups.length >= 8 ? all.at(-1) : null
    const center = last ? summary([first, last]) : first,
      open = summary(all)
    const noise = (k) => median(groups.flatMap((g, i) => g.map((p) => Math.abs(p[k] - all[i][k]))))
    const nx = noise('x'),
      ny = noise('y')
    const dx = mean(tr.x - tl.x, br.x - bl.x),
      dy = mean(bl.y - tl.y, br.y - tr.y)
    const dir = Math.sign(dx)
    const drift =
      last &&
      (Math.abs(first.x - last.x) > Math.max(0.024, 0.22 * Math.abs(dx)) ||
        Math.abs(first.y - last.y) > Math.max(0.015, 0.32 * Math.abs(dy)) ||
        moved(first, last))
    const midFallback = (a, b) => ({
      ...a,
      x: mean(a.x, b.x),
      y: center.y + (mean(a.y, b.y) - mean(mean(tl.y, tr.y), mean(bl.y, br.y))),
    })
    const sides = [
      [tl, bl, ml || midFallback(tl, bl), all[7], all[9]],
      [tr, br, mr || midFallback(tr, br), all[8], all[10]],
    ]
    const stable = (side) => side.slice(0, 3).map((p) => (p.x - center.x) * dir)
    const [left, right] = sides.map(stable)
    const horizontal =
      Math.min(-median(left), median(right)) > Math.max(0.012, 3.2 * nx) &&
      Math.max(...left) < -Math.max(0.005, 1.5 * nx) &&
      Math.min(...right) > Math.max(0.005, 1.5 * nx)
    const vertical =
      dy > 0.02 &&
      sides.every(([hi, lo, m]) => Math.min(m.y - hi.y, lo.y - m.y) > Math.max(0.005, ny * 2.3))
    const mode = !horizontal ? 'scan' : vertical ? 'grid' : 'sides'
    // Construct a separate map for each half. The excursion at the top can
    // differ markedly from the bottom even when the pupil position is correct.
    function half([hi, lo, m, nearHi, nearLo], side) {
      const orient = side * dir
      function channel(key, axis, threshold) {
        const points = [center, m, hi, lo, ...(full ? [nearHi, nearLo] : [])]
        if (!points.every((a) => Number.isFinite(a[key]))) return null
        if (key.startsWith('dark') && !points.every((a) => a.quality > 0.12)) return null
        const dist =
          axis === 'x' ? (m[key] - center[key]) * orient : Math.min(m[key] - hi[key], lo[key] - m[key])
        const mad = noise(key)
        if (dist < Math.max(threshold, 3 * mad)) return null
        const relative = (p) => (p[key] - center[key]) * orient
        if (axis === 'x') {
          if (Math.min(relative(hi), relative(lo)) < Math.max(0.004, mad * 1.4)) return null
          return (p, y) => {
            const outer = y < 0 ? hi : lo
            const t = clamp(Math.abs(y), 0, 1)
            const extent = relative(m) * (1 - t) + relative(outer) * t
            const value = relative(p) / Math.max(0.004, extent)
            if (!full) return value
            const inner = y < 0 ? nearHi : nearLo
            const ratio = relative(inner) / (0.2 * relative(m) + 0.8 * relative(outer))
            if (ratio < 0.16 || ratio > 0.84) return value
            const d = 0.5 + clamp(t / 0.8, 0, 1) * (ratio - 0.5)
            return value <= d ? (0.5 * value) / d : 0.5 + (0.5 * (value - d)) / (1 - d)
          }
        }
        return (p, u) => {
          const bias = clamp(u, 0, 1) * (m[key] - center[key])
          const delta = p[key] - center[key] - bias
          const outer = delta < 0 ? hi : lo,
            inner = delta < 0 ? nearHi : nearLo
          let span = Math.abs(outer[key] - m[key])
          if (full) {
            const innerSpan = ((inner[key] - mean(m[key], center[key])) * (delta < 0 ? -1 : 1)) / 0.8
            if (innerSpan > Math.max(threshold, 2.5 * mad)) {
              span += clamp(2 * (1 - u), 0, 1) * (clamp(innerSpan, 0.4 * span, 2.6 * span) - span)
            }
          }
          return delta / span
        }
      }
      const hx = channel('x', 'x', 0.009),
        vy = channel('y', 'y', 0.004)
      const darkX = channel('darkX', 'x', 0.012),
        darkY = channel('darkY', 'y', 0.005)
      const look = channel('lookY', 'y', 0.045)
      const horizontalSpan = Math.abs(m.x - center.x)
      const blend = (v, alt, w) => v + clamp(alt - v, -0.48, 0.48) * w
      const verticalAt = (p, x) => {
        let y = vy ? vy(p, x) : 0
        if (look) y = blend(y, look(p, x), 0.18)
        if (darkY && p.quality > 0.16) y = blend(y, darkY(p, x), 0.38 * p.quality)
        return y
      }
      const local = summary([hi, lo, m])
      const ref = { ...open }
      for (const k of ['le', 're']) {
        ref[k] = clamp(local[k], open[k] * 0.45, open[k] * 1.25)
      }
      function project(p) {
        let u = ((p.x - center.x) * orient) / Math.max(0.006, horizontalSpan)
        for (let pass = 0; pass < 2; pass++) {
          const y = mode === 'grid' ? verticalAt(p, u) : 0
          if (hx) u = hx(p, y)
          if (darkX && p.quality > 0.16) u = blend(u, darkX(p, y), 0.38 * p.quality)
        }
        return [u * side, mode === 'grid' ? verticalAt(p, u) : 0]
      }
      return { project, ref, span: horizontalSpan }
    }
    const maps = [half(sides[0], -1), half(sides[1], 1)]
    function project(p) {
      if (mode === 'scan') return [0, 0]
      return maps[Number((p.x - center.x) * dir > 0)].project(p)
    }
    // Assess the weaker side too: dividing by combined travel can hide
    // meaningful noise on a single side.
    const smallSpan = Math.min(maps[0].span, maps[1].span)
    const noisy = nx > smallSpan * 0.13 || ny > Math.abs(dy) * 0.14
    return {
      mode,
      open,
      drift: !!drift,
      noisy,
      project,
      full,
      center,
      dir,
      maps,
      weakRight: maps[1].span < 0.48 * maps[0].span,
      away: (p) => moved(p, open) && sides.every((s) => s.slice(0, 3).every((anchor) => moved(p, anchor))),
      reference: (p) => {
        const [x] = project(p)
        return Math.abs(x) < 0.24 ? open : maps[Number(x > 0)].ref
      },
    }
  }
  // A unilateral recalibration must leave the working side's response intact.
  function tuneRight(base, candidate) {
    if (
      candidate.drift ||
      (candidate.noisy && !base.noisy) ||
      candidate.mode === 'scan' ||
      base.dir !== candidate.dir ||
      (base.mode === 'grid' && candidate.mode !== 'grid')
    )
      return null
    const useRight = (p) =>
      (p.x - candidate.center.x) * candidate.dir > 0 && (p.x - base.center.x) * base.dir > -0.012
    return {
      ...candidate,
      project: (p) => (useRight(p) ? candidate.project(p) : base.project(p)),
      reference: (p) => (useRight(p) ? candidate.reference(p) : base.reference(p)),
      away: (p) => base.away(p) && candidate.away(p),
    }
  }
  function closed(p, open, holding = false) {
    const shut = (ear, ref, b, b0) =>
      ear < ref * (holding ? 0.72 : 0.57) ||
      (b > Math.max(holding ? 0.37 : 0.54, b0 + (holding ? 0.17 : 0.28)) && ear < ref * 0.87)
    return shut(p.le, open.le, p.lb, open.lb) && shut(p.re, open.re, p.rb, open.rb)
  }
  class Tracker {
    constructor(profile) {
      this.profile = profile
      this.clear()
    }
    clear(t = 0, keepScan = false) {
      if (!keepScan) this.scanStart = null
      this.after = t
      this.last = 0
      this.down = null
      this.armed = -1
      this.candidate = -1
      this.trace = []
      this.since = 0
      this.partialAt = null
      this.reopened = false
      this.seen = 0
      this.previousRef = null
      this.lastIn = 0
      this.canSelect = false
      this.resumeUntil = 0
    }
    view() {
      // Candidates stay internal: a brief glance must never paint a target.
      return { idx: this.armed, ready: this.armed >= 0 }
    }
    update(p, t, count, mode, minBlink, settings = {}) {
      const problem = p.error || (!p.error && this.profile.away(p) && '请回到校准时的位置，或重新校准')
      if (problem || (t - this.last > 300 && this.last)) this.clear(t + 180)
      if (problem || t < this.after) return { idx: -1, hint: problem || '' }
      this.last = t
      // A side glance can narrow one eye. Compare it with open eyes observed
      // looking the same way. Freeze that baseline during eyelid closure.
      const ref = this.down !== null ? this.blinkRef : this.profile.reference(p)
      const blinkRef = this.previousRef || ref
      if (closed(p, this.down !== null ? this.blinkRef : blinkRef, this.down !== null)) {
        if (!this.reopened) return { idx: -1 }
        if (this.down === null) {
          this.blinkRef = blinkRef
          this.down = t
          this.frames = 0
          this.locked = this.canSelect ? this.armed : -1
        }
        if (this.partialAt) {
          this.clear(t + 120, true)
          return { idx: -1 }
        }
        this.lastClosed = t
        this.frames++
        return this.view()
      }
      if (p.le < ref.le * 0.71 || p.re < ref.re * 0.71) {
        if (this.down !== null && !this.partialAt) this.partialAt = t
        if (t - (this.partialAt || this.seen) > 140) this.clear(t + 120, true)
        return this.view()
      }
      this.seen = t
      this.previousRef = ref
      if (this.down !== null) {
        const elapsed = this.lastClosed - this.down,
          chosen = this.locked
        if (this.frames >= 2 && elapsed >= 1100) {
          this.clear(t + 140)
          return { idx: -1, menu: true }
        }
        if (this.frames >= 2 && elapsed >= minBlink && elapsed < 950) {
          this.clear(t + 140, true)
          if (settings.reading) return { idx: -1, wake: true }
          if (chosen >= 0) return { idx: chosen, choose: true }
          return { idx: -1 }
        }
        // Keep the cue painted across a natural blink, but verify the new
        // fixation before it can be submitted. Never transfer a prior lock.
        this.down = null
        this.partialAt = null
        this.canSelect = false
        this.trace = []
        this.reopened = false
        this.resumeUntil = t + 120
        this.candidate = -1
        if (this.armed >= 0) this.lastIn = t
        return this.view()
      }
      if (t < this.resumeUntil) return this.view()
      this.reopened = true
      if (settings.reading || t < (settings.quietUntil || 0)) return { idx: -1 }
      if (mode === 'scan') {
        if (this.scanStart === null) this.scanStart = t
        this.armed = Math.floor((t - this.scanStart) / 2000) % count
        this.canSelect = true
        return this.view()
      }
      const [x, y] = this.profile.project(p)
      this.trace.push({ x, y, t })
      this.trace = this.trace.filter((a) => a.t >= t - 190)
      const a = median(this.trace.map((k) => k.x)),
        b = median(this.trace.map((k) => k.y))
      const grid = count > 2,
        vertical = mode === 'grid'
      const limitY = settings.minY ?? 0.54
      const content = this.profile.full
      const confidence = this.profile.weakRight
      const index = (u, v, loose = false) => {
        const edge = loose ? 0.15 : 0
        // The reading band is widest near the center of the text. A clear
        // look up or down can still select a target slightly inside its badge.
        const h = Math.abs(u),
          vAbs = Math.abs(v)
        const weak = u > 0 && confidence
        const minHorizontal = content ? (vertical ? 0.24 : 0.48) : weak ? 0.34 : grid ? 0.47 : 0.62
        const outside = clamp((h - 0.72) / 0.22, 0, 1)
        const rightEdge = u > 0 ? outside : 0
        const band = limitY + clamp(0.7 - h, 0, 0.5) * (content ? 0.1 : 0.22) - rightEdge * 0.245
        // A three-choice question has two upper cards and one wide
        // lower card. Both lower corners and its text center address C.
        if (count === 3 && v > 0 && h <= 2.25 && v <= 2.35 && v >= Math.max(limitY, 0.56) - edge) return 2
        if (h < minHorizontal - edge * 0.55 || h > 2.25) return -1
        if (grid && (vAbs < band - edge || vAbs > 2.35)) return -1
        if (!grid && vertical && (v < 0.265 - 0.135 * rightEdge - edge * 0.6 || v > 2.35)) return -1
        if (count === 3 && v > 0) return -1
        return Number(u > 0) + (grid && v > 0 ? 2 : 0)
      }
      if (this.armed >= 0) {
        // Release visuals slowly through jitter, but deauthorize immediately
        // when a fresh open-eye sample goes back to the question.
        this.canSelect = index(x, y, true) === this.armed && index(a, b, true) === this.armed
        if (this.canSelect) this.lastIn = t
        if (t - this.lastIn < 200) return this.view()
        this.armed = -1
        this.candidate = -1
      }
      const idx = index(a, b)
      if (idx !== this.candidate) {
        this.since = t
        this.candidate = idx
      }
      const dwell = settings.dwell ?? (this.profile.noisy ? 560 : 430)
      if (idx >= 0 && t - this.since >= dwell && this.trace.length >= 2 && index(x, y, true) === idx) {
        const support = this.trace.filter((s) => index(s.x, s.y, true) === idx).length
        if (support >= this.trace.length * 0.76) {
          this.armed = idx
          this.canSelect = true
          this.lastIn = t
        }
      }
      return this.view()
    }
  }
  return { read, calibrate, tuneRight, Tracker, moved, fixation }
})()
