'use strict'
// Synthetic landmarks only, not a recording of the user's gaze.
const fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test')
const path=require('node:path')
const f=new Function(fs.readFileSync(path.join(__dirname,'../src/field.js'),'utf8')+'\nreturn EyeField')()
const units=[512,204],sites=[...f.readingSites,...f.localSites],counts=[16,18,24,17,13,16,20]
const times=sites.map((_,k)=>Array.from({length:counts[k]||14},(_,j)=>j*780/((counts[k]||14)-1)))
function simulate(fn,skip=-1){
 const samples=sites.map(([x,y],i)=>i===skip?[]:times[i].map((_,j)=>fn(x,y,i,j)))
 const map=f.readingMap(samples.slice(0,7),times.slice(0,7),units)
 const source={project:p=>p,reference:()=>({}),away:()=>false}
 const local=f.localStudy([{primary:true,name:'primary',source,sites:samples,scale:1}],times,units,map[1].gain)
 const model=f.axisStudy(samples,times,units,map,!!local)
 const origin=local?f.localProfile(source,local,[0,0],null):f.armedProfile(source,[0,0],null)
 const predict=f.axisProfile(origin,model).project
 return {map,model,local,predict}
}
const primary=(x,y)=>[1.08*x,1.09*y+.15*x/.625]
test('repeat test for skew hidden behind two near-unity responses',()=>{
 const {map,model,local,predict}=simulate(primary)
 assert.deepEqual(map.map(m=>m.reason),['center','center'])
 assert.deepEqual(map.map(m=>Math.round(m.response*100)),[108,109])
 assert.equal(f.reviewReason(map),'cross')
 assert(local?.tilt)
 assert(model[0] && !model[1])
 for(const [x,y] of [[.72,.79],[-.71,.82],[.6,-.85],[-.62,-.99]]){
  const z=predict(primary(x,y))
  assert(Math.abs(z[1]-y)*204<12)
  assert(Math.abs(z[0]-x)*512<10)
 }
})
test('no model on pure translation, reversals, missing sites, large disagreement or collapse',()=>{
 const plain=(x,y)=>[x+.18,y-.22]
 assert.equal(f.reviewReason(simulate(plain).map),null)
 for(const fn of [plain,(x,y,i)=>[(i<7?1.19:.83)*x,y],(x,y)=>[x*.26,y*.18],
   (x,y,i)=>[x+(i===4?.4:0),y],(x,y,i)=>[x*1.18+(i===7?.45:0),y]]){
   assert(simulate(fn).model.every(v=>!v))
 }
 for(let i=2;i<13;i++)assert(simulate(primary,i).model.every(x=>!x))
})
test('repeated horizontal shear, pure scale and opposite signs, including untrained inner words',()=>{
 for(const fn of [(x,y)=>[.91*x+.12*y,y],(x,y)=>[1.23*x-.13*y,y],
    (x,y)=>[1.14*x,y],(x,y)=>[.81*x,y]]){
   const {model,predict}=simulate(fn)
   assert(model[0])
   for(const [x,y] of [[0,0],[.2,-.65],[-.42,.69],[.8,.9],[-.7,-.83]]){
    const z=predict(fn(x,y))
    assert(Math.abs(z[0]-x)*512<24,JSON.stringify({x,y,z,model}))
    assert.equal(z[1],y)
   }
 }
})
test('inconsistent coupling cannot resurrect a rejected cross correction',()=>{
 for(const fn of [(x,y,i)=>[x+(i<7?.13:-.13)*y,y],(x,y,i)=>[x,i<7?1.08*y:y],
   (x,y,i)=>[x,i<7?y+.15*x:y-.15*x]]){
   const r=simulate(fn)
   assert(r.model.every(x=>!x))
 }
})
test('weak but repeatable vertical stretch missed by single pass is independently verified',()=>{
 const r=simulate((x,y)=>[x,y*1.075])
 assert(!r.local && r.model[1])
 assert.equal(f.reviewReason(r.map),'range')
 assert(Math.abs(r.predict([.58,1.075])[1]-1)<.035)
})
test('the bounded live transform must also pass the held corner limit',()=>{
 const fn=(x,y,i)=>[1.32*x+.24*y+(i===4?.08:0),y]
 const samples=sites.map(([x,y],i)=>times[i].map(()=>fn(x,y,i)))
 const screen=[576,204]
 const map=f.readingMap(samples.slice(0,7),times.slice(0,7),screen)
 const axes=f.axisStudy(samples,times,screen,map,false)
 assert.equal(axes[0],null)
})
