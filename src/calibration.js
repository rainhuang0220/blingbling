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
  const xKeys = ['x', 'lx', 'rx', 'darkX', 'inkX', 'lookX']
  const yKeys = ['y', 'ly', 'ry', 'lookY', 'darkY', 'inkY']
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
        const key = profile.maps[Number(sign > 0)].verticalKey
        if (!key) continue
        const height = (mid[outer][key] - mid[side][key]) * vertical
        if ((mid[inner][key] - (center[key] + mid[side][key]) * 0.5) * vertical < height * 0.18)
          issues.push(inner)
      }
    }
    return [...new Set(issues)]
  }
  // Fit in *calibration* coordinates, before looking at any answer layout.
  // A calibration target contributes one unit of weight regardless of FPS.
  const targets = [[0,0],[-1,-1],[1,-1],[-1,1],[1,1],[-1,0],[1,0],
    [-.5,-.8],[.5,-.8],[-.5,.8],[.5,.8],[0,0]]
  const poseKeys = ['yaw','pitch','faceX','faceY','tilt','scale']
  const poseUnits = [.025,.025,.015,.015,.025,.015]
  const qualityOK = (p, k) => Number.isFinite(p[k]) &&
    (!(k.startsWith('dark') || k.startsWith('ink')) || p.quality > .16)
  const dot = (a,b) => {
    let r = 0
    for (let j=0; j<a.length; ++j) r += a[j] * b[j]
    return r
  }
  // Small positive-definite ridge system. Diagonal regularization keeps
  // correlated iris, eyelid and pixel measurements from cancelling out.
  function solve(rows, penalty) {
    const size = penalty.length
    const a = penalty.map((v,i) => {
      const row = new Float64Array(size + 1)
      row[i] = v
      return row
    })
    for (const { features, target, weight } of rows) {
      for (let i=0; i<size; ++i) {
        const w = weight * features[i]
        for (let j=0; j<size; ++j) a[i][j] += w * features[j]
        a[i][size] += w * target
      }
    }
    for (let k=0; k<size; ++k) {
      const pivot = a[k][k]
      for (let j=k; j<=size; ++j) a[k][j] /= pivot
      for (let i=0; i<size; ++i) {
        if (i === k) continue
        const factor = a[i][k]
        for (let j=k; j<=size; ++j) a[i][j] -= factor * a[k][j]
      }
    }
    return a.map(row => row[size])
  }

  // Learn how an individual sensor varies with small head motions while
  // gaze stays on a *fixed* mark. Never regress target coordinates on pose.
  function headCorrection(groups) {
    const centers = groups.map(middle)
    const origin = middle(centers)
    const pose = (p, anchor) => poseKeys.map((k,i) =>
      clamp(((p[k] - anchor[k]) || 0) / poseUnits[i], -2.5, 2.5))
    const fitted = []
    for (const key of signals) {
      const rows = []
      groups.forEach((group,i) => {
        const usable = group.filter(p => qualityOK(p,key))
        if (usable.length < 5) return
        const neutral = median(usable.map(p => p[key]))
        for (const p of usable) rows.push({ i, features:pose(p,centers[i]),
          target:p[key]-neutral, weight:1/usable.length })
      })
      if (rows.length < 50) continue
      const penalty = [.24,.24,.48,.48,.5,.5]
      let energy = 0, error = 0
      for (let fold=0; fold<3; fold++) {
        const w = solve(rows.filter(r => r.i % 3 !== fold), penalty)
        for (const r of rows) if (r.i % 3 === fold) {
          energy += r.target**2 * r.weight
          error += (r.target - dot(w,r.features))**2 * r.weight
        }
      }
      if (!(error < .90 * energy && energy > 1e-9)) continue
      const limit = median(centers.map(p => Math.abs(p[key] - origin[key]))) * .65
      if (limit > 0) fitted.push({ key, w:solve(rows,penalty), limit })
    }
    return p => {
      if (!fitted.length) return p
      const q = {...p}
      const diff = pose(p,origin)
      for (const {key,w,limit} of fitted)
        if (qualityOK(p,key)) q[key] -= clamp(dot(w,diff),-limit,limit)
      return q
    }
  }

  function personalized(groups, native) {
    const ids = groups.map((_,i) => i)
    const anchors = groups.map(group => {
      const m = middle(group)
      for (const k of signals) m[k] = median(group.filter(p => qualityOK(p,k)).map(p => p[k]))
      return m
    })
    const origin = anchors[11]
    // Give each reliable signal its own signed gain on each side. A single
    // eye with small excursion or frequent glare is not a usable feature.
    function channels(train, axis) {
      const cols = []
      for (const key of (axis ? yKeys : xKeys).slice(1)) {
        if (!Number.isFinite(origin[key])) continue
        const gains = [-1,1].map(side => median(train
          .filter(i => Math.sign(targets[i][axis]) === side)
          .map(i => (anchors[i][key] - origin[key]) / targets[i][axis])))
        if (!(gains[0] * gains[1] > 0)) continue
        const noise = median(train.map(i => median(groups[i]
          .filter(p => qualityOK(p,key)).map(p => Math.abs(p[key] - anchors[i][key])))))
        const scale = Math.min(...gains.map(Math.abs))
        if (!(scale > Math.max(2.6 * noise, key.startsWith('look') ? .022 : .0028))) continue
        const project = p => {
          if (!qualityOK(p,key)) return NaN
          const delta = p[key] - origin[key]
          return delta / gains[Number(delta * gains[1] > 0)]
        }
        const good = train.filter(i => Math.abs(project({...anchors[i], quality:1}) - targets[i][axis]) < .38)
        if (good.length < .75 * train.length) continue
        cols.push(project)
      }
      if (!cols.length) return null
      return p => {
        const values = cols.map(fn => fn(p))
        const center = median(values)
        if (!Number.isFinite(center)) return null
        // Limit leverage of a mistracked eye. Missing pixel measurements
        // contribute the current consensus, never an invented zero.
        const limit = axis ? .26 : .17
        const valid = values.filter(Number.isFinite)
        const discordant = valid.length >= 3 && valid.some(v => Math.abs(v-center) > 1.75 * limit)
          && valid.filter(v => Math.abs(v-center) <= limit).length > valid.length / 2
        return { center, discordant, values: values.map(v => {
          if (!Number.isFinite(v) || (discordant && Math.abs(v-center) > limit)) return center
          return center + clamp(v-center,-limit,limit)
        }) }
      }
    }
    function fit(train) {
      const read = [channels(train,0), channels(train,1)]
      if (!read[0] || !read[1]) return null
      function features(p) {
        const a = read[0](p), b = read[1](p)
        if (!a || !b) return null
        const cross = clamp(a.center,-1.4,1.4) * clamp(b.center,-1.6,1.6)
        return { rows:[[...a.values,b.center,cross], [...b.values,a.center,cross]], disagree:[a.discordant,b.discordant] }
      }
      const rows = [[],[]]
      for (const i of train) {
        for (const p of groups[i]) {
          const f = features(p)
          if (!f) continue
          for (let d=0; d<2; d++) {
            const target = targets[i][d], x = f.rows[d]
            const residual = Math.abs(median(x.slice(0,-2)) - target)
            const weight = Math.min(1, .25 / Math.max(.001,residual)) / groups[i].length
            rows[d].push({features:x, target, weight})
          }
        }
      }
      if (!rows[0].length) return null
      const coeff = rows.map(data => solve(data, [
        ...Array(data[0].features.length - 2).fill(.035), .14, .24
      ]))
      return p => {
        const f = features(p)
        if (!f) return null
        return { point:f.rows.map((row,d) => dot(coeff[d],row)), disagree:f.disagree }
      }
    }
    if (native.mode !== 'grid' || groups.length !== targets.length) return null
    // Leave out one entire noncentral fixation at a time, never just
    // adjacent frames. Keep the old geometric solution on either axis
    // where held-out evidence does not support changing it.
    const stats = [0,1].map(() => ({ gain:0, energy:0, count:0, loss:0 }))
    for (let i=1; i<=10; ++i) {
      const predict = fit(ids.filter(j => j!==i))
      if (!predict) continue
      for (const p of groups[i]) {
        const a = native.project(p), b = predict(p)
        if (!b) continue
        for (let d=0; d<2; d++) {
          const e = a[d] - targets[i][d], change = b.point[d] - a[d]
          if (!Number.isFinite(e+change)) continue
          const w = 1 / groups[i].length
          stats[d].gain -= e*change*w
          stats[d].energy += change*change*w
          stats[d].loss += e*e*w
          stats[d].count += w
        }
      }
    }
    const mix = stats.map(r => r.count < 8 || r.loss < 1e-5 || r.gain <= 0 ? 0 :
      clamp(r.gain / (r.energy + .001), 0, 1))
    const predict = fit(ids)
    if (!predict) return null
    return { mix, project(p) {
      const a = native.project(p), b = predict(p)
      if (!b) return a
      return a.map((v,d) => b.disagree[d] ? b.point[d] : v + mix[d] * (b.point[d] - v))
    }}
  }

  // Binocular evidence can flag a smaller saccade for verification.
  // A single frame cannot establish a new fixation.
  function movementCheck(groups) {
    const centers = groups.map(middle)
    const gain = {}
    for (const [axis,keys] of [xKeys,yKeys].entries()) {
      for (const k of keys) {
        const slopes = centers.map((p,i) => (p[k]-centers[11][k])/targets[i][axis])
        const g = median(slopes)
        const spread = median(slopes.map(v => Math.abs(v-g)))
        if (Math.abs(g) > Math.max(.0025, 1.6*spread)) gain[k] = g
      }
    }
    return (prev, now, dx, dy) => {
      if (!prev || prev.quality < .16 || now.quality < .16) return false
      const horizontal = Math.abs(dx) >= .6*Math.abs(dy)
      const delta = horizontal ? dx : dy
      if (Math.abs(delta) < (horizontal ? .32 : .45)) return false
      const agrees = key => {
        const ratio = (now[key]-prev[key]) / (gain[key]*delta)
        return ratio > .26 && ratio < 2.4
      }
      return horizontal
        ? agrees('lx') && agrees('rx') && (agrees('inkX') || agrees('darkX'))
        : agrees('ly') && agrees('ry') && (agrees('inkY') || agrees('darkY'))
    }
  }
  function build(aligned, weights, correct) {
    const { groups, reference, unstable } = aligned
    const native = EyeInput.calibrate(groups)
    const model = personalized(groups, native)
    const project = model?.project || native.project
    const scatter = groups.map(group => group.map(project))
    const sigma = [0,1].map(d => 1.4826 * median(scatter.map(samples => {
      const values = samples.map(p => p[d])
      const center = median(values)
      return median(values.map(v => Math.abs(v-center)))
    })))
    const center = middle(groups[11])
    const process = (p) => normalize(combine(correct(p), weights), reference, center)
    return {
      ...native,
      correct,
      corroborates: movementCheck(groups),
      weights,
      groups,
      referencePoint: reference,
      tuned: {},
      issues: suspect(groups, native),
      drift: unstable || native.drift,
      sigma,
      mix: model?.mix ?? [0,0],
      project: (p) => project(process(p)),
      reference: (p) => native.reference(process(p)),
      away: (p) =>
        (EyeInput.moved(p, reference) && native.away(p)) ||
        Math.abs(p.scale / reference.scale - 1) > 0.24 ||
        Math.abs(p.scale / center.scale - 1) > 0.41,
    }
  }
  // The scalar model score alone cannot tell an excellent X measurement
  // with a flat Y from two usable axes. Require independent spatial
  // separation on both columns and both rows, relative to within-site noise.
  function inspect(profile,raw) {
    if(profile?.mode!=='grid')return {reason:profile?.reason||'无法定位'}
    const projected=raw.map(g=>g.map(p=>profile.project(p)).filter(q=>q?.every(Number.isFinite)))
    const center=[0,12,11]
    const text=[7,8,9,10]
    if([...center,...text].some(i=>projected[i].length<Math.max(3,raw[i].length*.48)))
      return {reason:'定位样本不足'}
    const mid=(i,d)=>median(projected[i].map(z=>z[d]))
    const spread=(i,d)=>1.4826*median(projected[i].map(z=>Math.abs(z[d]-mid(i,d))))
    let drift=false
    for(const d of [0,1]){
      const spans=(d?[[7,9],[8,10]]:[[7,8],[9,10]]).map(([a,b])=>mid(b,d)-mid(a,d))
      const noise=median(text.map(i=>spread(i,d)))
      if(median(spans)<Math.max(d?.38:.25,3*noise) || Math.min(...spans)<=0)
        return {reason:d?'上下信号无法区分':'左右信号无法区分'}
      const [first,middle,last]=center.map(i=>mid(i,d))
      const jitter=median(center.map(i=>spread(i,d)))
      if(Math.abs(last)>(d?.34:.22) || (Math.abs(last-first)>Math.max(d?.58:.38,4*jitter)
        && Math.abs(middle-(first+last)/2)<Math.abs(last-first)*.4))drift=true
    }
    return {drift}
  }
  function screen(candidate,base,raw){
    if(candidate.mode!=='grid')return candidate
    const models=candidate.engines || {single:candidate}
    const allowed={}
    let reason=''
    for(const [name,m] of Object.entries(models)){
      const health=inspect(m,raw)
      if(health.reason){reason ||= health.reason;continue}
      allowed[name]={...m,drift:m.drift||health.drift}
    }
    const goodGeometry=base.mode==='grid' && !base.noisy && !base.drift &&
      !base.issues.length && !inspect(base,raw).reason
    let key=candidate.engine || 'single'
    // Geometric calibration is explicitly de-trended against the first,
    // middle and last visit. It can stay usable after gradual movement
    // that invalidates an unaligned neural projection.
    if(!allowed[key] || allowed[key].drift){
      if(goodGeometry){
        key='iris'
        allowed.iris={...base,engineLabel:'几何定位'}
        if(allowed.single)allowed.single.engineLabel='原有融合'
      }else key=Object.keys(allowed).find(k=>!allowed[k].drift)||key
    }
    if(!allowed[key])return {...base,mode:'unavailable',reason:reason||'无法区分目标'}
    return key==='single' ? allowed[key] :
      {...allowed[key],engine:key,engines:Object.keys(allowed).length>1?allowed:null}
  }
  function fit(raw) {
    const correct = headCorrection(raw)
    const groups = raw.map(g => g.map(correct))
    const weights = { x: eyeWeight(groups, 'x'), y: eyeWeight(groups, 'y') }
    const base=build(align(groups, steps.full, weights), weights, correct)
    // Give every model the same original camera samples. The geometric
    // alignment and the CNN's pose compensation are separate transforms.
    const points=[...targets,[0,0]]
    const fusion=EyeFusion.enhance(base,raw,points)
    const candidate=typeof EyePersonal==='undefined' ? fusion : EyePersonal.fit(base,fusion,raw,points)
    return screen(candidate,base,raw)
  }
  function preserveFusion(base,next,transform) {
    if (!base.fusion) return base.engines ? {...next,engine:base.engine,engines:base.engines} : next
    return {...next, fusion:base.fusion, baseline:base.baseline ? next : null, legacy:base.legacy,
      engine:base.engine,engines:base.engines,
      sigma:base.sigma, reference:base.reference, away:base.away, project:p=>transform(base.project(p),p)}
  }
  function refine(base, dir, samples) {
    if (!Object.hasOwn(steps, dir) || dir === 'full' || dir === 'center') return null
    const order = steps[dir]
    if (order.some((i) => !samples[i] || !EyeInput.fixation(samples[i]).stable)) return null
    samples = samples.map(g => g.map(base.correct))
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
    const proposed = build({ ...update, groups }, base.weights, base.correct)
    if (
      proposed.drift ||
      proposed.mode !== 'grid' ||
      (base.mode === 'grid' && (proposed.dir !== base.dir || (proposed.noisy && !base.noisy))) ||
      proposed.issues.some((i) => order.includes(i))
    )
      return null
    proposed.tuned = { ...base.tuned, [dir]: true }
    const d=dir==='right'||dir==='left'?0:1
    const sign=dir==='right'||dir==='bottom'?1:-1
    const tuned=preserveFusion(base,proposed,point=>point)
    // Keep the opposite axis in its original coordinates. For the tuned
    // direction insert the newly measured geometry in corrected space.
    const gains=base.axisGain||[1,1],offset=base.offset||[0,0]
    return {...tuned,posture:base.posture,axisGain:gains,offset,project:p=>{
      const z=base.project(p),value=proposed.project(p)[d]
      if(!((z[d]*gains[d]+offset[d])*sign>0 && value*sign>0))return z
      return z.map((v,k)=>k===d?(value-offset[k])/gains[k]:v)
    }}
  }
  // Explicitly observed centre only. Never learn a new neutral pose from
  // a presumed answer, a reading pause or the user's answer key.
  function recenter(base, samples) {
    if (!EyeInput.fixation(samples).stable) return null
    const reference = middle(samples.map((p) => combine(base.correct(p), base.weights)))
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
    if ((!base.fusion || base.legacy) && (
      Math.abs(reference.x - origin.x) > clamp(0.52 * weak, 0.012, 0.046) ||
      Math.abs(reference.y - origin.y) > clamp(0.55 * height, 0.008, 0.023)
    ))
      return null
    const next = build({ groups: base.groups, reference, unstable: false }, base.weights, base.correct)
    next.tuned = base.tuned
    next.noisy = base.noisy
    next.mode = base.mode
    next.axisGain=base.axisGain
    next.legacyGain=base.legacyGain
    if (base.legacy && base.baseline) return {...base,baseline:next,legacyOffset:undefined}
    if (!base.fusion && !base.posture && !base.seats) return preserveFusion(base,next)
    return centreAt(base,preserveFusion(base,next,point=>point),samples,origin,reference,next.away)
  }
  function centreAt(base,centered,samples,origin,reference,away) {
    // A centre observed after moving is only a label for that pose. Store
    // its absolute residual against one frozen decoder. Returning to a
    // previous pose must not apply a later translation to the entire map.
    const original=base.seats?.project || base.project
    const pose=vectorMedian(samples.map(headVector))
    if(!pose.every(Number.isFinite))return null
    const observed=samples.map(p=>motionProject({project:original,posture:base.posture},p))
      .filter(z=>z?.every(Number.isFinite))
    if(observed.length<Math.max(5,.7*samples.length))return null
    const shift=[0,1].map(d=>median(observed.map(z=>z[d])))
    if (!shift.every(Number.isFinite) || Math.abs(shift[0])>.8 || Math.abs(shift[1])>1.15) return null
    if(axes.some(d=>median(observed.map(z=>Math.abs(z[d]-shift[d])))>(d?.22:.13)))return null
    const prior=base.seats?.marks || [{
      h:base.posture?.anchor || headVector(origin),ref:origin,bias:[0,0]
    }]
    const offset=axes.map(d=>(base.offset?.[d]||0)/(base.axisGain?.[d]||1))
    const marks=prior.filter(a=>norm(delta(a.h,pose))>.65).map(a=>({...a,bias:delta(a.bias,offset)}))
    if(marks.length>=6)marks.splice(1,1)
    // With a distinct new pose, shrink a single noisy displacement
    // towards the multi-site calibration. Respect a previous explicit
    // screen offset and an intentional reset at the same position.
    const neutral=base.neutralResponse
    const bias=marks.length && neutral?.every(Number.isFinite) && !base.offset && !base.posture?
      shift.map((v,d)=>.60*(v-neutral[d])):shift
    // Keep the exact correction at the new anchor. The attenuation
    // above is for transferring it to a *different* pose. Keep both
    // values relative so multiple recentres cannot accumulate offsets.
    marks.push({h:pose,ref:reference,bias,local:delta(shift,bias)})
    centered.posture=base.posture
    centered.neutralResponse=neutral
    centered.seats={marks,project:original,reference:base.seats?.reference||base.reference}
    centered.project=p=>{
      const z=original(p)
      if(!z?.every(Number.isFinite))return [NaN,NaN]
      const h=headVector(p)
      const squared=marks.map(a=>norm(delta(a.h,h))**2)
      const weights=squared.map(r=>1/(.025+r)**1.7)
      const near=squared.map(r=>Math.exp(-r/.34))
      const total=weights.reduce((a,b)=>a+b)
      return z.map((x,d)=>x-marks.reduce((s,a,i)=>
        s+(a.bias[d]+(a.local?.[d]||0)*near[i])*weights[i],0)/total)
    }
    // Use the accepted pose for both open and closed eyes. Keep hard
    // bounds relative to the original face to prevent chained drift.
    centered.away=p=>Math.abs(p.scale/origin.scale-1)>.41 ||
      (away(p) && marks.every(m=>EyeInput.moved(p,m.ref)))
    if(base.fusion)centered.reference=(p,corrected)=>centered.seats.reference(p,corrected||centered.project(p))
    return centered
  }
  // Re-estimate screen gain from five explicitly observed marks. Compare
  // identity, translation, and independent axis scales on held-out sites.
  // Use the forward slope (measurement vs known target) to avoid reducing
  // range again when noisy gaze observations are the dependent variable.
  function repair(rows,units,base) {
    if(rows.length!==5 || rows.some(r=>!r.observed || !r.goal ||
      ![...r.observed,...r.goal,r.spread].every(Number.isFinite)))return null
    if(median(rows.map(r=>r.spread))>50 || rows.some(r=>r.spread>95))return null
    function solve(data,d,scale) {
      const slopes=[]
      for(let i=1;i<data.length;i++) for(let j=0;j<i;j++) {
        const distance=data[i].goal[d]-data[j].goal[d]
        if(Math.abs(distance)>.5)
          slopes.push((data[i].observed[d]-data[j].observed[d])/distance)
      }
      const response=median(slopes)
      if(!(response>.29 && response<2.1))return null
      const gain=scale ? 1/response : 1
      const offset=median(data.map(r=>r.goal[d]-r.observed[d]*gain))
      return {gain,offset}
    }
    const sum=a=>a.reduce((s,x)=>s+x,0)
    const transforms=units.map((unit,d)=>{
      const losses=rows.map(r=>unit*Math.abs(r.goal[d]-r.observed[d]))
      let best={gain:1,offset:0,losses}
      for(const scale of [false,true]) {
        const trial=solve(rows,d,scale)
        if(!trial || scale && Math.abs(trial.gain-1)<.075)continue
        const errors=rows.map(row=>{
          const model=solve(rows.filter(v=>v!==row),d,scale)
          return model ? unit*Math.abs(row.observed[d]*model.gain+model.offset-row.goal[d]) : Infinity
        })
        if(errors.every(Number.isFinite) && sum(errors)+25<sum(best.losses)*.83 &&
           errors.filter((v,i)=>v<losses[i]-3).length>=3 &&
           median(errors)<Math.min(55,unit*.18))best={...trial,losses:errors}
      }
      return best
    })
    // Never advertise a one-axis repair when the other axis has
    // collapsed. Reject amplification that would hide the two rows in
    // a single cloud of samples, even if their averages looked ideal.
    for(const d of [0,1]){
      const solution=solve(rows,d,true)
      if(!solution)return null
      const pairs=d ? [[1,4],[3,2]] : [[1,3],[4,2]]
      for(const [a,b] of pairs){
        const delta=rows[b].goal[d]-rows[a].goal[d]
        if(Math.abs(delta)>.5 && (rows[b].observed[d]-rows[a].observed[d])/delta<.25)return null
      }
      const spread=median(rows.map(r=>d ? r.spreadY??r.spread :
        Math.sqrt(Math.max(0,r.spread**2-(r.spreadY||0)**2))))
      if(spread*transforms[d].gain>units[d]*(d?.30:.21))return null
    }
    const gains=rows.map((row,i)=>row.error-Math.hypot(...transforms.map(m=>m.losses[i])))
    if(gains.filter(v=>v>3).length<3 || sum(gains)<45 || Math.min(...gains)<-38)return null
    const scale=transforms.map((m,i)=>m.gain*(base.axisGain?.[i]??1))
    const offset=transforms.map((m,i)=>m.gain*(base.offset?.[i]??0)+m.offset)
    if(scale.some(v=>v<.45||v>3.4) || Math.abs(offset[0]/scale[0])>.85 ||
       Math.abs(offset[1]/scale[1])>1.25)return null
    return {offset,scale,rescaled:transforms.some(m=>m.gain!==1),
      held:rows.map((r,i)=>Math.hypot(...transforms.map(m=>m.losses[i])))}
  }
  // Two matched columns plus a centre check. Differences within one column
  // cancel left/right bias. X is never fitted or overwritten in this pass.
  function verticalRepair(rows,unit,base) {
    if(rows.length!==5 || rows.some(r=>!r.observed ||
      ![r.observed[1],r.goal[1],r.spreadY].every(Number.isFinite)))return null
    const sides=[-1,1].map(sign=>{
      const column=rows.filter(r=>r.goal[0]*sign>.35).sort((a,b)=>a.goal[1]-b.goal[1])
      if(column.length!==2)return null
      const [a,b]=column
      const rise=b.observed[1]-a.observed[1]
      const slope=rise/(b.goal[1]-a.goal[1])
      if(!(slope>.29 && slope<2.1) || rise*unit<5*Math.max(a.spreadY,b.spreadY))return null
      return {slope,mid:a.observed[1]-a.goal[1]*slope}
    })
    if(sides.some(s=>!s))return null
    const [a,b]=sides, response=(a.slope+b.slope)/2
    const center=rows[0].observed[1]
    const bias=median([center,a.mid,b.mid])
    if(Math.abs(a.slope-b.slope)>.36*response || Math.abs(center-bias)>.26*response ||
       Math.abs(a.mid-b.mid)>.42*response || median(rows.map(r=>r.spreadY))>unit*response*.15)return null
    const multiplier=Math.abs(response-1)>.07 ? 1/response : 1
    const shift=Math.abs(bias*unit)>4 ? -bias*multiplier : 0
    const improvement=rows.map(r=>{
      const y=r.observed[1],goal=r.goal[1]
      return (Math.abs(y-goal)-Math.abs(y*multiplier+shift-goal))*unit
    })
    if(improvement.filter(g=>g>3).length<3 || median(improvement)<6 ||
       Math.min(...improvement)<-unit*.15)return null
    const scale=[base.axisGain?.[0]??1,(base.axisGain?.[1]??1)*multiplier]
    const offset=[base.offset?.[0]??0,(base.offset?.[1]??0)*multiplier+shift]
    if(scale[1]<.4 || scale[1]>3.5 || Math.abs(offset[1]/scale[1])>1.1)return null
    return {offset,scale,rescaled:multiplier!==1,multiplier,response}
  }
  // Learn residual parallax *after* the chosen screen decoder. The only
  // training target stays fixed. Four additional targets are for testing
  // transfer only and never enter the regression.
  // No quiz samples, answers or inferred fixations participate.
  const headVector=p=>[p.faceX/.035,p.faceY/.04,Math.log(p.scale)/.085,
    p.yaw/.11,p.pitch/.075,p.tilt/.09]
  const vectorMedian=a=>a[0].map((_,j)=>median(a.map(v=>v[j])))
  const delta=(x,y)=>x.map((v,j)=>v-y[j])
  const norm=v=>Math.hypot(...v)
  const axes=[0,1]
  function headSample(base,p,goal=[0,0],settings={}) {
    if(!p || p.error || base.away(p) || !headVector(p).every(Number.isFinite))return null
    const ref=base.reference(p)
    if(!(Math.min(p.le,p.re)>.075 && Math.min(p.le/ref.le,p.re/ref.re)>.70 &&
        Math.max(p.lb,p.rb)<.46))return null
    const gaze=base.project(p)
    if(!gaze?.every(Number.isFinite))return null
    // Convert the known mark back to the coordinates before manual trim.
    const z=gaze.map((v,d)=>{
      const name=d?(goal[d]<0?'top':'bottom'):(goal[d]<0?'left':'right')
      const manual=(1+(settings[name]||0)/100)*(d?1+(settings.vertical||0)/100:1)
      return v-(goal[d]/manual-(base.offset?.[d]||0))/(base.axisGain?.[d]||1)
    })
    if(!z?.every(Number.isFinite) || Math.abs(z[0])>.94 || Math.abs(z[1])>1.35)return null
    return {h:headVector(p),z}
  }
  // Median estimates in short, non-overlapping time bins. No video,
  // appearance descriptors or high-rate trajectories survive the fit.
  function headBins(samples) {
    // At 5–7 Hz a fixed time bin can contain just one observation.
    // Use adjacent independent pairs at that cadence. Do not bridge a
    // dropout or count isolated frames as stationary support.
    const paired=samples.length>=6 && samples.length<=11 &&
      median(samples.slice(1).map((s,j)=>s.t-samples[j].t))>=90
    const bins=new Map()
    for(const [index,{h,z,t}] of samples.entries()){
      const i=paired?Math.floor(index/2):Math.floor(t/310)
      if(!bins.has(i))bins.set(i,[])
      bins.get(i).push({h,z,t})
    }
    return [...bins.values()].filter(v=>v.length>=2 && v.at(-1).t-v[0].t<=310).map(v=>({
      h:vectorMedian(v.map(s=>s.h)),z:vectorMedian(v.map(s=>s.z))}))
  }
  // Use identical evidence for acquisition and fitting. A burst of
  // detections in one short interval is not multiple independent groups.
  function headCoverage(samples){return headBins(samples).length}
  function headFit(base,captures,units){
    const blocks=captures.map(headBins)
    const start=blocks[0],finish=blocks.at(-1)
    const reject=reason=>({reason,used:[false,false]})
    if(blocks.length!==11 || start.length<3 || finish.length<3)
      return reject('正中样本不足')
    const center=g=>({h:vectorMedian(g.map(s=>s.h)),z:vectorMedian(g.map(s=>s.z))})
    const first=center(start),last=center(finish)
    const anchor=first.h
    const finalDistance=norm(delta(first.h,last.h))
    const rescue=norm(delta(first.z,last.z).map((v,j)=>v*units[j]))>65 || finalDistance>1.15
    const limited=reason=>rescue?{...reject(reason),needsCenter:true}:reject(reason)
    if(finalDistance>2.2)return limited('回中时姿势超出已测范围，请重新回中')
    const train=blocks.slice(1,6).flat(),check=blocks.slice(6,10).flat()
    if(train.length<12 || check.length<8 || blocks.slice(1,6).filter(g=>g.length>=2).length<4 ||
        blocks.slice(6,10).some(g=>g.length<2))return limited('有效画面不足')
    const sites=blocks.map(g=>g.length>=2?center(g):null)
    const moves=sites.map(p=>p&&delta(p.h,anchor))
    const length=median(moves.slice(1,6).filter(Boolean).map(norm))
    const opposite=(i,j)=>{
      const x=moves[i],y=moves[j]
      return x&&y&&dot(x,y)<-.45*norm(x)*norm(y)
    }
    // Smaller motions must repeat above the individual's pose noise.
    // Rescale only after observing an actual reversal in BOTH passes.
    const small=length<.55
    if(small){
      const noise=median(blocks.flatMap((g,i)=>sites[i]?g.map(r=>norm(delta(r.h,sites[i].h))):[]))
      const clear=i=>moves[i]&&norm(moves[i])>Math.max(.24,4*noise)
      if(![1,2,6,7].every(clear) || !opposite(1,2) || !opposite(6,7) ||
          dot(moves[1],moves[7])<.65*norm(moves[1])*norm(moves[7]) ||
          dot(moves[2],moves[6])<.65*norm(moves[2])*norm(moves[6]))
        return limited('未测到可重复的头动')
    }
    const scale=small?Math.max(.34,length):1
    const features=h=>delta(h,anchor).map(v=>clamp(v/scale,-2.8,2.8))
    const extent=rows=>Math.max(...rows.map(r=>norm(features(r.h))))
    if(extent(train)<.55 || extent(check)<.42)return limited('未测到明显头动')
    const directions=sites.slice(1,6).filter(Boolean).map(g=>features(g.h))
    if(!directions.some((x,i)=>directions.some((y,j)=>i!==j && norm(x)>.42 && norm(y)>.42 &&
        dot(x,y)<.5*norm(x)*norm(y))))return limited('动作方向过于相似')
    // Distance to the observed motion subspace. When nod and vertical
    // translation always coincide, neither movement alone is supported.
    // Attenuate unobserved combinations continuously, without switching
    // coordinate systems while an option is highlighted.
    const covariance=directions.map(features=>({features,weight:1,target:0}))
    const residualTransform=anchor.map((_,i)=>solve([...covariance,
      {features:anchor.map((_,j)=>Number(i===j)),weight:.045,target:1}
    ],anchor.map((_,j)=>i===j?.01:.055)))
    const support=x=>{
      const r=Math.sqrt(Math.max(0,dot(x,residualTransform.map(w=>dot(w,x)))))
      return 1/(1+(r/.52)**4)
    }
    const models=axes.map(d=>{
      // Two opposed training pairs provide a backup when the very first
      // centre was misread. Do not use any test target to tune this origin.
      const unit=units[d],firstZ=first.z[d],lastZ=last.z[d]
      const pair=(i,j)=>(sites[i].z[d]+sites[j].z[d])/2
      const backed=opposite(1,2)&&opposite(4,5)&&Math.abs(pair(1,2)-pair(4,5))*unit<36
      const inferred=backed?(pair(1,2)+pair(4,5))/2:firstZ
      // Distinguish a gradual camera offset from a single bad end frame.
      // Interpolate only when opposite movements in both early pairs agree
      // with a linear trend. Never extend the trend beyond the final sample.
      const change=lastZ-firstZ
      const trend=finalDistance<.45 && Math.abs(change*unit)>65 &&
        opposite(1,2) && opposite(4,5) &&
        Math.abs((pair(1,2)-firstZ)/change-.15)<.22 &&
        Math.abs((pair(4,5)-firstZ)/change-.45)<.18
      const recovered=!trend&&backed&&Math.abs(firstZ-inferred)*unit>48
      const trainZ=recovered?inferred:firstZ
      const baseline=i=>trend?firstZ+change*i/10:trainZ
      const rows=blocks.slice(1,6).flatMap((group,j)=>group.map(r=>({
        features:features(r.h),target:r.z[d]-baseline(j+1),weight:1})))
      const penalty=[1,1,1.25,1.6,1.7,1.6]
      let w
      for(let pass=0;pass<4;pass++){
        w=solve(rows,penalty)
        const abs=rows.map(r=>Math.abs(r.target-dot(r.features,w)))
        const cut=Math.max(d?.09:.045,1.9*median(abs))
        rows.forEach((r,i)=>r.weight=Math.min(1,cut/Math.max(1e-6,abs[i])))
      }
      const terms=rows.map(r=>Math.abs(dot(w,r.features))).sort((a,b)=>a-b)
      const cap=Math.min(d?.74:.48,terms[Math.floor(terms.length*.9)]*1.25)
      const predict=h=>{
        const x=features(h)
        return support(x)*clamp(dot(w,x),-cap,cap)
      }
      // Freeze the model before evaluating the four noncentral marks.
      // The two central observations can explain a trend or translation,
      // while only the five training motions determine pose coefficients.
      const expected=predict(last.h)
      const finalZ=lastZ-expected
      const drift=Math.abs((finalZ-trainZ)*unit)
      const allowance=Math.min(58,38+.16*Math.abs(expected*unit))
      const bias=drift>allowance || Math.abs(trainZ*unit)>28?finalZ:0
      const shifted=drift>45 || recovered || bias!==0
      const raw=sites.slice(6,10).map(r=>[r.z[d]*unit,predict(r.h)*unit])
      const held=raw.map(([z,p],i)=>{
        const v=z-unit*(trend?baseline(6+i):bias)
        return [v,v-p]
      })
      const absAfter=held.map(([,e])=>Math.abs(e))
      // A new centre requires independent evidence of an actual signed
      // response in at least one of the two opposed training movements.
      const reversal=[[1,2],[4,5]].some(([i,j])=>{
        if(!opposite(i,j))return false
        const a=(sites[i].z[d]-baseline(i))*unit,b=(sites[j].z[d]-baseline(j))*unit
        return a*b<0 && Math.abs(a-b)>Math.min(48,.19*unit)
      })
      const beforeShift=raw.map(([z,p])=>Math.abs(z-p))
      const finalOK=finalDistance<=1.15 || support(features(last.h))>.45
      const inRange=Math.abs(bias)<(d?.79:.42) && Math.abs(bias*unit)<150
      const verified=(!shifted || (reversal && median(absAfter)<32 && absAfter.filter(e=>e<50).length>=3)) &&
        (!bias || (inRange && median(absAfter)+6<median(beforeShift) &&
          beforeShift.filter((e,i)=>e>absAfter[i]+3).length>=3))
      const tests=held.map(pair=>pair.map(Math.abs))
      // Constant drift is a calibration offset, not evidence of motion.
      // Also require the signed errors to repeat across poses.
      const variance=j=>{
        const mean=held.reduce((s,v)=>s+v[j],0)/held.length
        return held.reduce((s,v)=>s+(v[j]-mean)**2,0)/held.length
      }
      let residual=0,signal=0
      for(const [i,k] of [2,1,3,5].entries()){
        if(!blocks[k].length)continue
        const train=(center(blocks[k]).z[d]-baseline(k))*unit,test=held[i][0]
        residual+=(test-train)**2
        signal+=(train**2+test**2)/2
      }
      const rms=j=>Math.sqrt(tests.reduce((s,x)=>s+x[j]**2,0)/tests.length)
      const a=rms(0),b=rms(1)
      // Recovered centres must not convert random eye movements into a
      // slope. Require an observed reversal and repeat on fresh stimuli.
      const agrees=(k,j)=>{
        if(!sites[k])return false
        const a=(sites[k].z[d]-baseline(k))*unit,b=held[j][0]
        return a*b>0 && Math.min(Math.abs(a),Math.abs(b))>Math.min(24,.1*unit) &&
          Math.abs(a-b)<.70*Math.max(Math.abs(a),Math.abs(b))
      }
      const stable=!rescue || (reversal && ((agrees(2,0)&&agrees(1,1)) || agrees(5,3)) &&
        median(absAfter)<Math.min(35,.13*unit) && variance(1)<.60*variance(0))
      const accept=verified && finalOK && stable && b<a*.85 && a-b>Math.max(4,units[d]*.018) &&
        variance(0)>(shifted?Math.min(20,.085*unit):Math.min(18,.055*unit))**2 && variance(1)<.70*variance(0) &&
        residual<.6*signal &&
        tests.filter(([a,b])=>a>b+3).length>=2 &&
        median(tests.map(x=>x[1]))<=median(tests.map(x=>x[0]))+1 &&
        Math.max(...tests.map(([a,b])=>b-a))<Math.max(50,a*.9)
      const rmsRaw=Math.sqrt(raw.reduce((s,[z])=>s+z*z,0)/raw.length)
      const rmsLive=Math.sqrt(raw.reduce((s,[z,p])=>s+(z-p-bias*unit)**2,0)/raw.length)
      const usable=accept&&rmsLive<rmsRaw*.9
      return {predict:h=>predict(h)+bias,accept:usable,
        recenter:!verified||!finalOK||(!usable&&(shifted||rescue)),a:Math.round(rmsRaw),b:Math.round(rmsLive)}
    })
    const used=models.map(m=>m.accept)
    const stats={used,before:models.map(m=>m.a),after:models.map(m=>m.b)}
    if(models.some(m=>m.recenter))stats.needsCenter=true
    if(!used.some(Boolean))return {...stats,reason:stats.needsCenter?'回中偏差无法由复测解释，请重新回中':'复测未显示稳定改善'}
    const correction=h=>models.map(m=>m.accept?m.predict(h):0)
    return {...stats,posture:{correction,anchor,stats,distance:p=>norm(delta(headVector(p),anchor))}}
  }
  function motionProject(base,p) {
    const z=base.project(p)
    if(!base.posture || !z?.every(Number.isFinite))return z
    const h=headVector(p)
    if(!h.every(Number.isFinite))return [NaN,NaN]
    const correction=base.posture.correction(h)
    return delta(z,correction)
  }
  function trim(base, settings) {
    const gain = (key) => 1 + clamp(Number(settings[key]) || 0, -20, 20) / 100
    const manual=1+clamp(Number(settings.vertical)||0,-40,160)/100
    const axisGain=[base.axisGain?.[0]??1,(base.axisGain?.[1]??1)*manual]
    const offset=base.offset && [base.offset[0],base.offset[1]*manual]
    const adjust=([x,y])=>{
      const a=x*axisGain[0]+(offset?.[0]||0), b=y*axisGain[1]+(offset?.[1]||0)
      return [a*gain(a<0?'left':'right'),b*gain(b<0?'top':'bottom')]
    }
    const sigma=base.sigma?.map((s,i)=>s*axisGain[i]*
      (i ? Math.max(gain('top'),gain('bottom')) : Math.max(gain('left'),gain('right'))))
    const project=p=>adjust(motionProject(base,p))
    const reference=base.posture&&base.fusion?p=>base.reference(p,project(p)):base.reference
    return {...base,sigma,axisGain,offset,reference,project}
  }
  return { fit, steps, refine, trim, recenter, repair, verticalRepair, headFit, headSample, headVector, headCoverage }
})()
