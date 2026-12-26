// Continuous eye strip for the live blingbling camera pipeline. The crop geometry
// follows WebEyeTrack python/scripts/preprocessing/utils.py. The camera
// texture stays in original RGB order; mirroring is a preview-only operation.
const W=512, H=128
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x))

// Closed-form projective map from the unit square to the four padded face
// corners. This avoids an SVD and a second image warp on every camera frame.
// A clockwise winding is required in the image coordinate system (y down).
export function stripGeometry(points,width,height) {
  const [cx,cy]=points[4]
  const padded=index=>{
    const [x,y]=points[index]
    return [cx+1.4*(x-cx),cy+1.2*(y-cy)]
  }
  const [x0,y0]=padded(103),[x1,y1]=padded(332)
  const [x2,y2]=padded(379),[x3,y3]=padded(150)
  const ax=x1-x2, ay=y1-y2, bx=x3-x2, by=y3-y2
  const dx=x0-x1+x2-x3, dy=y0-y1+y2-y3
  const det=ax*by-ay*bx
  if(!(det < -1))return null
  const g=(dx*by-dy*bx)/det, h=(ax*dy-ay*dx)/det
  // Reject folds, zero area and poles anywhere inside the quadrilateral.
  if(!(1+Math.min(0,g)+Math.min(0,h)>1e-5))return null
  const a=(1+g)*x1-x0, b=(1+h)*x3-x0
  const c=(1+g)*y1-y0, d=(1+h)*y3-y0
  function row([x,y]){
    const A=a-x*g,B=b-x*h,C=c-y*g,D=d-y*h
    return (A*(y-y0)-C*(x-x0))/(A*D-C*B)
  }
  const top=row(points[151]),bottom=row(points[195])
  if(!(top>=0 && bottom<=1 && bottom-top>=1/W))return null
  // The extrema of each coordinate on a pole-free projected rectangle
  // occur at corners. Include the full one-pixel interpolation footprint.
  let l=width,r=-1,t=height,q=-1
  for(const u of [0,1])for(const v of [top,bottom]){
    const z=1+g*u+h*v, x=(x0+a*u+b*v)/z, y=(y0+c*u+d*v)/z
    l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);q=Math.max(q,y)
  }
  const left=Math.max(0,Math.floor(l)),right=Math.min(width,Math.floor(r)+2)
  const start=Math.max(0,Math.floor(t)),end=Math.min(height,Math.floor(q)+2)
  if(!(right-left>=2 && end-start>=2))return null
  return {x0,y0,a,b,c,d,g,h,top,bottom,roi:{x:left,y:start,width:right-left,height:end-start}}
}

// Inverse projection and bilinear filtering in the *original* pixels. No
// rounding of landmarks, virtual crop bounds or intermediate coordinates.
// As in cv2.resize, sample at pixel centres with edge replication at the
// strip boundary. As in cv2.warpPerspective, outside the camera is black.
export function sampleStrip(frame,geometry,ox=0,oy=0){
  const {x0,y0,a,b,c,d,g,h,top,bottom}=geometry
  const {width:w,height:hgt,data:src}=frame
  const out=new ImageData(W,H),dst=out.data
  const stride=w*4
  for(let j=0,di=0;j<H;j++){
    const v=clamp(top+(j+.5)*(bottom-top)/H-.5/W,top,bottom-1/W)
    const sx=x0+b*v,sy=y0+d*v,sz=1+h*v
    for(let i=0;i<W;i++,di+=4){
      const u=i/W, z=1/(sz+g*u)
      const x=(sx+a*u)*z-ox,y=(sy+c*u)*z-oy
      dst[di+3]=255
      if(x<=-1 || y<=-1 || x>=w || y>=hgt)continue
      const ix=Math.floor(x),iy=Math.floor(y),tx=x-ix,ty=y-iy
      const p=(iy*w+ix)*4
      if(ix>=0 && iy>=0 && ix<w-1 && iy<hgt-1){
        for(let k=0;k<3;k++){
          const f=src[p+k]+tx*(src[p+4+k]-src[p+k])
          const e=src[p+stride+k]+tx*(src[p+stride+4+k]-src[p+stride+k])
          dst[di+k]=f+ty*(e-f)
        }
      }else{
        // Only at a frame boundary, one row or column is outside the image.
        for(let k=0;k<3;k++)dst[di+k]=
          (1-ty)*((iy>=0 && ix>=0 ? (1-tx)*src[p+k] : 0) +
                  (iy>=0 && ix<w-1 ? tx*src[p+4+k] : 0))+
          ty*((iy<hgt-1 && ix>=0 ? (1-tx)*src[p+stride+k] : 0)+
              (iy<hgt-1 && ix<w-1 ? tx*src[p+stride+4+k] : 0))
      }
    }
  }
  return out
}

// Keep the same geometry for the worker, main-thread and replay paths.
// A fixed-size source rectangle reads pixels one-to-one in camera space.
export function readStrip(sensor,frame,points){
  const geometry=stripGeometry(points,frame.width,frame.height)
  if(!geometry)return null
  const {x,y,width,height}=geometry.roi
  if(frame instanceof ImageData)return sampleStrip(frame,geometry)
  let context
  if(typeof ImageBitmap!=='undefined' && frame instanceof ImageBitmap){
    if(!sensor.roiCanvas) {
      sensor.roiCanvas=typeof OffscreenCanvas!=='undefined'
        ? new OffscreenCanvas(width,height)
        : Object.assign(document.createElement('canvas'),{width,height})
      sensor.roiCtx=sensor.roiCanvas.getContext('2d',{willReadFrequently:true})
    }
    const canvas=sensor.roiCanvas
    if(width>canvas.width)canvas.width=width
    if(height>canvas.height)canvas.height=height
    context=sensor.roiCtx
    context.globalCompositeOperation='copy'
    context.drawImage(frame,x,y,width,height,0,0,width,height)
    return sampleStrip(context.getImageData(0,0,width,height),geometry,x,y)
  }
  context=frame.getContext('2d',{willReadFrequently:true})
  return sampleStrip(context.getImageData(x,y,width,height),geometry,x,y)
}
