// Learn a direct screen projection from the 512-dimensional eye encoding.
// Normalize the CNN and iris blocks separately within the current calibration.
const EyePersonal = (() => {
  'use strict'
  const valid=x=>x?.length===2 && x.every(Number.isFinite)
  const median=a=>{
    const b=a.filter(Number.isFinite).sort((x,y)=>x-y)
    return (b[(b.length-1)>>1]+b[b.length>>1])/2
  }
  const usable=p=>p?.embedding?.length===518 && valid(p.neural)
  function collect(groups,points) {
    return groups.flatMap((group,i)=>{
      const good=group.filter(usable)
      if(good.length<3 || good.length<group.length*.55)return []
      const n=Math.min(7,good.length)
      return Array.from({length:n},(_,j)=>({p:good[Math.floor((j+.5)*good.length/n)],
        target:points[i],site:i,w:1/n}))
    })
  }
  function native(rows,scale=[.4,.3]) {
    if(!globalThis.BlingGazeFit)return null
    try {
      const infer=BlingGazeFit.fit(rows.map(({p,target})=>({
        f:p.embedding,x:.5+scale[0]*target[0],y:.5+scale[1]*target[1]
      })))
      return p=>usable(p) ? infer(p.embedding)?.map((v,d)=>(v-.5)/scale[d]) : null
    } catch {return null} // calibration too flat to invert
  }
  const blocks={
    cnn:p=>p.embedding.subarray ? p.embedding.subarray(0,512) : p.embedding.slice(0,512),
    iris:p=>[p.lx,p.rx,p.ly*3,p.ry*3],
    dark:p=>[p.inkX,p.darkX,p.inkY*3,p.darkY*3],
    face:p=>[p.lookX,2*p.lookY],
    lids:p=>[p.le,p.re],
    texture:p=>p.texture,
  }
  function direct(rows,weights={cnn:1,iris:.5},penalty=.2,robust=false) {
    const total=rows.reduce((s,r)=>s+r.w,0)
    if(total<5)return null
    const parts=[]
    let length=0
    for(const [key,strength] of Object.entries(weights)){
      const read=blocks[key],values=rows.map(r=>read(r.p))
      const m=values.find(Boolean)?.length
      if(!m || values.filter(x=>x?.length===m && x.every(Number.isFinite)).length<.7*rows.length)continue
      const mean=new Float64Array(m)
      if(robust){
        for(let i=0;i<m;i++)mean[i]=median(values.map(v=>v?.[i]))
      }else for(const {p,w} of rows){
        const x=read(p)
        for(let i=0;i<m;i++)mean[i]+=w*x[i]/total
      }
      let energy=0
      for(const {p,w} of rows){
        const x=read(p)
        if(x?.length===m && x.every(Number.isFinite))
          for(let i=0;i<m;i++)energy+=w*(x[i]-mean[i])**2
      }
      if(energy>(robust?1e-7:1e-9)){
        parts.push({read,k:Math.sqrt(strength*total/energy),mean})
        length+=m
      }
    }
    function encode(p) {
      const out=new Float64Array(length)
      let j=0
      for(const {read,k,mean} of parts){
        const x=read(p)
        for(let i=0;i<mean.length;i++)out[j++]=Number.isFinite(x?.[i])?k*(x[i]-mean[i]):0
      }
      return out
    }
    let data=rows.map(r=>({...r,f:encode(r.p)}))
    if(robust){
      // A target's frame count does not change its weight. Reserve one
      // quarter for its component-wise median to limit short outliers.
      data=[...new Set(data.map(r=>r.site))].flatMap(id=>{
        const g=data.filter(r=>r.site===id)
        const f=Float64Array.from(g[0].f,(_,j)=>median(g.map(r=>r.f[j])))
        const target=[0,1].map(d=>median(g.map(r=>r.target[d])))
        return [...g.map(r=>({...r,w:.75*r.w})),{w:.25,f,target}]
      })
    }
    const map=EyeFusion.train(data,'direct',penalty)
    return map && (p=>usable(p) ? map(encode(p)) : null)
  }
  // Predict eye rotation relative to the camera position during calibration.
  // Factor out the expected screen translation before fitting so movement
  // during the sweep isn't learnt a second time as a change in eye direction.
  function compensated(rows,rich=false) {
    const center=i=>median(rows.map(r=>r.p.embedding[i]))
    const x=center(515),y=center(516),pitch=center(513)
    const shift=p=>{
      const f=p.embedding
      // WebEyeTrack estimates face origin in cm. These fixed scales are
      // priors for a webcam above a display, not physical measurements.
      return [(x-f[515])/16,(f[516]-y+.25*(f[513]-pitch)*f[517])/8]
    }
    const weights=rich?{cnn:1,iris:.42,dark:.22,face:.10,lids:.06,texture:.08}:undefined
    const predict=direct(rows.map(r=>{
      const delta=shift(r.p)
      return {...r,target:r.target.map((v,i)=>v-delta[i])}
    }),weights,.2,rich)
    return predict && (p=>{
      const v=predict(p)
      if(!v)return null
      const delta=shift(p)
      return [v[0]+delta[0],v[1]+delta[1]]
    })
  }
  // Hold out the four inner reading marks together, including every frame
  // from each visit. Refit on all sites only after choosing a projection.
  const names={adaptive:'分轴校准',rich:'双眼细节融合',direct:'双眼＋头动补偿',native:'WebEyeTrack 个人版',fusion:'原有融合',iris:'几何定位'}
  function test(estimate,groups,points,ids) {
    if(!estimate)return null
    const errors=[],axes=[[],[]]
    for(const i of ids){
      const samples=groups[i].filter(usable).map(estimate).filter(valid)
      if(samples.length<Math.max(3,groups[i].length*.55))return null
      // A compact cluster at the wrong location and jitter around the right
      // location both count as error. Sites have equal weight regardless of fps.
      const [x,y]=points[i]
      for(const d of [0,1])axes[d].push(median(samples.map(v=>Math.abs(v[d]-points[i][d]))))
      errors.push(median(samples.map(([u,v])=>Math.hypot(u-x,.55*(v-y)))))
    }
    const rms=a=>Math.sqrt(a.reduce((s,x)=>s+x*x,0)/a.length)
    return {errors,score:rms(errors),loss:axes.map(rms)}
  }
  // Calibrate each axis independently against marks outside the training
  // set. Use an immutable blend throughout the session. Never substitute
  // a different coordinate system for a single lost image.
  function split(groups,points,validation,labels,full=groups,targets=points){
    const train=(g,xy)=>[EyeProjection.learn(g,xy),compensated(collect(g,xy))]
    const estimators=train(groups,points)
    if(!estimators.every(Boolean))return null
    const probes=validation.map((_,i)=>i)
    const results=estimators.map(fn=>test(fn,validation,labels,probes))
    if(!results.every(Boolean))return null
    const weights=[0,1].map(d=>{
      // The regression has better vertical transfer in development tests.
      // Two clear personal measurements override this weak population prior.
      const [a,b]=results.map(r=>r.loss[d])
      const prior=d===0?.55:.3
      const stable=prior/(.008+a*a),ridge=(1-prior)/(.008+b*b)
      return stable/(stable+ridge)
    })
    function combine([a,b]){
      if(!a || !b)return null
      return p=>{
        const x=a(p),y=b(p)
        if(!valid(x)||!valid(y))return null
        return weights.map((w,d)=>x[d]*w+y[d]*(1-w))
      }
    }
    const trial=combine(estimators)
    const project=full===groups ? trial : combine(train(full,targets))
    return project && {project,trial,weights}
  }
  function fit(base,fusion,groups,points) {
    if(groups.length!==13 || !groups.some(g=>g.some(usable)))return fusion
    const outer=[0,1,2,3,4,5,6,11], inner=[7,8,9,10]
    const g=outer.map(i=>groups[i]), xy=outer.map(i=>points[i])
    const rows=collect(g,xy)
    if(new Set(rows.map(r=>r.site)).size<7)return fusion
    const adaptive=split(g,xy,inner.map(i=>groups[i]),inner.map(i=>points[i]),groups,points)
    const trial=EyeFusion.enhance(EyeInput.calibrate(g),g,xy)
    const candidates={adaptive:adaptive?.trial,direct:compensated(rows),rich:compensated(rows,true),native:native(rows),
      fusion:trial.mode==='grid' && trial.project}
    const scores={}
    for(const [key,map] of Object.entries(candidates)){
      const result=test(map,groups,points,inner)
      if(result)scores[key]=result
    }
    const all=collect(groups,points),engines={}
    for(const [key,map] of [['adaptive',adaptive?.project],['direct',compensated(all)],['rich',compensated(all,true)],['native',native(all)]]){
      if(!map || !scores[key] || scores[key].score>.6)continue
      // Map each physical observation once, including the eyelid check.
      const cache=new WeakMap()
      const project=p=>{
        if(!cache.has(p)){
          const v=map(p)
          cache.set(p,valid(v)?v:[NaN,NaN])
        }
        return cache.get(p)
      }
      const model={kinds:['neural'],engine:key,loss:scores[key].loss}
      const profile=EyeFusion.attach(base,groups,points,model,project)
      if(profile.sigma.every(Number.isFinite))engines[key]=profile
    }
    if(!Object.keys(engines).length)return fusion
    if(fusion.mode==='grid'){
      engines.fusion=fusion
      if(!fusion.fusion)engines.fusion={...fusion,engineLabel:names.iris}
    }
    if(base.mode==='grid' && fusion!==base)engines.iris=base
    const eligible=Object.keys(engines).filter(key=>scores[key])
    if(!eligible.length)return fusion
    // Prefer the independent axes on close scores. Permit a markedly
    // stronger full-screen projection to win on this particular face.
    let engine=eligible[0]
    for(const key of eligible.slice(1)){
      const a=scores[engine],b=scores[key]
      if((b.score+.018<a.score*.88 && b.errors.filter((v,i)=>v<a.errors[i]).length>=3)
          || (a.score>.38 && b.score<a.score))engine=key
    }
    if(scores[engine].score>.52)return fusion
    return {...engines[engine],engine,engines:Object.keys(engines).length>1?engines:null}
  }
  return {direct,compensated,native,collect,fit,names,split}
})()
