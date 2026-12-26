'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const load=file=>new Function(fs.readFileSync(path.join(__dirname,file),'utf8')+'\nreturn EyeInput.Tracker')()
const after=load('../src/gaze.js')
const open={le:.33,re:.31,lb:.03,rb:.04,faceX:.5,faceY:.4,scale:.32,pitch:.44,yaw:0,tilt:0}
function trial(T,goal,left,dt,lag,kind){
 const sx=goal%2?1:-1,sy=goal<2?-1:1
 const home=[sx*.31,sy*.61], word=[sx*.87,sy*1.02],other=[-sx*.87,sy*1.02]
 const face={mode:'grid',fusion:{},reference:()=>open,sigma:[.115,.21],away:p=>false,project:p=>p.xy}
 const guide={requireStableBlink:true,wink:true,hitTest:(x,y)=>Math.abs(x)<.12||Math.abs(y)<.28?-1:2*Number(y>0)+Number(x>0)}
 const tr=new T(face)
 let t=0,actions=[],ready=[]
 const frame=(xy,lids={},step=dt)=>{
  const e=tr.update({...open,xy,...lids},t+=step,240,guide)
  if(e.choose||e.wake||e.menu)actions.push(e.idx)
  return e
 }
 for(let i=0;i<22;i++)frame(home)
 assert.equal(tr.armed,goal)
 const wink=left?{le:.08,lb:.88}:{re:.09,rb:.86},both={le:.08,re:.08,lb:.88,rb:.9}
 const bad=kind==='switch'?other:kind==='blank'?[0,0]:word
 for(let k=0;k<lag;k++){
   const e=frame(bad,kind==='head'?{yaw:.18}:{})
   ready.push(e.confirmable)
 }
 if(kind==='lost')frame(word,{error:'missing'})
 if(kind==='stale')frame(word,{},330)
 if(kind==='preview')guide.preview=true
 for(let i=0;i<Math.max(2,Math.ceil(205/dt));i++)frame(other,kind==='double'||kind==='stagger'&&i>0?both:wink)
 const reopen=kind==='leftCard'?other:kind==='openBlank'?[0,0]:word
 for(let i=0;i<12;i++)frame(reopen)
 return {ready,actions}
}
const runs=(T,fault,delays=[1,2,3,4])=>{
 let hit=0,n=0,wrong=0,feedback=0
 for(let dt of [34,50,66,80,100,120])for(let goal=0;goal<4;goal++)for(let left of [true,false])for(let step of delays){
   const {ready,actions}=trial(T,goal,left,dt,step,fault)
   n++
   if(ready.every(Boolean))feedback++
   if(actions.length===1&&actions[0]===goal)hit++
   else if(actions.length)wrong++
 }
 return {hit,n,wrong,feedback}
}
test('shift between two words of one locked card and immediately wink',()=>{
 const b=runs(after,'normal')
 assert.deepEqual(b,{hit:b.n,n:b.n,wrong:0,feedback:b.n})
})
for(const fault of ['switch','blank','lost','stale','preview','double','stagger','leftCard','openBlank','head']){
 test('do not bridge '+fault,()=>{
    const b=runs(after,fault,[1])
    assert.equal(b.wrong+b.hit,0)
 })
}
