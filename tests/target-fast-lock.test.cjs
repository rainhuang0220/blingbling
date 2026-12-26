'use strict'
const fs=require('node:fs'),path=require('node:path'),test=require('node:test'),assert=require('node:assert/strict')
const load=()=>new Function(fs.readFileSync(path.join(__dirname,'../src/gaze.js'),'utf8')+'\nreturn EyeInput.Tracker')()
const current=load()
function first(T,z,enabled=true){
 const p={le:.32,re:.32,lb:.02,rb:.02,faceX:.4,faceY:.3,scale:.32,yaw:.01,tilt:.01,pitch:.32}
 const tr=new T({mode:'grid',fusion:{},reference:()=>p,project:()=>z,sigma:[.11,.2],away:()=>false})
 const guide={wink:true,requireStableBlink:enabled,hitTest:(x,y)=>Math.abs(x)<.13||Math.abs(y)<.3?-1:+(x>0)+2*(y>0)}
 for(let t=0;t<=900;t+=50){
   const e=tr.update(p,t,240,guide)
   if(e.confirmable)return [e.idx,t]
 }
 return null
}
test('fast first fixation in all four interiors, same dwell anywhere on either inner edge',()=>{
 for(let i=0;i<4;i++){
  const x=i%2?1:-1,y=i>=2?1:-1
  const middle=[x*.64,y*.7]
  assert.deepEqual(first(current,middle,false),[i,300])
  assert.deepEqual(first(current,middle),[i,250])
  for(const [a,b] of [[.64,.36],[.19,.74],[.14,.31]]){
    const z=[a*x,b*y]
    assert.deepEqual(first(current,z),[i,300])
    assert.deepEqual(first(current,z),first(current,z,false))
  }
  for(const [a,b] of [[.12,.7],[.25,.28],[0,0]])assert.equal(first(current,[a*x,b*y]),null)
 }
})
