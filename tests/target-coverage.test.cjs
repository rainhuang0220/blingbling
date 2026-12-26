const fs=require('node:fs'),test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path')
const read=(file)=>fs.readFileSync(path.join(__dirname,'../src/',file+'.js'),'utf8')
const {headCoverage}=new Function(read('calibration')+'\nreturn EyeCalibration')()
const sample=t=>({h:[0,0,0,0,0,0],z:[.12,.42],t})
test('six high-frequency observations are not three independent training intervals',()=>{
 for(const n of [5,6,7,8,9,10,11,12]){
  const block=Array.from({length:n},(_,i)=>sample(i*36))
  assert(headCoverage(block)<3)
 }
})
test('sparse but consecutive observations at 5 and 7fps count as pairs',()=>{
 for(const fps of [5,6,7])assert.equal(headCoverage(Array.from({length:6},(_,i)=>sample(1000*i/fps))),3)
 assert.equal(headCoverage([0,480,970,1440,2000,2510].map(sample)),0)
 assert.equal(headCoverage([]),0)
})
