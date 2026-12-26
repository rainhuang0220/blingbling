// A per-session two-axis decoder. No DOM, choices, correct answers or
// inferred labels from reading. All calibration sites have the same weight.
const EyeProjection=(()=>{
  'use strict'
  function median(a){
    const b=a.filter(Number.isFinite).sort((x,y)=>x-y)
    return (b[(b.length-1)>>1]+b[b.length>>1])*.5
  }
  function dot(a,b){
    let t=0
    for(let k=0;k<a.length;k++)t+=a[k]*b[k]
    return t
  }
  function add(a,b,w){
    for(let k=0;k<a.length;k++)a[k]+=b[k]*w
  }
  const axes=[0,1]
  // Split the observed variation into changes between sites (signal)
  // and changes while looking at the same mark (nuisance covariance).
  // Learn two discriminants, whitening noise and off-axis variation. This
  // avoids fitting a separately moveable region to each answer.
  function learn(groups,points){
    const eye=.45, noise=80, shape=100
    const good=p=>p?.embedding?.length===518 && Number.isFinite(p.lx+p.rx+p.ly+p.ry) && p.embedding.every(Number.isFinite)
    const sites=[]
    for(const [i,g] of groups.entries()){
      const rows=g.filter(good)
      if(rows.length<Math.max(3,g.length*.5))continue
      const n=Math.min(rows.length,9)
      sites.push({i,target:points[i],rows:Array.from({length:n},(_,k)=>rows[Math.floor((k+.5)*rows.length/n)])})
    }
    if(new Set(sites.map(s=>s.target.join(','))).size<6)return null
    const rows=sites.flatMap(s=>s.rows)
    const anchor=j=>median(rows.map(r=>r.embedding[j]))
    const [cx,cy,pitch]=[515,516,513].map(anchor)
    function shift(p){
      const f=p.embedding
      return [(cx-f[515])/16,(f[516]-cy+.25*(f[513]-pitch)*f[517])/8]
    }
    const m=516
    function raw(p){
      const f=new Float64Array(m)
      for(let i=0;i<512;i++)f[i]=p.embedding[i]
      f.set([p.lx,p.rx,p.ly*3,p.ry*3],512)
      return f
    }
    const mid=new Float64Array(m)
    for(const s of sites){
      s.vec=s.rows.map(raw)
      s.center=Float64Array.from(mid,(_,k)=>median(s.vec.map(x=>x[k])))
      add(mid,s.center,1/sites.length)
    }
    const scale=new Float64Array(m)
    for(const [a,b,w] of [[0,512,1],[512,516,eye]]){
      let energy=0
      for(const {center} of sites)for(let k=a;k<b;k++)energy+=(center[k]-mid[k])**2
      scale.fill(energy>1e-8?Math.sqrt(w*sites.length/energy):0,a,b)
    }
    function normalize(f){
      for(let k=0;k<m;k++)f[k]=(f[k]-mid[k])*scale[k]
      return f
    }
    const deviations=[]
    for(const s of sites){
      normalize(s.center)
      const residual=s.vec.map(v=>{
        normalize(v);add(v,s.center,-1)
        return {v,r:Math.sqrt(dot(v,v))}
      })
      const cut=1.8*median(residual.map(e=>e.r))+.025
      for(const {v,r} of residual){
        const a=Math.min(1,cut/(r||1))*Math.sqrt(noise/(sites.length*residual.length))
        for(let j=0;j<m;j++)v[j]*=a
        deviations.push(v)
      }
      const poseRows=s.rows.map(shift)
      s.y=axes.map(j=>median(poseRows.map(off=>s.target[j]-off[j])))
    }
    const intercept=axes.map(d=>sites.reduce((a,s)=>a+s.y[d],0)/sites.length)
    // Matrix-free conjugate gradient for (I + N' N) w = b.
    function whiten(b){
      const out=new Float64Array(m), r=b.slice(), p=b.slice()
      let rr=dot(r,r)
      for(let n=0;n<10 && rr>1e-12;n++){
        const v=p.slice()
        for(const e of deviations)add(v,e,dot(e,p))
        const alpha=rr/dot(v,p)
        add(out,p,alpha);add(r,v,-alpha)
        const next=dot(r,r)
        for(let j=0;j<m;j++)p[j]=r[j]+p[j]*next/rr
        rr=next
      }
      return out
    }
    let xx=0,xy=0,yy=0
    for(const s of sites){
      const x=s.y[0]-intercept[0],y=s.y[1]-intercept[1]
      xx+=x*x;xy+=x*y;yy+=y*y
    }
    const basis=axes.map(d=>{
      const f=new Float64Array(m)
      for(const s of sites)add(f,s.center,s.y[d]-intercept[d])
      return f
    })
    const area=xx*yy-xy*xy
    if(area<1e-6)return null
    // Nonlinear components between sites which cannot explain either
    // axis are nuisance too. Include them in the same whitening solve.
    for(const s of sites){
      const x=s.y[0]-intercept[0],y=s.y[1]-intercept[1]
      const v=s.center.slice()
      add(v,basis[0],-(x*yy-y*xy)/area)
      add(v,basis[1],-(y*xx-x*xy)/area)
      const q=Math.sqrt(shape/sites.length)
      for(let i=0;i<m;i++)v[i]*=q
      deviations.push(v)
    }
    const W=basis.map(whiten)
    const [A,B]=W
    const a=dot(A,A),b=dot(A,B),c=dot(B,B)
    const det=a*c-b*b
    if(!(a>1e-7 && c>1e-7 && det>a*c*.045))return null
    // W' X'Y is the response of the *whitened* directions to each
    // unwhitened training axis. It need not be diagonal.
    const R=W.map(w=>axes.map(d=>sites.reduce((z,s)=>z+dot(w,s.center)*(s.y[d]-intercept[d]),0)))
    const [[u,v],[s,r]]=R, determinant=u*r-v*s
    if(!(determinant>1e-9))return null
    const coefficients=[[xx,xy],[xy,yy]].map(([i,j])=>{
      const f=new Float64Array(m)
      add(f,A,(i*r-j*s)/determinant)
      add(f,B,(j*u-i*v)/determinant)
      return f
    })
    const predict=p=>{
      if(!good(p))return null
      const x=normalize(raw(p)), off=shift(p)
      return axes.map(d=>intercept[d]+dot(coefficients[d],x)+off[d])
    }
    return predict
  }
  return {learn}
})()
