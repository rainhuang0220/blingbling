'use strict'
const fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test'),path=require('node:path')
const f=new Function(fs.readFileSync(path.join(__dirname,'../src/field.js'),'utf8')+'\nreturn EyeField')()
const units=[512,204],map=[{pivot:.08,gain:1},{pivot:-.075,gain:1.1}]
const h=x=>[x,0,0,.03,0,0]
const arr=(n,fn)=>Array.from({length:n},(_,i)=>fn(i))
const sites=[...f.readingSites,...f.localSites]
const times=sites.map(()=>arr(14,i=>i*57))
const refs=(fn=()=>[0,0],pose=()=>0)=>f.neutralRefs(
 sites.map((_,i)=>times[i].map((_,k)=>fn(i,k).map((v,d)=>v/map[d].gain+map[d].pivot))),
 times,sites.map((_,i)=>times[i].map(()=>h(pose(i)))),units,map)
function make(first,late,n=8,move=0){
 const times=arr(12,i=>310+i*62).concat(arr(n,i=>1060+i*60)),poses=times.map(t=>h(t<1050?0:move))
 const rows=times.map(t=>t<1050?first:late)
 return {rows,times,poses,end:1560,extended:510}
}
test('transient wrong X before extension cannot displace the whole question at rest',()=>{
 const a=make([-.417,.2],[.04,.22]),r=refs()
 assert.equal(r.length,3)
 assert(f.verifyNeutral(r,a,[-.4,.17],units))
 assert.deepEqual(f.settleNeutral(r,a,[-.4,.17],units).map(v=>Math.round(v*512)),[11,87])
})
test('nearby marks, coherent large shifts, and genuine posture change keep their own center',()=>{
 const r=refs()
 for(const [x,after,move] of [[.10,0,0],[-.38,-.43,0],[.40,.03,.76],[.40,.02,.36],[.4,.025,.28]]){
  const a=make([x,.3],[after,.01],8,move)
  const use=[x,.17]
  assert.deepEqual(f.settleNeutral(r,a,use,units),use)
  if(Math.abs(x)<=.1)assert(!f.verifyNeutral(r,a,use,units))
 }
})
test('absent, old, conflicting, noisy, mismatched or single neutral cannot replace the measured center',()=>{
 const a=make([-.44,.2],[.03,.22])
 const use=[-.42,.18]
 for(const r of [[],refs().slice(-1),refs(i=>[i===2?.1:i===7?-.24:.38,0]),
    refs(()=>[0,0],()=>.9),refs((i,k)=>[k%2?.22:-.22,0])]){
   assert.deepEqual(f.settleNeutral(r,a,use,units),use)
 }
 for(const n of [0,1,2,3,4])assert.deepEqual(f.settleNeutral(refs(),make([-.44,.2],[.03,.22],n),use,units),use)
 const stale=make([-.44,.2],[.03,.22])
 stale.end+=400
 assert.deepEqual(f.settleNeutral(refs(),stale,use,units),use)
})
test('no choice, blink or word state can update the neutral references',()=>{
 const a=make([.49,.2],[.026,.22]),r=refs(),before=JSON.stringify(r)
 for(let i=0;i<10;i++)f.settleNeutral(r,a,[.47,.18],units)
 assert.equal(JSON.stringify(r),before)
})
