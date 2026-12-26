// WebEyeTrack only runs forward passes in TensorFlow.js. Its personalization
// uses CpuGazeMlp, so no gradient registry or GPU backend is needed here.
import '@tensorflow/tfjs-core/dist/public/chained_ops/register_all_chained_ops'
export * from '@tensorflow/tfjs-core'
export {loadLayersModel} from '@tensorflow/tfjs-layers'
