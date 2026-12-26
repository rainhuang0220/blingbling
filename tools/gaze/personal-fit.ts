// Same adaptation as replay.js, fed the already encoded 512 image features,
// 3 head-vector coordinates and 3 origin coordinates from the shared worker.
import { CpuGazeMlp } from './upstream/js/src/cpuGazeMlp'
import { computeAffineMatrixML } from './upstream/js/src/utils/mathUtils'
// build.cjs selects and checks only the six MLP tensors from this shard.
import weights from './upstream/js/examples/minimal-example/public/web/group1-shard1of1.bin'

type Features = Float32Array | number[]
type Row = { f: Features, x: number, y: number }

function valid(f: Features) {
  return f?.length === 518 && f.every(Number.isFinite)
}

function freshHead(): CpuGazeMlp {
  // The TFJS loader normally calls fromVariables asynchronously. Recreate
  // that exact [in,out] layout without TFJS, giving each fit its own weights.
  const raw = new DataView(weights.buffer, weights.byteOffset, weights.byteLength)
  let offset = 0
  function take(size: number) {
    const data = new Float32Array(size)
    for (let i=0; i<size; i++, offset+=4) data[i] = raw.getFloat32(offset, true)
    return data
  }
  const layers = [[518,16], [16,16], [16,2]].map(([inDim, outDim], i) => ({
    W: take(inDim*outDim), b: take(outDim), inDim, outDim, relu: i < 2
  }))
  if (offset !== raw.byteLength) throw Error('Inconsistent WebEyeTrack MLP weight length')
  return Reflect.construct(CpuGazeMlp, [layers])
}

// Capture only the fitted parameters, so the caller can release all rows.
function predictor(mlp: CpuGazeMlp, affine: number[][] | null) {
  return (f: Features) => {
    if (!valid(f)) return null
    const [u,v] = mlp.predict([Float32Array.from(f)])[0]
    const xy = affine ? affine.map(([a,b,c]) => u*a + v*b + c) : [u,v]
    return xy.every(Number.isFinite) ? xy.map(z=>z+.5) : null
  }
}

function fit(rows: Row[]) {
  const train = rows.filter(s=>valid(s?.f) && Number.isFinite(s.x) && Number.isFinite(s.y))
  if (!train.length) throw Error('No valid WebEyeTrack calibration rows')
  const mlp = freshHead()
  const inputs = train.map(s=>Float32Array.from(s.f))
  const targets = train.map(s=>[s.x-.5, s.y-.5])
  let affine: number[][] | null = null
  if (inputs.length > 3) {
    try {
      affine = computeAffineMatrixML(mlp.predict(inputs), targets)
      if (!affine.flat().every(Number.isFinite)) affine = null
    } catch (err) {
      if (!(err instanceof Error) || !/rank deficient|singular/i.test(err.message)) throw err
    }
    if (!affine) throw Error('WebEyeTrack affine calibration is rank deficient')
  }
  const loss = mlp.fit(inputs, targets, affine, 1, 1e-5)
  if (!Number.isFinite(loss)) throw Error('Non-finite WebEyeTrack calibration')
  return predictor(mlp, affine)
}

Object.assign(globalThis, {BlingGazeFit: Object.freeze({fit})})
