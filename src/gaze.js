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
      // Check the center against opposite points on the fitted iris ring.
      // All coordinates stay in the local, roll-normalized eye axes.
      const across = i => (dx(a, i) * u + dy(a, i) * v) / len
      let x = across(iris), cy = vert(a, iris)
      for (let j = 1; j <= 2; j++) {
        const h = mean(across(iris + j), across(iris + j + 2))
        const k = mean(vert(a, iris + j), vert(a, iris + j + 2))
        if (Math.hypot(h - x, k - cy) < 0.045) {
          x += (h - x) / (j + 2)
          cy += (k - cy) / (j + 2)
        }
      }
      const y = cy - 0.32 * vert(a, top)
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
    const lookX = mean(
      score('eyeLookInRight') - score('eyeLookOutRight'),
      score('eyeLookOutLeft') - score('eyeLookInLeft'),
    )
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
      lookX, lookY,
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
    Object.fromEntries(Object.keys(samples[0]).filter(k=>typeof samples[0][k]==='number')
      .map((k) => [k, median(samples.map((s) => s[k]))]))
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
      const look = channel('lookY', 'y', 0.035)
      // A short vertical excursion can be real. Each candidate channel
      // must separate up, center and down on this side by at least 3 MAD.
      // When iris height is weak, use a calibrated independent Y signal.
      const verticalKey = vy ? 'y' : look ? 'lookY' : darkY ? 'darkY' : null
      const horizontalSpan = Math.abs(m.x - center.x)
      const blend = (v, alt, w) => v + clamp(alt - v, -0.48, 0.48) * w
      const verticalAt = (p, x) => {
        const haveLook = look && Number.isFinite(p.lookY)
        const haveDark = darkY && p.quality > 0.16 && Number.isFinite(p.darkY)
        let y = vy ? vy(p, x) : haveLook ? look(p, x) : haveDark ? darkY(p, x) : NaN
        if (vy && haveLook) y = blend(y, look(p, x), 0.18)
        if (haveDark && (vy || haveLook)) y = blend(y, darkY(p, x), 0.38 * p.quality)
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
          const y = verticalAt(p, u)
          if (!Number.isFinite(y)) return [NaN, NaN]
          if (hx) u = hx(p, y)
          if (darkX && p.quality > 0.16) u = blend(u, darkX(p, y), 0.38 * p.quality)
        }
        return [u * side, verticalAt(p, u)]
      }
      return { project, ref, span: horizontalSpan, verticalKey }
    }
    const maps = [half(sides[0], -1), half(sides[1], 1)]
    const vertical = maps.every((m) => m.verticalKey)
    const mode = horizontal && vertical ? 'grid' : 'unavailable'
    function project(p) {
      if (mode !== 'grid') return [NaN, NaN]
      return maps[Number((p.x - center.x) * dir > 0)].project(p)
    }
    // Assess the weaker side too: dividing by combined travel can hide
    // meaningful noise on a single side.
    const smallSpan = Math.min(maps[0].span, maps[1].span)
    const noisy = nx > smallSpan * 0.13 || ny > Math.abs(dy) * 0.14 || maps.some(m => m.verticalKey !== 'y')
    return {
      mode,
      reason: !horizontal ? '左右定位不足' : !vertical ? '上下定位不足' : '',
      open,
      drift: !!drift,
      noisy,
      project,
      full,
      center,
      dir,
      maps,
      away: (p) => moved(p, open) && sides.every((s) => s.slice(0, 3).every((anchor) => moved(p, anchor))),
      reference: (p) => {
        const [x] = project(p)
        return !Number.isFinite(x) || Math.abs(x) < 0.24 ? open : maps[Number(x > 0)].ref
      },
    }
  }
  // A unilateral recalibration must leave the working side's response intact.
  function tuneRight(base, candidate) {
    if (
      candidate.drift ||
      (candidate.noisy && !base.noisy) ||
      candidate.mode !== 'grid' ||
      base.dir !== candidate.dir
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
  function winkShape(p,base,fit){
    if(!base || !(base.le>.055 && base.re>.055))return null
    const a=p.le/base.le, b=p.re/base.re
    if(!Number.isFinite(a+b))return null
    const l=(p.lb||0)-(base.lb||0),r=(p.rb||0)-(base.rb||0)
    const side=(b-a)+.34*(l-r)>=0?0:1
    const [shut,open,score,other]=side?[b,a,r,l]:[a,b,l,r]
    const diff=open-shut,lead=score-other
    const otherOpen=open>=.70 && other<.46 && (open>.82 || other<.30) ||
      open>=.64 && other<.15 && lead>.12 && diff>.245
    const both=!otherOpen && (open<.74 || other>.37)
    const rest=shut>.745 && open>.74 && Math.max(l,r)<.32 && diff<.28
    const onset=otherOpen && diff>.115 && (shut<.79 || score>.28 && lead>.18)
    const f=fit?.[side]
    const hit=onset && diff>=(f?.contrast??.255) &&
      (shut<.60 && lead>.085 && score>.095 ||
        shut<(f?.ratio??.66) && score>(f?.score??.33) && lead>.185)
    const strong=hit && diff>.33 && open>.775 && other<.26 &&
      (shut<.52 && score>.17 && lead>.14 || shut<.42 && open>.84 && lead>.105)
    return {side,shut,open,score,other,diff,lead,otherOpen,both,rest,onset,hit,strong}
  }
  function closed(p, open, holding = false, local = open) {
    // A downwards saccade changes the lid aperture in the same frame.
    // Test against both calibrated directions before freezing a blink.
    // Model scores alone can be high while the lids are still wide open.
    const shut = (lid, score) => {
      const reference = Math.min(open[lid],local[lid])
      const ratio = p[lid] / reference
      if (ratio < (holding ? .63 : .47)) return true
      const baseline = Math.max(open[score]||0,local[score]||0)
      const fit=open.gesture
      // Learn a modest additional bilateral aperture region only from
      // two instructed blinks. Still require an independent score rise.
      if(fit && ratio<fit.ratio && p[score]>Math.max(fit.score,baseline+.16))return true
      return p[score] > Math.max(holding ? .36 : .55,baseline+(holding ? .13 : .24)) &&
        ratio < (holding ? .76 : .69)
    }
    return shut('le','lb') && shut('re','rb')
  }
  // A fixation is a short segment of noisy observations. Estimate its centre
  // without using the UI or any answer locations. A second, coherent sample
  // opens a new segment. Never paint a path between two fixations.
  class Segment {
    constructor(sigma=[]) {
      this.unit=[clamp(sigma[0]||.115,.11,.17),clamp(sigma[1]||.21,.20,.29)]
      this.reset()
    }
    reset(){
      this.samples=[]
      this.position=null
      this.noiseUntil=0
      this.reject()
      this.last=-Infinity
    }
    reject(){
      this.pending=null
      this.moving=false
    }
    distance(a,b){
      return Math.hypot((a[0]-b[0])/this.unit[0],(a[1]-b[1])/this.unit[1])
    }
    // Two fresh samples can identify a short saccade below the usual
    // jump threshold. Both must separate from the previous fixation.
    // Verify the direction on the camera signals before ending a segment.
    smallStep(q,centre){
      if(!this.position || q.length<6)return false
      const window=q.slice(-6)
      if(window.some((r,i)=>!r.eye || (i && r.t-window[i-1].t>170)))return false
      const old=window.slice(0,4),now=window.slice(4)
      const a=centre(old),b=centre(now),step=this.distance(this.position,b)
      if(step<=1.1 || step<=2.5*median(old.map(r=>this.distance(r.z,a))))return false
      const gap=this.distance(a,b)
      if(gap<=step*.4 || this.distance(now[0].z,now[1].z)>gap)return false
      const [u,v]=a.map((x,j)=>(b[j]-x)/this.unit[j]/gap)
      const along=r=>u*(r.z[0]-a[0])/this.unit[0]+v*(r.z[1]-a[1])/this.unit[1]
      if(Math.min(...now.map(along))-Math.max(...old.map(along))<=.18*gap)return false
      const delta=k=>median(now.map(r=>r.eye[k]))-median(old.map(r=>r.eye[k]))
      if(Math.max(Math.abs(delta('yaw')),Math.abs(delta('pitch')))> .04)return false
      // Camera left is display right. CNN estimates use display axes.
      const motion=(x,y)=>-u*delta(x)+v*delta(y)
      return motion('lookX','lookY')>.04 && u*delta('nx')+v*delta('ny')>.01 &&
        motion('lx','ly')>.007 && motion('rx','ry')>.007 &&
        (motion('darkX','darkY')>.013 || motion('inkX','inkY')>.013)
    }
    update(z,t,p) {
      if(t<=this.last || t-this.last>300)this.reset()
      this.last=t
      this.changed=false
      // Keep only motion cues, never the full embedding. The pixel
      // detector uses zero placeholders when a pupil was not found.
      let eye=null
      if(p?.quality>.16 && p.neural){
        const {lookX,lookY,lx,ly,rx,ry,inkX,inkY,darkX,darkY,yaw,pitch}=p
        const [nx,ny]=p.neural
        if(Number.isFinite(lookX+lookY+lx+ly+rx+ry+darkX+darkY+yaw+pitch+nx+ny))
          eye={lookX,lookY,lx,ly,rx,ry,inkX,inkY,darkX,darkY,yaw,pitch,nx,ny}
      }
      const s={z,t,eye}
      const d=this.position ? this.distance(this.position,z) : 0
      // Estimate the local noise from observations *before* the move.
      // A 2-sigma change after a tight fixation merits a second sample,
      // even if the global calibration was noisy. For already dispersed
      // readings use the wider rejection band.
      const history=this.samples.slice(-10)
      const radius=history.length>=3 ? median(history.map(r=>this.distance(this.position,r.z))) : 1.2
      const settled=history.length>=3 && t-this.samples[0].t>=320
      const centre=rows=>[0,1].map(j=>median(rows.map(r=>r.z[j])))
      const prior=settled?centre(history.slice(-4)):this.position
      const tight=settled && t>=this.noiseUntil && history.slice(-4).every(r=>this.distance(r.z,prior)<1.3)
      const jump=tight && d>clamp(3.5*radius,1.60,3.8) && this.distance(z,prior)>1.6
      if(d>3.8 || jump){
        const a=this.pending
        const agreement=Math.max(1.2,Math.min(2.3,radius*2),d*.54)
        if(!a || t-a.t>=300 || this.distance(a.z,z)>agreement){
          this.pending=s
          this.moving=true
          return this.position
        }
        this.samples=[a]
        this.position=null
        this.changed=true
      }
      // If the last jump was a single outlier, use the wider threshold
      // while the local noise estimate catches up. Keep large jumps fast.
      if(this.pending && !this.changed)this.noiseUntil=t+250
      this.reject()
      const q=this.samples
      q.push(s)
      while(q.length>3 && t-q[0].t>720)q.shift()
      const tail=q.slice(-3)
      const cluster=centre(tail)
      // A tightly grouped shift below the jump threshold is a real small
      // eye movement. A single isolated spike cannot steer the centre.
      if(this.position && tail.length===3){
        const [a,b,c]=tail
        const newPair=this.distance(b.z,c.z)
        const step=this.distance(this.position,cluster)
        if((newPair<.06 && this.distance(b.z,this.position)>Math.max(radius<.08?.25:1.35,radius*1.8)) ||
           (step>2.9 && newPair<.75 && this.distance(c.z,cluster)<1 && this.distance(a.z,cluster)<1.3)){
          q.splice(0,q.length-2)
          this.position=null
          this.changed=step>2.25
        }
      }
      if(this.smallStep(q,centre)){
        q.splice(0,q.length-2)
        this.changed=this.distance(this.position,centre(q))>2.25
        this.position=null
      }
      // Huber location with bounded influence. Time weighting keeps the
      // same response across webcam rates. The raw data stays unmodified.
      const base=centre(q), sum=[0,0]
      let total=0
      for(const r of q){
        const w=Math.min(1,1.75/Math.max(.001,this.distance(base,r.z)))*Math.exp((r.t-t)/450)
        total+=w
        for(let j=0;j<2;j++)sum[j]+=w*r.z[j]
      }
      const m=sum.map(x=>x/total)
      if(!this.position)this.position=m
      else {
        const r=this.distance(this.position,m)
        // Inside a fixation, damp changes of the robust centre itself.
        // Never interpolate from the previous segment after a saccade.
        const slack=clamp((t-q[0].t-100)/650,0,.31)
        const dt=t-q.at(-2).t
        const gain=1-Math.exp(-dt/130)
        if(r>slack)this.position=m.map((v,j)=>this.position[j]+(v-this.position[j])*gain*(1-slack/r))
      }
      // The smoothed centre can lag behind sustained motion. Compare a
      // short robust observation to it before accepting a new fixation.
      this.settled=q.length<3 || this.distance(cluster,this.position)<2
      return this.position
    }
  }

  // One ownership state for a whole card, independent of the blink timer.
  // Stale or ambiguous observations immediately block confirmation. The
  // renderer can still show the last verified owner across a short pause.
  const dwell = profile=>profile.noisy||profile.drift?350:300
  class Focus {
    constructor(){this.reset()}
    reset(){
      this.owner=-1
      this.lastInside=-Infinity
      this.disarm()
    }
    disarm(){
      this.run=[]
      this.enabled=false
    }
    pause(t){
      this.enabled=false
      if(this.owner<0)this.run=[]
      if(t-this.lastInside>=300)this.reset()
    }
    observe(idx,point,t,minimum,moved,settled,period){
      if(idx<0){this.reset();return}
      if(this.owner!==idx || t-this.lastInside>=300)this.owner=-1
      const prev=this.run.at(-1)
      const gap=prev ? t-prev.t : Infinity
      if(moved || gap>=300 || gap>Math.max(205,1.6*period) || prev.idx!==idx)this.disarm()
      this.lastInside=t
      const run=this.run
      run.push({t,idx,point})
      const need=this.owner===idx ? 145 : minimum
      while(run.length>3 && run[1].t<=t-need)run.shift()
      const spread=[0,1].map(j=>{
        const a=run.map(r=>r.point[j])
        return Math.max(...a)-Math.min(...a)
      })
      const stable=Math.hypot(spread[0]/.42,spread[1]/.60)<1
      this.enabled=stable && settled && run.length>=3 && t-run[0].t>=need
      if(this.enabled)this.owner=idx
    }
  }

  // A single measurement supplies the visible point, hit test and fixation.
  // Closure is a separate temporal gesture. Never extrapolate across it.
  class Tracker {
    constructor(profile) {
      this.profile=profile
      this.estimate=new Segment(profile.sigma)
      this.focus=new Focus()
      this.clear()
    }
    get fps(){return this.deltas.length>=3 ? Math.round(1000/this.period) : null}
    get down(){return this.blink?.start ?? this.wink?.start ?? null}
    get armed(){return this.focus.enabled ? this.focus.owner : -1}
    clear(after=0,keep=false){
      if(!keep){this.deltas=[];this.period=0}
      this.after=after
      this.last=this.raw=this.projected=this.ref=this.blink=null
      this.wink=this.openPair=null
      this.blockWink=after
      this.wordMove=null
      this.lastSoft=null
      this.returnCard=null
      this.closing=null
      this.lastLids=this.lastPose=null
      this.departure=null
      this.readingRun=[]
      this.estimate.reset()
      this.focus.reset()
      this.resume=0
      this.opened=false
      this.missing=0
      this.lastOpen=-Infinity
    }
    view(extra={}){
      const idx=this.focus.owner
      return {idx,owner:idx,ready:idx>=0,confirmable:this.focus.enabled,...extra}
    }
    interrupt(t,hint=''){
      const interrupted=this.blink?.choice>=0 || this.closing?.choice>=0 || this.wink?.choice>=0
      this.wink=this.openPair=null
      this.blockWink=t+190
      this.wordMove=null
      this.lastSoft=null
      this.returnCard=null
      this.closing=null
      this.readingRun=[]
      this.raw=this.projected=null
      this.focus.pause(t)
      this.estimate.reject()
      this.opened=false
      this.blink=null
      if(interrupted || t-this.lastOpen>=300 || t<this.last || ++this.missing>2){
        this.clear(Math.max(this.last||t,t)+100,true)
        return this.view({interrupted,hint})
      }
      return this.view({paused:true,hint})
    }
    // A slow inference directly beside a wink is not an extra closed
    // sample. Keep a provisional choice for ONE gap only when a mature
    // fixation, both eyelids and the head pose support the same action.
    // Never bridge missing faces, timeouts or an in-flight closure.
    winkGap(p,t,settings,gap){
      const w=this.wink
      if(!(gap>0 && gap<=280) || !settings.wink || settings.reading || settings.preview ||
         t<(settings.quietUntil||0) || t<this.after || this.missing || this.blink || this.closing ||
         this.departure || this.wordMove || !this.stableHead(p))return false
      if(w){
        if(!w.can || w.delayed || w.released || !w.clean || w.frames<2 || !w.strong ||
           t-w.start>630 || t-w.peak!==gap || !w.guard)return false
        const s=winkShape(p,w.base,settings.winkFit)
        return !!(s?.rest && s.shut>.82 && Math.max(s.score,s.other)<.20)
      }
      if(this.armed<0 || !this.opened || t<this.blockWink || this.last!==this.lastOpen ||
         !this.guardReady())return false
      const first=winkShape(p,this.openPair||this.ref,settings.winkFit)
      return !!(first?.strong && first.open>.77 && first.other<.20 && first.score>.16)
    }
    guardReady(){
      const run=this.readingRun
      return this.armed>=0 && !this.departure && this.lastOpen===this.focus.lastInside &&
        run.length>=4 && run.at(-1).t===this.lastOpen && this.lastOpen-run[0].t>=300 &&
        run.every(z=>z.idx===this.armed)
    }
    stableHead(p){
      const h=this.lastPose
      return h && Math.hypot((p.faceX-h[0])/.03,(p.faceY-h[1])/.032,Math.log(p.scale/h[2])/.065,
        (p.tilt-h[3])/.07,(p.yaw-h[4])/.075,(p.pitch-h[5])/.07)<1
    }
    // A wink owns the choice from its falling edge. An occluded iris
    // cannot move the cursor, arm a new card or supply position evidence.
    winkStep(p,t,ref,settings,read,gap,delayed){
      const w=this.wink
      const base=w?.base||this.openPair||this.ref||ref
      const s=winkShape(p,base,settings.winkFit)
      const previous=this.lastSoft
      this.lastSoft=null
      if(!s)return w?this.interrupt(t):null
      if(w && (t-w.start>850 || !delayed && t-w.last>Math.max(125,Math.min(275,this.period*2.2))))
        return this.interrupt(t)
      // Looking down can narrow both eyes relative to the last row.
      // Rebase only after consecutive open observations in that direction.
      // A high bilateral blink score always vetoes this recovery.
      if(!w && this.opened && this.lastLids &&
         Math.min(p.le/ref.le,p.re/ref.re)>.61 && Math.max(p.lb,p.rb)<.21 &&
         Math.max(Math.abs(p.le/this.lastLids.le-1),Math.abs(p.re/this.lastLids.re-1))<.085 &&
         s.shut>.51 && s.shut<.75 && s.diff<.16 && Math.abs(s.lead)<.09){
        this.openPair={le:p.le,re:p.re,lb:p.lb,rb:p.rb}
        return null
      }
      // Some people narrow the other eye while winking. Preserve a
      // candidate only with independent aperture AND score contrast.
      // It needs a longer unbroken sequence than an ordinary wink.
      const partial=settings.requireStableBlink && !read && !settings.preview &&
        !delayed && !this.closing && gap>0 && gap<=118 && this.stableHead(p) &&
        (w ? w.guard && w.can && !w.delayed && !w.released : this.guardReady()) &&
        s.both && s.open>.57 && s.shut<.38 && s.diff>.29 && s.other<.20 &&
        s.score>.39 && s.lead>.28 && Math.min(p.lb,p.rb)<.26
      if(partial){
        s.both=false
        s.onset=s.otherOpen=s.hit=true
      }
      if(s.both || w && !s.rest && (s.side!==w.side || !s.otherOpen)){
        this.blockWink=t+210
        this.wink=null
        if(w){
          this.focus.pause(t)
          this.opened=true
          this.closing=null
        }
        // A simultaneous blink or a natural blink with slightly staggered
        // onset is never a wink. Let the long bilateral menu timer run.
        return null
      }
      // An eyelid can perturb the iris estimate a frame before the blink
      // score rises. Reserve the existing lock across that falling edge.
      // This provisional sample supplies zero evidence of a completed wink.
      const edge=!w && this.armed>=0 && s.otherOpen && s.shut<.835 &&
        s.diff>.075 && (s.lead>.012 || s.diff>.145) && s.open<1.08 &&
        this.lastLids && Math.min(p.le/this.lastLids.le,p.re/this.lastLids.re)<.87
      if(!w && !edge && s.rest && !(s.onset && s.lead>.14 && s.diff>.155)){
        this.lastSoft=s
        // If a first, shallow lid movement coincides with a jump within
        // the same card, do not feed the corrupted iris position to the
        // fixation filter. This exception cannot chain across frames.
        if(!previous?.held && this.armed>=0 && this.lastLids && this.period<140 &&
           s.shut<.95 && s.lead>.01 && s.diff>.025 &&
           Math.min(p.le/this.lastLids.le,p.re/this.lastLids.re)<.95){
          const z=this.profile.project(p)
          const ok=z?.every(Number.isFinite)
          if(!ok || this.estimate.position && this.estimate.distance(z,this.estimate.position)>1.2 &&
              settings.hitTest?.(...this.viewport(z,settings.bounds))===this.armed){
            s.held=true
            return this.view({paused:true})
          }
        }
        const weight=this.openPair?.le ? .22 : 1
        const next={}
        for(const k of ['le','re','lb','rb'])next[k]=(1-weight)*(base[k]||0)+weight*(p[k]||0)
        this.openPair=next
        return null
      }
      const bridge=this.closing
      const eligible=bridge && bridge.choice>=0 && t-bridge.t<=bridge.limit &&
        this.focus.owner===bridge.choice && s.hit
      if(!w && (!(s.onset || edge) || !(this.opened || eligible) || t<this.blockWink ||
           t<this.after || t<(settings.quietUntil||0) || settings.preview))return null
      if(!w){
        const choice=eligible?bridge.choice:this.armed
        const transfer=!!this.wordMove
        if(transfer && (choice!==this.wordMove.idx || gap>145 || !this.stableHead(p)))
          return this.interrupt(t)
        this.wink={side:s.side,choice,start:t,last:t,base,previous,frames:0,strong:false,step:gap,
          guard:this.guardReady() && this.stableHead(p),delayed,clean:true,transfer,
          reading:!!settings.reading,visible:this.focus.owner,can:!read && choice>=0}
        this.closing=null
        this.focus.pause(t)
        this.readingRun=[]
      }
      const g=this.wink
      if(partial)g.partial=true
      if(g.partial && (!this.stableHead(p) || read || settings.preview || delayed ||
         gap>118 || t-g.start>600 || !s.rest && s.other>.25))return this.interrupt(t)
      if(g.transfer && (!this.stableHead(p) || settings.preview || read || gap>145))
        return this.interrupt(t)
      g.last=t
      if(!s.rest)g.clean=g.clean && s.hit && s.shut<.58 && s.open>.69 &&
        s.score>.14 && s.other<.21 && s.lead>.115 && this.stableHead(p)
      if(delayed)g.delayed=true
      if(g.delayed){
        if(!g.clean || !this.stableHead(p) || settings.preview || read)return this.interrupt(t)
        if(s.rest){
          // Fail closed unless the first fresh reopening explicitly
          // returns to the same card. A blank area is not a match.
          const raw=this.profile.project(p)
          // Two close snapshots of a staggered bilateral blink can
          // mimic one eye. Require actual evidence spanning the delay-free
          // part of the closure. Do not count any time inside the gap.
          if(g.frames<2 || g.peak-g.firstPeak<80 || !g.strong || !g.guard || s.shut<=.82 || Math.max(s.score,s.other)>=.20 ||
             t-g.start>630 || !raw?.every(Number.isFinite) ||
             settings.hitTest?.(...this.viewport(raw,settings.bounds))!==g.choice)return this.interrupt(t)
        }
      }
      if(s.rest && w){
        this.wink=null
        this.blockWink=t+210
        // If the other eye closed immediately before or after the sole
        // strong observation, this was likely a staggered normal blink.
        const companion=a=>a && a.side!==g.side && a.shut<.94 && a.score>.075 && a.lead>.06
        const isolated=!companion(g.previous) && !companion(s)
        // At very low frame rates two separate ordinary blinks can
        // leave just two asymmetric snapshots. Require a distinctly
        // open companion eye on at least one deep sample in that case.
        const sparsePair=g.frames===2 && g.peak-g.firstPeak>175
        const deliberate=g.partial ?
          isolated && g.frames>=3 && g.peak-g.firstPeak>=100 && s.shut>.82 &&
            Math.max(s.score,s.other)<.20 :
          sparsePair?!!g.clearPeak:g.frames>=2 || isolated && (g.supported ||
          g.strong && this.period>=49 && this.period<=135 &&
          Math.max(g.step,(g.released??t)-(g.tail??g.peak??g.start))<=140)
        if(deliberate && t-g.start<850 && g.reading===!!settings.reading){
          if(g.reading){this.clear(t+220,true);return {idx:-1,wake:true,wink:true}}
          if(g.can && !read){
            const raw=this.profile.project(p)
            const now=raw?.every(Number.isFinite)?settings.hitTest?.(...this.viewport(raw,settings.bounds)):null
            if((g.transfer || g.partial) && now!==g.choice)return this.interrupt(t)
            if(now==null || now>=0 && now!==g.choice){
              // The iris model can recover one frame later than the lids.
              // Never use that frame to count an extra wink or move the lock.
              this.wink=g
              if(g.released)return this.interrupt(t)
              g.released=t
              return this.view({paused:true})
            }
            this.clear(t+220,true)
            return {idx:g.choice,choose:true,wink:true,...(g.delayed?{recovered:true}:{})}
          }
          this.focus.reset()
          return this.view({miss:'unlocked',wink:true})
        }
        return this.view({uncertain:g.frames>0,paused:true})
      }
      if(g.released)return this.interrupt(t)
      // A frame on either side of one deep closure can establish a
      // consistent falling or rising edge in the same eye. The other
      // eye must stay open. No time is inferred across a missing frame.
      const sameLid=(a,deep)=>a && a.side===deep.side && a.shut>deep.shut+.10 &&
        a.shut<.76 && a.open>.79 && a.diff>.12 && a.lead>.075 &&
        a.other<.16 && a.score<deep.score-.065
      if(g.deep && g.frames===1 && t-g.peak<=185 && sameLid(s,g.deep))
        g.supported=true
      if(g.strong && s.side===g.side && s.shut<.76 && s.diff>.18 && s.other<.22 &&
         s.lead>.09 && t-g.peak<=140)g.tail=t
      if(s.side===g.side && s.hit){
        g.frames++
        if(s.other<.125 && s.lead>.24 &&
            (s.shut<.39 && s.open>.885 || s.shut<.53 && s.open>.95))g.clearPeak=true
        g.firstPeak??=t
        g.peak=t
        if(s.shut<.54 && s.open>.69 && s.diff>.31 && s.score>.16 && s.lead>.13 && s.other<.20){
          g.deep=s
          if(g.frames===1 && gap<=185 && sameLid(g.falling,s))g.supported=true
        }
        if(s.strong)g.strong=true
      }
      g.falling=s
      return this.view({paused:true,refresh:g.visible>=0 && t-g.start<350,
        closingOne:true,capturing:g.can && g.frames>0})
    }
    close(p,t,ref,step){
      if(!this.blink){
        const bridge=this.closing
        if(bridge ? t-bridge.t>bridge.limit : !this.opened)return this.interrupt(t)
        const base=bridge?.ref||this.ref||ref
        this.blink={start:t,end:t,step,choice:bridge?.choice??this.armed,count:0,strong:0,
          ref:{...base,le:Math.min(base.le,ref.le),re:Math.min(base.re,ref.re)}}
        this.closing=null
        this.readingRun=[]
        this.focus.disarm()
      }
      const b=this.blink
      if(b.partial!=null || b.released!=null)return this.interrupt(t)
      const aperture=Math.max(p.le/b.ref.le,p.re/b.ref.re)
      // A brief reopening followed by another dip can be two natural
      // blinks separated by an unobserved interval. Do not join them.
      if(b.rebound && aperture<b.rebound-.12 && (step>140 || b.wideGap))return this.interrupt(t)
      if(b.count>=2 && (step>140 && b.lastAperture>.46 && aperture<b.lastAperture-.12 ||
          b.ref.gesture && b.lastAperture>b.deepest+.085 && aperture<b.lastAperture-.085))
        return this.interrupt(t)
      b.lastAperture=aperture
      if(b.count)b.maxStep=Math.max(b.maxStep||0,step)
      if(step>140 && b.count)b.wideGap=true
      if(b.count && aperture>.42 && aperture>b.deepest+.16)b.rebound=aperture
      // A late frame already rising out of deep closure must not add
      // a whole camera interval to a brief blink.
      const rising=b.count>=2 && aperture>.47 && aperture>b.deepest+.22
      if(!b.count || (!rising && closed(p,b.ref,false,ref))){
        b.end=t
        b.strong=b.count+1
        b.observed=(b.observed||0)+1
        if(aperture<.48 && Math.min(p.lb,p.rb)>.50)b.deep=(b.deep||0)+1
        b.shallowest=Math.max(aperture,b.shallowest||0)
        b.deepest=Math.min(aperture,b.deepest??1)
      }
      b.count++
      if(b.count>=2)this.estimate.reset()
      this.focus.pause(t)
      return this.view({paused:b.count<=2 && t-b.start<130})
    }
    reopen(t,minimum,settings){
      const b=this.blink
      this.blink=null
      const release=b.released??t
      const span=b.end-b.start
      const edge=Math.min(this.period,b.step,release-b.end,span/Math.max(1,b.strong-1))
      // Additional edge credit requires three uninterrupted deep frames
      // with little aperture change. Do not extend sparse or weak pulses.
      const steady=!settings.reading && b.count>=3 && b.count===b.deep && b.shallowest<.36 && this.period>=70 &&
        b.shallowest-b.deepest<.1 && span>=.72*minimum
      const suspect=minimum>=220 && this.period<140 && (b.observed===2 ||
        settings.reading && b.observed<=3 && span<.85*minimum ||
        b.observed<=3 && b.shallowest-b.deepest>.13)
      const allowance=suspect ? 0 : Math.max(0,2*this.period-160,steady ? .7*edge : 0)
      const personal=!!b.ref.gesture || settings.requireStableBlink
      const pulse=personal && minimum>=158
      const spread=b.shallowest-b.deepest
      const similar=b.observed>=3 && spread<=.118 && !b.wideGap && !b.rebound
      // A personal threshold is a benefit reserved for a sustained,
      // repeatable closure. A fading tail cannot earn another interval.
      const quick=similar && !settings.reading && b.ref.gesture &&
        b.deepest>=b.ref.gesture.depth-.13 && b.shallowest<=b.ref.gesture.depth+.11
      const floor=pulse && !quick?Math.max(240,minimum):minimum
      const duration=span+(pulse ? (floor>=240 && similar && span>=.78*floor?Math.min(edge*.55,allowance):0) : Math.min(edge,allowance))
      const consistent=b.maxStep<=Math.max(140,1.4*this.period) && spread<.125
      const enough=pulse?b.observed>=3 && (b.observed>3 || consistent):b.strong>=2
      const upper=pulse ? Math.max(release-b.start,span+Math.min(this.period,140)) : release-b.start+b.step
      if(b.strong>=2 && duration>=1100){
        this.clear(t+140,true)
        return {idx:-1,menu:true}
      }
      if(settings.wink){
        this.blockWink=t+180
        // A normal two-eye blink never submits. Reacquire the same
        // previously confirmed card from fresh open-eye observations.
        this.resume=t
        this.returnCard=b.choice>=0 && t-b.start<630?{idx:b.choice,until:t+400}:null
        return null
      }
      const evidence=clamp(.8*this.period,125,160)
      if(enough && duration>=floor && span>=Math.min(evidence,minimum) && upper<(pulse?990:950)){
        this.clear(t+140,true)
        if(settings.reading)return {idx:-1,wake:true}
        return b.choice>=0 ? {idx:b.choice,choose:true} : {idx:-1,miss:'unlocked'}
      }
      this.resume=t+110
      return null
    }
    // A screen has finite support. Smoothly reduce extrapolation at its
    // physical edges while leaving the centre and clearly off-screen
    // estimates untouched. This transform never sees card rectangles.
    viewport(point,bounds){
      if(!bounds || !this.profile.fusion)return point
      return point.map((x,d)=>{
        const max=bounds[d],border=max*.07
        const excess=Math.abs(x)-max
        if(excess < -border || excess>2*this.estimate.unit[d])return x
        return Math.sign(x)*(max-border+border*Math.tanh(1+excess/border))
      })
    }
    update(p,t,minBlink,settings={}){
      this.raw=this.projected=null
      if(p.error)return this.interrupt(t,p.error)
      if(this.profile.away(p))return this.interrupt(t,'坐姿有变化，请回到原位或在方向微调中点快速回中')
      const gap=this.last===null ? null : t-this.last
      let maxGap=this.deltas.length<3 ? 300 : clamp(1.85*this.period,110,300)
      // Learn cadence even after a sustained change of throughput. The
      // *previous* cadence still guards an in-flight gesture on this frame.
      if(gap>0 && gap<300 && !this.blink && !this.closing){
        this.deltas.push(gap)
        if(this.deltas.length>11)this.deltas.shift()
        const recent=this.deltas.slice(-3)
        if(recent.length===3 && Math.min(...recent)>maxGap &&
           Math.max(...recent)<1.45*Math.min(...recent) && this.ref && !closed(p,this.ref)){
          this.deltas=recent
          maxGap=Math.min(300,median(recent)*1.85)
        }
        this.period=median(this.deltas)
      }
      // Sometimes the first *fully open* image is late after a measured
      // reopening edge. Only recover a gesture already long enough BEFORE
      // that edge. No gap in the closure itself may earn any closed time.
      // Require both eyes open and verify the original card on this frame.
      const b=this.blink
      // At a lower frame rate a complete, well-supported gesture may be
      // followed by one late open image. Never extend a closure through
      // this gap. Require the full minimum before it, and verify that
      // the previously armed card still owns the reopened observation.
      const tail=b && !b.delayed && this.period>=75 && gap<=Math.min(255,2.4*this.period) &&
        (b.end===this.last || b.partial===this.last || b.released===this.last) &&
        b.observed===b.count && b.deep>=3 && t-b.start+b.step<950
      if(gap>maxGap && b?.choice>=0 && ((gap<=150 && b.partial===this.last) || tail) &&
         b.strong>=3 && b.end-b.start>=Math.max(240,minBlink) && b.end-b.start<720 &&
         !settings.reading && t>=this.after && t>=(settings.quietUntil||0) &&
         Math.min(p.le/b.ref.le,p.re/b.ref.re)>.82 && Math.max(p.lb,p.rb)<.25){
        const open=this.profile.project(p)
        if(open?.every(Number.isFinite) && settings.hitTest?.(...this.viewport(open,settings.bounds))===b.choice)
          maxGap=gap
      }
      // Recovery is provisional. Only an already armed, stable fixation
      // followed by a true bilateral closure can span one slow delivery.
      // Require full measured duration AFTER the gap, then veto a different
      // card or an unreliable reopening.
      const delayedStart=gap>maxGap && this.period>=75 && gap<=Math.min(225,2.35*this.period) &&
        !b && !this.closing && this.ref && this.opened && this.armed>=0 &&
        this.readingRun.length>=4 && this.last===this.lastOpen && this.focus.lastInside===this.last &&
        !settings.reading && t>=this.after && t>=(settings.quietUntil||0) &&
        Math.max(p.le/this.ref.le,p.re/this.ref.re)<.40 && Math.min(p.lb,p.rb)>.57
      if(delayedStart)maxGap=gap
      if(settings.wink && this.wink?.frames>=2 && !this.wink.delayed && this.wink.can && !this.wink.released &&
         gap>maxGap && gap<=Math.min(225,2.45*this.period) && t-this.wink.start<680 &&
         winkShape(p,this.wink.base)?.rest){
        const z=this.profile.project(p)
        if(z?.every(Number.isFinite) && settings.hitTest?.(...this.viewport(z,settings.bounds))===this.wink.choice)
          maxGap=gap
      }
      // Respect an already valid reopening. Extra checks below apply
      // only where the normal timing rules would discard the gesture.
      const lateEdge=this.wink && gap>Math.max(125,Math.min(275,this.period*2.2))
      const delayed=!!((gap>maxGap || lateEdge) && this.winkGap(p,t,settings,gap))
      if(delayed)maxGap=gap
      if(gap!==null && (gap<=0 || gap>maxGap || gap>=300)){
        if(this.wink)return this.interrupt(t)
        // An inference stall invalidates a gesture, never an otherwise
        // fresh measurement of the same open eyes.
        const interrupted=this.blink?.choice>=0 || this.closing?.choice>=0 || (this.armed>=0 && this.ref && closed(p,this.ref))
        if(interrupted || gap<=0 || gap>=300){
          // A new open observation after a stall starts a completely
          // fresh dwell. The stall itself supplies no time or samples.
          const open=this.profile.reference(p)
          const fresh=gap>=300 && !this.blink && !this.closing && !interrupted &&
            Math.min(p.le/open.le,p.re/open.re)>.77 && Math.max(p.lb||0,p.rb||0)<.30
          this.clear(Math.max(this.after,t+(fresh?0:120)),true)
          if(interrupted || gap<=0)return this.view({interrupted})
        }else{
          // A slow pair of open observations can continue a run. The
          // interruption above has already excluded all closure bridges.
          if(gap>200 || this.blink)this.focus.disarm()
          else this.focus.enabled=false
          this.closing=this.blink=null
          this.opened=false
          this.estimate.reject()
        }
      }
      this.last=t
      const read=settings.reading || t<(settings.quietUntil||0) || t<this.after
      if(read)this.focus.reset()
      const ref=this.blink?.ref || this.profile.reference(p)
      if(settings.wink && !this.blink){
        const action=this.winkStep(p,t,ref,settings,read,gap,delayed)
        if(action)return action
      }
      if(closed(p,this.blink?.ref||this.ref||ref,!!this.blink,ref)){
        if(t<this.after)return this.view()
        const event=this.close(p,t,ref,gap)
        if(delayedStart && this.blink)this.blink.delayed=true
        return event
      }
      const l=p.le/ref.le,r=p.re/ref.re
      // A closing lid can obscure the iris before the blink classifier
      // reaches its threshold. Hold only a bilateral falling edge. It
      // earns zero closed time and never survives a face or pose failure.
      const prev=this.lastLids
      const falling=prev && p.le<prev.le*.87 && p.re<prev.re*.87 &&
        Math.max(l,r)<.90 && (Math.min(l,r)<.65 || Math.max(p.lb,p.rb)>.38)
      // The first falling sample can be asymmetric. A marked closure
      // in one eye and a simultaneous decrease in the other may retain
      // the armed choice for one frame but earn no closed time.
      const skewed=prev && !this.closing && this.period>=70 &&
        Math.max(p.le/prev.le,p.re/prev.re)<.95 && Math.min(l,r)<.54 &&
        Math.max(p.lb,p.rb)>.55 && Math.min(p.lb,p.rb)>.07
      if(!this.blink && prev && (!read || settings.reading) &&
          (this.closing || this.opened) && Math.min(l,r)<.75 && (falling || skewed)){
        this.closing??={t,choice:this.armed,ref:this.ref,limit:clamp(this.period*1.35,135,285)}
        if(t-this.closing.t>this.closing.limit)return this.interrupt(t)
        this.focus.pause(t)
        this.opened=false
        return this.view({paused:true})
      }
      this.closing=null
      const narrow=!this.blink && p.le>.065 && p.re>.065 && (
        Math.min(l,r)>.59 && Math.max(p.lb||0,p.rb||0)<.42 ||
        this.profile.fusion && Math.max(l,r)>.8 && Math.min(l,r)>.52 && Math.min(p.lb,p.rb)<.5)
      if(!narrow && Math.min(l,r)<.71){
        if(!this.blink)return this.interrupt(t)
        this.blink.partial??=t
        if(t-this.blink.partial>140)return this.interrupt(t)
        return this.view()
      }
      if(this.profile.mode!=='grid')return this.view()
      const raw=this.profile.project(p)
      if(!raw?.every(Number.isFinite)){
        // Landmarks may see the reopening one frame before the CNN.
        // Wait for a fresh projection, without counting that wait as closure.
        if(this.blink && this.blink.released==null && Math.min(l,r)>=.78){
          this.blink.released=t
          this.focus.pause(t)
          return this.view({paused:true})
        }
        return this.interrupt(t,'暂时无法定位，请保持正脸')
      }
      if(this.blink){
        if(this.blink.delayed && (this.blink.deep<3 || this.blink.end-this.blink.start<Math.max(240,minBlink) ||
           settings.reading || Math.min(l,r)<.82 || Math.max(p.lb,p.rb)>.25 ||
           settings.hitTest?.(...this.viewport(raw,settings.bounds))!==this.blink.choice))
          return this.interrupt(t)
        // A slow release cannot safely resolve the previous gesture if
        // the newly observed open eyes already target something else.
        if(t-this.blink.end>=165 && t-this.blink.end>Math.ceil(this.period*1.25) && this.blink.choice>=0 &&
           settings.hitTest?.(...this.viewport(raw,settings.bounds))!==this.blink.choice)
          return this.interrupt(t)
        const event=this.reopen(t,minBlink,settings)
        if(event)return event
      }
      // A proven card need not be acquired twice while moving from
      // English to its translation. Keep the prior evidence separate
      // from the new measurement, before updating the pose or filter.
      const priorRun=this.readingRun
      const holdWord=settings.wink && settings.requireStableBlink && !read && !settings.preview &&
        this.armed>=0 && !this.missing && !this.departure && this.lastOpen===this.focus.lastInside &&
        gap>0 && gap<=145 && t-this.lastOpen<=145 && this.stableHead(p) &&
        Math.min(l,r)>.83 && Math.max(p.lb,p.rb)<.23 &&
        priorRun.length>=4 && priorRun.at(-1).t===this.lastOpen &&
        this.lastOpen-priorRun[0].t>=300
      const carried=this.wordMove
      this.wordMove=null
      this.lastOpen=t
      this.lastLids={le:p.le,re:p.re}
      this.lastPose=[p.faceX,p.faceY,p.scale,p.tilt,p.yaw,p.pitch]
      this.missing=0
      this.ref=ref
      this.opened=t>=this.after && t>=this.resume
      this.raw=raw
      const previous=this.estimate.position
      const z=this.projected=this.viewport(this.estimate.update(raw,t,p),settings.bounds)
      if(read){this.readingRun=[];return this.view()}
      const idx=settings.hitTest?.(...z)??-1
      // A word-to-word saccade is not a card change. Keep tracking the
      // most recent contiguous support for a previously verified card.
      const observed=this.viewport(raw,settings.bounds)
      const priorOwner=this.focus.owner
      const valid=idx>=0 && this.opened && settings.hitTest?.(...observed)===idx
      const sameCard=valid && idx===priorOwner && t-this.focus.lastInside<300
      if(!valid)this.readingRun=[]
      else{
        const r=this.readingRun
        if(r.length && (r.at(-1).idx!==idx || t-r.at(-1).t>maxGap))r.length=0
        r.push({idx,t,z:observed})
        while(r.length && t-r[0].t>Math.max(480,4.1*this.period))r.shift()
      }
      // Require agreement from both points. Allow a single jump out of
      // a compact fixation, then only a tight cluster at the new word.
      // A reversal, a gap or movement off the card ends this exception.
      if(holdWord && sameCard && settings.hitTest?.(...raw)===idx){
        if(carried){
          if(carried.idx===idx && t-carried.t<150 &&
             this.estimate.distance(observed,carried.z)<1.35)this.wordMove=carried
        }else if(this.estimate.pending || this.estimate.changed){
          const tail=this.readingRun.slice(0,-1)
          if(tail.length>=3 && tail.at(-1).t-tail[0].t>=240 &&
             tail.every(r=>r.idx===idx && this.estimate.distance(r.z,tail[0].z)<1.7))
            this.wordMove={idx,t,z:observed}
        }
      }
      if(this.estimate.pending){
        if(this.wordMove){
          this.focus.lastInside=t
          return this.view({paused:true,refresh:true})
        }
        // A new fixation inside the same card may renew the border only.
        // Do not grant a choice, restart a stale cue or move the point.
        const same=this.focus.owner>=0 && idx===this.focus.owner &&
          settings.hitTest?.(...raw)===idx && t-this.focus.lastInside<300
        if(settings.wink && !same && this.focus.owner>=0 && Math.min(l,r)>.88 &&
           Math.max(p.lb,p.rb)<.23){
          // Keep the painted border across an isolated point spike,
          // but a real, open-eye sample on a different card invalidates
          // the old dwell. A closing eyelid cannot re-arm it on its own.
          const other=settings.hitTest?.(...observed)
          if(other>=0 && other!==this.focus.owner)this.focus.disarm()
        }
        if(same){
          this.focus.lastInside=t
          // On the first frame of a blink the iris can jump before the
          // blink score rises. Only bridge this already-suspended sample
          // if both lids fall together AND the new raw observation agrees
          // with the last locked card. Earn no closure time on this edge.
          if(this.armed===idx && this.opened && prev && Math.max(l,r)<.94 &&
             Math.max(p.le/prev.le,p.re/prev.re)<.93 &&
             Math.abs(p.le/prev.le-p.re/prev.re)<.12){
            this.closing={t,choice:idx,ref,limit:clamp(this.period*1.35,135,285)}
            this.opened=false
          }
        }
        this.focus.pause(t)
        return this.view({paused:true,refresh:same})
      }
      if(!this.opened){
        if(idx!==this.focus.owner)this.focus.reset()
        else if(idx>=0)this.focus.lastInside=t
        return this.view({candidate:idx})
      }
      // A reading movement may already have left the card while the
      // robust centre still lags behind. Only withdraw permission on a
      // material disagreement. A raw frame never chooses a target.
      // After a clear departure the lagging centre can nearly catch up
      // before actually leaving the card. A smaller residual during this
      // interval isn't evidence of a return. Require a fresh observation
      // on the same card or let the old disagreement expire.
      if(this.departure && (idx!==this.departure.idx || t-this.departure.t>=245))
        this.departure=null
      // Compare positions in the same screen coordinates. Otherwise a
      // small extrapolation at a display edge can veto a valid fixation.
      // At <= 7 Hz a single step can be the only observation between
      // leaving an option and blinking. Check its innovation before the
      // update too, without disturbing the rendered estimate.
      const diverged=this.estimate.distance(observed,z)>=1.40 ||
        gap>=145 && previous && this.estimate.distance(observed,this.viewport(previous,settings.bounds))>=1.60
      if(idx>=0 && (diverged || this.departure)){
        if(settings.hitTest?.(...observed)===idx)this.departure=null
        else if(diverged)this.departure={idx,t}
      }
      // A two-eye closure masks both irises. Retain its visual cue through
      // jitter, but do not take the old choice into a blink from the prompt.
      const support=!this.departure && (settings.wink || valid)
      if(this.returnCard && (t>=this.returnCard.until || !valid || idx!==this.returnCard.idx))
        this.returnCard=null
      const minimum=settings.dwell??dwell(this.profile)
      this.focus.observe(idx,z,t,this.returnCard?145:minimum,this.estimate.changed,
        this.estimate.settled && support,this.period)
      const run=this.readingRun
      // Repeated opposite jumps indicate scanning. Require corroboration
      // on both sides, rather than treating isolated jitter as a sweep.
      let swing=0,turns=0,peaks=0,edge=null,reverse=false
      for(let i=1;i<run.length;i++){
        const delta=run[i].z[0]-run[i-1].z[0]
        if(Math.abs(delta)>.32){
          if(swing*delta<0){
            turns++
            // A quick reversal back to the old word is a sweep even
            // for narrower text. Check the first observed change, not
            // just the last two frames of a long reading pause.
            if(run[i].t-edge.t<(this.period>145?2.3*this.period:210) &&
               this.estimate.distance(run[i].z,edge.from)<1.35)reverse=true
          }
          edge={t:run[i].t,from:run[i-1].z}
          swing=Math.sign(delta)
          peaks+=Number(Math.abs(delta)>.47)
        }
      }
      const scanning=reverse || turns>=2 || turns===1&&peaks>=2
      // On a clean first fixation, use a shorter window only when every
      // raw observation has occupied the same small neighbourhood. Keep
      // the normal dwell when reading across words or after a departure.
      if(settings.wink && settings.requireStableBlink && support && valid &&
         this.focus.owner<0 && !this.focus.enabled && run.length>=4 &&
         this.estimate.settled && !peaks && !turns && t-run[0].t>=205 &&
         // Only accelerate a first lock if the centre also stays on
         // this card after one noise unit towards either reading gap.
         settings.hitTest(z[0]-Math.sign(z[0])*this.estimate.unit[0],z[1])===idx &&
         settings.hitTest(z[0],z[1]-Math.sign(z[1])*this.estimate.unit[1])===idx &&
         t-run[0].t<=395 && run.every((r,i)=>this.estimate.distance(r.z,z)<1.2 &&
           (!i || r.t-run[i-1].t<=109))){
        this.focus.owner=idx
        this.focus.enabled=true
      }
      if(scanning){this.focus.enabled=false;this.wordMove=null}
      else if(this.wordMove){
        if(this.focus.enabled)this.wordMove=null
        else this.focus.enabled=true
      }
      else if(!this.focus.enabled && valid && support){
        // Word changes can reset point fixation without changing the
        // card. A first lock still needs the full dwell on one card,
        // raw + displayed agreement throughout and a stable last word.
        const acquire=this.focus.owner<0 && !peaks && this.estimate.settled &&
          run.length>=4 && t-run[0].t>=minimum
        // After a line return require fresh evidence at the new word.
        let i=run.length-1
        while(i>0 && this.estimate.distance(run[i-1].z,observed)<1.95)i--
        if((sameCard || acquire) && i<run.length-1 && t-run[i].t>=90){
          this.focus.owner=idx
          this.focus.enabled=true
        }
      }
      return this.view({candidate:idx})
    }
  }
  return { read, calibrate, tuneRight, Tracker, moved, fixation, dwell, winkShape }
})()
