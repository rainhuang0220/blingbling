;(() => {
  'use strict'
  const eye = $('eye'),
    cam = $('eyeCam'),
    bar = $('eyeTop'),
    panel = $('eyeBody'),
    foot = $('eyeFoot')
  icons.eye = 'M2 12Q6 4.5 12 4.5T22 12Q18 19.5 12 19.5T2 12ZM15 12A3 3 0 1 1 9 12A3 3 0 0 1 15 12'
  icons.pause = 'M8 5v14m8-14v14'
  const action = (id, text, cls = '') =>
    '<button type="button" class="' + cls + '" data-eye="' + id + '">' + text + '</button>'
  const closeButton = action('exit', ic('close', 19) + '<span>退出</span>', 'eyeExit')
  const eyeBuild='4.4'
  function buildLabel(r){
    if(r.measurements.build)return '眼控 '+r.measurements.build
    return r.measurements.rows.every(row=>Object.hasOwn(row,'dxPx'))?'四角定位 4.0':'旧版记录'
  }
  const modeName = { grid: '注视定位', unavailable: '待校准' }
  const points = [
    [50, 50],
    [10, 20],
    [90, 20],
    [10, 80],
    [90, 80],
    [10, 50],
    [90, 50],
    [30, 26],
    [70, 26],
    [30, 74],
    [70, 74],
    [50, 50],
    [50, 50],
  ]
  const directions = { left: '左侧', right: '右侧', top: '上方', bottom: '下方' }
  // The same marks used in dot() define the screen coordinates. ±1 is
  // the outer calibration mark on each axis, not the edge of the screen.
  const cursor = $('gazeCursor')
  const layoutObserver = typeof ResizeObserver === 'undefined' ? null :
    new ResizeObserver(() => { cursorBounds = null })
  // The live probe has its own visibility. Checking a calibration must
  // never re-enable the overlay in a reading or answering session.
  let showCursor = false,
    observeCursor = true,
    cursorBounds = null,
    cursorExpiry,
    cursorReadout,
    lastReadout = 0
  function hideCursor() {
    clearTimeout(cursorExpiry)
    if (!cursor.hidden) {
      cursor.hidden = true
      cursor.style.removeProperty('transform')
    }
    if (cursorReadout && cursorReadout.textContent !== '—') cursorReadout.textContent = '—'
    lastReadout = 0
  }
  function resetCursor() {
    layoutObserver?.disconnect()
    hideCursor()
    cursorReadout = null
    cursorBounds = null
  }
  // The visible point and hit tests share one projection and one layout.
  // Measure the rendered buttons, including translations and wrapped text.
  function layout() {
    if (!cursorBounds) {
      const body = panel.getBoundingClientRect()
      const host = eye.getBoundingClientRect()
      cursorBounds = { body, host }
    }
    return cursorBounds
  }
  function screenPoint(x, y) {
    const { body } = layout()
    const u = points[0][0] + x * (points[2][0] - points[0][0])
    const v = points[0][1] + y * (points[3][1] - points[0][1])
    return { u, v, px: body.left + body.width * u / 100, py: body.top + body.height * v / 100 }
  }
  function hitTest(x, y) {
    const { u, v, px, py } = screenPoint(x, y)
    if (u < 0 || u > 100 || v < 0 || v > 100) return -1
    // Use the browser's painted hit region, including subpixel edges,
    // rounded corners, nested text and translations. The cursor is
    // pointer-transparent. Hidden or covered choices cannot be selected.
    const button=document.elementFromPoint(px,py)?.closest('.eyeTarget[data-option]')
    return button && panel.contains(button) && !button.disabled ? Number(button.dataset.option) : -1
  }
  function addCursorControl() {
    layoutObserver?.observe(panel)
    if (phase === 'pause') return
    if (profile.mode !== 'grid') {
      foot.insertAdjacentHTML('afterbegin', '<small class="gazeUnavailable">' + esc(qualityLabel) + '</small>')
      return
    }
    foot.insertAdjacentHTML('afterbegin',
      '<div class="gazeControl">' +
      action('cursor', '<i aria-hidden="true"></i>视线点') +
      (phase === 'question' || phase === 'observe'
        ? action('observe', phase === 'observe' ? '恢复答题' : '只看不答')
        : '') +
      '<small aria-hidden="true" id="gazeXY">—</small></div>')
    cursorReadout = $('gazeXY')
    if(phase==='question' || phase==='observe')foot.insertAdjacentHTML('beforeend',verticalControls())
    syncCursorControl()
  }
  const pointVisible=()=>phase==='observe' ? observeCursor : showCursor
  function syncCursorControl() {
    const button = foot.querySelector('[data-eye="cursor"]')
    button.setAttribute('aria-pressed', String(pointVisible()))
    button.title = pointVisible() ? '隐藏实时估计位置，保留选项锁定提示' : '显示实时估计位置'
    if (!pointVisible()) hideCursor()
  }
  function toggleCursor() {
    if(phase==='observe')observeCursor=!observeCursor
    else showCursor=!showCursor
    syncCursorControl()
  }
  // An optional check on five fresh screen positions. No answer, card
  // location or assumed reading behavior is used to infer the offset.
  const checks = [[48,47,'中间'],[24,31,'左上'],[76,68,'右下'],[74,32,'右上'],[26,69,'左下']]
  const verticalChecks=[[50,50,'中间'],[27,16,'左上'],[27,84,'左下'],[73,82,'右下'],[73,18,'右上']]
  let check = null, assisted = false, field = null, selection = null
  const sessionProfile = legacy => legacy && initialProfile.baseline
    ? {...initialProfile.baseline,offset:initialProfile.legacyOffset,axisGain:initialProfile.legacyGain} : initialProfile
  function modelName(legacy) {
    if (!legacy && initialProfile.engine) return engineName(initialProfile.engine)
    const kinds=initialProfile.fusion?.kinds
    if (!kinds || legacy) return '原版定位'
    if (!kinds.includes('neural')) return '双眼图像'
    return kinds.length>1 ? 'WebEyeTrack 融合' : 'WebEyeTrack'
  }
  function engineName(key) {
    if(key==='paired')return '双轴组合'
    return initialProfile.engines?.[key]?.engineLabel || EyePersonal.names[key]
  }
  function checkAccuracy(vertical=check?.vertical??false,automatic=false) {
    if (!['question','observe','accuracy','accuracyResult'].includes(phase) || mode!=='grid') return
    const direct=phase==='question' || !!check?.direct
    phase = 'accuracy'
    resetFrame()
    guide = { reading:true }
    bar.innerHTML = '<b>'+(automatic?'自动校正':vertical?'校正上下':direct?'校正落点':'测准度')+'</b><span id="sampleStep"></span><div>' +
      (automatic?action('skipField','跳过实测'):action('observeAgain',direct?'返回答题':'返回观察')) + closeButton + '</div>'
    foot.innerHTML = '<b id="eyeHint">依次注视蓝点，保持自然坐姿</b><span>'+(automatic?'再看五个点，接着试选英文和翻译':'无需眨眼，不计成绩')+'</span>'
    panel.innerHTML = '<div id="accuracyTarget" aria-hidden="true"></div>'
    check = { direct,vertical,sites:vertical?verticalChecks:checks,results:[], w:panel.clientWidth * .4, h:panel.clientHeight * .3 }
    if(automatic){
      const current=initialProfile.engine || 'primary'
      const engines=initialProfile.engines||{[current]:initialProfile}
      check.field=Object.entries(engines).map(([key,source])=>({
        key,current:key===current,sites:[],source,
        tracker:key===current?tracker:new EyeInput.Tracker(EyeCalibration.trim(source,trims))
      }))
    }else if (initialProfile.engines && !vertical) {
      check.models=Object.entries(initialProfile.engines).map(([key,base])=>({
        key, name:engineName(key), errors:[], current:key===initialProfile.engine,
        tracker:key===initialProfile.engine ? tracker : new EyeInput.Tracker(EyeCalibration.trim(base,trims))
      }))
    } else if (initialProfile.baseline && !vertical) {
      check.alternate = new EyeInput.Tracker(EyeCalibration.trim(sessionProfile(!initialProfile.legacy),trims))
    }
    nextProbe()
  }
  function nextProbe() {
    const i = check.results.length
    if (i === check.sites.length) return check.field ? chooseSession() : checkResults()
    viewId++
    tracker.clear()
    check.alternate?.clear()
    for(const m of check.models||[]){m.tracker.clear();m.samples=[]}
    const [x,y] = check.sites[i]
    for(const m of check.field||[]){
      m.tracker.clear()
      m.sites.push({goal:[(x-50)/40,(y-50)/30],samples:[],times:[],seen:0})
    }
    Object.assign($('accuracyTarget').style, { left:x+'%',top:y+'%' })
    $('sampleStep').textContent = '第 ' + (i+1) + ' / 5 点'
    check.start = performance.now()
    check.samples = []
    check.paired = []
  }
  function sampleProbe(time,point) {
    const elapsed = time - check.start
    const z = tracker.projected
    if(check.field){
      for(const m of check.field){
        if(!m.current)m.tracker.update(point,time,blinkMs,{reading:true})
        if(elapsed<520)continue
        const site=m.sites.at(-1)
        site.seen++
        // Estimate scatter before smoothing. A frozen cursor alone
        // cannot certify a calibration. No answer or inferred label.
        if(m.tracker.raw && !m.tracker.estimate.moving){
          site.samples.push(m.tracker.raw.slice())
          site.times.push(time)
        }
      }
      if(elapsed>=1400 && (elapsed>=2650 || check.field.every(m=>m.sites.at(-1).samples.length>=6))){
        check.results.push(true)
        nextProbe()
      }
      return
    }
    // The same independent gaze marks drive every tracker. Keep a paired
    // sample only when all of them have a fresh, settled estimate.
    if(check.models){
      for(const m of check.models)if(!m.current)m.tracker.update(point,time,blinkMs,{reading:true})
      if(elapsed>=550 && point.embedding && check.models.every(m=>m.tracker.projected && !m.tracker.estimate.moving)){
        for(const m of check.models)m.samples.push(m.tracker.projected.slice())
      }
    }
    // Run an entirely separate tracker with the same frames, window and
    // manual gain. The measured labels never feed either model.
    const other=check.alternate
    if (other) {
      other.update(point,time,blinkMs,{reading:true})
      if (elapsed>=550 && z && other.projected && !tracker.estimate.moving && !other.estimate.moving)
        check.paired.push([z,other.projected])
    }
    if (elapsed >= 550 && z && !tracker.estimate.moving) check.samples.push(z)
    if (elapsed < 1440 || ((check.samples.length < 6 || check.models?.[0].samples.length < 6) && elapsed < 2750)) return
    const [x,y,label] = check.sites[check.results.length]
    for(const m of check.models||[]){
      if(m.samples.length<6)continue
      const avg=d=>m.samples.reduce((s,v)=>s+v[d],0)/m.samples.length
      m.errors.push(Math.hypot((avg(0)-(x-50)/40)*check.w,(avg(1)-(y-50)/30)*check.h))
    }
    const samples = check.samples
    if (samples.length < 6) check.results.push({label})
    else {
      const avg = i => samples.reduce((sum,p) => sum+p[i],0)/samples.length
      const a = avg(0), b = check.vertical ? samples.map(v=>v[1]).sort((a,b)=>a-b)[samples.length>>1] : avg(1)
      const spreadY=Math.sqrt(samples.reduce((s,p)=>s+((p[1]-b)*check.h)**2,0)/samples.length)
      const dx = (a - (x-50)/40)*check.w
      const dy = (b - (y-50)/30)*check.h
      const spread = Math.sqrt(samples.reduce((s,p) =>
        s+((p[0]-a)*check.w)**2+((p[1]-b)*check.h)**2, 0)/samples.length)
      const pair=check.paired.length>=6 ? [0,1].map(idx=>{
        const coord=d=>check.paired.reduce((s,p)=>s+p[idx][d],0)/check.paired.length
        return Math.hypot((coord(0)-(x-50)/40)*check.w,(coord(1)-(y-50)/30)*check.h)
      }) : null
      check.results.push({label,dx,dy,spread,spreadY,error:Math.hypot(dx,dy),pair,
        observed:[a,b],goal:[(x-50)/40,(y-50)/30]})
    }
    nextProbe()
  }
  function chooseSession(){
    const best=EyeField.pick(check.field,[check.w,check.h])
    const previous=modelName(initialProfile.legacy)
    if(!best){
      phase='fieldIssue'
      resetFrame()
      guide={reading:true}
      check=null
      bar.innerHTML='<b>自动校正</b>'+closeButton
      panel.className='eyeSettings'
      const pending=initialProfile.needsProbe
      panel.innerHTML='<div class="eyeSettingBox"><h2>五个位置没能稳定分开</h2>'+
        '<p>可能有漏帧、偏移或上下信号重叠。'+(pending?'校准结果尚未验证，已暂停眼控确认。':'已保留原校准，未自动调整。可以重测五点，或先观察实际落点。')+'</p>'+
        '<div class="eyeSettingActions">'+(pending?'':action('fieldObserve','只看不答','border')+
          action('trialOriginal','用原校准试选','border'))+action('calibrate','重新校准','border')+
          action('repeatField','重测五点','primary')+'</div></div>'
      foot.innerHTML='<b>当前结果不足以判断定位是否可靠</b>'+action('skipField',pending?'返回普通练习':'返回练习')
      return
    }
    const parts=best.pair?.map(key=>check.field.find(m=>m.key===key).source)
    const axes=best.pair?.map(engineName)
    const source=parts?{source:EyeField.combine(...parts)}:check.field.find(m=>m.key===best.key)
    if(initialProfile.needsProbe){
      // Geometry had insufficient travel. A neural projection may still
      // distinguish both axes on fresh marks. Never fall back to the
      // unverified geometry, including through undo or a backend failure.
      initialProfile={...source.source,engine:best.key,engines:null,baseline:null,needsProbe:false}
    }else{
      if(!best.current || best.repair)saveAdjustment()
      if(!best.current)initialProfile={...source.source,engine:best.key,engines:initialProfile.engines}
      if(parts)initialProfile.engines={...initialProfile.engines,paired:source.source}
    }
    if(best.repair)initialProfile={...initialProfile,offset:best.repair.offset,axisGain:best.repair.scale}
    selection={previous,engine:modelName(initialProfile.legacy),axes,corrected:!!best.repair}
    check=null
    applyProfile()
    if(wantMotion)return beginMotion(true)
    practice('请先看中央提示，再看标出的词，边框变蓝后'+gestureName()+'。',true)
  }
  // First keep one stationary mark, then test transfer to four new
  // locations in another order. No measurement uses a quiz answer.
  const motionChecks=[[-.53,.57],[.53,-.57],[.53,.57],[-.53,-.57]]
  let wantMotion=false,motion=null
  const cues=['自然坐好','向左平移一点','向右平移一点','回到中间，稍微靠近','恢复距离，轻抬下巴','轻轻低头',
    '抬头，向右平移一点','向左平移一点','回到中间，稍微靠近','恢复距离，轻轻低头','回到平常坐姿']
  function beginMotion(automatic=false){
    if(!initialProfile || mode!=='grid' || initialProfile.needsProbe || initialProfile.legacy)return
    phase='motion'
    resetFrame()
    guide={reading:true}
    bar.innerHTML='<b>头动校准</b><span id="motionStep"></span><div>'+
      action('skipMotion',automatic?'跳过':'取消')+closeButton+'</div>'
    panel.innerHTML='<div class="motionCoach"><div id="motionMark" aria-hidden="true"></div>'+
      '<div id="motionPrompt"></div><small>看着蓝点，头部轻移即可</small></div>'
    foot.innerHTML='<b id="eyeHint">正常眨眼即可</b><span>只在本次眼控中使用</span>'
    motion={automatic,index:-1,started:performance.now(),blocks:cues.map(()=>[]),extra:cues.map(()=>0)}
    showMotion()
  }
  function showMotion(){
    const i=motion.index
    $('motionMark').dataset.step=i
    const [x,y]=motion.goal=motionChecks[i-6]||[0,0]
    const coach=$('motionMark').parentElement
    coach.style.left=(50+40*x)+'%'
    coach.style.top=(50+30*y)+'%'
    coach.classList.toggle('upper',y>0)
    $('motionStep').textContent=i<0?'准备':(i>=6?'复测 ':'测量 ')+(i>=6?i-5:i+1)+(i>=6?' / 5':' / 6')
    $('motionPrompt').textContent=i<0?'看稳蓝点，按提示轻移头部':cues[i]
  }
  function sampleMotion(p,time){
    const i=motion.index
    const elapsed=time-motion.started
    const duration=i<0?2250:i>=6?2160:1650
    if(elapsed>=duration+(motion.extra[i]||0)){
      // Keep the same mark a little longer only when this acquisition
      // cannot support the existing fit. Do not relax acceptance tests.
      const need=i>=6 && i!==10?2:3
      if(i>=0 && motion.extra[i]<960 && EyeCalibration.headCoverage(motion.blocks[i])<need){
        motion.extra[i]+=320
      }else{
        motion.started=performance.now()
        if(++motion.index===cues.length)return finishMotion(false)
        showMotion()
        return
      }
    }
    const settle=i>=6?750:350
    if(i<0 || elapsed<settle)return
    const sample=EyeCalibration.headSample(initialProfile,p,motion.goal,trims)
    if(sample)motion.blocks[i].push({...sample,t:elapsed-settle})
    const text=p.error || (initialProfile.away(p)?'幅度小一点，回到屏幕前':motion.extra[i]?'采样不足，请继续看这个蓝点':'保持看着蓝点')
    if($('eyeHint').textContent!==text)$('eyeHint').textContent=text
  }
  function motionLabel(result){
    if(!result)return ''
    const axes=['水平','垂直'].filter((_,d)=>result.used[d])
    return axes.length?'头动补偿已启用（'+axes.join('、')+'）':result.reason+'，保留原定位'
  }
  function finishMotion(skip){
    if(!motion || phase!=='motion')return
    const {blocks,automatic,extra}=motion
    motion=null
    let result
    if(!skip){
      const units=[.4*panel.clientWidth,.3*panel.clientHeight].map((v,d)=>v*(initialProfile.axisGain?.[d]||1))
      const {posture,...report}=EyeCalibration.headFit(initialProfile,blocks,units)
      result={...report,bins:blocks.map(EyeCalibration.headCoverage),extra}
      if(posture){
        saveAdjustment()
        initialProfile={...initialProfile,posture}
        applyProfile()
      }
    }
    const note=motionLabel(result)
    if(automatic){
      selection={...selection,motion:result}
      if(skip)return practice('已跳过头动，先看蓝点再看标记词。',true)
      startPost()
    }else tuneView(note||'已取消，保留原设置。')
  }
  // After head movement, recheck the two rows in the actual resting
  // position. Two prompted blinks have independent open-eye baselines.
  let post=null,blinkFit=null,postResult=null,centerEvery=false,gridCheck=null
  const activeGrid=()=>gridCheck?.base===initialProfile && !Object.values(trims).some(Boolean)?gridCheck:null
  const originalGrid=()=>!!gridCheck && gridCheck.original===initialProfile && !Object.values(trims).some(Boolean)
  const canSwitchGrid=()=>!!activeGrid() || originalGrid()
  let wink=true,winkFit=null
  const gestureName=()=>wink?'单眨':'慢眨'
  const unitSize=()=>[panel.clientWidth*.4,panel.clientHeight*.3]
  const postSites=EyeField.readingSites
  // The gesture label comes only from a green cue. The two sides have
  // their own calibration. Training just one leaves the other usable.
  function winkVisit(open,after){
    if(open.length<4)return null
    const mid=xs=>xs.sort((a,b)=>a-b)[xs.length>>1]
    const base=Object.fromEntries(['le','re','lb','rb'].map(k=>[k,mid(open.map(f=>f[k]))]))
    let active=null,blocked=0
    for(const p of after){
      if(p.error || active && p.t-active.t>280){active=null;blocked=p.t+180;continue}
      const s=EyeInput.winkShape(p,base)
      if(!s || s.both || active && !s.rest && s.side!==active.side){
        active=null
        blocked=p.t+170
        continue
      }
      if(p.t<blocked)continue
      if(s.rest && active){
        if((active.frames>=2 || active.strong) && p.t-active.start<850)
          return {...active.best,span:p.t-active.start}
        active=null
        continue
      }
      if(!s.otherOpen || !s.onset || s.shut>.69 || s.diff<.21 || s.lead<.15 && s.shut>.42)continue
      if(!active)active={side:s.side,start:p.t,best:s,frames:0}
      active.frames++
      active.strong||=s.strong
      active.t=p.t
      if(s.diff>active.best.diff)active.best=s
    }
    return null
  }
  function learnWinks(visits){
    return [0,1].map(side=>{
      const v=visits.filter(x=>x?.side===side)
      if(!v.length)return null
      return {contrast:Math.min(.255,Math.max(.185,Math.min(...v.map(x=>x.diff))*.78)),
        ratio:Math.max(.66,Math.min(.73,Math.max(...v.map(x=>x.shut))+.07)),
        score:Math.min(.33,Math.max(.21,Math.min(...v.map(x=>x.score))-.085))}
    })
  }
  function startPost(){
    phase='personal'
    resetFrame()
    guide={reading:true}
    post={i:0,marks:postSites.map(()=>[]),times:postSites.map(()=>[]),blinks:[],neutral:[]}
    post.alternates=[]
    // A second vertical decoder may recover a collapsed or skewed
    // column. Never bypass a verified head transform or start a network
    // the original session could not support.
    if(!profile.posture){
      for(const [name,base] of Object.entries(initialProfile.engines||{})){
        if(name===initialProfile.engine || base.fusion?.engine && !profile.fusion?.engine)continue
        post.alternates.push({name,source:EyeCalibration.trim(base,trims),sites:[],scale:base.axisGain?.[1]||1})
      }
    }
    bar.innerHTML='<b>坐稳后复核</b><span id="postStep"></span><div>'+action('skipPost','跳过')+closeButton+'</div>'
    panel.innerHTML='<div id="postDot" aria-hidden="true"></div><div id="postCue"></div>'
    foot.innerHTML=wink?'<b>看稳蓝点，变绿时单眨一次</b><span>左右眼均可，另一眼保持睁开</span>':'<b>蓝点看稳，变绿慢眨一次</b><span>只用两次慢眨测量你的节奏</span>'
    postSite()
  }
  function postSite(){
    post.start=performance.now()
    post.open=[]
    post.after=[]
    post.green=0
    tracker.clear()
    const [x,y]=postSites[post.i]||(post.local?EyeField.localSites:EyeField.recheckSites)[post.i-postSites.length]
    $('postDot').style.left=(50+40*x)+'%'
    $('postDot').style.top=(50+30*y)+'%'
    $('postDot').classList.remove('green')
    $('postCue').style.top='calc('+(50+30*y)+'% + '+(y>0?'-66px':'44px')+')'
    if(post.i>=2){
      if(post.i===2)foot.innerHTML='<b>看蓝点，等它移动</b><span>测量选项位置，无需眨眼</span>'
      $('postCue').textContent=post.i===2?'看正中，接下来只看蓝点':''
      $('postStep').textContent=post.i<7?'选项定位　'+(post.i-1)+' / 5':'复核上下　'+(post.i-6)+' / 2'
      if(post.local){
        $('postStep').textContent='分区复核　'+(post.i-6)+' / 6'
        foot.innerHTML='<b>继续看蓝点，不用眨眼</b><span>分开检查左、右两侧的上下位置</span>'
      }
    }else{
      $('postCue').textContent='看蓝点，变绿时'+gestureName()+'一次'
      $('postStep').textContent='眨眼练习　'+(post.i+1)+' / 2'
    }
  }
  function samplePost(p,t){
    const elapsed=t-post.start
    const valid=!p.error && !profile.away(p)
    const frame=valid?{t,le:p.le,re:p.re,lb:p.lb,rb:p.rb}:{error:true,t}
    if(!post.green){
      if(elapsed>=415 && valid && Math.min(p.le,p.re)>.074 && Math.max(p.lb,p.rb)<.52){
        const z=profile.project(p)
        if(z?.every(Number.isFinite)){
          post.marks[post.i].push(z)
          post.times[post.i].push(t)
          if(post.i===2 || post.local && (post.i===7 || post.i===12)){
            post.neutral[post.i]??=[]
            post.neutral[post.i].push(EyeCalibration.headVector(p))
          }
          for(const m of post.alternates){
            const v=m.source.away(p)?null:m.source.project(p)
            m.sites[post.i]??=[]
            m.sites[post.i].push(Number.isFinite(v?.[1])?[z[0],v[1]]:null)
          }
          post.open.push(frame)
        }
      }
      if(elapsed<(post.i>2?1200:1300) || elapsed<2100 && (post.open.length<6 ||
        !EyeField.readingSettled(post.marks[post.i],post.times[post.i],unitSize())))return
      if(post.i>=2){
        if(++post.i===post.marks.length){
          if(post.i!==7)return finishPost(false)
          const check=EyeField.readingMap(post.marks,post.times,unitSize(),initialProfile.axisGain)
          post.priorLocal=!check[1].repeat && !!(selection?.motion?.needsCenter ||
            ['drift','coverage','conflict','noise','validation'].includes(check[1].reason))
          const sparse=['正中样本不足','有效画面不足'].includes(selection?.motion?.reason)
          post.reason=post.priorLocal?'prior':sparse?'sparse':EyeField.reviewReason(check)
          post.local=!check[1].repeat && !!post.reason
          if(!post.local && !check[1].repeat)return finishPost(false)
          for(const _ of post.local?EyeField.localSites:EyeField.recheckSites){
            post.marks.push([])
            post.times.push([])
          }
        }
        return postSite()
      }
      post.green=performance.now()
      $('postDot').classList.add('green')
      $('postCue').textContent=wink?'现在单眨任意一只眼':'现在慢眨一次'
      return
    }
    post.after.push(frame)
    const sample=(wink?winkVisit:EyeField.blinkVisit)(post.open,post.after)
    if(!sample && t-post.green<2280)return
    post.blinks.push(sample)
    post.i++
    postSite()
  }
  function finishPost(skip){
    if(!post)return
    const units=unitSize()
    const scales=initialProfile.axisGain||[1,1]
    const n=post.local?7:post.marks.length
    const map=skip||Object.values(trims).some(Boolean)?null:EyeField.readingMap(post.marks.slice(0,n),post.times.slice(0,n),units,scales)
    blinkFit=skip || wink?null:EyeField.gesture(post.blinks,blinkMs)
    winkFit=wink && !skip?learnWinks(post.blinks):null
    const accepted=post.blinks.filter(Boolean)
    postResult={skipped:skip,measured:accepted.length,holdMs:accepted.map(r=>Math.round(r.span)),
      requiredMs:blinkFit?.ms||blinkMs,adjusted:!!blinkFit,gain:map?Math.round(map[1].gain*100):100}
    if(wink){
      postResult.wink=true
      postResult.sides=winkFit?.filter(Boolean).length||0
      postResult.adjusted=!!postResult.sides
      delete postResult.requiredMs
    }
    gridCheck=null
    if(map){
      postResult.grid={visits:post.marks.map(s=>s.length),horizontal:Math.round(map[0].gain*100),
        decision:map.map(m=>m.reason),response:map.map(m=>m.response?Math.round(100*m.response):null)}
      const legacy=EyeField.verticalRange(post.marks.slice(0,3),units)||1
      const oldScale=Math.max(.44,Math.min(3.5,scales[1]*legacy))/scales[1]
      const oldGain=Math.abs(oldScale-1)>.075?oldScale:1
      const prior=initialProfile.offset||[0,0]
      const original={...initialProfile,axisGain:[scales[0],scales[1]*oldGain],offset:[prior[0],prior[1]*oldGain]}
      let local=null,axes=null
      if(post.local){
        const primary={name:'primary',primary:true,source:profile,sites:post.marks,scale:scales[1]}
        const diagnostic={}
        local=EyeField.localStudy([primary,...post.alternates],post.times,units,map[1].gain,diagnostic)
        postResult.grid.local=local?{applied:true,kind:local.tilt?'tilt':'scale',source:local.primary?modelName(false):engineName(local.name),
          gains:local.gains.map(x=>Math.round(100*x)),before:Math.round(local.before),after:Math.round(local.error)}:{applied:false}
        postResult.grid.local.check=diagnostic
        axes=EyeField.axisStudy(post.marks,post.times,units,map,!!local)
        postResult.grid.review=post.reason
        postResult.grid.axes=axes.map(m=>m?{before:Math.round(m.before),after:Math.round(m.after),
          scale:Math.round(m.scale*100),shear:Math.round(m.shear*100)}:null)
      }
      if(map.some(m=>m.gain!==1||m.pivot!==0)){
        const offset=initialProfile.offset||[0,0]
        saveAdjustment()
        initialProfile={...initialProfile,
          axisGain:map.map((m,d)=>scales[d]*m.gain),
          offset:map.map((m,d)=>(offset[d]-m.pivot)*m.gain)}
      }
      gridCheck={base:initialProfile,map,oldScale:oldGain,original,originalProfile:EyeCalibration.trim(original,trims),local,
        axes,priorLocal:post.priorLocal,refs:EyeField.neutralRefs(post.marks,post.times,post.neutral,units,map)}
    }
    post=null
    applyProfile()
    practice('先看中间蓝点，再看标记词，出现「'+gestureName()+'」时确认。',true)
  }
  // Reuse the preview, which is already protected from answer input.
  // Every baseline is estimated in the unshifted coordinate frame.
  // It cannot accumulate or learn from options, even across questions.
  function previewAnchor(){
    const trial=phase==='practice'?practiceScore?.current:null
    // With per-question centering explicitly off, do not inherit
    // the last practice word's centre. Use only the calibrated origin.
    if(phase==='question' && !centerEvery && activeGrid()){
      tracker=new EyeInput.Tracker(EyeField.fixedProfile(profile,activeGrid(),blinkFit))
      tracker.clear(performance.now()+380)
    }
    if(!wantMotion || mode!=='grid' || !(trial?.target && practiceScore.translations ||
        phase==='question' && centerEvery))return
    const start=performance.now()
    const end=trial?trial.readyAt:start+1050
    const change=!!trial && [2,5].includes(trial.index)
    guide.anchor={start,end,rows:[],times:[],poses:[],other:[],alt:[],altTimes:[],previous:[],extended:0}
    guide.quietUntil=end
    panel.insertAdjacentHTML('beforeend','<div id="neutralAim" aria-hidden="true"><i></i><span>'+
      (change?'稍换坐姿，看蓝点':'看蓝点回中')+'</span></div>')
    if(!trial)anchorTimer=setTimeout(()=>finishAnchor(),Math.max(0,end-performance.now()))
  }
  let anchorTimer
  function sampleAnchor(p,time){
    const a=guide.anchor
    if(!a || time<a.start+290 || time>=a.end || p.error || profile.away(p))return
    const ref=profile.reference(p)
    if(Math.min(p.le/ref.le,p.re/ref.re)<.72 || Math.max(p.lb,p.rb)>.51)return
    const z=profile.project(p)
    if(!z?.every(Number.isFinite))return
    a.rows.push(z)
    a.times.push(time)
    a.poses.push(EyeCalibration.headVector(p))
    const check=activeGrid()
    if(check && phase==='practice' && field?.grid && !a.extended && time<a.end){
      a.previous.push(check.originalProfile.project(p))
    }
    if(check?.local){
      const frame=check.local.source
      const v=frame.away(p)?null:frame.project(p)
      if(Number.isFinite(v?.[1])){
        a.alt.push([z[0],v[1]])
        a.altTimes.push(time)
      }
    }
    if(phase==='practice' && field?.uncorrected)a.other.push(field.uncorrected.project(p))
  }
  // Only extend while the opaque central mark is present. In particular,
  // no word has appeared yet and all seven answer seconds are preserved.
  function anchorNow(a,alt=false){
    const rows=alt?a.alt:a.rows,times=alt?a.altTimes:a.times
    const vertical=alt?1:Math.max(1,(postResult?.gain||100)/100)
    const map=alt?null:activeGrid()?.map
    const measure=i=>EyeField.checkedAnchor(rows.slice(i),times.slice(i),a.end,unitSize(),vertical,map)
    const all=measure(0)
    if(!a.extended){
      if(a.changedAt==null)return all
      const from=times.findIndex(t=>t>=a.changedAt)
      return from>=0?measure(from):null
    }
    const start=a.end-a.extended
    const pos=times.findIndex(t=>t>=start)
    const move=EyeField.poseChange(a.times,a.poses,start)
    if(a.changedAt!=null){
      // Prefer a complete new fixation. At low frame rates also use
      // the verified final observations immediately before the delay.
      const from=times.findIndex(t=>t>=a.changedAt)
      if(from<0)return null
      return (pos>from && measure(pos)) || measure(from)
    }
    return EyeField.resolveAnchor(alt?a.firstAlt:a.first,all,pos<0?null:measure(pos),move)
  }
  function extendAnchor(){
    const a=guide.anchor
    if(!a || a.extended || originalGrid())return false
    a.changedAt=EyeField.lateMove(a)
    const measured=anchorNow(a)
    const local=activeGrid()?.local
    const center=local?anchorNow(a,true):null
    const suspect=a.changedAt==null?EyeField.lateMove(a,true)!=null:a.end-a.changedAt<400
    const verifyX=EyeField.verifyNeutral(activeGrid()?.refs,a,measured?.shift,unitSize())
    if(!suspect && !verifyX && measured?.shift.every(v=>v!==null) && Math.abs(measured.shift[1])<=1.5 &&
      (!local || center?.shift[1]!=null))return false
    if(phase==='practice' && !practiceScore.extendPreview(510))return false
    a.first=a.changedAt==null?measured:null
    a.firstAlt=a.changedAt==null?center:null
    a.extended=510
    guide.quietUntil=a.end+=a.extended
    if(phase==='question')anchorTimer=setTimeout(()=>finishAnchor(),Math.max(0,a.end-performance.now()))
    return true
  }
  function finishAnchor(){
    const a=guide.anchor
    if(!a)return
    if(extendAnchor())return
    // Confirm a provisional move using all frames while the blue mark
    // remained on screen. If it vanished, use the ordinary pose check.
    if(a.extended)a.changedAt=EyeField.lateMove(a)
    delete guide.anchor
    viewId++
    clearTimeout(anchorTimer)
    $('neutralAim')?.remove()
    const units=unitSize()
    const check=activeGrid()
    const vertical=Math.max(1,originalGrid()?gridCheck.oldScale:(postResult?.gain||100)/100)
    const measurement=originalGrid()?EyeField.anchor(a.rows,units,4,vertical):anchorNow(a)
    const measured=measurement?.shift?.map(v=>v??0)||[0,0]
    const use=EyeField.settleNeutral(check?.refs,a,measured,units)
    const local=check?.local
    const center=local?anchorNow(a,true):null
    const origin=EyeField.localOrigin(local,center,measurement)
    const enabled=origin!=null
    const y=origin??use[1]
    const centered=enabled?
      EyeField.localProfile(profile,local,[use[0],y],blinkFit):EyeField.armedProfile(profile,use,blinkFit)
    tracker=new EyeInput.Tracker(EyeField.axisProfile(centered,check?.axes))
    tracker.clear(performance.now())
    if(phase==='practice' && field?.live){
      field.live.center={frames:a.rows.length,extraMs:a.extended,local:enabled,applied:[use[0],y].map((v,d)=>Math.round(v*units[d])),
        accepted:measurement?.shift.map(v=>v!=null)||[false,false]}
      if(enabled)field.live.center.accepted[1]=center.shift[1]!=null
      if(use!==measured)field.live.center.revisedX=Math.round(measured[0]*units[0])
      if(a.changedAt!=null || a.extended && EyeField.poseChange(a.times,a.poses,a.end-a.extended)>=.65)
        field.live.center.changed=true
      if(field.uncorrected){
        const other=EyeField.readingAnchor(a.other,a.times,units,vertical)
        field.off=EyeField.armedProfile(field.uncorrected,other?.shift.map(v=>v??0)||[0,0],null)
      }
      if(check && field.grid){
        field.beforeReview=check.priorLocal && enabled?
          (use===measured?centered:EyeField.localProfile(profile,local,[measured[0],y],null)):
          EyeField.armedProfile(profile,measured,null)
        field.fixedCenter=EyeField.fixedProfile(profile,check,null)
        const shift=EyeField.anchor(a.previous,units,4,Math.max(1,check.oldScale))?.shift?.map(v=>v??0)||[0,0]
        field.previousGrid=EyeField.armedProfile(check.originalProfile,shift,null)
        // Shadow 4.1 with its own early-return rule. The paired raw
        // distance concerns the projection only, not simulated choices.
        const old=n=>EyeField.readingAnchor(a.rows.slice(0,n),a.times.slice(0,n),units,vertical,check.map)
        const first=old(a.previous.length)
        const complete=first?.shift.every(v=>v!==null) && Math.abs(first.shift[1])<=1.5
        const ref=complete?first:old(a.rows.length)
        // No shadow score if 4.1 would have required extra frames
        // that we did not record. A zero origin is not a measurement.
        field.version41=complete||a.extended?
          EyeField.armedProfile(profile,ref?.shift.map(v=>v??0)||[0,0],null):null
      }
    }
  }
  function beginField(){
    phase='question'
    checkAccuracy(false,true)
  }
  function trialOriginal(){
    if(phase!=='fieldIssue' || initialProfile.needsProbe || mode!=='grid')return
    check=null
    selection={engine:modelName(initialProfile.legacy),rejected:true,corrected:false}
    practice('五点检查未通过。现在实测原校准，不计成绩。',true)
  }
  function leaveField(observe=false){
    if(initialProfile.needsProbe)return finish()
    check=null
    field=null
    if(observe && q && eyeEligible(q)){
      questionId=q.id
      inMenu=false
      observeCursor=true
      return drawChoices('observe')
    }
    loadQuestion()
  }
  function checkResults() {
    phase = 'accuracyResult'
    resetFrame()
    guide = { reading:true }
    const rows = check.results
    check.samples = []
    const valid = rows.filter(r => Number.isFinite(r.error))
    if(check.vertical)return verticalResults(rows,valid.length)
    const median = (data,key) => {
      const s = data.map(r => r[key]).sort((a,b) => a-b)
      return (s[(s.length-1)>>1] + s[s.length>>1])/2
    }
    check.repair=EyeCalibration.repair(rows,[check.w,check.h],profile)
    const backLabel=check.direct?'返回答题':'返回观察'
    const direction = (v, negative, positive) =>
      (Math.abs(v)<.5 ? '0' : (v<0 ? negative : positive)+Math.round(Math.abs(v)))
    const cells = rows.map(r => '<tr><th>'+r.label+'</th>'+
      (Number.isFinite(r.error) ? '<td>'+Math.round(r.error)+'</td><td>'+direction(r.dx,'左','右')+
        '</td><td>'+direction(r.dy,'上','下')+'</td><td>'+Math.round(r.spread)+'</td>'
        : '<td colspan="4">有效帧不足</td>')+'</tr>').join('')
    const summary = valid.length ? '落点偏差中位数 '+Math.round(median(valid,'error'))+' px' : '未取得有效落点'
    const notes=[]
    if(valid.length===checks.length){
      const offsets=[]
      for(const [key,neg,pos,scale] of [['dx','左','右',check.w],['dy','上','下',check.h]]){
        const bias=median(valid,key)
        if(Math.abs(bias)>Math.max(10,.05*scale) && valid.filter(r=>r[key]*bias>0).length>=4)
          offsets.push('偏'+direction(bias,neg,pos)+' px')
      }
      if(offsets.length)notes.push('落点整体'+offsets.join('、'))
      // Measure vertical response independently on the two sides. Do
      // not report a global compression when only one side is distorted.
      const ratio=(upper,lower)=>(rows[lower].observed[1]-rows[upper].observed[1])/
        (rows[lower].goal[1]-rows[upper].goal[1])
      const left=ratio(1,4),right=ratio(3,2)
      if(Math.min(left,right)>0 && Math.max(left,right)<.82 && Math.abs(left-right)<.25)
        notes.push('上下跨度只有目标的 '+Math.round((left+right)*50)+'%')
      else if(Math.min(left,right)<=0)notes.push('至少一侧未能区分上下位置，请重新校准')
    }
    const name=modelName(initialProfile.legacy), alternative=modelName(!initialProfile.legacy)
    const pairs=rows.filter(r=>r.pair).map(r=>r.pair)
    let comparison='<p>本次使用'+name+'。</p>'
    if(check.models){
      const count=check.models[0].errors.length
      if(count===checks.length){
        const models=check.models.map(m=>({...m,score:m.errors.slice().sort((a,b)=>a-b)[2]}))
          .sort((a,b)=>a.score-b.score)
        check.canSwitch=true
        comparison='<div class="eyeModels">'+models.map(m=>
          '<button type="button" data-engine="'+m.key+'" aria-pressed="'+m.current+'" '+(m.current?'disabled':'')+'>'+
          '<span title="'+m.name+'">'+(m.key==='native'?'WebEyeTrack':m.name)+'</span><b>'+Math.round(m.score)+' px</b><small>'+(m.current?'当前使用':'切换')+'</small></button>'
        ).join('')+'</div><p>按五点偏差中位数排序，越小越准。只比较各算法同时稳定的帧，点击即可切换。</p>'
      }else comparison='<p>当前使用'+name+'。各算法共同测到 '+count+' / 5 点，暂不排名。</p>'
    }else if (check.alternate && pairs.length===checks.length) {
      const a=median(pairs,0), b=median(pairs,1)
      check.canSwitch=true
      comparison='<div class="eyeCompare"><div><span>当前 · '+name+'</span><b>'+Math.round(a)+' px</b></div>'+
        '<div><span>对照 · '+alternative+'</span><b>'+Math.round(b)+' px</b></div></div>'+
        '<p>上方只比较两种算法都稳定定位的帧，取五点偏差的中位数。数值越小越准。'+
        (b+10<a && pairs.filter(p=>p[1]<p[0]).length>=4 ? '对照算法在至少四处更准，可以切换后复测。':'')+'</p>'
    } else if (check.alternate) comparison='<p>两种算法共同测到 '+pairs.length+' / 5 点，暂不比较。</p>'
    const advice = check.repair
      ? check.repair.rescaled
        ? '检测到注视范围与屏幕不匹配。可以按五点测量结果调整横向或纵向幅度及偏移。'
        : '多个位置有一致偏移。可在本次眼控中校正，随后再测一次验证效果。'
      : valid.length < checks.length ? '部分位置缺少有效帧。请保持正脸，再测一次。'
      : '未发现适合统一校正的偏移。若某一侧持续偏差较大，可返回答题后单独校准该方向。'
    bar.innerHTML = '<b>测量结果</b><div>'+action('observeAgain',backLabel)+closeButton+'</div>'
    panel.className = 'eyeSettings'
    panel.innerHTML = '<div class="eyeSettingBox"><h2>'+summary+'</h2>'+
      (notes.length?'<p class="tuneFeedback">'+notes.join('。')+'。</p>':'')+
      comparison+'<p>下表按当前算法的有效帧计算，单位为像素。偏差是落点均值到蓝点的距离，抖动是落点围绕均值的波动。</p>'+
      '<div class="reportScroll"><table><thead><tr><th>位置</th><th>偏差</th><th>水平</th><th>垂直</th><th>抖动</th></tr></thead><tbody>'+
      cells+'</tbody></table></div><p class="tuneFeedback">'+advice+'</p><div class="eyeSettingActions">'+
      action('accuracy','再测一次','border')+
      (check.canSwitch && !check.models ? action('switchModel','切换到'+alternative,'border') : '')+
      (check.repair ? action('applyOffset',check.direct?'应用校正并答题':check.repair.rescaled?'校正范围':'校正偏移','primary') :
       action('observeAgain',backLabel,'primary'))+
      '</div></div>'
    foot.innerHTML = '<b>测量不计成绩</b><span>结果仅在本次眼控中使用</span>'
  }
  function verticalResults(rows,count) {
    const repair=check.repair=EyeCalibration.verticalRepair(rows,check.h,profile)
    const back=check.direct?'返回答题':'返回观察'
    const title=repair ? repair.rescaled?'上下幅度调整为当前的 '+repair.multiplier.toFixed(2)+' 倍':'可校正上下偏移'
      : count<5?'有效位置不足':'本次保留原设置'
    const detail=repair?'按左右两侧的上下距离校正，水平位置保持不变。可以在「方向微调」撤销。'
      : count<5?'请自然注视每个蓝点，等它移动后再看下一点。':'没有测到一致的纵向偏差。可以再测一次，或用答题页的加减按钮试调上下幅度。'
    const table=rows.map(r=>'<tr><th>'+r.label+'</th>'+
      (r.observed?'<td>'+Math.round(50+30*r.goal[1])+'%</td><td>'+Math.round(50+30*r.observed[1])+'%</td><td>'+Math.round(r.spreadY)+' px</td>':'<td colspan="3">有效帧不足</td>')+'</tr>').join('')
    bar.innerHTML='<b>校正上下</b><div>'+action('observeAgain',back)+closeButton+'</div>'
    panel.className='eyeSettings'
    panel.innerHTML='<div class="eyeSettingBox"><h2>'+title+'</h2><p>'+detail+'</p>'+
      '<div class="reportScroll"><table><thead><tr><th>位置</th><th>目标高度</th><th>测得高度</th><th>纵向抖动</th></tr></thead><tbody>'+
      table+'</tbody></table></div><p>从答题区顶部向下计算高度。应用后，上下微调以新校准为 100%。</p>'+
      '<div class="eyeSettingActions">'+action('accuracy','再测一次','border')+
      (repair?action('applyOffset','应用上下校正','primary'):action('observeAgain',back,'primary'))+'</div></div>'
    foot.innerHTML='<b>水平校准不变</b><span>仅本次眼控有效，不计成绩</span>'
  }
  function observeAgain() {
    const direct=check?.direct
    check = null
    phase = direct ? 'question' : 'observe'
    display(items)
  }
  function applyOffset() {
    if (phase !== 'accuracyResult' || !check?.repair) return
    saveAdjustment()
    initialProfile = {...initialProfile,[initialProfile.legacy?'legacyOffset':'offset']:check.repair.offset,
      [initialProfile.legacy?'legacyGain':'axisGain']:check.repair.scale}
    trims.vertical=0
    applyProfile()
    observeAgain()
  }
  function switchModel() {
    if (phase!=='accuracyResult' || !check?.canSwitch || !initialProfile.baseline) return
    saveAdjustment()
    initialProfile={...initialProfile,legacy:!initialProfile.legacy}
    applyProfile()
    observeAgain()
  }
  function selectEngine(key) {
    if(phase!=='accuracyResult' || !check?.canSwitch || !check.models?.some(m=>m.key===key && !m.current))return
    saveAdjustment()
    const {engines,engine,...active}=initialProfile
    // Keep offsets and directional corrections local to each projection.
    initialProfile={...engines[key],engine:key,engines:{...engines,[engine]:active}}
    applyProfile()
    observeAgain()
  }

  function toggleObservation() {
    if (phase !== 'question' && phase !== 'observe') return
    if(phase==='observe')return resume()
    phase = phase === 'question' ? 'observe' : 'question'
    if (phase === 'observe') observeCursor = true
    // Keep the current question and text, but drop all prior
    // dwell/blink evidence on entry and on returning to live answers.
    display(items)
  }
  function drawCursor(projection, time) {
    if (!pointVisible() || !cursorReadout) return
    if (!projection || !projection.every(Number.isFinite) || performance.now()-time>=300) return hideCursor()
    const { u, v, px, py } = screenPoint(...projection)
    const { host } = layout()
    cursor.style.transform = 'translate3d(' + (px - host.left) + 'px,' + (py - host.top) + 'px,0) translate(-50%,-50%)'
    if (cursor.hidden) cursor.hidden = false
    // Show the same estimate the tracker uses for hit testing. Only
    // throttle the text readout, not the actual gaze coordinates.
    if (!lastReadout || time - lastReadout >= 150) {
      lastReadout = time
      const label = 'X ' + Math.round(u) + '%　Y ' + Math.round(v) + '%'
      if (cursorReadout.textContent !== label) cursorReadout.textContent = label
    }
    clearTimeout(cursorExpiry)
    // The sample has already passed the capture-age check. Expire the
    // painted point by time since last delivery, not time since capture.
    cursorExpiry = setTimeout(hideCursor, 300)
  }
  const neutral = { left: 0, right: 0, top: 0, bottom: 0, vertical:0 }
  icons.plus = 'M12 4v16M4 12h16'
  icons.minus = 'M4 12h16'
  let trims = { ...neutral },
    historyStack = [],
    trialTimer,
    viewId = 0,
    initialProfile,
    eyeQuality = '',
    qualityTime = 0
  let practiceScore,
    qualityLabel = ''
  let readingStyle = 'auto',
    guide = {},
    issueSince = 0
  let session = 0,
    stream,
    model,
    engineStart,
    raf,
    watchdog,
    staleCue,
    advance,
    phase,
    profile,
    tracker,
    mode,
    cal,
    blinkMs = 240
  let options = [],
    items = [],
    replay = false,
    inMenu = false,
    zh,
    questionId
  let readScroll = [],
    lastFrame = 0,
    lastDetection = null,
    frameCallback = false,
    sampler = null
  $('eyeStart').innerHTML = ic('eye', 18) + '眼控'
  $('eyeStart').onclick = () => {
    if (!eyeEligible(q)) return
    cancelAdvance()
    keyboardMode = false
    if (current().learn) {
      rememberReading()
      calculate()
    }
    zh = current().translate
    showCursor = false
    observeCursor = true
    intro()
    eye.showModal()
  }
  function resetFrame() {
    clearTimeout(anchorTimer)
    if(guide.anchor)delete guide.anchor
    viewId++
    resetCursor()
    clearTimeout(staleCue)
    clearTimeout(trialTimer)
    clearTimeout(advance)
    advance = null
    options = []
    readScroll = []
    tracker?.clear(performance.now() + 380)
    cam.hidden = true
    eye.className = 'live'
    panel.className = ''
    panel.scrollTop = 0
    eye.dataset.phase = phase
  }
  function stop() {
    session++
    sampler = null
    check = null
    field=selection=null
    assisted=wantMotion=false
    motion=post=blinkFit=postResult=winkFit=gridCheck=null
    centerEvery=false
    clearTimeout(anchorTimer)
    resetCursor()
    engineStart?.abort()
    engineStart = null
    if (frameCallback) cam.cancelVideoFrameCallback(raf)
    else cancelAnimationFrame(raf)
    clearTimeout(watchdog)
    clearTimeout(advance)
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    cam.pause()
    cam.srcObject = null
    try {
      model?.close()
    } catch {}
    model = null
    historyStack = []
    trims = { ...neutral }
    initialProfile = null
    clearTimeout(staleCue)
    clearTimeout(trialTimer)
    delete eye.dataset.backend
    eyeQuality = ''
    qualityTime = 0
    cal = profile = tracker = null
    lastFrame = 0
    lastDetection = null
    options = []
    readScroll = []
    delete eye.dataset.mode
    delete eye.dataset.reading
    delete eye.dataset.quality
    practiceScore = null
    items = []
    guide = {}
    caption = ''
    trialTitle = ''
    qualityLabel = ''
    if (eyeScope) {
      eyeScope = false
      render()
    }
  }
  function finish() {
    stop()
    phase = 'off'
    panel.innerHTML = ''
    foot.innerHTML = ''
    bar.innerHTML = ''
    if (eye.open) eye.close()
    resumeReading()
  }
  function lastReport(){
    const r=window.EyeArchive?.load()
    if(!r)return ''
    return '<details class="storedTrial"><summary>上次试选　'+r.hits+' / '+r.total+'　·　'+buildLabel(r)+'　·　查看记录</summary>'+
      '<p>'+ (r.measurements.confirm==='wink'?'单眼眨':'双眼眨')+'　误选 '+r.wrong+'　未锁定 '+r.noLock+'　未确认 '+r.unconfirmed+
      (Number.isFinite(r.measurements.medianPx)?'　偏差 '+r.measurements.medianPx+' px':'')+'</p>'+
      '<div>'+action('lastDownload','导出上次报告')+action('forgetTrial','删除记录')+'</div></details>'
  }
  function forgetTrial(){
    const el=panel.querySelector('.storedTrial')
    if(!el)return
    if(window.EyeArchive?.clear())el.remove()
    else el.querySelector('p').textContent='浏览器未允许删除记录。'
  }
  function describeConfirm(){
    const use=$('blinkTime').value==='wink'
    $('confirmHelp').textContent=use?'选项锁定后，单眨左眼或右眼，另一只眼保持睁开。':'选项锁定后，按所选节奏双眼闭合再睁开。'
    $('confirmHelpTitle').textContent=use?'单眨':'双眨'
    $('eyeReading').options[1].textContent=use?'静读 · 单眨后选':'静读 · 慢眨后选'
  }
  function intro(message = '') {
    stop()
    phase = 'intro'
    resetFrame()
    eye.className = 'setup'
    bar.innerHTML = '<b>' + ic('eye', 21) + ' 四角定位 '+eyeBuild+'</b>' + closeButton
    panel.innerHTML =
      '<div class="eyeWelcome"><div class="eyeDiagram" aria-hidden="true"><i>A</i><i>B</i><i>C</i><i>D</i>' +
      ic('eye', 38) +
      '</div>' +
      '<h2>看向选项，眨眼确认</h2><p>头动校准后，跟随蓝点完成选项定位。答题前看中央蓝点约一秒，可在方向微调里关闭回中。</p>' +
      '<div class="eyeSteps"><p><b>注视</b>在选项卡内看稳约半秒，英文、中文和字母都可以。</p><p><b id="confirmHelpTitle">单眨</b><span id="confirmHelp"></span></p><p><b>长闭</b>闭眼约 1.3 秒再睁开，打开或收起菜单。</p></div>' +
      '<label>读题保护<select id="eyeReading"><option value="auto">自动 · 注视后选</option><option value="quiet">静读 · 慢眨后选</option></select></label>' +
      '<label>眼部采样<select id="eyeSampling"><option value="standard">标准采样</option><option value="smooth">亚像素采样 · 实验</option></select></label>' +
      '<label>确认方式<select id="blinkTime"><option value="wink">单眨 · 左右眼均可</option><option value="240">双眼慢眨</option><option value="110">双眼轻眨</option><option value="370">双眼长一点</option></select></label>' +
      lastReport()+
      (message ? '<p class="eyeError" role="alert">' + esc(message) + '</p>' : '') +
      action('motionStart','开启摄像头，校准视线和头动 '+ic('arrow',18),'primary')+
      '<div class="eyeStartLinks">'+action('fieldStart','跳过头动，校准并实测','eyeQuick')+
      action('start','只校准，直接练习','eyeQuick')+'</div>'+
      '<small>' +
      (window.offlineVision ? '识别引擎已内置。' : '首次开启可能需联网下载约 18 MB 的识别引擎。') +
      '画面只在本机处理，不录音、不保存或上传影像。退出或切到后台即关闭摄像头。最近一轮匿名试选结果仅保留在此浏览器，可删除。</small></div>'
    $('eyeReading').value = readingStyle
    $('blinkTime').value=wink?'wink':String(blinkMs)
    $('blinkTime').onchange=describeConfirm
    describeConfirm()
    foot.innerHTML = ''
  }
  function issue(error, loading = false) {
    if (error?.name) console.warn('Eye mode', error.name, error.message)
    const messages = {
      DetectionTimeout: '识别画面持续超时，已关闭摄像头。请检查摄像头或降低设备负载后重试。',
      NotAllowedError: '没有摄像头权限。请允许此页面访问摄像头，并检查系统的相机权限。',
      NotFoundError: '没有找到摄像头，请检查连接。',
      NotReadableError: '摄像头暂时无法使用，请检查是否被其他应用占用。',
      SecurityError: '浏览器限制了摄像头，请在新版 Chrome 中检查网站权限。',
    }
    intro(
      messages[error.name] ||
        (loading
          ? window.offlineVision
            ? '内置引擎加载失败，请使用新版 Chrome 重试。'
            : '识别引擎加载失败，请检查网络或使用离线版。'
          : '视频中断了。请检查摄像头后重新开启。'),
    )
  }
  async function start(verify=false) {
    assisted=verify
    readingStyle = $('eyeReading').value
    const subpixel = $('eyeSampling').value==='smooth'
    wink=$('blinkTime').value==='wink'
    eye.dataset.confirm=wink?'wink':'blink'
    blinkMs=wink?240:Number($('blinkTime').value)
    if (!navigator.mediaDevices?.getUserMedia)
      return intro('此浏览器未开放摄像头。请先在原浏览器导出进度，再用新版 Chrome 打开本文件并导入。')
    phase = 'loading'
    resetFrame()
    const token = ++session
    panel.innerHTML =
      '<div class="eyeLoading">' + ic('eye', 46) + '<h2>请允许访问摄像头</h2><p>准备本地识别模型…</p></div>'
    let loading = false
    try {
      const source = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      })
      if (token !== session) {
        source.getTracks().forEach((t) => t.stop())
        return
      }
      stream = source
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (token === session) issue({})
      })
      cam.srcObject = source
      panel.querySelector('h2').textContent = '正在启动眼控'
      watchdog = setTimeout(
        () => {
          if (token === session) issue({}, true)
        },
        window.offlineVision ? 16000 : 60000,
      )
      await cam.play()
      if (token !== session) return
      loading = true
      panel.querySelector('p').textContent = window.offlineVision
        ? '正在加载内置引擎…'
        : '正在加载识别引擎，首次可能需要下载约 18 MB…'
      engineStart = new AbortController()
      const detector = await EyeDetail.openPipeline(engineStart.signal,{subpixel})
      if (token !== session) {
        detector.close()
        return
      }
      model = detector
      eye.dataset.backend = detector.backend
      clearTimeout(watchdog)
      loading = false
      renewWatchdog(token)
      calibrate()
      if(wantMotion && typeof cam.requestVideoFrameCallback==='function')startSampler(token)
      else loop(token)
    } catch (error) {
      if (token === session) issue(error, loading)
    }
  }
  function renewWatchdog(token) {
    clearTimeout(watchdog)
    watchdog = setTimeout(() => {
      if (token === session) issue({ name: 'DetectionTimeout' })
    }, 4200)
  }
  // Subscribe before inference. When inference spans several frames, keep
  // only a notification for the current one, never a queue of images or
  // a second in-flight detection. Never consume a frame from another view.
  function startSampler(token){
    const state=sampler={busy:false,latest:null}
    frameCallback=true
    const live=()=>token===session && sampler===state
    const consume=async()=>{
      if(state.busy || !live())return
      state.busy=true
      try{
        while(live() && state.latest){
          const frame=state.latest
          state.latest=null
          if(frame.view!==viewId || performance.now()-frame.at>65)continue
          await loop(token)
        }
      }finally{state.busy=false}
    }
    const tick=(time,meta)=>{
      if(!live())return
      raf=cam.requestVideoFrameCallback(tick)
      if(Number.isFinite(meta?.mediaTime) && meta.mediaTime===state.media)return
      state.media=meta?.mediaTime
      state.latest={view:viewId,at:performance.now()}
      if(!state.busy)consume()
    }
    raf=cam.requestVideoFrameCallback(tick)
  }
  async function loop(token) {
    if (token !== session) return
    const time = performance.now()
    if (
      cam.readyState >= 2 &&
      cam.currentTime !== lastFrame &&
      (frameCallback || time - (loop.prev || 0) > 26)
    ) {
      loop.prev = time
      lastFrame = cam.currentTime
      let point
      try {
        const view = viewId
        const live = phase==='practice' && tracker && field?.live && !guide.preview &&
          !guide.anchor && stream && cam.srcObject===stream
        const timing = live ? {} : null
        const frame = await model.detect(cam, time, timing)
        if (token !== session) return
        const elapsed = performance.now() - time
        if (timing && view===viewId) field.detection.cadence(timing, elapsed, frame)
        if (!frame || view !== viewId || elapsed > 300) {
          if (tracker && view === viewId) {
            const event=tracker.interrupt(time)
            if (phase==='practice' && field?.live){
              const now=performance.now(),age=now-practiceScore.current.readyAt
              field.sample({...event,noFrame:true},age<0,now,null,null,-1,age)
            }
            if (phase==='accuracy' && check.field && time-check.start>=520)
              for(const m of check.field)m.sites.at(-1).seen++
            if (options.length) highlight(event,time)
            if (!event.paused) hideCursor()
          }
          schedule(token)
          return
        }
        // Only fresh detections count as progress, even when the video
        // itself keeps advancing on an overloaded device.
        // An uninterrupted stream slower than the admissible sample gap
        // cannot support blink timing. Do not loop indefinitely in setup.
        if (lastDetection !== null && time - lastDetection <= 300) renewWatchdog(token)
        lastDetection = time
        const { result, fine = {} } = frame
        if (eye.dataset.backend !== model.backend) eye.dataset.backend = model.backend
        point = EyeInput.read(result, cam.videoWidth, cam.videoHeight)
        if (!point.error) {
          // Only a confirmed engine shutdown can replace the session map.
          // Ignore isolated image dropouts. Never carry a pending blink or
          // a former card lock across two different coordinate systems.
          if(fine.networkActive===false && tracker && profile.fusion?.engine &&
            !['accuracy','accuracyResult','fieldIssue','report'].includes(phase)){
            const backup=initialProfile.engines?.iris || initialProfile.baseline
            if(!backup){intro('眼部模型已中断，请重新开启摄像头校准。');return}
            if(phase==='motion' || phase==='personal'){motion=post=null;intro('眼部模型已中断，请重新开启摄像头。');return}
            initialProfile=backup
            historyStack=[]
            applyProfile()
            tracker.clear(time+380)
            if(options.length)highlight({idx:-1})
            hideCursor()
          }
          if (fine.eyePixels > 0) Object.assign(point, fine)
          else if (fine.embedding) Object.assign(point,{neural:fine.neural,embedding:fine.embedding})
          if (time - qualityTime > 450) {
            qualityTime = time
            const width = Math.round(point.eyePixels)
            eyeQuality =
              '单眼宽约 ' +
              width +
              ' px · ' +
              (model.reduced ? '轻量定位' : width < 28 ? '细节少，稍靠近' : fine.embedding ? (model.subpixel?'亚像素采样':'标准采样') :
                fine.quality > 0.16 ? '双眼图像' : '使用眼部关键点')
            if (tracker?.fps)
              eyeQuality +=
                ' · ' + Math.round(tracker.fps) + ' fps' + (tracker.fps < 8 ? ' · '+slowHint() : '')
            if ($('eyeSignal')) $('eyeSignal').textContent = eyeQuality
            const label=$('eyeEngine')
            if(label && mode==='grid'){
              const reduced=model.reduced || fine.networkActive===false
              const text=reduced ? (model.reduced?'轻量定位 · 帧率低':'轻量定位 · 模型未运行') : qualityLabel
              if(label.textContent!==text)label.textContent=text
            }
          }
        }
      } catch (error) {
        if (token === session) issue(error)
        return
      }
      if (phase === 'personal') samplePost(point,time)
      else if (phase === 'motion') sampleMotion(point,time)
      else if (phase === 'calibrate') sample(point, time)
      else if (tracker) {
        if (point.error && advance) {
          clearTimeout(advance)
          advance = null
          $('eyeAuto')?.remove()
        }
        if(guide.anchor){
          sampleAnchor(point,time)
          if(time>=guide.anchor.end)finishAnchor()
          schedule(token)
          return
        }
        const observing=phase==='practice' && field?.live && !guide.preview
        const prev=observing || wantMotion?{blink:tracker.blink,ref:tracker.ref}:null
        const event = tracker.update(point, time, blinkFit?.ms??blinkMs, guide)
        if(wink && !guide.preview && (phase==='question'||phase==='practice')){
          if(event.interrupted)event.retry='识别中断，请重新看稳再单眨'
          else if(event.miss)event.retry='单眨时尚未锁定，请看稳后再试'
          else if(event.uncertain)event.retry='单眨信号偏弱，另一只眼保持睁开'
        }else if(wantMotion && !guide.preview && (phase==='question'||phase==='practice')){
          const prior=prev?.blink
          if(event.interrupted)event.retry='画面中断，请重新看稳再慢眨'
          else if(event.miss)event.retry='闭眼时还未锁定，请看稳后再慢眨'
          else if(prior?.choice>=0 && !tracker.blink && !event.choose && !event.menu &&
                  !point.error && prior.end-prior.start>=115){
            event.retry=prior.end-prior.start>=800?'闭眼太久，请缩短一点':
              prior.end-prior.start>=240?'闭眼采样不稳定，请再慢眨一次':
                '闭眼时间偏短，请'+slowHint()
          }
        }
        if(observing)field.detection.see(point,prev,tracker,event)
        if (phase === 'accuracy' || phase === 'accuracyResult' || phase==='fieldIssue') {
          if (phase === 'accuracy') sampleProbe(time,point)
          schedule(token)
          return
        }
        // A missing observation may briefly leave the last point painted.
        // Never refresh its expiry or use that position as a measurement.
        if (!event.paused || event.refresh && tracker.projected) drawCursor(tracker.projected, time)
        if (phase === 'observe') {
          // Observe locks but never dispatch blink actions or change pages.
          highlight(event, time)
          autoRead(time)
          schedule(token)
          return
        }
        if (advance && tracker.down !== null && time - tracker.down > 340) {
          clearTimeout(advance)
          advance = null
          $('eyeAuto')?.remove()
        }
        if (phase === 'practice' && observeTrial(event, performance.now(),point,time)) {
          schedule(token)
          return
        }
        if (phase === 'report' || phase === 'adjust') {
          if (event.menu) resume()
          schedule(token)
          return
        }
        if (event.wake) {
          guide.reading = false
          guide.quietUntil = time + 350
          delete eye.dataset.reading
          highlight({ idx: -1 })
        } else if (event.menu) back()
        else if (event.choose) select(event.idx, true)
        else highlight(event, time)
        autoRead(time)
      }
    }
    schedule(token)
  }
  function schedule(token) {
    if (token === session && !sampler) {
      frameCallback = typeof cam.requestVideoFrameCallback === 'function'
      raf = frameCallback
        ? cam.requestVideoFrameCallback(() => loop(token))
        : requestAnimationFrame(() => loop(token))
    }
  }
  function calibrate(direction = 'full') {
    const returnObserve=phase==='observe' && direction==='center'
    const partial = direction !== 'full' && initialProfile
    if (!partial) direction = 'full'
    phase = 'calibrate'
    tracker = null
    resetFrame()
    delete eye.dataset.mode
    bar.innerHTML =
      '<b>' +
      ic('eye', 20) +
      (direction === 'center'
        ? ' 快速回中'
        : partial
          ? ' ' + directions[direction] + '校准'
          : ' 视线校准') +
      '</b><span id="eyeStep"></span><div>' +
      (initialProfile && !initialProfile.needsProbe ? action('cancelCal', '取消') : '') +
      closeButton +
      '</div>'
    panel.innerHTML = '<div id="eyeDot"><i></i></div>'
    foot.innerHTML =
      '<b id="eyeHint">正对屏幕，跟随蓝点</b><span id="eyeSignal">' +
      esc(eyeQuality || '正在检查眼部细节') +
      '</span>'
    cal = {
      groups: [],
      direction,returnObserve,
      start: 0,
      frames: [],
      last: 0,
      cursor: 0,
      steps: [...EyeCalibration.steps[direction]],
      unstable: new Set(),
      repair: false,
    }
    dot()
  }
  function dot() {
    viewId++
    const i = cal.steps[cal.cursor],
      [x, y] = points[i]
    $('eyeStep').textContent =
      (cal.repair ? '补测 ' : '第 ') + (cal.cursor + 1) + ' / ' + cal.steps.length + ' 点'
    Object.assign($('eyeDot').style, { left: x + '%', top: y + '%' })
    $('eyeDot').style.setProperty('--turn', '0deg')
    $('eyeDot').dataset.point = i
    cam.hidden = cal.cursor !== 0
  }
  function sample(point, t) {
    const c = cal,
      id = c.steps[c.cursor]
    const err =
      point.error ||
      (point.le < 0.075 || point.re < 0.075 || Math.min(point.lb, point.rb) > 0.63
        ? '请睁开双眼注视蓝点'
        : '')
    if (t - c.last > 350 || point.error || (err && c.start && t - c.lastValid > 180)) {
      c.start = 0
      c.frames = []
    }
    c.last = t
    const msg =
      err ||
      (c.direction === 'center'
        ? '保持新坐姿，注视正中央'
        : c.repair
          ? '只补测不稳定的位置，继续看蓝点'
          : c.direction !== 'full'
            ? '微调' + directions[c.direction] + ' · 跟随蓝点'
            : id === 12
              ? '回到中心，保持坐姿'
              : '保持头部不动，注视蓝点')
    if ($('eyeHint').textContent !== msg) $('eyeHint').textContent = msg
    if (err) {
      if (!c.start) $('eyeDot').style.setProperty('--turn', '0deg')
      return
    }
    c.lastValid = t
    if (!c.start) c.start = t
    const elapsed = t - c.start
    const settle = c.cursor === 0 ? 690 : 420
    // Keep the stable tail, not the first samples after a large eye movement.
    if (elapsed >= settle) c.frames.push({ ...point, timestamp: t })
    while (c.frames.length > 8 && t - c.frames[0].timestamp > 560) c.frames.shift()
    const duration = settle + 510
    const progress = Math.min(1, elapsed / duration, 0.5 + c.frames.length / 16)
    $('eyeDot').style.setProperty('--turn', progress * 360 + 'deg')
    if (elapsed < duration || c.frames.length < 8) return
    const quality = EyeInput.fixation(c.frames)
    if (!quality.stable && elapsed < duration + 1050) {
      $('eyeHint').textContent = quality.reason + '，继续看当前蓝点'
      return
    }
    if (!quality.stable) c.unstable.add(id)
    else c.unstable.delete(id)
    c.groups[id] = c.frames
    c.frames = []
    c.start = 0
    if (++c.cursor < c.steps.length) {
      dot()
      return
    }
    if (c.direction === 'center') {
      const centered = EyeCalibration.recenter(initialProfile, c.groups[12])
      cal = null
      if (centered) {
        saveAdjustment()
        initialProfile = centered
        applyProfile()
        if(c.returnObserve)return drawChoices('observe')
        resume()
      } else {
        applyProfile()
        tuneView('新位置与校准时相差较大，已保留原设置。请回到原位或完整校准。')
      }
      return
    }
    if (c.direction !== 'full') {
      const tuned = c.unstable.size ? null : EyeCalibration.refine(initialProfile, c.direction, c.groups)
      if (tuned) {
        saveAdjustment()
        initialProfile = tuned
        trims = { ...trims, [c.direction]: 0 }
      }
      cal = null
      applyProfile()
      practice(tuned ? directions[c.direction] + '已更新，其他微调保留' : '本次信号不稳定，沿用原校准')
      return
    }
    const candidate = EyeCalibration.fit(c.groups)
    // Never ask for another complete pass automatically. Only revisit a
    // bounded number of questionable *targets*, based on their geometry.
    if (!c.repair) {
      const ids = [...new Set([...c.unstable, ...candidate.issues])].filter((i) => i >= 1 && i <= 10)
      if (ids.length && ids.length <= 3) {
        c.repair = true
        c.steps.push(...ids)
        dot()
        return
      }
    }
    cal = null
    if (c.unstable.size || candidate.issues.length) candidate.noisy = true
    const needsProbe=assisted && candidate.mode==='grid' && candidate.fusion?.engine &&
      candidate.issues.length>=4 && !c.unstable.size
    if(needsProbe){
      candidate.needsProbe=true
      const models=Object.entries(candidate.engines||{[candidate.engine]:{...candidate}})
      candidate.engines=Object.fromEntries(models.filter(([,m])=>m.fusion?.engine))
    }else if (c.unstable.size >= 3 || candidate.issues.length >= 4 || [0, 11, 12].some((i) => c.unstable.has(i))) {
      candidate.mode = 'unavailable'
      candidate.reason ||= '校准不稳定'
    }
    if (initialProfile?.mode === 'grid' && !initialProfile.needsProbe && (candidate.drift || candidate.mode !== 'grid')) {
      applyProfile()
      practice('本次信号不稳定，已保留上次校准')
      return
    }
    if (initialProfile && !initialProfile.needsProbe) saveAdjustment()
    selection=null
    postResult=blinkFit=winkFit=gridCheck=null
    initialProfile = candidate
    trims = { ...neutral }
    applyProfile()
    if (!eyeScope) {
      eyeScope = true
      calculate()
    }
    if(assisted && mode==='grid'){
      questionId=q?.id
      replay=false
      inMenu=false
      return beginField()
    }
    loadQuestion()
  }
  function applyProfile() {
    profile = EyeCalibration.trim(sessionProfile(initialProfile.legacy), trims)
    tracker = new EyeInput.Tracker(blinkFit?EyeField.armedProfile(profile,[0,0],blinkFit):profile)
    mode = profile.mode
    reportQuality()
  }

  function reportQuality() {
    const caution = profile.mode !== 'grid' || profile.noisy || profile.drift
    eye.dataset.quality = caution ? 'caution' : 'stable'
    qualityLabel = mode !== 'grid' ? profile.reason || '无法定位'
      : initialProfile.engine ? modelName(false)
      : profile.offset ? '已校正落点'
      : profile.drift ? '中心有偏移'
      : profile.fusion || initialProfile.legacy ? modelName(initialProfile.legacy)
      : profile.maps.some(m => m.verticalKey !== 'y') ? '辅助定位'
      : profile.noisy ? '视线有波动' : '已校准'
    if(profile.posture)qualityLabel+=' · 头动补偿'
  }
  function saveAdjustment() {
    historyStack.push({ base: initialProfile, trims: { ...trims } })
    if (historyStack.length > 12) historyStack.shift()
  }
  function verticalControls() {
    return '<div class="eyeVertical" role="group" aria-label="上下幅度">'+
      action('vertical','校正上下','verticalMeasure')+
      '<button data-height="-20" aria-label="减小上下幅度" '+(trims.vertical<=-40?'disabled':'')+'>'+ic('minus',14)+'</button>'+
      '<output title="相对当前校准的上下幅度">'+(100+trims.vertical)+'%</output>'+
      '<button data-height="20" aria-label="增大上下幅度" '+(trims.vertical>=160?'disabled':'')+'>'+ic('plus',14)+'</button></div>'
  }
  function changeHeight(delta) {
    if(!['question','observe','adjust'].includes(phase) || Math.abs(delta)!==20 ||
       trims.vertical+delta < -40 || trims.vertical+delta > 160)return
    saveAdjustment()
    trims.vertical+=delta
    applyProfile()
    if(phase==='adjust')return tuneView('上下幅度已调整，水平位置不变。')
    // Do not mix a previous fixation with the rescaled observations.
    viewId++
    guide.quietUntil=performance.now()+300
    highlight({idx:-1})
    foot.querySelector('.eyeVertical').outerHTML=verticalControls()
  }
  function tuneView(feedback = '') {
    inMenu = true
    phase = 'adjust'
    resetFrame()
    guide = { reading: true, visible: -1 }
    items = []
    bar.innerHTML =
      '<b>' +
      ic('settings', 19) +
      '方向微调</b><div>' +
      action('return', '返回答题') +
      closeButton +
      '</div>'
    panel.className = 'eyeSettings'
    const rows = Object.entries(directions)
      .map(([key, label]) => {
        const n = trims[key]
        const step = (delta, name) =>
          '<button data-trim="' +
          key +
          '" data-delta="' +
          delta +
          '" aria-label="' +
          label +
          name +
          '"' +
          (n === Math.sign(delta) * 20 ? ' disabled' : '') +
          '>' +
          ic(delta === 5 ? 'plus' : 'minus', 15) +
          '</button>'
        return (
          '<div class="eyeTuneRow"><b>' +
          { left: '←', right: '→', top: '↑', bottom: '↓' }[key] +
          ' ' +
          label +
          '</b>' +
          '<div class="eyeStepper">' +
          step(-5, '减弱') +
          '<output data-offset="' +
          key +
          '">' +
          (n > 0 ? '+' : '') +
          n +
          '%</output>' +
          step(5, '增强') +
          '</div>' +
          '<button class="border" data-tune="' +
          key +
          '">单独校准</button></div>'
        )
      })
      .join('')
    panel.innerHTML =
      '<div class="eyeSettingBox"><h2>哪个方向看不准？</h2><p>看文字没反应，点 + 增强对应方向。读题时容易误选，点 − 降低。每次调整 5%，退出眼控后重置。</p>' +
      (wantMotion?'<div class="eyeVerticalRow"><b>每题开始看蓝点回中</b>'+action('changeCenter',centerEvery?'已开启，点此关闭':'已关闭，点此开启','border')+'</div>':'')+
      (canSwitchGrid()?'<div class="eyeVerticalRow"><b>定位方式</b>'+action('restoreGrid',originalGrid()?'切回选项校正':'切回原校正','border')+'</div>':'')+
      (mode==='grid'?'<div class="eyeVerticalRow"><b>上下幅度</b>'+verticalControls()+'</div>':'')+
      '<div class="eyeTuneRows">' +
      rows +
      '</div><p class="tuneFeedback" role="status">' +
      esc(feedback || '答题中按 R 或点「回中」可快速校准。经常换姿势，可以单独校准头动。') +
      '</p>' +
      '<div class="eyeSettingActions">' +
      '<button data-eye="undoTrim" ' +
      (historyStack.length ? '' : 'disabled') +
      '>撤销上一步</button>' +
      action('resetTrim', '微调归零') +
      action('recenter', '快速回中') +
      (mode==='grid'&&!initialProfile.legacy?action('motion','校准头动'):'')+
      action('calibrate', '完整校准', 'border') +
      action('test', '开始试选', 'primary') +
      '</div></div>'
    foot.innerHTML = '<b id="eyeHint">长闭眼返回本题</b><span id="eyeSignal">' + esc(eyeQuality) + '</span>'
    addCursorControl()
  }
  function changeTrim(key, delta) {
    if (!Object.hasOwn(directions, key) || Math.abs(delta) !== 5 || Math.abs(trims[key] + delta) > 20)
      return
    saveAdjustment()
    trims[key] += delta
    applyProfile()
    tuneView(directions[key] + '已调整，可进入试选检查效果。')
    panel
      .querySelector('[data-trim="' + key + '"][data-delta="' + delta + '"]')
      ?.focus({ preventScroll: true })
  }
  function undoTrim() {
    const prev = historyStack.pop()
    if (!prev) return
    initialProfile = prev.base
    trims = prev.trims
    applyProfile()
    tuneView('已恢复上一步的校准和微调。')
  }
  function resetTrim() {
    if (Object.values(trims).some(Boolean)) saveAdjustment()
    trims = { ...neutral }
    applyProfile()
    tuneView('四向微调已归零，保留校准结果。')
  }
  function practice(message = '试选不计入成绩，请按提示看文字或字母并'+gestureName()+'。', translations=assisted) {
    if (mode !== 'grid') return tuneView(qualityLabel + '，请重新校准后再试选。')
    practiceScore = new EyeTrials(mode, performance.now(),translations,wantMotion)
    field=new EyeField.Trials()
    field.engine=modelName(initialProfile.legacy)
    if(activeGrid() && translations){
      field.grid=new EyeField.MotionCheck()
      field.control=new EyeField.MotionCheck()
      field.review=new EyeField.MotionCheck()
      field.centerCheck=new EyeField.MotionCheck()
    }
    if(profile.posture && translations && !activeGrid()?.local && !activeGrid()?.axes?.some(Boolean)){
      field.motion=new EyeField.MotionCheck()
      field.uncorrected=EyeCalibration.trim({...initialProfile,posture:null},trims)
    }
    drawPractice(message)
  }
  function settleTrial(result) {
    field.live.detection=field.detection.summary()
    field.finish(result.outcome)
    const goal = ABC[result.goal]
    const feedback =
      result.outcome === 'hit'
        ? '命中 ' + goal
        : result.outcome === 'wrong'
          ? '目标 ' + goal + '，选中 ' + ABC[result.selected]
          : result.outcome === 'unconfirmed'
            ? '锁定 ' + goal + ' 后未确认'
            : '未锁定 ' + goal
    if (practiceScore.current) drawPractice(feedback)
    else showReport()
  }
  let trialTitle = ''
  function trialClock() {
    if (phase !== 'practice' || !practiceScore?.current) return
    const now = performance.now(),
      trial = practiceScore.current
    if (now >= trial.deadline) {
      const ended = practiceScore.tick(now)
      if (ended) settleTrial(ended)
      return
    }
    if(now>=trial.readyAt && extendAnchor())return trialClock()
    const preview = now < trial.readyAt
    if (!preview && $('trialPrompt')?.textContent !== trialTitle) {
      finishAnchor()
      $('trialPrompt').textContent = trialTitle
      if(practiceScore.translations){
        const el=panel.querySelector('[data-option="'+trial.goal+'"] .eyeOpt>span')
        const text=trial.target==='translation'?el.querySelector('small').firstChild:el.firstChild
        const word=field.word
        const index=text.nodeValue.indexOf(word)
        if(index>=0){
          const range=new Range()
          range.setStart(text,index)
          range.setEnd(text,index+word.length)
          const mark=document.createElement('mark')
          mark.className='eyeWord'
          range.surroundContents(mark)
          mark.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
          field.wordAt=performance.now()
        }
      }
      cursorBounds = null
    }
    const text = preview ? '先读提示' : '剩 ' + Math.ceil((trial.deadline - now) / 1000) + ' 秒'
    if ($('trialTime') && $('trialTime').textContent !== text) $('trialTime').textContent = text
    trialTimer = setTimeout(
      trialClock,
      Math.min(200, Math.max(10, (preview ? trial.readyAt : trial.deadline) - now)),
    )
  }
  function drawPractice(message) {
    inMenu = true
    const labels = ['A quiet morning', 'A bright afternoon', 'A cool evening', 'A starry night']
    const translations=['宁静的清晨','明亮的午后','凉爽的傍晚','繁星满天的夜晚']
    const report = practiceScore.summary(),
      trial = practiceScore.current,
      goal = ABC[trial.goal]
    const tryChoice = (i, byBlink) => {
      if (!byBlink) {
        $('trialMessage').textContent = '点击不计入检测。请看提示位置，'+gestureName()+'确认。'
        return
      }
      const result = practiceScore.choose(i, performance.now())
      if (result) settleTrial(result)
    }
    trialTitle = trial.target === 'text' ? '看选项文字「' + labels[trial.goal] + '」' : '看字母 ' + goal
    field.wordAt=null
    field.detection=new EyeField.GestureStats()
    field.start(trial.goal,{text:'英文',translation:'翻译',letter:'字母'}[trial.target])
    if(practiceScore.translations){
      field.word=(trial.target==='text'?['quiet','afternoon','evening','starry']:['清晨','明亮','凉爽','夜晚'])[trial.goal]
      trialTitle='看「'+field.word+'」，看稳后'+gestureName()
    }
    screen(
      'practice',
      '<h2 id="trialPrompt">'+(field.motion && [2,5].includes(trial.index)?'稍换坐姿，继续试选':'请先看这里')+'</h2><p class="trialRow">' +
        (trial.index + 1) +
        ' / 8　·　<span id="trialTime"></span>　·　眨眼命中 ' +
        report.hits +
        ' / ' +
        report.total +
        '</p><p id="trialMessage">' +
        esc(message) +
        '</p><p id="eyeSignal">' +
        esc(eyeQuality) +
        '</p>',
      labels.map((txt, i) => ({ ...task(ABC[i], txt, (blink) => tryChoice(i, blink),
        practiceScore.translations?translations[i]:''), trialIndex: i })),
    )
  }
  function observeTrial(event, now, point, captured=now) {
    const trial = practiceScore.current
    const z=tracker.projected
    // A fixation begun before the goal appeared cannot count as a timed
    // lock or submission, including the first frame after the countdown.
    if (guide.preview && now >= trial.readyAt && now < trial.deadline) {
      finishAnchor()
      guide.preview = false
      tracker.clear(now)
      return true
    }
    const target=panel.querySelector('.eyeWord')?.getBoundingClientRect()
    const age=captured-(field.wordAt??trial.readyAt)
    if((field.motion||field.grid) && target && tracker.raw && age>=480 && now<trial.deadline){
      const distance=z=>{
        if(!z?.every(Number.isFinite))return NaN
        const {px,py}=screenPoint(...z)
        return Math.hypot(px-target.left-target.width/2,py-target.top-target.height/2)
      }
      if(field.grid && field.previousGrid && activeGrid()){
        const current=distance(tracker.raw)
        field.grid.sample(trial.index,true,distance(field.previousGrid.project(point)),current)
        if(field.beforeReview)field.review.sample(trial.index,true,distance(field.beforeReview.project(point)),current)
        if(field.fixedCenter)field.centerCheck.sample(trial.index,true,distance(field.fixedCenter.project(point)),current)
        if(field.version41)field.control.sample(trial.index,true,distance(field.version41.project(point)),current)
      }
      if(field.motion && profile.posture)field.motion.sample(trial.index,profile.posture.distance(point)>.5,
        distance((field.off||field.uncorrected).project(point)),distance(tracker.raw))
    }
    if(now<trial.deadline)field.sample(event,now<trial.readyAt,now,z&&screenPoint(...z),
      target && {x:target.left+target.width/2,y:target.top+target.height/2,
        box:panel.querySelector('[data-option="'+trial.goal+'"]')?.getBoundingClientRect()},
      z?hitTest(...z):-1,now-trial.readyAt,age)
    const option = event.confirmable ? options[event.idx] : null
    const timeout = practiceScore.observe(now, {
      lock: option?.trialIndex ?? -1,
      blink: event.miss === 'unlocked' || (now < trial.readyAt && !!event.choose),
    })
    if (timeout) {
      settleTrial(timeout)
      return true
    }
    if (now < trial.readyAt) return true
    return false
  }
  function trialReport(){
    const result=field.result()
    if(field.grid && activeGrid()){
      const compare=control=>{
        const {tested,off,on}=control.report()
        const worse=tested>=4 && on>off+10 && on>off*1.12
        return {tested,previous:off,current:on,worse,words:control.perWord()}
      }
      result.gridCheck=compare(field.grid)
      result.v41=compare(field.control)
      result.reviewCheck=compare(field.review)
      result.centerCheck=compare(field.centerCheck)
    }
    const score=practiceScore.summary()
    if(wink && score.recommendation==='blink')score.advice='看稳后单眨任意一只眼，另一只眼保持睁开。'
    const caution=practiceScore.translations ? result.medianPx==null?'有效样本不足，无法判断标记词的定位偏差。':
      result.topDy>panel.clientHeight*.065 && result.bottomDy < -panel.clientHeight*.065?
        '上排落点偏下、下排偏上，建议点「校正上下」后再测。':
      result.medianPx>Math.min(80,panel.clientHeight*.12)?
        '落点偏差仍然较大。选中整张卡片并不代表对准了词，请重新校正落点。':'' : ''
    return {...score,...(caution?{advice:caution}:{}),measurements:{...result,build:eyeBuild,caution,engine:field.engine,
      changedDuringTrial:field.engine!==modelName(initialProfile.legacy),
      confirm:wink?'wink':'blink',personal:originalGrid()?{...postResult,gain:Math.round(gridCheck.oldScale*100),grid:undefined}:
        gridCheck && !activeGrid()?{...postResult,grid:undefined}:postResult,
      balanced:!!practiceScore.balanced,headMotion:profile.posture?.stats||null,comparison:field.motion?.report(),blinkMs,automatic:practiceScore.translations?selection:null}}
  }
  function reportNotes(data){
    const d=data.measurements
    const total=k=>d.rows.reduce((sum,r)=>sum+(r.detection?.[k]||0),0)
    const locked=d.rows.filter(r=>r.first!=null && !r.wrongFirst).length
    const windows=d.rows.filter(r=>r.access?.runs)
    const firstTry=d.rows.filter(r=>r.outcome==='hit' && r.access?.runs===1 &&
      !r.offTarget && !r.relit && !r.access.retry && !r.interrupted).length
    const timing=windows.length?'一次锁定并完成确认 '+firstTry+' / '+data.total+' 轮。各轮最长连续可确认时间（毫秒）'+
      d.rows.map(r=>r.access?.runs?r.access.longestMs:'—').join('、')+'。':''
    const summary=d.changedDuringTrial?'定位引擎在试选中途改变，请重测。':
      d.missing>.2*d.frames || d.seen<.40*d.frames || !d.frames?'有效画面不足，请检查画面或光线后再测。':
      d.interrupted>=2?'眨眼期间有多次识别中断。可展开下方详情查看帧间隔。':
      !wink&&data.unconfirmed&&total('shortAfterLock')>=2?'锁定后有多次闭眼信号未持续足够久，请看稳后双眼轻闭约半秒。':
      data.wrong||d.offTarget?'曾经锁到别的选项。可以点「方向微调」或重新校准。':
      data.noLock?'部分目标一直未锁定。请检查落点偏差和上下范围。':
      data.unconfirmed&&wink?'已锁定但单眨未确认。另一只眼保持睁开，也可以换一侧单眨。':
      data.unconfirmed?'已经锁到目标，但慢眨未确认。可放慢眨眼，或调整眨眼灵敏度。':
      d.blank?'在看中央提示时也出现锁定。读题时可使用静读模式。':
      d.lost?'指示点仍在目标内时出现过掉锁。可以再测一次观察是否复现。':
      d.relit?'目标边框曾熄灭后重新亮起。移开目光再看回来也会计入。':
      d.caution?'':'本轮未记录到误选或漏选。更换坐姿或光线后可能需要重新测量。'
    const note=selection && practiceScore.translations?
      selection.rejected?'五点检查未通过，沿用原校准。':
      '五点校正'+(selection.corrected?'已应用':'未调整幅度或偏移')+'，':''
    const vertical=v=>v==null?'—':v===0?'0 px':(v>0?'偏下 ':'偏上 ')+Math.abs(v)+' px'
    const distance=practiceScore.translations?'<p class="trialContext">标记词中位偏差 <b>'+
      (d.medianPx==null?'—':d.medianPx+' px')+'</b>　上排'+vertical(d.topDy)+'　下排'+vertical(d.bottomDy)+'</p>':''
    const axes=d.automatic?.axes && d.engine==='双轴组合'?
      '（水平用'+esc(d.automatic.axes[0])+'，垂直用'+esc(d.automatic.axes[1])+'）':''
    const c=d.comparison
    const grid=d.gridCheck
    const mapNote=grid?.tested?'<p class="motionOutcome">同帧定位偏差（'+grid.tested+' 轮，越小越好）　原校正 '+
      grid.previous+' px　→　选项校正 '+grid.current+' px'+(grid.worse?'，可切回原校正。':'')+'</p>':''
    const local=d.personal?.grid?.local
    const verified=['水平','垂直'].filter((_,i)=>d.personal?.grid?.axes?.[i]).join('、')
    const localText=[local?.applied?(local.kind==='tilt'?'斜向校正':'分区缩放')+' · '+esc(local.source)+' · '+d.rows.filter(r=>r.center?.local).length+' 轮生效':
      local && !verified?'分区复核未采用，保留整体校正。有效回中 '+local.check.centers+' / 3，配对位置 '+local.check.pairs+' / 4':'',
      verified?verified+'校正通过两轮复核':''].filter(Boolean).join('　')
    const subtest=(label,m)=>m?.tested?label+'（'+m.tested+' 轮）'+m.previous+' → '+m.current+' px。':''
    const paired=d.v41?.tested?'<p class="motionOutcome">同帧对比（'+d.v41.tested+' 轮）　4.1 '+d.v41.previous+' px → '+eyeBuild+' '+d.v41.current+' px'+(d.v41.worse?'，本轮偏差增大':'')+'</p>':''
    const comparison=c?(c.changed?
      '　换姿势 '+c.changed+' 轮，原始落点中位偏差 '+c.off+' → '+c.on+' px。'+(c.worse?'补偿后偏差增大，建议关闭再测。':''):
      '　未测到足够的姿势变化，效果待验证。'):''
    return '<p class="trialContext">'+note+'试选使用'+esc(d.engine)+axes+'。试选结果不参与校准。</p>'+
      (d.personal&&!d.personal.skipped&&wink?'<p class="motionOutcome">单眨采到 '+d.personal.measured+' / 2 次　·　左右眼均可　·　上下缩放 '+d.personal.gain+'%</p>':
       d.personal&&!d.personal.skipped?'<p class="motionOutcome">慢眨采到 '+d.personal.measured+' / 2 次　·　'+(d.personal.adjusted?'个人':'原始')+'阈值 '+d.personal.requiredMs+' ms　·　上下缩放 '+d.personal.gain+'%</p>':'')+
      '<div class="fieldMetrics">'+[['首次锁对',locked+' / '+data.total],['误锁到别项',d.offTarget+' 轮'],
        ['边框重亮',d.relit+' 次'],['确认中断',d.interrupted+' 次']].map(([k,v])=>
          '<div><span>'+k+'</span><b>'+v+'</b></div>').join('')+'</div>'+
      (d.headMotion||d.automatic?.motion?'<p class="motionOutcome">'+esc(motionLabel(d.headMotion||d.automatic.motion)+comparison)+'</p>':'')+
      (localText?'<p class="motionOutcome">'+localText+'</p>':'')+paired+mapNote+distance+'<p class="fieldAdvice">'+summary+d.caution+'</p>'+
      '<details class="fieldMore"><summary>查看定位和帧间隔</summary><p>'+
      (practiceScore.translations?'提示后 480 毫秒起，逐轮取落点到词中心的中位距离，再取八轮中位数。按提示注视才有参考意义。':'')+
      (grid?.tested?'同帧对比固定本次头动模型，比较平滑前的定位偏差。原校正只用三个点，4.1 用四角整体校正。试选只用当前版决定锁定。':'')+
      subtest('本次新增校正前后',d.reviewCheck)+subtest('关闭与开启每题回中',d.centerCheck)+timing+
      (wink?'单眨 '+total('winks')+' 次，信号不足 '+total('uncertain')+' 次，尚未锁定 '+total('unlocked')+' 次，两眼同步闭合 '+total('conflicts')+' 次。':
      '眼睑收窄 '+total('edges')+' 次，其中首帧未达到闭眼标准 '+total('below')+' 次。锁定后有 '+total('shortAfterLock')+' 次闭眼未通过时长或稳定性检查，闭眼时未锁定 '+total('unarmed')+' 次。')+
      '有效定位 '+d.seen+' / '+d.frames+' 帧，含眨眼在内。未取到及时画面 '+d.missing+' 帧，最长帧间隔 '+d.maxGap+' 毫秒。'+
      '落在目标内 '+d.inside+' 帧，其中可确认 '+d.ready+' 帧，卡内掉锁 '+d.lost+' 次。中央提示期间有 '+d.blank+' 轮出现锁定。</p></details>'
  }
  function showReport() {
    inMenu = true
    phase = 'report'
    resetFrame()
    guide = { reading: true, visible: -1 }
    items = []
    const data = trialReport()
    const saved=window.EyeArchive?.save(data)
    const time = (n) => (n == null ? '—' : (n / 1000).toFixed(2) + ' s')
    const groups = { ...directions, text: '英文', ...(practiceScore.translations?{translation:'翻译'}:{letter:'字母'}) }
    const rows = Object.entries(groups)
      .map(([key, label]) => {
        const r = data.groups[key]
        return (
          '<tr><th scope="row">' +
          label +
          '</th><td>' +
          r.hits +
          ' / ' +
          r.total +
          '</td><td>' +
          r.wrong +
          '</td><td>' +
          r.noLock +
          '</td><td>' +
          r.unconfirmed +
          '</td><td>' +
          time(r.medianLockMs) +
          '</td></tr>'
        )
      })
      .join('')
    const rec = Object.hasOwn(directions, data.recommendation) ? data.recommendation : null
    bar.innerHTML =
      '<b>' + ic('eye', 20) + '试选结果 '+eyeBuild+'</b><div>' + action('return', '返回答题') + closeButton + '</div>'
    panel.className = 'eyeSettings'
    panel.innerHTML =
      '<div class="eyeSettingBox"><div class="reportHeading"><h2>眨眼命中 ' +
      data.hits +
      ' / ' +
      data.total +
      '</h2><b>' +
      modeName[mode] +
      '</b></div>' +
      reportNotes(data)+
      '<div class="reportScroll"><table><thead><tr><th>目标</th><th>命中</th><th>误选</th><th>未锁定</th><th>未确认</th><th>锁定用时</th></tr></thead><tbody>' +
      rows +
      '</tbody></table></div>' +
      '<p>误选 ' +
      data.wrong +
      ' 次，未锁定 ' +
      data.noLock +
      ' 次，已锁定但未确认 ' +
      data.unconfirmed +
      ' 次。' +
      '中位用时从读题保护结束算到锁定目标。' +
      '</p>' +
      '<p class="tuneFeedback">预读时出现候选锁定 ' +
      data.readingLocks +
      ' 次，无目标'+gestureName()+' ' +
      data.extraBlinks +
      ' 次。仅供本轮诊断。</p>' +
      '<div class="eyeSettingActions">' +
      action('exportTrial', '导出匿名报告') +
      (canSwitchGrid()?action('restoreGrid',originalGrid()?'切回选项校正':'切回原校正','border'):'')+
      (profile.posture?action('withoutMotion','关闭补偿再测','border'):'')+
      (q && eyeEligible(q) ? action('fieldObserve','只看不答','border') : '') +
      action('adjust', '方向微调', 'border') +
      (rec ? '<button class="border" data-tune="' + rec + '">校准' + directions[rec] + '</button>' : '') +
      action('test', '再测一次', 'primary') +
      '</div></div>'
    foot.innerHTML = '<b id="eyeHint">长闭眼返回本题</b><span>'+(saved?'已在本机保留本轮匿名报告':'请在退出前导出，本轮未保存')+'</span>'
  }
  function exportTrial() {
    if (phase !== 'report' || !practiceScore) return
    downloadReport(trialReport())
  }
  function downloadReport(input){
    // A fresh download must pass the same field checks as the stored copy.
    const data=window.EyeArchive?.sanitize(input)
    if(!data){
      const note=phase==='report'?$('eyeHint'):panel.querySelector('.storedTrial p')
      if(note)note.textContent='试选记录不完整，无法导出。'
      return
    }
    const a = document.createElement('a')
    a.download = data.measurements.build===eyeBuild && data.measurements.balanced?
      'blingbling-eye-report-'+eyeBuild+'.json':'blingbling-eye-report.json'
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    )
    a.href = url
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  function openPractice() {
    if (phase === 'practice') resume()
    else practice()
  }

  function status() {
    if (phase === 'observe') {
      bar.innerHTML = '<b>' + ic('eye', 19) + '只看不答<small id="eyeEngine">' + modelName(initialProfile.legacy) + '</small></b><span id="eyeSignal">' +
        esc(eyeQuality) + '</span><div>' + action('recenter','回中','fastCenter')+action('accuracy','测准度','border') + closeButton + '</div>'
      foot.innerHTML = '<b id="eyeHint" role="status"></b><span>眨眼或点击选项都不会提交</span>'
      $('eyeHint').textContent = '看向文字或字母，观察橙点和选项边框'
      addCursorControl()
      return
    }
    const position = q
      ? '第 ' + num(q.ch) + ' 章　' + esc(kinds[q.kind]) + '　' + (pos + 1) + ' / ' + group.length
      : '当前分组'
    bar.innerHTML =
      '<b><i></i>' +
      modeName[mode] +
      '<small id="eyeEngine">' +
      qualityLabel +
      '</small></b><span>' +
      (review() ? '错题本' : '练习区') +
      '　' +
      position +
      (!persistent ? '　临时练习' : '') +
      '</span><div>' +
      (phase === 'practice'
        ? action('test', '返回答题')
        : action('menu', ic('list', 18) + '菜单') + action('test', '试选')) +
      (phase==='question' && mode==='grid'?action('recenter','回中','fastCenter'):'')+
      (phase==='question' && mode==='grid' ? action('accuracy',initialProfile.engines?'测准度与切换':'校正落点','fixPoint') : '') +
      action('adjust', '方向微调') +
      action('calibrate', ic('refresh', 16) + '校准') +
      closeButton +
      '</div>'
    const instructions = mode === 'grid'
      ? gestureName()+'确认　·　双眼闭合 1.3 秒' + (inMenu ? '返回' : '打开菜单')
      : '仍可用触摸板点选'
    foot.innerHTML = '<b id="eyeHint" role="status"></b><span>' + instructions + '</span>'
    $('eyeHint').textContent = hint()
    addCursorControl()
  }
  function slowHint(){
    if(wink)return '单眼轻闭约 0.4 秒'
    return wantMotion && tracker?.fps && tracker.fps<=6?'闭眼约 0.7 秒':'慢眨约半秒'
  }
  function hint() {
    if (mode !== 'grid') return '请点上方「校准」重新定位'
    if (guide.reading) return '静读中 · '+gestureName()+'一次，开始选答案'
    return '看稳选项内任意位置，锁定后'+gestureName()
  }
  function highlight(e, capturedAt = performance.now()) {
    // Ownership and blink eligibility are different outputs of the tracker.
    // Rendering only consumes them. Never infer either from cursor visibility.
    const previous=guide.visible ?? -1
    const paused=!!e.paused
    // A suspended sample may keep an existing border, never resurrect
    // an expired one. Only a new observation can create a visible lock.
    const visible=options[e.owner] && (!paused || e.owner===previous) ? e.owner : -1
    const canConfirm=!!(e.confirmable && visible>=0 && visible===e.idx)
    if(!paused || e.refresh || visible<0){
      clearTimeout(staleCue)
      if(visible>=0){
        const frame=viewId
        staleCue=setTimeout(()=>{
          if(viewId===frame)highlight({idx:-1})
        },300)
      }
    }
    if(visible!==previous || guide.confirmable!==canConfirm) {
      const cards=panel.querySelectorAll('.eyeTarget')
      if(visible!==previous) {
        if(phase==='practice' && !guide.preview)field?.paint(previous,visible)
        cards[previous]?.classList.remove('armed')
        cards[visible]?.classList.add('armed')
      }
      for(let i=0;i<cards.length;i++){
        const value=String(canConfirm && i===visible)
        if(cards[i].dataset.confirmable!==value)cards[i].dataset.confirmable=value
      }
      guide.visible=visible
      guide.confirmable=canConfirm
    }
    const target=options[visible]
    if(paused && !e.retry && !wink)return
    if(paused && !e.retry && target && e.capturing){
      const msg='正在确认 '+target.tag+'　·　睁眼完成'
      if($('eyeHint').textContent!==msg)$('eyeHint').textContent=msg
      return
    }
    if (e.hint && !issueSince) issueSince = performance.now()
    if (!e.hint) issueSince = 0
    if (e.retry || e.interrupted) {
      guide.retryText=e.retry || '识别中断，请重新注视后'+gestureName()
      guide.retryUntil=performance.now()+1600
      guide.retryStart=performance.now()
    }
    if (canConfirm && (!wantMotion || performance.now()-guide.retryStart>950)) guide.retryUntil = 0
    const acquiring=!target && options[e.candidate] ? '正在锁定 '+options[e.candidate].tag+'，看稳后'+gestureName() : ''
    if (phase === 'observe') {
      const text = e.hint || (target ? (canConfirm?'已锁定 ':'正在阅读 ') + target.tag : acquiring ? '正在锁定 '+options[e.candidate].tag : '尚未锁定选项')
      if ($('eyeHint').textContent !== text) $('eyeHint').textContent = text
      return
    }
    const text =
      e.hint && performance.now() - issueSince > 320
        ? e.hint
        : performance.now() < guide.retryUntil
          ? guide.retryText
          : canConfirm
            ? '已锁定 ' +
              target.tag +
              (tracker.fps && tracker.fps < 8 ? '　·　'+slowHint() : '　·　'+gestureName()+'确认')
            : target
              ? '正在阅读 ' + target.tag + '　·　看稳后'+gestureName()
              : acquiring ? acquiring : tracker.fps && tracker.fps < 8
                ? '帧率偏低，请看稳后'+slowHint()
                : hint()
    if ($('eyeHint').textContent !== text) $('eyeHint').textContent = text
  }
  function autoRead(t) {
    // The measured word has been scrolled into view. Panning it would
    // change the reference itself during a timed fixation.
    if(phase==='practice')return
    for (const r of readScroll) {
      const max = r.el.scrollHeight - r.el.clientHeight
      if (max <= 3) continue
      // Oversized code/answer text pans in a loop on small screens.
      const delay = 3100,
        ms = max * 36
      const offset = ((t - r.start) % (2 * delay + ms)) - delay
      r.el.scrollTop = Math.max(0, Math.min(max, offset / 36))
    }
  }
  function cardText(x) {
    return (
      '<span class="eyeOpt"><strong>' +
      esc(x.tag) +
      '</strong><span>' +
      esc(x.label) +
      (x.cn ? '<small>' + esc(x.cn) + '</small>' : '') +
      '</span></span>'
    )
  }
  function tile(item, i) {
    return (
      '<button class="eyeTarget" data-option="' +
      i +
      '" type="button">' +
      cardText(item) +
      '</button>'
    )
  }
  let caption = ''
  function screen(type, html, list) {
    phase = type
    caption = html
    items = []
    display(list)
  }
  function display(list) {
    items = list
    resetFrame()
    eye.dataset.mode = mode
    options = list.length === 3 && phase !== 'question' && phase !== 'observe'
      ? [...list, task('↩', '返回', back)] : list
    const fresh = phase === 'question'
    const reading = fresh && readingStyle === 'quiet' && mode === 'grid'
    eye.dataset.reading = reading ? 'quiet' : 'auto'
    guide = {
      reading,
      requireStableBlink:wantMotion,wink,winkFit,
      visible: -1,
      quietUntil: performance.now() + (fresh ? 420 : 380),
      dwell: EyeInput.dwell(profile),
      bounds: [50/(points[2][0]-50),50/(points[3][1]-50)],
      hitTest,
    }
    issueSince = 0
    if (phase === 'practice') {
      guide.preview = performance.now() < practiceScore.current.readyAt
    }
    status()
    const grid = options.length >= 3
    const prompt = '<div class="eyeQ">' + caption + '</div>'
    panel.className = grid ? (options.length === 3 ? 'eyeGrid eyeThree' : 'eyeGrid') : 'eyeSides'
    panel.innerHTML =
      (grid ? '' : prompt) + options.map((v, i) => (grid && i === 2 ? prompt : '') + tile(v, i)).join('')
    previewAnchor()
    if (phase === 'practice') trialClock()
    cursorBounds = null
    panel.querySelectorAll('.eyeQ,.eyeTarget').forEach((el) => layoutObserver?.observe(el))
    readScroll = [...panel.querySelectorAll('.eyeQ,.eyeTarget')].map((el) => ({
      el,
      start: performance.now(),
    }))
  }
  window.addEventListener('resize', () => {
    if (eye.open && tracker) {
      if (phase === 'accuracy') return checkAccuracy(check?.vertical,!!check?.field)
      viewId++
      hideCursor()
      cursorBounds = null
      tracker.clear(performance.now() + 460)
      if (options.length) highlight({ idx: -1 })
    }
  })
  function task(tag, label, run, cn) {
    return { tag, label, run, cn }
  }
  function select(i, byBlink = false) {
    if (phase === 'observe') return
    options[i]?.run(byBlink)
  }
  function back() {
    if (inMenu) resume()
    else menu()
  }
  function loadQuestion() {
    replay = false
    questionId = q?.id
    inMenu = false
    resume()
  }
  function resume() {
    inMenu = false
    if (questionId !== q?.id) return loadQuestion()
    if (!q || !eyeEligible(q)) {
      const hasMarks = base().some(eyeEligible)
      screen(
        'empty',
        '<h2>' +
          (hasMarks ? '本组没有单选或判断题' : '当前题库没有可用题目') +
          '</h2><p>眼控只练单选和判断，其他题型请在普通模式查看。</p>',
        [
          task('⇄', review() ? '练习区' : '错题本', () => changeBank(review() ? 'bank' : 'review')),
          hasMarks
            ? task('→', review() ? '全部错题' : '全部题目', () => {
                selectCategory(0, 'all')
                loadQuestion()
              })
            : task('×', '退出眼控', finish),
        ],
      )
      return
    }
    const result = current().answers[q.id]
    if (!replay && result) return feedback(result, false)
    drawChoices('question')
  }
  function drawChoices(type) {
    const tf = q.kind === 'tf',
      opts = tf ? ['True', 'False'] : q.opts
    screen(
      type,
      questionPrompt(q, zh),
      opts.map((label, i) =>
        task(
          tf ? label[0] : ABC[i],
          label,
          () => submit(tf ? i === 0 : i),
          zh ? (tf ? ['正确', '错误'][i] : q.zopts?.[i]) : '',
        ),
      ),
    )
  }
  function submit(value) {
    if (!eyeEligible(q) || q.id !== questionId || !validValue(q, value)) return
    const s = current()
    // A previous grade survives until the user explicitly retries AND submits.
    if (replay) delete s.answers[q.id]
    s.learn = false
    answer(value, true)
    replay = false
    feedback(s.answers[q.id], true)
  }
  function answerText(v) {
    if (v === null) return '未作答'
    if (q.kind === 'tf') return v ? 'True · 正确' : 'False · 错误'
    return ABC[v] + '. ' + q.opts[v] + '　' + (q.zopts?.[v] || '')
  }
  function feedback(result, justAnswered) {
    const right = result.ok,
      auto = right && justAnswered && state.autoNext && canMove(1)
    const msg = right
      ? '回答正确'
      : !state.marks[q.id]
        ? '回答错误'
        : review()
          ? '回答错误 · 保留在错题本'
          : '回答错误 · 已加入错题本'
    const prompt =
      '<b class="' +
      (right ? 'green' : 'red') +
      '">' +
      msg +
      '</b>' +
      '<h2>' +
      esc(answerText(q.a)) +
      '</h2>' +
      (!right ? '<p>你的选择　' + esc(answerText(result.v)) + '</p>' : '') +
      '<p>' +
      esc(q.zh) +
      '</p><p class="eyeWhy">' +
      esc(q.why) +
      '</p>' +
      (auto ? '<p id="eyeAuto">即将进入下一题</p>' : '')
    screen('feedback', prompt, [
      task('↺', '重做本题', () => {
        replay = true
        resume()
      }),
      nextChoice(),
    ])
    if (auto) guide.quietUntil = performance.now() + 1550
    if (auto)
      advance = setTimeout(() => {
        advance = null
        if (eye.open && phase === 'feedback' && !document.hidden) move(1)
      }, 1550)
  }
  function adjacent(delta) {
    const s = current()
    if (!s.ch) return 0
    const allowed = new Set(filterKind(base(), activeKind()).map((x) => x.ch))
    for (let i = s.ch + delta; i > 0 && i < titles.length; i += delta) if (allowed.has(i)) return i
    return 0
  }
  function canMove(n) {
    return !!(
      group[pos + n] ||
      adjacent(n) ||
      (n > 0 && group.some((x) => x !== q && !current().answers[x.id]))
    )
  }
  function move(n) {
    if (n === 1 && pos === group.length - 1) {
      const other = group.find((x) => x !== q && !current().answers[x.id])
      if (other) {
        pick(other.id)
        loadQuestion()
        return
      }
    }
    if (!group[pos + n]) {
      const ch = adjacent(n)
      if (!ch) return
      selectCategory(ch, current().kind)
      const target = n > 0 ? group[0] : group.at(-1)
      if (target) pick(target.id)
    } else switchQuestion(n)
    loadQuestion()
  }
  function nextChoice() {
    if (!canMove(1))
      return task('✓', '本组完成', () => {
        inMenu = true
        screen(
          'complete',
          '<h2>已到本组末尾</h2><p>本组答对 ' + stats(group).right + ' / ' + group.length + ' 题</p>',
          [
            task('↺', '回到首题', () => {
              pick(group[0].id)
              loadQuestion()
            }),
            task('⇄', review() ? '返回练习区' : '去错题本', () => changeBank(review() ? 'bank' : 'review')),
            task('…', '更多操作', toolsMenu),
            task('×', '退出眼控', finish),
          ],
        )
      })
    const skip = !group[pos + 1] && group.some((x) => x !== q && !current().answers[x.id])
    return task('→', group[pos + 1] ? '下一题' : skip ? '去未答题' : '下一章', () => move(1))
  }
  function changeBank(key) {
    switchTo(key)
    zh = current().translate
    loadQuestion()
  }
  function menu() {
    inMenu = true
    screen('menu', '<h2>眼控菜单</h2><p>再次长闭眼返回本题</p>', [
      canMove(-1) ? task('←', '上一题', () => move(-1)) : task('↩', '回到本题', resume),
      q ? nextChoice() : task('↩', '返回', resume),
      task(
        '⇄',
        review() ? '练习区' : '错题本 · ' + bank.filter((x) => eyeEligible(x) && state.marks[x.id]).length,
        () => changeBank(review() ? 'bank' : 'review'),
      ),
      task('…', '更多操作', toolsMenu, '选章、中文、校准、退出'),
    ])
  }
  function toolsMenu() {
    inMenu = true
    screen('tools', '<h2>更多操作</h2><p>长闭眼返回本题</p>', [
      task('译', zh ? '隐藏中文' : '显示中文', () => {
        zh = !zh
        resume()
      }),
      task('章', '章节与题型', chaptersMenu),
      task('◎', '眼控设置', trackingMenu, '校准、快速回中、暂停'),
      task('×', '退出眼控', finish),
    ])
  }
  function chaptersMenu() {
    const sizes = new Map()
    let total = 0
    for (const x of base()) {
      if (!eyeEligible(x)) continue
      sizes.set(x.ch, (sizes.get(x.ch) || 0) + 1)
      total++
    }
    if (!total) {
      resume()
      return
    }
    const ids = [...sizes.keys()].sort((a, b) => a - b)
    const all = task('全', '全部章节', () => kindMenu(0), total + ' 题')
    function choices(list, limit) {
      // At most four visible cards. Label ranges by actual chapter numbers
      // even when the active review bank only contains sparse entries.
      const result = [],
        size = Math.ceil(list.length / limit)
      for (let start = 0; start < list.length; start += size) {
        const batch = list.slice(start, start + size),
          i = batch[0]
        if (batch.length === 1) {
          result.push(task(num(i), titles[i], () => kindMenu(i), sizes.get(i) + ' 题'))
        } else {
          result.push(
            task(
              num(i),
              '第 ' + i + ' 至 ' + batch.at(-1) + ' 章',
              () => {
                screen('chapter', '<h2>选择章节</h2>', choices(batch, 4))
              },
              batch.length + ' 个章节',
            ),
          )
        }
      }
      return result
    }
    screen(
      'chapters',
      '<h2>' + (review() ? '错题本' : '练习区') + ' · 选择章节</h2><p>下一步选择题型</p>',
      [all, ...choices(ids, 3)],
    )
  }
  function kindMenu(ch) {
    const list = filterCh(base().filter(eyeEligible), ch)
    if (!list.length) {
      resume()
      return
    }
    const choices = ['all', 'mcq', 'tf'].flatMap((k) => {
      const n = filterKind(list, k).length
      return n
        ? [
            task(
              k === 'all' ? '全' : kinds[k][0],
              (k === 'all' ? '单选和判断' : kinds[k]) + ' · ' + n + ' 题',
              () => {
                selectCategory(ch, k)
                loadQuestion()
              },
            ),
          ]
        : []
    })
    screen('kinds', '<h2>' + esc(titles[ch]) + ' · 选择题型</h2>', choices)
  }
  function trackingMenu() {
    screen('tracking', '<h2>眼控设置</h2><p>当前使用' + modeName[mode] + '，切到后台会关闭摄像头。</p>', [
      task('◎', '校准与试选', () => {
        screen(
          'directions',
          '<h2>选择要校准的方向</h2><p>长闭眼回到答题。顶部可试选或完整校准。</p>',
          Object.entries(directions).map(([key, label]) =>
            task(label[0], label + '校准', () => calibrate(key)),
          ),
        )
      }),
      task('◎', '快速回中', () => calibrate('center')),
      task('Ⅱ', '暂停答题', () => {
        inMenu = true
        screen('pause', '<h2>已暂停答题</h2><p>仍在本机识别双眼，长闭眼或选择继续即可返回。</p>', [
          task('▷', '继续', resume),
          task('×', '退出并关闭摄像头', finish),
        ])
      }),
      task('×', '退出眼控', finish),
    ])
  }
  eye.addEventListener('click', (e) => {
    const button = e.target.closest('button')
    if (!button) return
    if (button.dataset.option !== undefined) {
      select(+button.dataset.option)
      return
    }
    if (button.dataset.trim) return changeTrim(button.dataset.trim, Number(button.dataset.delta))
    if (button.dataset.height) return changeHeight(Number(button.dataset.height))
    if (button.dataset.tune) return calibrate(button.dataset.tune)
    if (button.dataset.engine) return selectEngine(button.dataset.engine)
    const handlers = {
      exit: finish,
      cursor: toggleCursor,
      observe: toggleObservation,
      accuracy: checkAccuracy,
      vertical: () => {
        if(phase==='adjust'){
          resume()
          if(phase==='feedback')leaveField(true)
        }
        checkAccuracy(true)
      },
      observeAgain,
      switchModel,
      applyOffset,
      restoreGrid:()=>{
        if(!['report','adjust'].includes(phase)||!canSwitchGrid())return
        // Explicit opt-out only. No trial outcome or word updates weights.
        saveAdjustment()
        initialProfile=originalGrid()?gridCheck.base:gridCheck.original
        applyProfile()
        if(phase==='adjust')return tuneView(originalGrid()?'已恢复原校正。':'已恢复选项校正。')
        resume()
      },
      withoutMotion:()=>{
        if(phase!=='report' || !profile.posture)return
        saveAdjustment()
        initialProfile={...initialProfile,posture:null}
        if(selection)selection={...selection,motion:null}
        applyProfile()
        practice('头动补偿与关联的分区校正已关闭，保留整体缩放和眨眼校准。',true)
      },
      changeCenter:()=>{centerEvery=!centerEvery;tuneView(centerEvery?'答题前看蓝点约一秒。':'答题时不再显示回中点。')},
      skipPost:()=>finishPost(true),motionStart:()=>{wantMotion=centerEvery=true;start(true)},motion:()=>beginMotion(),skipMotion:()=>finishMotion(true),
      start,fieldStart:()=>start(true),skipField:()=>leaveField(),repeatField:beginField,
      fieldObserve:()=>leaveField(true),
      trialOriginal,
      menu: back,
      test: openPractice,
      adjust: () => tuneView(),
      undoTrim,
      resetTrim,
      exportTrial,forgetTrial,lastDownload:()=>downloadReport(window.EyeArchive?.load()),
      recenter: () => calibrate('center'),
      return: resume,
      cancelCal: () => {
        const observe=cal?.returnObserve
        cal = null
        applyProfile()
        if(observe)return drawChoices('observe')
        resume()
      },
      calibrate,
    }
    handlers[button.dataset.eye]?.()
  })
  eye.addEventListener('cancel', (e) => {
    e.preventDefault()
    finish()
  })
  document.addEventListener(
    'keydown',
    (e) => {
      if (!eye.open) return
      e.stopImmediatePropagation()
      if(e.code==='KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !e.isComposing && ['question','observe'].includes(phase) && mode==='grid'){
        e.preventDefault()
        calibrate('center')
      }else if (e.key === 'Escape') {
        e.preventDefault()
        finish()
      }
    },
    true,
  )
  window.addEventListener('pagehide', () => {
    if (eye.open) finish()
  })
  window.addEventListener('hashchange', () => {
    if (eye.open) finish()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && eye.open) finish()
  })
})()
