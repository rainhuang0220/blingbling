// Independent calibration check for one camera session. This stage sees
// five fixation targets. Practice trials are a separate holdout and have
// no path back to fit, repair or model selection.
const EyeField=(()=>{
  'use strict'
  function median(a){
    const v=a.slice().sort((x,y)=>x-y)
    return (v[v.length>>1]+v[(v.length-1)>>1])/2
  }
  const axes=[0,1]
  function measure({goal,samples,seen},units){
    if(!seen || samples.length<Math.max(5,.6*seen))return null
    const observed=axes.map(d=>median(samples.map(z=>z[d])))
    const width=axes.map(d=>1.4826*median(samples.map(z=>Math.abs(z[d]-observed[d])))*units[d])
    const error=Math.hypot(...axes.map(d=>units[d]*(observed[d]-goal[d])))
    return {observed,goal,width,error,spread:Math.hypot(...width),spreadY:width[1],coverage:samples.length/seen}
  }
  function evaluate(model,units){
    const rows=model.sites.map(s=>measure(s,units))
    if(rows.length!==5 || !rows.every(Boolean))return null
    // Both columns must distinguish the two reading rows. A model with
    // a precise horizontal signal alone must not win a weighted average.
    const pairing=[[[1,3],[4,2]],[[1,4],[3,2]]]
    for(const d of axes)for(const [a,b] of pairing[d]){
      const delta=rows[b].observed[d]-rows[a].observed[d]
      const required=rows[b].goal[d]-rows[a].goal[d]
      if(delta<.28*required || delta*units[d]<2*(rows[b].width[d]+rows[a].width[d]))return null
    }
    const proposal=EyeCalibration.repair(rows,units,{})
    function rate(repair){
      const gain=repair?.scale||[1,1],offset=repair?.offset||[0,0]
      const loss=rows.map((r,i)=>{
        const residual=axes.map(d=>Math.abs(r.observed[d]*gain[d]+offset[d]-r.goal[d]))
        const scatter=axes.map(d=>r.width[d]*gain[d])
        // Bound the worst residual, including the centre. Models that
        // need extreme amplification or lose most frames cannot compete.
        if(residual[0]>.32 || residual[1]>.42 || scatter[0]>.22*units[0] || scatter[1]>.30*units[1])return Infinity
        const held=repair ? repair.held[i] : r.error
        return held+.65*Math.hypot(...scatter)+80*(1-r.coverage)
      })
      const cost=.50*median(loss)+.25*Math.max(...loss)+.25*loss.reduce((a,b)=>a+b)/5
      const complexity=repair ? 4+9*gain.reduce((s,v)=>s+Math.abs(Math.log(v)),0) : 0
      return {cost:cost+complexity,loss,key:model.key,repair,current:model.current}
    }
    const options=[rate(null)]
    if(proposal)options.push(rate(proposal))
    return options.filter(r=>isFinite(r.cost)).sort((a,b)=>a.cost-b.cost)[0]||null
  }
  function pick(models,units){
    const scored=models.map(m=>evaluate(m,units)).filter(Boolean).sort((a,b)=>a.cost-b.cost)
    const current=scored.find(m=>m.current)
    const single=current && current.cost<=scored[0].cost+5 ? current : scored[0]
    // A strong horizontal signal does not imply a strong vertical one.
    // Require paired frames, substantial gains on both sides and a
    // conservative margin over the best single engine. Freeze the pair
    // before any of the English or translation trials become visible.
    let best=null
    for(const x of models)for(const y of models){
      if(x===y || !x.source || !y.source || !x.sites.every(s=>s.times) || !y.sites.every(s=>s.times))continue
      const sites=x.sites.map((a,i)=>{
        const b=y.sites[i],samples=[]
        const same=new Map(b.times.map((t,j)=>[t,b.samples[j][1]]))
        for(const [j,t] of a.times.entries())if(same.has(t))samples.push([a.samples[j][0],same.get(t)])
        return {goal:a.goal,samples,seen:Math.max(a.seen,b.seen)}
      })
      if(sites.some(s=>s.samples.length<.75*s.seen))continue
      const mix=evaluate({key:'paired',sites},units)
      if(!mix || best && mix.cost>=best.cost)continue
      if(!single && mix.cost>62)continue
      if(single && (mix.cost+12>.80*scored[0].cost ||
        mix.loss.filter((v,i)=>v+5<scored[0].loss[i]).length<3 ||
        mix.loss.some((v,i)=>v>scored[0].loss[i]+12)))continue
      best={...mix,pair:[x.key,y.key]}
    }
    return best||single||null
  }
  function combine(x,y){
    const reference=y.reference
    const needsNetwork=x.fusion?.engine || y.fusion?.engine
    const base=y.fusion ? y : x
    return {...base,engine:'paired',engineLabel:'双轴组合',reference,
      neutralResponse:[x.neutralResponse?.[0]||0,y.neutralResponse?.[1]||0],
      fusion:{engine:needsNetwork?'paired':null,kinds:['paired']},
      sigma:[x.sigma?.[0]||.115,y.sigma?.[1]||.21],
      away:p=>x.away(p)||y.away(p),
      project(p){
        const a=x.project(p),b=y.project(p)
        return Number.isFinite(a?.[0]) && Number.isFinite(b?.[1])?[a[0],b[1]]:[NaN,NaN]
      }}
  }
  // Track the entire test, not just frames on which a choice happened.
  // Retain only counters, timings and aggregate error, never eye features.
  class Trials {
    constructor(){this.rows=[]}
    start(goal,kind){
      this.live={goal,kind,frames:0,missing:0,seen:0,inside:0,ready:0,lost:0,relit:0,errors:[],vertical:[],horizontal:[],first:null,
        wrongFirst:false,offTarget:false,blank:false,interrupted:0,closed:0,peakGap:0}
      this.last=null
      this.windowStart=null
      this.previous=false
      this.dark=false
    }
    paint(previous,next){
      const r=this.live
      if(!r || previous===next)return
      if(previous===r.goal && next<0)this.dark=true
      if(next>=0){
        if(this.dark && next===r.goal)r.relit++
        this.dark=false
      }
    }
    sample(event,preview,now,point,target,hit,elapsed,age=elapsed){
      const r=this.live
      if(!r)return
      if(preview){
        if(event.confirmable || event.choose)r.blank=true
        return
      }
      r.frames++
      const access=r.access??={runs:0,longestMs:0,afterMs:0,retry:0,firstInside:null,firstReady:null,
        edge:[0,0,0,0],outside:0}
      if(event.miss==='unlocked')access.retry++
      if(event.confirmable && event.idx===r.goal && !event.noFrame && !event.interrupted){
        if(this.windowStart===null || now-this.last>=300){
          this.windowStart=now
          access.runs++
        }
        access.firstReady??=Math.round(elapsed)
        access.longestMs=Math.max(access.longestMs,Math.round(now-this.windowStart))
      }else this.windowStart=null
      if(access.firstReady!==null && Number.isFinite(elapsed))
        access.afterMs=Math.max(0,Math.round(elapsed-access.firstReady))
      if(event.interrupted)r.interrupted++
      if(event.noFrame){r.missing++;return}
      if(this.last!==null)r.peakGap=Math.max(r.peakGap,Math.round(now-this.last))
      this.last=now
      if(event.miss || event.choose)r.closed++
      if(event.confirmable){
        if(r.first===null){r.first=Math.round(elapsed);r.wrongFirst=event.idx!==r.goal}
        if(event.idx!==r.goal)r.offTarget=true
      }
      if(!point || event.paused || event.interrupted)return
      r.seen++
      if(age>=480 && target){
        r.errors.push(Math.hypot(point.px-target.x,point.py-target.y))
        r.vertical.push(point.py-target.y)
        r.horizontal.push(point.px-target.x)
        const box=target.box
        if(box && hit!==r.goal){
          access.outside++
          const edge=[point.px<box.left,point.px>=box.right,point.py<box.top,point.py>=box.bottom]
          edge.forEach((flag,i)=>{if(flag)access.edge[i]++})
        }
      }
      if(hit===r.goal){
        access.firstInside??=Math.round(elapsed)
        r.inside++
        if(event.confirmable && event.idx===r.goal)r.ready++
        if(this.previous && event.owner!==r.goal)r.lost++
      }
      this.previous=event.owner===r.goal && hit===r.goal
    }
    finish(outcome){
      const {errors,vertical,horizontal,...data}=this.live
      this.rows.push({...data,outcome,medianPx:errors.length>=3?Math.round(median(errors)):null,
        dxPx:horizontal.length>=3?Math.round(median(horizontal)):null,
        dyPx:vertical.length>=3?Math.round(median(vertical)):null})
      this.live=null
    }
    result(){
      const rows=this.rows
      const total=k=>rows.reduce((s,r)=>s+Number(r[k]),0)
      const errors=rows.map(r=>r.medianPx).filter(Number.isFinite)
      const bySite=Object.fromEntries(['英文','翻译','字母'].map(kind=>{
        const set=rows.filter(r=>r.kind===kind)
        return [kind,[set.filter(r=>r.outcome==='hit').length,set.length]]
      }))
      const signed=side=>{
        const group=rows.filter(r=>(r.goal>>1)===side && Number.isFinite(r.dyPx))
        return group.length===4?Math.round(median(group.map(r=>r.dyPx))):null
      }
      return {rows,bySite,seen:total('seen'),frames:total('frames'),missing:total('missing'),
        inside:total('inside'),ready:total('ready'),topDy:signed(0),bottomDy:signed(1),
        interrupted:total('interrupted'),lost:total('lost'),relit:total('relit'),wrongFirst:total('wrongFirst'),
        offTarget:total('offTarget'),blank:total('blank'),maxGap:Math.max(0,...rows.map(r=>r.peakGap)),
        medianPx:errors.length && errors.length===rows.length?Math.round(median(errors)):null}
    }
  }
  // Measure both projections on exactly the same open frames. Only
  // aggregate, per-word distances survive. These are diagnostics and
  // have no route back to the fitted parameters or to the quiz state.
  class MotionCheck {
    constructor(){this.words=[]}
    sample(i,moved,a,b){
      if(!Number.isFinite(a+b))return
      this.words[i]??=[]
      this.words[i].push([a,b,moved])
    }
    perWord(){
      return Array.from({length:8},(_,i)=>axes.map(d=>this.words[i]?.length>=3?
        Math.round(median(this.words[i].map(v=>v[d]))):null))
    }
    report(){
      const rows=this.words.filter(r=>r.length>=3).map(r=>[
        median(r.map(s=>s[0])),median(r.map(s=>s[1])),r.filter(s=>s[2]).length>=r.length/2
      ])
      const changed=rows.filter(r=>r[2])
      const value=d=>changed.length?Math.round(median(changed.map(r=>r[d]))):null
      const off=value(0),on=value(1)
      const worse=changed.length>=2 && on>off+14 && changed.filter(([a,b])=>b>a+8).length>changed.length/2
      return {tested:rows.length,changed:changed.length,off,on,worse}
    }
  }
  // Only explicit marks are labelled. No display or scorer can train
  // these functions with a choice, a marked word or a guessed fixation.
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
  const pointOK=v=>v?.length===2 && v.every(Number.isFinite)
  function anchor(points,units,min=4,vertical=1){
    const rows=points.filter(pointOK)
    if(rows.length<min)return null
    const mid=axes.map(d=>median(rows.map(z=>z[d])))
    const spread=axes.map(d=>1.4826*median(rows.map(z=>Math.abs(z[d]-mid[d]))))
    const half=rows.length>>1
    const step=axes.map(d=>Math.abs(median(rows.slice(0,half).map(z=>z[d]))-
      median(rows.slice(-half).map(z=>z[d]))))
    const valid=axes.map(d=>spread[d]<(d?.24:.14) &&
      step[d]<=Math.max(d?.21:.13,2.6*spread[d]))
    return {mid,spread,valid,shift:axes.map(d=>{
      if(!valid[d] || Math.abs(mid[d])>(d?Math.min(1.62,1.16*vertical):.68))return null
      const noise=Math.max(9/units[d],1.25*spread[d]/Math.sqrt(half))
      return Math.sign(mid[d])*Math.max(0,Math.abs(mid[d])-noise)
    })}
  }
  function verticalRange(sites,units) {
    const m=sites.map(s=>anchor(s,units))
    if(m.length!==3 || m.some(r=>!r?.valid[1]))return null
    const [top,bottom,center]=m.map(r=>r.mid[1])
    const up=center-top,down=bottom-center
    if(Math.min(up,down)<.24 || Math.max(up,down)>1.63 ||
       Math.min(up,down)<.52*Math.max(up,down))return null
    const response=(bottom-top)/1.84
    if(response<.36||response>1.64||Math.abs(response-1)<.12 ||
       m.some(r=>r.spread[1]>.22*response))return null
    // Both rows must agree with a common scale. Compare around the
    // separately measured centre so pure translation cannot increase gain.
    const gain=clamp(1/response,.72,1.95)
    if([up,down].some(v=>Math.abs(v*gain-.92)+.025>Math.abs(v-.92)))return null
    return gain
  }
  // Same coordinate system as screenPoint(). The first two sites are the
  // existing gesture prompts. The other sites are open-eye blue marks.
  // Never infer a target position from a question, word, or chosen card.
  const readingSites=[[0,-.92],[0,.92],[0,0],[-.625,-.94],[.625,.94],[.625,-.94],[-.625,.94]]
  const recheckSites=[[.38,.71],[-.38,-.71]]
  function visit(points,times,units){
    // If an early look was unsteady, estimate the last complete
    // fixation, not the saccade that preceded it.
    if(times.at(-1)-times[0]>930){
      const k=times.findIndex(t=>t>=times.at(-1)-860)
      if(k>0 && points.length-k>=5){
        points=points.slice(k)
        times=times.slice(k)
      }
    }
    // Weight by time windows, so a short burst does not dominate a visit.
    const bins=new Map()
    let start,last=-Infinity,n=0
    for(const [i,z] of points.entries()){
      const t=times[i]
      if(!pointOK(z)||!Number.isFinite(t)||t<=last)continue
      start??=t
      last=t
      n++
      const k=Math.floor((t-start)/130)
      if(!bins.has(k))bins.set(k,[])
      bins.get(k).push(z)
    }
    if(n<4 || last-start<405 || bins.size<4)return null
    const mid=[...bins.values()].map(group=>axes.map(d=>median(group.map(v=>v[d]))))
    const a=anchor(mid,units)
    const spread=axes.map(d=>Math.max(a.spread[d],
      .72*1.4826*median(points.filter(pointOK).map(z=>Math.abs(z[d]-a.mid[d])))))
    return {...a,spread}
  }
  function readingSettled(points,times,units){
    const r=visit(points,times,units)
    return r && r.valid.every(Boolean) && r.spread[0]<.15 && r.spread[1]<.19
  }
  function readingMap(sites,times,units,current=[1,1]){
    const rows=readingSites.map((_,i)=>visit(sites[i]||[],times[i]||[],units))
    const fit=d=>{
      const stop=reason=>({gain:1,pivot:0,reason})
      const ok=r=>r?.valid[d] && r.spread[d]<(d?.25:.15)
      const pairs=d?[[3,6],[5,4]]:[[3,5],[6,4]]
      const limit=d?.245:.155,extent=d?.94:.625
      let conflict=false
      const measures=pairs.map(([a,b])=>{
        const A=rows[a],B=rows[b]
        if(!A||!B)return null
        if(!ok(A)||!ok(B)){conflict=true;return null}
        const low=A.mid[d],high=B.mid[d]
        const radius=(high-low)/2,mid=(low+high)/2,noise=Math.max(A.spread[d],B.spread[d])
        if(radius<Math.max(.265*extent,1.95*noise) || radius>1.8*extent){conflict=true;return null}
        return {radius,mid,noise,low,high}
      })
      if(conflict)return stop('conflict')
      if(measures.some(s=>!s))return stop('coverage')
      const [a,b]=measures
      const matches=(a,b)=>Math.abs(a-b)<Math.max(.075,.32*Math.min(a,b))
      if(!matches(a.radius,b.radius))return stop('conflict')
      const radius=(a.radius+b.radius)/2,noise=Math.max(a.noise,b.noise)
      const response=radius/extent
      // Check for drift, horizontal/vertical coupling and changed posture.
      // A centre can be reconstructed from opposite corners ONLY if both
      // pairs identify the same origin. Never fit an unconstrained warp.
      const center=rows[2],hasCenter=ok(center)
      const mid=(a.mid+b.mid)/2
      if(Math.abs(a.mid-b.mid)>Math.min(d?.34:.21,radius*.54) ||
        hasCenter && Math.abs(center.mid[d]-mid)>Math.min(d?.32:.20,radius*.52))return stop('drift')
      const pivot=hasCenter?median([a.mid,b.mid,center.mid[d]]):mid
      if(Math.abs(pivot)>(d?1.14:.64))return stop('drift')
      const bias=Math.abs(pivot)*units[d]>=12?pivot:0
      const result={gain:1,pivot:bias,reason:'center',response,
        skew:Math.abs(a.mid-b.mid)>Math.max(d?.17:.085,1.8*noise,24/units[d]),
        scaleCheck:Math.abs(radius-extent)>Math.max(d?.065:.042,noise,13/units[d])}
      // The centre-line marks contain no lateral displacement, so they
      // cannot validate a change in horizontal scale after a head move.
      if(!d)return result
      if(Math.abs(1-response)<.102)return result
      // Estimate scale on ONE side and check it on the other. Then swap.
      // Shrink noisy estimates towards unity. Bound the *output* noise.
      const high=Math.min(2.4,4.85/current[d],limit/Math.max(noise,.001))
      const low=Math.max(.68,.44/current[d])
      if(high<low)return {...result,reason:'noise'}
      const solve=r=>clamp(extent/(r+Math.sign(extent-r)*Math.min(Math.abs(extent-r)*.30,.015*extent+.24*noise)),low,high)
      const improves=(g,test)=>[test.low,test.high].every(v=>{
        const x=Math.abs(v-pivot)
        return Math.abs(x*g-extent)+.019<Math.abs(x-extent) && Math.abs(x*g-extent)<limit*1.5
      })
      const gain=solve(radius)
      if(Math.abs(1-gain)<.075 || !improves(solve(a.radius),b) || !improves(solve(b.radius),a) ||
         !measures.every(s=>improves(gain,s)))return {...result,reason:'validation'}
      const vertical=rows.slice(0,2)
      if(vertical.every(ok)){
        const measured=(vertical[1].mid[1]-vertical[0].mid[1])/1.84
        const degrades=Math.abs(measured*gain-1)>Math.abs(measured-1)+.04
        if(degrades || Math.abs(measured-response)>Math.max(.145,.36*response)){
          // Earlier, independent open-eye observations disagree. Only
          // permit the frozen transform if new marks at a different
          // height corroborate both sides. No refitting to these marks.
          if(sites.length===7)return {...result,reason:'conflict',repeat:true}
          const held=recheckSites.every(([,y],i)=>{
            const r=visit(sites[i+7]||[],times[i+7]||[],units)
            if(!ok(r)||r.spread[d]*gain>.245)return false
            const raw=r.mid[d]-pivot,loss=Math.abs(raw*gain-y)
            return loss<.26 && loss+.02<Math.abs(raw-y)
          })
          if(!held)return {...result,reason:'conflict'}
        }
      }
      return {...result,gain,reason:'scaled'}
    }
    const map=axes.map(fit)
    // If one column could not be sampled, a complete and stable central
    // probe is still useful. Never overrule contradictory column signals.
    if(map[1].reason==='coverage'){
      const old=verticalRange(sites.slice(0,3),units)
      const consistent=old && rows.slice(0,3).every(r=>r?.valid[1]) && rows.slice(3).every((r,k)=>{
        if(!r)return true
        const delta=r.mid[1]-rows[2].mid[1],goal=readingSites[k+3][1]
        return r.valid[1] && r.spread[1]*old<.24 && Math.abs(delta*old-goal)<.32 &&
          Math.abs(delta*old-goal)+.02<Math.abs(delta-goal)
      })
      if(consistent && (rows[3]||rows[5]) && (rows[4]||rows[6])){
        const gain=clamp(old,.44/current[1],3.5/current[1])
        if(Math.abs(gain-1)>.075 && (gain-1)*(old-1)>0)
          map[1]={gain,pivot:0,reason:'central'}
      }
    }
    return map
  }
  function reviewReason(map){
    if(map.some(m=>m.skew))return 'cross'
    if(map[0].reason!=='center' || map[0].scaleCheck || map[1].scaleCheck && map[1].gain===1)return 'range'
    return null
  }
  // Do not discard a clean final fixation just because the user was still
  // settling in the first few hundred milliseconds. Never reduce the
  // four-frame minimum or transfer calibration between questions.
  function readingAnchor(points,times,units,vertical,map){
    const base=anchor(points,units,4,vertical)
    if(!base || base.shift.every(v=>v!==null))return base
    // A shift relative to the old origin may still be in the measured
    // range, even if it is far from the new one after magnification.
    // Validate it in original coordinates and convert it back once.
    if(map && times.at(-1)-times[0]>=360){
      const raw=points.map(p=>p.map((v,d)=>v/map[d].gain+map[d].pivot))
      const check=anchor(raw,units)
      for(const d of axes)if(base.shift[d]===null && check?.valid[d]){
        const {gain,pivot}=map[d]
        // Bound the distance from either measured origin before
        // magnification. Rely on a longer, coherent fixation to handle
        // larger postural shifts, even when the old centre was offset.
        const relative=check.mid[d]-pivot
        const reliable=points.length>=6 && times.at(-1)-times[0]>=485 &&
          check.spread[d]<(d?.125:.085) && base.spread[d]<(d?.30:.14)
        // The projected spread is amplified. Check temporal agreement
        // separately before accepting an otherwise invalid centre.
        if(!base.valid[d]){
          const half=points.length>>1
          if(!d || half<4 || !reliable || times.at(-1)-times[0]<810 ||
             times[half-1]-times[0]<205 || times.at(-1)-times.at(-half)<205)continue
          const a=median(points.slice(0,half).map(p=>p[d]))
          const b=median(points.slice(-half).map(p=>p[d]))
          if(Math.abs(a-b)>.20)continue
        }
        if(reliable && Math.abs(relative)<=(d?1.16:.68)){
          const noise=Math.max(9/units[d],1.25*base.spread[d]/Math.sqrt(points.length>>1))
          base.shift[d]=Math.sign(relative)*Math.max(0,Math.abs(relative)*gain-noise)
        }else if(check.shift[d]!=null && base.spread[d]<(d?.20:.12)){
          base.shift[d]=gain*(check.shift[d]-pivot)
        }
      }
    }
    const start=times.findIndex(t=>t>=times.at(-1)-535)
    if(start<=0 || times.at(-1)-times[start]<225)return base
    const tail=anchor(points.slice(start),units,4,vertical)
    if(!tail)return base
    for(const d of axes)if(base.shift[d]===null && tail.shift[d]!==null &&
      tail.spread[d]<(d?.15:.095))base.shift[d]=tail.shift[d]
    return base
  }
  // Measure only uninterrupted, recent frames while the centre mark
  // is visible. Time matters independently of arrival count.
  function checkedAnchor(rows,times,end,units,vertical=1,map){
    if(times.length<4 || end-times.at(-1)>280)return null
    let i=times.length-1
    while(i>0 && times[i]-times[i-1]<=280)i--
    if(times.length-i<4 || times.at(-1)-times[i]<225)return null
    return readingAnchor(rows.slice(i),times.slice(i),units,vertical,map)
  }
  function poseChange(times,poses,end){
    const early=[],late=[]
    for(const [j,t] of times.entries()){
      const h=poses[j]
      if(h?.every(Number.isFinite))(t<end?early:late).push(h)
    }
    if(early.length<4||late.length<4)return null
    return Math.hypot(...early[0].map((_,i)=>median(early.map(h=>h[i]))-median(late.map(h=>h[i]))))
  }
  // A whole-window median is biased toward the old seat if the
  // reader moves just before the mark disappears. Require independent
  // movement of the head and the projection before extending the cue.
  function lateMove({times,poses,rows},probe=false){
    const n=times.length
    if(n<4 || !poses.every(p=>p?.length===6 && p.every(Number.isFinite)))return null
    const mid=g=>g[0].map((_,d)=>median(g.map(p=>p[d])))
    const dist=(a,b)=>Math.hypot(...a.map((v,d)=>v-b[d]))
    // At low FPS a late move may cover just one or two samples.
    // They may request extra observations, never set the origin.
    for(let count=3;count>=(probe?1:3);count--){
      if(n-count<3)continue
      const recent=poses.slice(-count),ref=mid(recent)
      if(recent.some(p=>dist(p,ref)>.36))continue
      let start=n-count
      while(start>3 && dist(poses[start-1],ref)<=.36)start--
      if(times[start-1]-times[0]<125 ||
         dist(mid(poses.slice(0,start)),ref)<(count===1?.80:.62))continue
      const before=mid(rows.slice(0,start)),after=mid(rows.slice(start))
      const diff=Math.max(Math.abs(before[0]-after[0])/.13,Math.abs(before[1]-after[1])/.21)
      if(diff<=(count===1?1.25:1))continue
      if(!probe && (n-start<3 || times.at(-1)-times[start]<60))continue
      return times[start]
    }
    return null
  }
  // A delay to rescue X must not overwrite a stable Y (and vice
  // versa). A substantial head move during the delay changes origin.
  function resolveAnchor(first,all,last,move){
    // Also replace an axis that failed on the first pass. Mixing
    // samples from the two poses can otherwise revive a rejected value.
    if(move!=null && move>=.65)return last
    if(!first||!all)return all
    const shift=all.shift.slice()
    for(const d of axes){
      const a=first.shift[d],b=last?.shift[d]
      if(a==null || !first.valid[d] || first.spread[d]>=(d?.145:.09))continue
      if(move!=null && move>.25 && b!=null && Math.abs(a-b)>(d?.21:.13)){shift[d]=null;continue}
      shift[d]=a
    }
    return {...all,shift}
  }
  // Blue marks only. Keep at most three summarized neutral observations in
  // memory for this calibration. Never add practice words or quiz frames.
  const poseMid=group=>group[0].map((_,k)=>median(group.map(h=>h[k])))
  const poseDistance=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]))
  function neutralRefs(sites,times,poses,units,map){
    const out=[]
    for(const i of [2,7,12]){
      if(!sites[i] || !poses[i]?.length || poses[i].length!==sites[i].length ||
          !poses[i].every(h=>h?.length===6 && h.every(Number.isFinite)))continue
      const v=visit(sites[i],times[i],units)
      if(!v?.valid[0] || v.spread[0]>.073)continue
      const pose=poseMid(poses[i])
      if(median(poses[i].map(h=>poseDistance(h,pose)))>.16)continue
      out.push({pose,x:(v.mid[0]-map[0].pivot)*map[0].gain})
    }
    return out
  }
  function neutralAt(refs,a){
    if(!refs || refs.length<2 || a.changedAt!=null || a.poses.length<4 ||
       !a.poses.every(h=>h?.length===6 && h.every(Number.isFinite)))return null
    const pose=poseMid(a.poses.slice(-5))
    const matches=refs.filter(r=>poseDistance(r.pose,pose)<.28).map(r=>r.x)
    if(matches.length<2 || Math.max(...matches)-Math.min(...matches)>.10)return null
    return median(matches)
  }
  function verifyNeutral(refs,a,use,units){
    if(use?.[0]==null || Math.abs(use[0])<Math.max(.18,90/units[0]))return false
    const origin=neutralAt(refs,a)
    return origin!==null && Math.abs(use[0]-origin)>.19
  }
  function settleNeutral(refs,a,use,units){
    if(!a.extended || !verifyNeutral(refs,a,use,units))return use
    const cut=a.end-a.extended
    const i=a.times.findIndex(t=>t>=cut)
    const move=poseChange(a.times,a.poses,cut)
    if(move==null || move>.22 || i<4 || a.times.length-i<5)return use
    // A late, stationary return to a previously measured position can
    // disambiguate a large first-window shift. Never transfer that old
    // position directly, or override a coherent new centre.
    const tail=checkedAnchor(a.rows.slice(i),a.times.slice(i),a.end,units)
    const x=tail?.shift[0]
    if(x==null || tail.spread[0]>.066 || Math.abs(x-use[0])<.16 ||
        Math.abs(tail.mid[0]-neutralAt(refs,a))>.085)return use
    return [x,use[1]]
  }
  function localOrigin(study,center,measurement){
    if(!study || !measurement)return null
    // An uncertain X should not erase a valid Y fix if X is still
    // close to the expected neutral point on the calibrated surface.
    if(measurement.shift[0]==null && !(Math.abs(measurement.mid[0])<.07 &&
         measurement.spread[0]<.16 && study.stable))return null
    if(center?.shift[1]!=null)return center.shift[1]
    // When Y passes in neither coordinate system, an unstable gaze
    // cannot define a new origin. Reuse a well-supported neutral value
    // only if the current cues still straddle it.
    if(center && study.stable && Math.abs(center.mid[1]-study.origin)<.115 &&
        center.spread[1]<.31 && Math.abs(study.origin)<.75)return study.origin
    return null
  }
  // A second pass is only requested when the two columns do not
  // transfer, or the head coach found a change of origin. Two centres
  // bracket each pass. The second pass reverses order and changes both
  // eccentricities. No target here is an answer or a practice word.
  const localSites=[[0,0],[-.54,.83],[.54,-.83],[.54,.83],[-.54,-.83],[0,0]]
  const directions=[[3,11],[5,9],[6,8],[4,10]]
  const controls=[...readingSites,...localSites]
  // On each side we have both an upper and a lower mark. Their
  // separation estimates vertical sensitivity; their midpoint measures
  // leakage from horizontal gaze into Y. Only allow the two terms to
  // vary linearly across X, and cap extrapolation outside the probes.
  function tiltFit(data,current,prior){
    if(data.some(o=>!o?.lateral || o.scatter>.185))return null
    const columns=[0,1].map(j=>{
      const a=data[j],b=data[j+2]
      const s=(b.y-a.y)/(b.target-a.target)
      const noise=Math.max(a.scatter,b.scatter)
      const x=(a.x+b.x)*.5,mid=(a.y+b.y)*.5
      if(s<.28 || s>1.75 || s<2.45*noise || Math.abs(a.x-b.x)>.23 ||
         Math.abs(mid)>.61 || (j?x:-x)<.285)return null
      return {x,s,mid,noise}
    })
    const [l,r]=columns
    if(!l||!r)return null
    const width=(r.x-l.x)*.5,noise=Math.max(l.noise,r.noise)
    if(width>1.05 || Math.abs(l.x+r.x)>.36*width || Math.abs(l.mid+r.mid)>.315)return null
    const shear=.47*(r.mid-l.mid),gradient=.47*(r.s-l.s)
    if(Math.abs(shear)<Math.max(.095,noise) && Math.abs(gradient)<Math.max(.13,noise*1.25))return null
    const scale=.94*(l.s+r.s)*.5+.06/prior
    const low=Math.max(.62,.44/current),high=Math.min(2.45,4.85/current,.245/Math.max(noise,.001))
    if(high<low || scale<1.1*Math.abs(gradient)+.14)return null
    return {width,shear,gradient,scale,low,high}
  }
  function tilted(x,y,m){
    const u=clamp(x/m.width,-1.1,1.1)
    return (y-m.shear*u)*clamp(1/(m.scale+m.gradient*u),m.low,m.high)
  }
  function tiltCheck(obs,current,prior,units){
    const halves=axes.map(k=>tiltFit(obs.map(pair=>pair[k]),current,prior))
    const [a,b]=halves
    if(!a||!b || Math.abs(a.shear-b.shear)>.16 || Math.abs(a.gradient-b.gradient)>.17 ||
       Math.abs(a.scale-b.scale)>.2)return null
    // Each set of coefficients must transfer to the other visit.
    const errors=[],tests=[]
    for(const pair of obs)for(const [k,o] of pair.entries()){
      const m=halves[1-k]
      const y=tilted(o.x,o.y,m)
      const noise=tilted(o.x,o.y+o.scatter,m)-y
      const before=Math.abs(o.y*prior-o.target),after=Math.abs(y-o.target)
      if(after>.31 || after>before+.088 || noise>.255)return null
      errors.push(after+.32*noise+.14*o.uncertainty)
      tests.push([before,after])
    }
    const rms=d=>Math.sqrt(tests.reduce((s,t)=>s+t[d]**2,0)/tests.length)
    if(rms(1)>.76*rms(0)||(rms(0)-rms(1))*units[1]<10 ||
       tests.filter(([p,q])=>p>q+.04).length<4)return null
    // A slope at the smaller radius is not the displacement at the
    // outer text. Combine in units per X and clip beyond the wider pass.
    const width=Math.max(a.width,b.width)
    const atEdge=k=>.5*width*(a[k]/a.width+b[k]/b.width)
    const tilt={width,shear:atEdge('shear'),
      scale:(a.scale+b.scale)/2,gradient:atEdge('gradient'),
      low:a.low,high:Math.min(a.high,b.high)}
    if(tilt.scale<1.1*Math.abs(tilt.gradient)+.14 ||
       obs.flat().some(o=>Math.abs(tilted(o.x,o.y,tilt)-o.target)>.32))return null
    return {tilt,errors}
  }
  function localStudy(candidates,times,units,baseGain=1,diagnostic=null){
    const summary=sites=>controls.map((_,i)=>visit(sites[i]||[],times[i]||[],units))
    function measure(c){
      const v=summary(c.sites)
      const ok=r=>r?.valid[1] && r.spread[1]<.235
      if(diagnostic && c.primary){
        // Only counts and coarse errors against prompted marks leave
        // calibration. No time series, head positions or features.
        diagnostic.centers=[2,7,12].filter(i=>ok(v[i])).length
        diagnostic.pairs=directions.filter(pair=>pair.every(i=>ok(v[i]))).length
      }
      if(![2,7,12].every(i=>ok(v[i])))return null
      const origins=[2,7,12].map(i=>v[i].mid[1])
      if(diagnostic && c.primary)
        diagnostic.drift=Math.round((Math.max(...origins)-Math.min(...origins))*units[1])
      if(Math.max(...origins)-Math.min(...origins)>.52)return null
      const obs=directions.map(pair=>pair.map(i=>{
        const r=v[i]
        if(!ok(r))return null
        const j=i<7?0:1,step=(i-(j?7:2))/5
        const center=origins[j]*(1-step)+origins[j+1]*step
        const target=controls[i][1],y=r.mid[1]-center
        const left=v[j?7:2],right=v[j?12:7]
        const x=r.mid[0]-left.mid[0]*(1-step)-right.mid[0]*step
        const lateral=[left,right,r].every(q=>q.valid[0] && q.spread[0]<.12)
        return {x,lateral,y,target,ratio:y/target,scatter:r.spread[1],
          uncertainty:.5*(v[j?7:2].spread[1]+v[j?12:7].spread[1])}
      }))
      const use=obs.flat().filter(Boolean)
      if(diagnostic && c.primary)
        diagnostic.residuals=obs.map(pair=>pair.map(o=>o?5*Math.round((o.y*baseGain-o.target)*units[1]/5):null))
      if(use.length<8 || obs.filter(([a,b])=>Math.abs(a.ratio-b.ratio)>.30).length>=2)return null
      const gains=[],errors=[],initial=[]
      const price=(o,g)=>Math.abs(o.y*g-o.target)+.32*g*o.scatter+.14*g*o.uncertainty
      const prior=c.primary?baseGain:1
      const weak=axes.map(j=>axes.some(k=>{
        const top=obs[j][k],bottom=obs[j+2][k]
        const sensitivity=(bottom.y-top.y)/(bottom.target-top.target)
        return sensitivity<.31 || sensitivity<2.1*Math.max(top.scatter,bottom.scatter)
      }))
      for(const [index,pair] of obs.entries()){
        const seen=pair.filter(Boolean)
        const before=seen.map(o=>price(o,prior))
        let gain=prior,loss=before
        if(seen.length===2 && !weak[index%2]){
          const [a,b]=seen
          const lo=Math.min(a.ratio,b.ratio),hi=Math.max(a.ratio,b.ratio)
          const noise=Math.max(a.scatter,b.scatter)
          const cap=Math.min(2.65,4.9/(c.scale||1),.275/Math.max(.01,noise))
          const valid=lo>.205 && hi<1.93 && hi-lo<Math.max(.147,.32*lo) &&
            lo>1.7*noise && cap>=.66 && (a.ratio*prior-1)*(b.ratio*prior-1)>0
          if(valid){
            const solve=o=>clamp(1/(o.ratio+Math.sign(1-prior*o.ratio)*(.018+.2*noise)),.66,cap)
            // Visit 1 may predict visit 2 and vice versa. A single
            // unusually high or low word cannot trigger a correction.
            const cross=[price(a,solve(b)),price(b,solve(a))]
            const g=solve({ratio:(lo+hi)/2})
            if(cross.every((e,i)=>e+.038<before[i] && e<.44) &&
              seen.every((o,i)=>price(o,g)+.05<before[i])){
              gain=g
              loss=cross
            }
          }
        }
        gains.push(gain)
        initial.push(...before)
        errors.push(...loss)
      }
      const score=rows=>units[1]*(.6*rows.reduce((s,x)=>s+x,0)/rows.length+.4*Math.max(...rows))
      const stable=Math.max(...origins)-Math.min(...origins)<.15
      const result={name:c.name,primary:c.primary,origin:median(origins),stable,gains,source:c.source,
        error:score(errors),before:score(initial),errors,initial,used:gains.filter(g=>g!==prior).length}
      const coupled=tiltCheck(obs,c.scale||1,prior,units)
      if(coupled){
        const tilt=coupled.tilt,error=score(coupled.errors)
        // Slopes alone cannot recover a fixation that crossed y=0.
        if(error+3<result.error || Math.abs(tilt.shear)>.115 && error<result.error+10){
          const sides=[-1,1].map(u=>clamp(1/(tilt.scale+tilt.gradient*u),tilt.low,tilt.high))
          return {...result,...coupled,error,gains:[...sides,...sides],used:4}
        }
      }
      return result
    }
    const all=candidates.map(measure).filter(Boolean)
    const baseline=all.find(m=>m.primary)
    if(!baseline)return null
    let best=baseline
    for(const m of all){
      // Alternate estimators need complete paired coverage and a
      // meaningful advantage over the existing corrected projection.
      if(m.primary || baseline.initial.length!==8 || m.error+15>=baseline.error*.81 ||
        m.error>=best.error || m.error>75 || m.errors.some((e,i)=>e>baseline.initial[i]+.15))continue
      if(m.errors.filter((e,i)=>e+.036<baseline.initial[i]).length<4)continue
      best=m
    }
    if(best.primary && (!best.used || best.error+3>=best.before))return null
    return {...best,before:baseline.before}
  }
  // Use identical bounded corrections for held marks and live points.
  // Far outside the measured field, allow the raw point to leave the screen.
  function axisPoint(z,d,m){
    if(!m)return z[d]
    const range=d?1.22:.9,other=d?.64:.95
    return z[d]+(m.scale-1)*clamp(z[d],-range,range)+m.shear*clamp(z[1-d],-other,other)
  }
  // Two distinct visits to four marks. Fit an origin-preserving inverse
  // on either visit, and require improvement on the other, in both
  // directions. A shift of the neutral point is not a change of scale.
  function axisStudy(sites,times,units,map,hasLocal){
    const v=controls.map((_,i)=>visit(sites[i]||[],times[i]||[],units))
    const centers=[v[2],v[7],v[12]]
    const usable=d=>v.slice(2).every(a=>a?.valid[d] && a.spread[d]<(d?.155:.092)) &&
      Math.max(...centers.map(a=>a.mid[d]))-Math.min(...centers.map(a=>a.mid[d]))<(d?.34:.20)
    const good=axes.map(usable)
    const data=[2,7].map(i=>[1,2,3,4].map(k=>{
      const row=v[i+k]
      const x=axes.map(d=>good[d]?(row.mid[d]-v[i].mid[d]*(1-k/5)-v[i+5].mid[d]*k/5)*map[d].gain:0)
      const noise=axes.map(d=>good[d]?map[d].gain*row.spread[d]:0)
      return {x,noise,goal:controls[i+k]}
    }))
    return axes.map(d=>{
      if(!good[d] || d && (hasLocal || map[1].gain!==1))return null
      const other=1-d
      const fit=(group,cross)=>{
        let aa=.11,bb=.11,ab=0,ar=0,br=0
        for(const {x,goal} of group){
          const a=x[d],b=cross?x[other]:0,r=goal[d]-a
          aa+=a*a;bb+=b*b;ab+=a*b;ar+=a*r;br+=b*r
        }
        const det=aa*bb-ab*ab
        const scale=1+(ar*bb-br*ab)/det,shear=(br*aa-ar*ab)/det
        if(scale<.73 || scale>1.36 || Math.abs(shear)>(d?.48:.205) ||
            cross && Math.abs(shear)<(d?.095:.042))return null
        return {scale,shear}
      }
      const rms=errors=>Math.sqrt(errors.reduce((s,x)=>s+x*x,0)/errors.length)
      const cost=(o,m)=>Math.abs(axisPoint(o.x,d,m)-o.goal[d])*units[d]
      const base={scale:1,shear:0}
      const before=data.flat().map(o=>cost(o,base))
      const start=rms(before)
      if(start<12)return null
      let best=null
      for(const cross of [false,true]){
        if(cross && (hasLocal || !good[other]))continue
        const m=data.map(group=>fit(group,cross))
        if(!m.every(Boolean) || Math.abs(m[0].scale-m[1].scale)>.11 ||
            Math.abs(m[0].shear-m[1].shear)>(d?.13:.08) ||
            cross && m[0].shear*m[1].shear<=0)continue
        const held=data.map((group,k)=>group.map(o=>cost(o,m[1-k])))
        const losses=held.flat(),after=rms(losses)
        if(after>.69*start || after+8>start || best && after+5>=best.after ||
           losses.some((e,k)=>e>before[k]+13 || e>57) ||
           held.some((errors,k)=>rms(errors)+5>rms(before.slice(k*4,k*4+4))) ||
           losses.filter((e,k)=>e+6<before[k]).length<5)continue
        const model={scale:(m[0].scale+m[1].scale)/2,shear:(m[0].shear+m[1].shear)/2}
        if(data.flat().some((o,i)=>cost(o,model)>Math.min(57,before[i]+13)))continue
        if(data.flat().some(({noise})=>noise[d]*model.scale+
            noise[other]*Math.abs(model.shear)>(d?.18:.103)))continue
        best={...model,before:start,after}
      }
      return best
    })
  }
  function axisProfile(origin,model){
    if(!model?.some(Boolean))return origin
    const project=p=>{
      const z=origin.project(p)
      if(!pointOK(z))return z
      return axes.map(d=>axisPoint(z,d,model[d]))
    }
    // Preserve the original eyelid reference and gesture thresholds.
    return {...origin,project}
  }
  // The no-centering option and the diagnostic control share exactly
  // the same projection. A word from a previous trial cannot affect it.
  function fixedProfile(profile,grid,fit){
    const local=grid?.local
    return axisProfile(local?.stable?localProfile(profile,local,[0,local.origin],fit):
      armedProfile(profile,[0,0],fit),grid?.axes)
  }
  function localPoint(x,y,gains,tilt){
    if(tilt)return tilted(x,y,tilt)
    // Smooth scale across columns. A continuous map at x=0 and y=0
    // keeps the prompt centre in place and never snaps to a button.
    const side=clamp(.5+x/1.14,0,1)
    const j=y<0?0:2
    const scale=gains[j]+(gains[j+1]-gains[j])*side
    return y*scale
  }
  function localProfile(origin,study,shift,fit){
    const project=p=>{
      const z=origin.project(p)
      if(!pointOK(z))return [NaN,NaN]
      const x=z[0]-shift[0]
      const y=study.source.away(p)?NaN:study.source.project(p)?.[1]
      if(!Number.isFinite(y))return [NaN,NaN]
      return [x,localPoint(x,y-shift[1],study.gains,study.tilt)]
    }
    return {...origin,project,reference:p=>{
      const r=origin.reference(p,project(p))
      return fit?{...r,gesture:fit}:r
    }}
  }
  function blinkVisit(open,after) {
    const keys=['le','re','lb','rb']
    const baseline=Object.fromEntries(keys.map(k=>[k,median(open.map(o=>o[k]))]))
    if(open.length<4 || !(Math.min(baseline.le,baseline.re)>.09))return null
    let run=[]
    for(const f of after){
      if(f.error || run.length && f.t-run.at(-1).t>235)run=[]
      if(f.error)continue
      const l=f.le/baseline.le,r=f.re/baseline.re
      const closed=Math.max(l,r)<.70 && (Math.max(l,r)<.48 ||
        Math.min(f.lb-baseline.lb,f.rb-baseline.rb)>.17 && Math.min(f.lb,f.rb)>.30)
      if(closed){run.push({...f,l,r});continue}
      if(Math.min(l,r)>.79 && run.length>=2){
        const span=run.at(-1).t-run[0].t
        if(span>=135 && span<760 && f.t-run.at(-1).t<=225)
          return {span,ratio:Math.max(...['l','r'].map(k=>median(run.map(v=>v[k])))),
            score:Math.min(...['lb','rb'].map(k=>median(run.map(v=>v[k]))))}
      }
      if(run.length && f.t-run.at(-1).t>125 || Math.min(l,r)>.79)run=[]
    }
    return null
  }
  function gesture(visits,requested){
    const valid=visits.filter(Boolean)
    if(valid.length!==2)return null
    const spans=valid.map(r=>r.span)
    if(Math.max(...spans)>2.4*Math.min(...spans))return null
    const depth=Math.max(...valid.map(r=>r.ratio))
    const score=Math.min(...valid.map(r=>r.score))
    const ratio=clamp(depth+.065,.47,.635)
    return {ratio,depth,score:clamp(score-.09,.30,.52),ms:requested===240?
      Math.round(clamp(.8*Math.min(...spans),depth<.42?195:158,240)):requested}
  }
  function armedProfile(profile,offset,fit) {
    const project=p=>{
      const z=profile.project(p)
      return pointOK(z)?z.map((v,d)=>v-offset[d]):[NaN,NaN]
    }
    const reference=p=>{
      const ref=profile.reference(p,project(p))
      return fit?{...ref,gesture:fit}:ref
    }
    return {...profile,project,reference}
  }
  // Observe detector states without affecting gesture decisions. The
  // export contains counters and maximum durations, not a frame stream.
  class GestureStats{
    constructor(){
      this.data={edges:0,below:0,short:0,unarmed:0,invalid:0,span:0,shortAfterLock:0,framesClosed:0}
      this.low=false
      this.periods=[]
      Object.assign(this.data,{winks:0,conflicts:0,uncertain:0,unlocked:0,interrupted:0})
    }
    // Post-preview, same-view live detections only. Never keep frame data.
    cadence(timing,elapsed,frame){
      const d=this.data
      if(d.attempts==null)Object.assign(d,{attempts:0,expired:0,empty:0,noFace:0,
        slow100:0,peakMs:0,capturePeakMs:0,captureExpired:0})
      d.attempts++
      if(timing.expired || (frame && elapsed>300))d.expired++
      else if(!frame)d.empty++
      else if(frame.result?.faceLandmarks?.length===0)d.noFace++
      if(elapsed>=100)d.slow100++
      if(timing.captureMs>280)d.captureExpired++
      d.peakMs=Math.max(d.peakMs,Math.round(elapsed))
      d.capturePeakMs=Math.max(d.capturePeakMs,Math.round(timing.captureMs||0))
    }
    see(point,prev,tracker,event){
      const d=this.data
      if(event.wink)d.winks++
      if(event.recovered)d.recovered=(d.recovered||0)+1
      if(event.wink && event.miss)d.unlocked++
      if(event.uncertain)d.uncertain++
      if(event.interrupted)d.interrupted++
      if(!prev.blink && tracker.blink)d.conflicts++
      if(tracker.period>0)this.periods.push(tracker.period)
      if(point.error){d.invalid++;this.low=false;return}
      const ref=prev.ref
      const low=ref && Math.max(point.le/ref.le,point.re/ref.re)<.74
      if(low&&!this.low)d.edges++
      if(low && !tracker.blink && !prev.blink && !this.low)d.below++
      this.low=low
      if(tracker.blink){
        const b=tracker.blink
        if(!prev.blink && b.choice<0)d.unarmed++
        d.framesClosed=Math.max(d.framesClosed,b.observed||0)
        d.span=Math.max(d.span,Math.round(b.end-b.start))
      }else if(prev.blink && !event.choose && !event.miss && !event.interrupted && !event.menu){
        d.short++
        if(prev.blink.choice>=0 && prev.blink.observed>=2)d.shortAfterLock++
      }
    }
    summary(){return {...this.data,frameMs:this.periods.length?Math.round(median(this.periods)):null}}
  }
  return {pick,combine,Trials,MotionCheck,anchor,checkedAnchor,poseChange,lateMove,resolveAnchor,
    neutralRefs,verifyNeutral,settleNeutral,localOrigin,localSites,localStudy,localProfile,localPoint,
    readingSites,recheckSites,readingSettled,readingAnchor,readingMap,reviewReason,axisStudy,axisProfile,fixedProfile,
    verticalRange,blinkVisit,gesture,armedProfile,GestureStats}
})()
