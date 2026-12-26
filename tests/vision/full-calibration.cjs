'use strict'
// Real application, packaged models and conventional camera scheduling on
// generated 640x480 pixels. Only prompted visible stimuli determine motion.
// A fixed wink per trial, even on a miss. No feedback from any prediction,
// lock, correctness, unrelated UI text or answer key controls the simulation.
const { chromium } = require('playwright')
const {pathToFileURL}=require('node:url')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sim=['face.js','fake-camera.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8')).join('\n;\n')
const html=path.resolve(process.argv[2]||'../blingbling-offline.html')
const hz=Number(process.env.BLING_CAMERA_FPS||12)
const pulse=320
const mode=process.env.SIDE||'alternate'
const moving=process.env.STILL!=='1'
const dynamic=process.env.DYNAMIC!=='0'
assert(['alternate','left','right','bilateral'].includes(mode))
const squeeze=Number(process.env.SQUEEZE||1)
function follow({pulse,mode,moving,dynamic,squeeze,skew}){
 const el=id=>document.getElementById(id)
 const zero=[0,0,0],l=[-1,0,0],r=[1,0,0],z=[0,.1,1],u=[0,-1,0],d=[0,1,0]
 const moves=[zero,l,r,z,u,d,r,l,z,d,zero]
 const offsets=[zero,zero,[.88,.23,.2],[-.79,-.18,.12],[.19,-.81,0],[.18,.78,.17],[.80,-.35,.06],[-.75,.52,0]]
 const position=node=>{
   const b=el('eyeBody').getBoundingClientRect(),s=node.getBoundingClientRect()
   return [((s.left+s.width/2-b.left)/b.width-.5)/.4,((s.top+s.height/2-b.top)/b.height-.5)/.3]
 }
 const stats=window.stimulus={calibration:[],probes:[],motion:[],green:[],trials:[]}
 const seq=(arr,key)=>{if(arr.at(-1)!==key)arr.push(key)}
 const eyelid=(t,n)=>Math.max(0,Math.min(1,t/(.21*n),(n-t)/(.29*n)))
 // Optional variable durations, slight contralateral narrowing and delayed
 // onset in one eye for ordinary two-eye blinks. These are illustrative
 // synthetic perturbations, not a participant-specific camera model.
 const wink=(t,side,i=0)=>{
   const duration=dynamic?pulse*[.92,1.10,.8,1.19,.9,1.06,.84,1][i]:pulse
   const force=eyelid(t,duration)
   const partner=dynamic?.075*eyelid(t-25,duration):0
   return [side==='right'?partner:force,side==='left'?partner:force]
 }
 const sideAt=i=>mode==='alternate'?(i%2?'right':'left'):mode
 let offset=zero,prev,greenAt=null,word=null,wordAt=null
 const tick=()=>{
   if(!el('eye').open)return
   const now=performance.now()
   const c=el('eyeDot'),a=el('accuracyTarget'),m=el('motionMark'),g=el('postDot'),n=el('neutralAim')
   const mark=el('eyeBody').querySelector('.eyeWord')
   let goal=[0,0],target=zero,lids=[0,0]
   if(c){
     goal=position(c)
     seq(stats.calibration,c.dataset.point)
   }else if(a){
     goal=position(a)
     seq(stats.probes,goal.join(','))
   }else if(m){
     goal=position(m)
     seq(stats.motion,m.dataset.step)
     target=moves[+m.dataset.step]||zero
   }else if(g){
     goal=position(g)
     if(g.classList.contains('green')){
       if(greenAt===null){
         greenAt=now
         stats.green.push(stats.green.length%2?'right':'left')
       }
       lids=wink(now-greenAt-360,stats.green.at(-1))
     }else greenAt=null
   }else if(n){
     goal=position(n.querySelector('i'))
     if(moving)target=offsets[stats.trials.length]||zero
   }else if(mark){
     if(mark!==word){
       word=mark
       wordAt=now
       stats.trials.push({side:sideAt(stats.trials.length),natural:false,started:false})
     }
     const i=stats.trials.length-1,row=stats.trials[i],dt=now-wordAt
     if(moving)target=offsets[i]||zero
     if(dt>=245){
       goal=position(mark)
       if(dynamic){
         const step=Math.min(1,(dt-245)/55)
         const s=step*step*(3-2*step)
         goal=[s*goal[0]+.013*Math.sin(dt/93),s*goal[1]+.02*Math.cos(dt/64)]
       }
     }
     // Place a brief ordinary bilateral blink during the reading interval
     // on two prompts, well before the intended voluntary wink.
     if((i===1||i===6) && dt>1020 && dt<1190){
       lids=[0,1].map(side=>eyelid(dt-1020-(dynamic?side*16:0),150))
       row.natural=true
     }
     if(dt>=1970){
       lids=wink(dt-1970,row.side,i)
       if(lids.some(v=>v>.65))row.started=true
     }
   }
   if(dynamic && (mark||n)){
     target=[target[0]+.067*Math.sin(now/660),target[1]+.075*Math.sin(now/495),target[2]+.04*Math.cos(now/700)]
   }
   offset=offset.map((v,i)=>v+.19*(target[i]-v))
   const [x,y,k]=window.shiftFace=offset.map(v=>Math.round(100*v)/100)
   if(g||n||mark){
     goal[1]*=squeeze
     if(skew){
       const ab=Math.min(1.1,Math.max(-1.1,goal[0]/.625))
       goal[1]=.23*ab+(.81+.27*ab)*goal[1]
     }
   }
   const stim=[goal[0]+.23*x+.025*k,goal[1]-.42*y-.15*k,lids]
   const key=[...stim,...shiftFace].join(',')
   if(key!==prev){
     prev=key
     window.setTestGaze(...stim)
   }
   requestAnimationFrame(tick)
 }
 tick()
}
async function run(){
 const browser=await chromium.launch({...(process.env.BLING_CHROME==='1'?{channel:'chrome'}:{}),headless:true,args:['--use-fake-device-for-media-stream']})
 try {
   const p=await browser.newPage({offline:true,permissions:[],viewport:{width:1366,height:768}})
   const errors=[]
   p.on('pageerror',e=>errors.push(e.message))
   p.on('request',r=>{if(!/^(file:|blob:|data:)/.test(r.url()))errors.push(r.url().slice(0,80))})
   await p.addInitScript({content:'window.syntheticRate='+hz+';\n'+sim})
   await p.goto(pathToFileURL(html).href)
   assert(await p.evaluate(()=>window.offlineVision),'An offline build with the sample decks is required')
   await p.click('[data-ui="open"][data-id="sample-0"]')
   await p.evaluate(()=>{
     const key='blingbling.progress.sample-0',before=localStorage.getItem(key)
     window.verifyProgress=()=>before===localStorage.getItem(key)
   })
   await p.click('#eyeStart')
   assert.equal(await p.inputValue('#blinkTime'),'wink','Expected a wink-enabled build with wink selected')
   await p.evaluate(follow,{pulse,mode,moving,dynamic,squeeze,skew:process.env.SKEW==='1'})
   await p.click('#eye [data-eye=motionStart]')
   const start=Date.now()
   let phase,last
   while(Date.now()-start<154000){
     await p.waitForTimeout(800)
     const row=await p.evaluate(()=>[document.getElementById('eye').dataset.phase,stimulus.trials.length,stimulus.green.length])
     phase=row[0]
     if(row.join('/')!==last)console.log(Math.round((Date.now()-start)/1000),last=row.join('/'))
     if(['report','fieldIssue','intro','question'].includes(phase))break
   }
   const stimulus=await p.evaluate(()=>window.stimulus)
   let data
   if(phase==='report'){
     // Only after all eight prompts have completed, read the anonymous report.
     data=await p.evaluate(async()=>{
       const make=URL.createObjectURL, click=HTMLAnchorElement.prototype.click
       let report
       try{
         URL.createObjectURL=blob=>{report=blob;return make.call(URL,blob)}
         HTMLAnchorElement.prototype.click=function(){}
         document.querySelector('#eye [data-eye=exportTrial]').click()
         return JSON.parse(await report.text())
       }finally{URL.createObjectURL=make;HTMLAnchorElement.prototype.click=click}
     })
     console.log('RESULT',data.hits,data.total,data.wrong,data.noLock,data.unconfirmed,data.measurements.personal)
   }
   await p.keyboard.press('Escape')
   const cleanup=await p.evaluate(()=>[captureCount,testStream.active,verifyProgress()])
   const archived=await p.evaluate(()=>JSON.parse(localStorage.getItem('blingbling.eye.last-trial.v1'))?.report)
   if(phase==='report'){
     assert.equal(archived?.hits,data.hits)
     assert.equal(archived?.measurements?.confirm,'wink')
   }
   assert.deepEqual(errors,[])
   assert.deepEqual(cleanup,[1,false,true])
   assert.equal(phase,'report')
   assert.equal(await p.evaluate(()=>typeof window.BlingGazeFit?.fit),'function')
   assert.equal(stimulus.probes.length,5)
   assert(stimulus.calibration.length>=13)
   assert.equal(stimulus.green.length,2)
   assert.equal(data.total,8)
   assert.equal(data.measurements.confirm,'wink')
   assert.equal(stimulus.trials.length,8)
   assert(stimulus.trials.every(t=>t.started),'An answer completed before scheduled wink')
   assert.equal(stimulus.trials.filter(t=>t.natural).length,2)
   if(mode==='bilateral')assert.equal(data.wrong+data.hits,0)
   console.log('PASS offline synthetic input, fixed gestures, no quiz changes and clean capture release')
 } finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
