// WASM inference over the same frame and landmarks as the eye tracker.
import * as tf from '@tensorflow/tfjs'
import '@tensorflow/tfjs-backend-wasm'
import WebEyeTrack from './upstream/js/src/WebEyeTrack'
import { CpuGazeMlp } from './upstream/js/src/cpuGazeMlp'
import { readStrip } from './eye-sampler'
import { computeEAR, translateMatrix, createPerspectiveMatrix,
  createIntrinsicsMatrix, getHeadVector } from './upstream/js/src/utils/mathUtils'
import model from './upstream/js/examples/minimal-example/public/web/model.json'
import weights from './upstream/js/examples/minimal-example/public/web/group1-shard1of1.bin'

let network, initialMLP, sensor, featureCount, loading
function reset() {
  sensor = new WebEyeTrack(5,60,{eyePatchWarp:'direct'})
  sensor.blazeGaze = network
}
async function load() {
  tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT',false)
  if (!await tf.setBackend('wasm')) throw Error('WASM backend unavailable')
  await tf.ready()
  network = new WebEyeTrack().blazeGaze
  network.model = await tf.loadLayersModel(tf.io.fromMemory({
    modelTopology: model.modelTopology,
    weightSpecs: model.weightsManifest.flatMap(m => m.weights),
    weightData: weights.buffer,
  }))
  network.model.getLayer('cnn_encoder').trainable = false
  initialMLP = await CpuGazeMlp.fromVariables(network.mlpVariables())
  featureCount = initialMLP.layers[0].inDim
  await network.warmUp()
  reset()
  return {backend:tf.getBackend(),featureCount}
}
let closing
function init() {
  if (closing) return closing.then(()=>init())
  return loading ??= load().catch(error=>{clear(); throw error})
}
function clear() {
  const previous = network?.model
  network = initialMLP = sensor = featureCount = loading = undefined
  previous?.dispose()
}
function dispose() {
  if (!closing && !loading) return Promise.resolve({tensors:0})
  return closing ??= Promise.resolve(loading).catch(()=>{}).then(()=>{
    clear()
    return {tensors:tf.getBackend() ? tf.memory().numTensors : 0}
  }).finally(()=>{closing=undefined})
}
function valid(f) {
  return !!f && f.length === featureCount && f.every(Number.isFinite)
}
function prepareLive(active,canvas,result,bytes) {
  const {width,height}=canvas
  const points=bytes.map(p=>[p.x,p.y])
  const patch=readStrip(active,canvas,points)
  if(!patch)return null
  // Keep the exact upstream head-vector convention and origin reconstruction,
  // now using continuous landmarks when estimating iris and face widths.
  if(active.cameraWidth!==width || active.cameraHeight!==height){
    active.perspectiveMatrix=createPerspectiveMatrix(width/height)
    active.intrinsicsMatrix=createIntrinsicsMatrix(width,height)
    active.cameraWidth=width
    active.cameraHeight=height
  }
  const rt=translateMatrix(result.facialTransformationMatrixes[0])
  const norm=result.faceLandmarks[0].map(p=>[p.x,p.y])
  const origin=active.computeFaceOrigin3D({width,height},norm,points,rt)
  return [patch,getHeadVector(rt),origin]
}
function prepareReference(active,canvas,result) {
  // The caller owns the ImageBitmap and closes it after both consumers.
  let frame, region
  if (typeof ImageBitmap!=='undefined' && canvas instanceof ImageBitmap) {
    ;[frame,region] = active.readFaceRegion(canvas,result)
  } else if (canvas instanceof ImageData) frame = canvas
  else frame = canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,canvas.width,canvas.height)
  return active.prepareInput(frame,result,region)
}
async function extract(canvas, result, {live=false,subpixel=true}={}) {
  if (!initialMLP) throw Error('Call await WebEyeEval.init() before extract()')
  const marks = result?.faceLandmarks?.[0]
  if (!marks || marks.length<478) return null
  if (!result.facialTransformationMatrixes?.[0]?.data?.length)
    throw Error('Set outputFacialTransformationMatrixes:true on the MediaPipe FaceLandmarker')
  // Preserve the exact upstream gate for standalone comparisons. In blingbling
  // use pixel aspect ratio and leave blink decisions to calibrated lids.
  const bytes=live ? marks.map(p=>({x:p.x*canvas.width,y:p.y*canvas.height})) : marks
  const left=computeEAR(bytes,'left'), right=computeEAR(bytes,'right')
  if(live ? Math.max(left,right)<.075 : Math.min(left,right)<.2) return null
  const active = sensor
  const input=live && subpixel ? prepareLive(active,canvas,result,bytes) : prepareReference(active,canvas,result)
  if(!input)return null
  const [patch,headVector,faceOrigin3D]=input
  if (![...headVector,...faceOrigin3D].every(Number.isFinite)) {
    if (!Number.isFinite(sensor.faceWidthCm)) reset()
    return null
  }
  const encoding = await active.encodePatch(patch)
  if (active !== sensor || closing) return null
  const row = [...encoding,...headVector,...faceOrigin3D]
  if (!valid(row)) return null
  sensor.latestGazeResult = {faceOrigin3D}
  return row
}
function predict(f) {
  if (!valid(f)) return null
  const pt = initialMLP.predict([Float32Array.from(f)])[0]
  return pt.every(Number.isFinite) ? [pt[0]+.5, pt[1]+.5] : null
}
globalThis.WebEyeEval = Object.freeze({init,extract,predict,reset,dispose})
