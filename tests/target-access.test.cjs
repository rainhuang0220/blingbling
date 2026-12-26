const fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test')
const path=require('node:path')
const read=file=>fs.readFileSync(path.join(__dirname,'../src/',file+'.js'),'utf8')
const f=new Function(read('field')+'\nreturn EyeField')()
const target={x:240,y:320,box:{left:100,right:380,top:290,bottom:375}}
const a={owner:3,idx:3,confirmable:true},b={owner:3,idx:3,confirmable:false}
const point={px:240,py:330}
test('a missing last frame after lock cannot drop the archive, even without a time',()=>{
  const v=new f.Trials()
  v.start(3,'翻译')
  v.sample(a,false,2000,point,target,3,500)
  v.sample(a,false,2110,point,target,3,610)
  v.sample({noFrame:true},false,2210)
  v.finish('unconfirmed')
  assert.equal(v.rows[0].access.afterMs,110)
  const window={localStorage:{setItem(k,v){this.s=v},getItem(){return this.s}}}
  new Function('window',read('trial-archive'))(window)
  const r=example()
  r.measurements.rows[1].access=v.rows[0].access
  r.measurements.build='4.4'
  assert(window.EyeArchive.save(r))
  assert.deepEqual(window.EyeArchive.load(),r)
})
test('longest contiguous confirmation window excludes interruption and retry',()=>{
  const v=new f.Trials()
  v.start(3,'翻译')
  const add=(ms,e,pos=point,idx=3)=>v.sample(e,false,2000+ms,pos,target,idx,ms)
  add(500,b,{px:421,py:382},-1)
  add(562,b)
  add(644,a)
  add(712,a)
  add(763,{noFrame:true})
  add(825,a)
  add(915,a)
  add(985,a)
  add(1195,{miss:'unlocked'})
  add(1750,a)
  v.finish('unconfirmed')
  assert.deepEqual(v.rows[0].access,{runs:3,longestMs:160,afterMs:1106,retry:1,firstInside:562,firstReady:644,edge:[0,1,0,1],outside:1})
})

function example(){
  const EyeTrials=require('../src/eye-trials')
  const trials=new EyeTrials('grid',0,true,true)
  const fields=new f.Trials()
  while(trials.current){
    const {goal,target:kind,readyAt}=trials.current
    fields.start(goal,kind==='text'?'英文':'翻译')
    for(const t of [510,570,620]){
      trials.observe(readyAt+t,{lock:goal})
      fields.sample({idx:goal,owner:goal,confirmable:true},false,readyAt+t,point,target,goal,t)
    }
    fields.finish(trials.choose(goal,readyAt+900).outcome)
  }
  return {...trials.summary(),measurements:{...fields.result(),build:'4.4',
    caution:'',engine:'几何定位',changedDuringTrial:false,confirm:'wink',blinkMs:240}}
}
test('store just one validated report and no arbitrary fields or grade records',()=>{
  const data=new Map([['blingbling.progress.sample','unaltered']])
  const browser=()=>{
    const window={localStorage:{setItem:(k,v)=>data.set(k,v),getItem:k=>data.get(k),removeItem:k=>data.delete(k)}}
    new Function('window',read('trial-archive'))(window)
    return window.EyeArchive
  }
  const r=example()
  const injected=structuredClone(r)
  injected.title='test prompt'
  injected.measurements.rows[0].pixels=[0,1,2]
  assert.deepEqual(browser().sanitize(injected),r)
  assert.equal(browser().sanitize({...r,total:7}),null)
  assert(browser().save(injected))
  assert.deepEqual(browser().load(),r)
  assert.equal(browser().save({...r,total:7}),false)
  assert.deepEqual(browser().load(),r)
  assert(browser().clear())
  assert.deepEqual([...data],[['blingbling.progress.sample','unaltered']])
})
