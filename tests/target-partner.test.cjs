'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const load=file=>new Function(fs.readFileSync(path.join(__dirname,file),'utf8')+'\nreturn EyeInput.Tracker')()
const next=load('../src/gaze.js')
const pose={le:.34,re:.32,lb:.036,rb:.03,faceX:.48,faceY:.42,tilt:0,pitch:.4,scale:.3,yaw:0}
function run(T,dt,left,i,fault){
 const z=[(i%2?1:-1)*.6,(i>1?1:-1)*.9]
 const tr=new T({mode:'grid',sigma:[.11,.2],reference:()=>pose,away:()=>false,project:p=>p.z})
 const guide={hitTest:(x,y)=>Math.abs(x)<.13||Math.abs(y)<.3?-1:Number(x>0)+2*Number(y>0),requireStableBlink:true,wink:true}
 let time=0,got=[],early=0,interrupted=0
 function send(p={},gap=dt){
   const e=tr.update({...pose,z,...p},time+=gap,240,guide)
   if(e.choose||e.wake||e.menu)got.push(e.idx)
   if(e.choose && p.le)early++
   if(e.interrupted)interrupted++
 }
 for(let x=0;x<28;x++)send()
 assert.equal(tr.armed,i)
 const pair=(s=.23,o=.625,b=.79,c=.17,side=left)=>side?{le:s*pose.le,re:o*pose.re,lb:b,rb:c}:{re:s*pose.re,le:o*pose.le,rb:b,lb:c}
 if(fault==='prior')send({z:[-z[0],-z[1]]})
 const n=fault==='one'?1:fault==='two'?2:fault==='tooShort'?Math.max(1,Math.floor(90/dt)):Math.ceil(250/dt)
 for(let k=0;k<n;k++){
   const p=fault==='oppositeClosed'?pair(.19,.46,.88,.38):fault==='lowContrast'?pair(.43,.63):fault==='score'?pair(.15,.625,.12,.05):
     fault==='oppositeScore'?pair(.24,.62,.82,.57):fault==='tracking'?pair(.25,.61,.9,.17):pair()
   if(k===1){
     if(fault==='swap')Object.assign(p,pair(.23,.625,.79,.17,!left))
     if(fault==='lost')p.error='lost'
     if(fault==='down')p.pitch=.64
     if(fault==='face')p.scale=.38
     if(fault==='switchView')tr.clear(time+300)
     if(fault==='quiet')guide.reading=true
   }
   if(fault==='stagger'&&k>=2)Object.assign(p,pair(.24,.25,.85,.91))
   send(p,k===1&&fault==='gap'?215:dt)
 }
 const reopen=fault==='blank'?{z:[0,0]}:fault==='newCard'?{z:[-z[0],z[1]]}:fault==='invalid'?{z:[NaN,NaN]}:{}
 send(reopen)
 for(let x=0;x<10;x++)send()
 return {hit:got.length===1&&got[0]===i,any:!!got.length,early}
}
function check(T,fault){
 let hit=0,n=0,any=0,early=0
 for(const dt of [34,40,50,55,65,80])for(const side of [true,false])for(let card=0;card<4;card++){
   const r=run(T,dt,side,card,fault)
   hit+=+r.hit;any+=+r.any;early+=r.early;n++
 }
 return {hit,any,n,early}
}
test('repeated asymmetric closure with partial narrowing of the opposite lid',()=>{
 const b=check(next,'tracking')
 assert.equal(b.hit,b.n)
 assert.equal(b.early,0)
})
test('no new action on short, bilateral, lost or displaced observations',()=>{
 for(const f of ['one','two','tooShort','stagger','prior','oppositeClosed','lowContrast','oppositeScore','score','swap','lost','down','face','gap','blank','newCard','invalid','switchView','quiet']){
  assert.equal(check(next,f).any,0,f)
 }
})
