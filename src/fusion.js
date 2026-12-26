// Screen mapping for one camera session. Each branch observes the same frames.
// Only the fixed calibration marks provide supervision. No answer data or layout.
const EyeFusion = (() => {
  'use strict'
  const median = a => {
    const numbers = a.filter(Number.isFinite).sort((a,b)=>a-b)
    return .5*(numbers[(numbers.length-1)>>1]+numbers[numbers.length>>1])
  }
  const valid = a => a?.length === 2 && a.every(Number.isFinite)
  function dot(a,b) {
    let v=0
    for(let k=0;k<a.length;k++) v+=a[k]*b[k]
    return v
  }
  function features(p,kind) {
    if(kind==='neural') return valid(p.neural) ? p.neural : null
    if(p.texture?.length!==192) return null
    const v = [...p.texture,p.lx*20,p.rx*20,p.ly*100,p.ry*100,p.lookX*4,p.lookY*16]
    return v.every(Number.isFinite) ? v : null
  }
  // Equal weight per target despite variable FPS and blinks. At most seven
  // time-stratified rows per target. A missing eye is never a vector of zeros.
  function examples(groups,points,kind) {
    return groups.flatMap((group,i)=>{
      const x=group.map(p=>features(p,kind)).filter(Boolean)
      if(x.length < 3 || x.length < group.length*.45) return []
      const n=Math.min(x.length,7)
      return Array.from({length:n},(_,j)=>({
        f:x[Math.floor((j+.5)*x.length/n)], target:points[i], site:points[i].join(','), w:1/n
      }))
    })
  }
  // Dual ridge with a free intercept. Solve both axes at once by Cholesky.
  // Collapse the result to two feature vectors so per-frame work is O(d).
  function train(rows,kind,penalty=kind==='neural' ? .002 : .045) {
    const n=rows.length
    if(n<8) return null
    const m=rows[0].f.length, mid=new Float64Array(m), origin=[0,0]
    let total=0
    for(const {f,target,w} of rows) {
      total+=w
      for(let j=0;j<m;j++) mid[j]+=w*f[j]
      for(let d=0;d<2;d++) origin[d]+=w*target[d]
    }
    for(let j=0;j<m;j++) mid[j]/=total
    for(let d=0;d<2;d++) origin[d]/=total
    // Neural yaw and pitch can have vastly different ranges. Estimate each
    // scale inside this fold only, before applying a shared ridge penalty.
    const scale=new Float64Array(m).fill(1)
    if(kind==='neural') {
      for(let j=0;j<m;j++) {
        const energy=rows.reduce((s,r)=>s+r.w*(r.f[j]-mid[j])**2,0)/total
        scale[j]=Math.max(.001,Math.sqrt(energy))
      }
    }
    const X=rows.map(r=>Float64Array.from(r.f,(v,j)=>(v-mid[j])*Math.sqrt(r.w)/scale[j]))
    const L=X.map(()=>new Float64Array(n))
    const trace=X.reduce((s,x)=>s+dot(x,x),0)
    if(!(trace>1e-6)) return null
    const ridge=penalty*trace/total
    for(let i=0;i<n;i++) for(let j=0;j<=i;j++) {
      let x=dot(X[i],X[j])
      for(let k=0;k<j;k++) x-=L[i][k]*L[j][k]
      L[i][j]=i===j ? Math.sqrt(x+ridge) : x/L[j][j]
    }
    const beta=origin.map((o,d)=>{
      const b=rows.map(r=>(r.target[d]-o)*Math.sqrt(r.w))
      for(let i=0;i<n;i++) {
        for(let j=0;j<i;j++) b[i]-=L[i][j]*b[j]
        b[i]/=L[i][i]
      }
      const coeff=new Float64Array(m)
      for(let i=n-1;i>=0;i--) {
        for(let j=i+1;j<n;j++) b[i]-=L[j][i]*b[j]
        b[i]/=L[i][i]
        for(let j=0;j<m;j++) coeff[j]+=X[i][j]*b[i]
      }
      return coeff.map((v,j)=>v/scale[j])
    })
    const bias=origin.map((o,d)=>o-dot(mid,beta[d]))
    return f=>bias.map((v,d)=>v+dot(beta[d],f))
  }
  // A few pitch spikes within one fixation can make the least-squares
  // vertical response much too shallow. Keep the original horizontal fit.
  // Each training fold bounds pitch from its own within-site samples only.
  function trainAxes(rows,kind) {
    const normal=train(rows,kind)
    if(!normal || kind!=='neural')return normal
    const sites=new Map()
    for(const r of rows) {
      if(!sites.has(r.site))sites.set(r.site,[])
      sites.get(r.site).push(r.f[1])
    }
    const ranges=new Map()
    for(const [site,ys] of sites) {
      if(ys.length<5)continue
      const center=median(ys)
      ranges.set(site,[center,Math.max(.001,4.45*median(ys.map(v=>Math.abs(v-center))))])
    }
    let changed=false
    const cleaned=rows.map(row=>{
      const range=ranges.get(row.site)
      if(!range || Math.abs(row.f[1]-range[0])<=range[1])return row
      changed=true
      return {...row,f:[row.f[0],range[0]+Math.sign(row.f[1]-range[0])*range[1]]}
    })
    const vertical=changed && train(cleaned,kind)
    return vertical ? f=>[normal(f)[0],vertical(f)[1]] : normal
  }
  function validate(groups,points,kind) {
    const rows=examples(groups,points,kind)
    const sites=[...new Set(rows.map(r=>r.site))]
    if(sites.length < Math.max(6,new Set(points.map(p=>p.join(','))).size*.8)) return null
    // Leave *all* visits to a screen location out together, including the
    // repeated central mark. Adjacent frames never cross a validation fold.
    const scores=[[],[]]
    for(const site of sites) {
      const predict=trainAxes(rows.filter(r=>r.site!==site),kind)
      if(!predict) return null
      const test=rows.filter(r=>r.site===site)
      const errors=test.map(r=>predict(r.f).map((v,d)=>Math.abs(v-r.target[d])))
      for(let d=0;d<2;d++) scores[d].push(median(errors.map(e=>e[d])))
    }
    const loss=scores.map(errors=>Math.sqrt(errors.reduce((s,e)=>s+Math.min(e,1.5)**2,0)/sites.length))
    const weight=loss.map((v,d)=>!Number.isFinite(v)||v>(d ? .64 : .48) ? 0 : 1/(v*v+.04))
    if(!weight.some(Boolean)) return null
    const predict=trainAxes(rows,kind)
    return predict && {kind,loss,weight,read:p=>{
      const f=features(p,kind)
      return f ? predict(f) : null
    }}
  }
  function fit(groups,points) {
    const models=['neural','texture'].map(k=>validate(groups,points,k)).filter(Boolean)
    if(![0,1].every(d=>models.some(m=>m.weight[d]))) return null
    const loss=[0,1].map(d=>Math.min(...models.filter(m=>m.weight[d]).map(m=>m.loss[d])))
    function estimate(p) {
      const values=models.map(m=>m.read(p))
      return [0,1].map(d=>{
        let s=0,w=0
        for(let i=0;i<models.length;i++) if(values[i] && models[i].weight[d]) {
          const k=models[i].weight[d]
          w+=k
          s+=k*values[i][d]
        }
        return w ? s/w : NaN
      })
    }
    return {estimate,loss,kinds:models.map(m=>m.kind)}
  }
  // Outer corners and the four text marks give four independent vertical
  // spans at fixed X. Estimate a multiplier without using cards or answers.
  // Require agreement across columns, and verify improvements by leaving
  // each column out of the multiplier calculation in turn.
  function verticalGain(groups,points,project) {
    const pairs=[]
    for(const [i,[x,y]] of points.entries()){
      if(y>=0)continue
      const j=points.findIndex(([u,v])=>u===x && v===-y)
      if(j<0)continue
      const series=[i,j].map(k=>groups[k].map(p=>project(p)[1]).filter(Number.isFinite))
      if(series.some(s=>s.length<4))continue
      const [a,b]=series.map(median)
      const spread=series.map(s=>1.4826*median(s.map(z=>Math.abs(z-median(s)))))
      if(!(a<0 && b>0 && b-a>4*Math.max(...spread)))continue
      pairs.push({a,b,y,slope:(b-a)/(-2*y)})
    }
    if(pairs.length<3)return 1
    const slope=median(pairs.map(p=>p.slope))
    if(slope<.32 || slope>.91)return 1
    let improved=0
    for(const pair of pairs){
      const {a,b,y}=pair
      const fit=median(pairs.filter(p=>p!==pair).map(p=>p.slope))
      const error=g=>Math.abs(a*g-y)+Math.abs(b*g+y)
      if(Math.abs(pair.slope/slope-1)<.26 && error(1/fit)<error(1)*.8)improved++
    }
    return improved>=3 ? Math.min(2.6,1/slope) : 1
  }
  function enhance(base,groups,points) {
    const model=fit(groups,points)
    if(!model) return base
    const geometric=base.mode==='grid'
    // A missing vertical iris signal need not disable a validated image model.
    // Keep head, closure and calibration stability checks in both modes.
    if(!geometric && !(model.loss[0]<.3 && model.loss[1]<.42)) return base
    // The neutral position seen last best represents the current posture.
    // Only use a measured final centre if the calibration actually revisited it.
    const centers=points.map(([u,v],i)=>u===0 && v===0 ? i : -1).filter(i=>i>=0)
      .sort((i,j)=>groups[i].at(-1).timestamp-groups[j].at(-1).timestamp)
    const neutral=centers.length>1 ? groups[centers.at(-1)].map(model.estimate) : []
    const zero=[0,1].map(d=>Math.max(-.35,Math.min(.35,median(neutral.map(v=>v[d]))||0)))
    let amplitude=1
    function project(p) {
      const v=model.estimate(p)
      const a=geometric ? base.project(p) : [NaN,NaN]
      return v.map((x,d)=>{
        if(!Number.isFinite(x)) return a[d]
        const centered=x-zero[d]
        const support=Math.min(.35,model.loss[d]*.65)
        const value=Number.isFinite(a[d]) ?
          centered+Math.max(-.5,Math.min(.5,a[d]-centered))*support : centered
        return d===1 ? value*amplitude : value
      })
    }
    amplitude=verticalGain(groups,points,project)
    model.verticalGain=amplitude
    return attach(base,groups,points,model,project)
  }
  function attach(base,groups,points,model,project) {
    const geometric=base.mode==='grid'
    const sigma=[0,1].map(d=>1.4826*median(groups.map(g=>{
      const a=g.map(p=>project(p)[d]), c=median(a)
      return median(a.map(x=>Math.abs(x-c)))
    })))
    // Learn lid opening in each gaze direction. Looking down makes the
    // upper lid follow the iris, often enough to trip a global blink gate.
    const anchors=groups.map((g,i)=>({
      xy:points[i], ...Object.fromEntries(['le','re','lb','rb','faceX','faceY',
        'yaw','pitch','tilt','scale'].map(k=>[k,median(g.map(p=>p[k]))]))
    }))
    function reference(p,corrected) {
      const ref=base.reference(p)
      const point=corrected||project(p)
      if(!valid(point))return ref
      // The eye may be looking down even when the neural response is
      // compressed. Check the iris estimate independently for eyelid gating.
      const iris=geometric && Math.max(p.lb,p.rb)<.35 ? base.project(p) : null
      const down=valid(iris) ? Math.max(point[1],iris[1]) : point[1]
      if(down<.32) return ref
      const near=anchors.filter(a=>a.xy[1]>.45).sort((a,b)=>
        Math.abs(a.xy[0]-point[0])-Math.abs(b.xy[0]-point[0]))[0]
      if(!near || Math.abs(near.xy[0]-point[0])>.8) return ref
      const amount=Math.min(1,(down-.32)/.48)
      const out={...ref}
      for(const k of ['le','re']) {
        const open=Math.max(.09,ref[k]*.55,near[k])
        if(open<ref[k])out[k]+=amount*(open-ref[k])
      }
      return out
    }
    function away(p) {
      if(!base.away(p)) return false
      // A blink can remove both image features without moving the head.
      // Use the same pose limits on the open and closed frames.
      return !anchors.some(a=>
        Math.abs(p.yaw-a.yaw)<.235 && Math.abs(p.pitch-a.pitch)<.14 &&
        Math.abs(p.faceX-a.faceX)<.09 && Math.abs(p.faceY-a.faceY)<.10 &&
        Math.abs(p.tilt-a.tilt)<.15 && Math.abs(p.scale/a.scale-1)<.20)
    }
    // Save only the centre response. A later one-point update should
    // compensate a change of pose, not fit a centre-specific model error.
    const neutralSamples=groups.flatMap((g,i)=>points[i]?.every(v=>v===0)?g.map(project).filter(valid):[])
    const neutralResponse=neutralSamples.length>=4?[0,1].map(d=>median(neutralSamples.map(s=>s[d]))):null
    return {...base,neutralResponse,mode:'grid',reason:'',noisy:base.noisy||!geometric,
      baseline:geometric ? base : null, fusion:model,project,sigma,reference,away}
  }
  return {fit,enhance,train,attach}
})()
