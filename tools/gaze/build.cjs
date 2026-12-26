'use strict'
// Build one release attachment. The camera never opens here. Upstream
// source inputs and weights are pinned by digest and excluded from Git.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const path = require('node:path')
const { createHash } = require('node:crypto')
const esbuild = require('esbuild')

const output = process.argv[2] && path.resolve(process.argv[2])
const root = path.resolve(__dirname, '../..')
assert(output && output.endsWith('.json'), 'Specify a new .json path outside the checkout')
assert(!output.startsWith(root + path.sep), 'Keep the model bundle outside the checkout')
process.chdir(__dirname)
const read = file => fs.readFileSync(file, 'utf8').trim()
const digest = data => createHash('sha256').update(data).digest('hex')
function pinnedFiles() {
  const files = new Map()
  for (const line of read('upstream.sha256').split(/\r?\n/)) {
    const [hash, file] = line.split('  ')
    const bytes = fs.readFileSync(file)
    assert.equal(digest(bytes), hash, file)
    files.set(file, bytes)
  }
  return files
}
const inputs = pinnedFiles()
function headWeights() {
  const dir = 'upstream/js/examples/minimal-example/public/web/'
  const { weightsManifest } = JSON.parse(inputs.get(dir + 'model.json'))
  assert.equal(weightsManifest.length, 1)
  const [{ paths, weights }] = weightsManifest
  assert.deepEqual(paths, ['group1-shard1of1.bin'])
  const shard = inputs.get(dir + paths[0])
  const length = rows => rows.reduce((n, w) => {
    assert(w.dtype === 'float32' && !w.quantization)
    return n + w.shape.reduce((size, dim) => size * dim, 4)
  }, 0)
  assert.equal(length(weights), shard.length)
  assert.deepEqual(weights.slice(-6).map(w => [w.name, ...w.shape]), [
    ['dense/kernel',518,16], ['dense/bias',16],
    ['dense_1/kernel',16,16], ['dense_1/bias',16],
    ['gaze_output/kernel',16,2], ['gaze_output/bias',2]
  ])
  return shard.subarray(-length(weights.slice(-6)))
}
const head = headWeights()
const notices = [
  'WebEyeTrack and BlazeGaze, RedForestAI/WebEyeTrack b1fbbaeb0118ae399236177db0ce7d4efaddbdfe\n' +
  'https://github.com/RedForestAI/WebEyeTrack\n' +
  'Adapted by blingbling to share a face detector, sample eye pixels at subpixel positions,\n' +
  'load weights in memory, and fit on cached features without TensorFlow.js on the main thread.\n' +
  inputs.get('upstream/LICENSE').toString().trim(),
  ...['ml-matrix','is-any-array','ml-array-min','ml-array-max','ml-array-rescale'].map(name =>
    name + '\n' + read('node_modules/' + name + '/LICENSE')),
]
const runtimeNotices = [
  'seedrandom\n' + read('node_modules/seedrandom/seedrandom.js').split('*/')[0].slice(2).trim(),
  'seedrandom, Alea\n' + read('node_modules/seedrandom/lib/alea.js').split('\n').slice(5,24)
    .map(line => line.replace(/^\/\/ ?/, '')).join('\n'),
  'TensorFlow.js Layers 4.22.0\n' + read('tfjs-layers.LICENSE'),
  'TensorFlow.js 4.22.0, Copyright Google LLC.\n' +
  'The WASM loader is modified to use embedded bytes in memory.\n' +
  'Long.js 4.0.0 by Daniel Wirtz, Apache 2.0.\n' + read('node_modules/long/LICENSE'),
]
async function bundle(runtime) {
  const credits = runtime ? notices.concat(runtimeNotices) : notices
  const result = await esbuild.build({
    absWorkingDir: __dirname, entryPoints: [runtime ? 'inference.js' : 'personal-fit.ts'],
    bundle: true, write: false, platform: 'browser', format: 'iife', target: 'es2022',
    minify: true, legalComments: 'eof', metafile: true, loader: { '.wasm': 'binary' },
    banner: { js: '/*!\n' + credits.join('\n\n') + '\n*/\n;' },
    plugins: [{
      name: 'shared-camera',
      setup(build) {
        build.onResolve({ filter: /\/FaceLandmarkerClient$/ }, () => ({ path:'unused', namespace:'offline' }))
        build.onLoad({ filter:/.*/, namespace:'offline' }, () => ({
          contents:'export default class {initialize(){throw Error("Provide shared landmarks")}}',
        }))
        build.onLoad({ filter: /[/\\]upstream[/\\]/ }, ({ path: file }) => {
          const key = path.relative(__dirname, file).split(path.sep).join('/')
          const data = inputs.get(key)
          assert(data, 'Unexpected WebEyeTrack input ' + key)
          if (key.endsWith('.bin')) return { contents: runtime ? data : head, loader: 'binary' }
          if (key.endsWith('.json')) return { contents: data, loader: 'json' }
          let src = data.toString()
          // Only the synchronous CPU forward pass and Adam step are
          // needed by the calibrator. Drop the upload method in memory.
          if (!runtime) {
            if (key.endsWith('/cpuGazeMlp.ts')) {
              const cut = src.indexOf('/** Uploads the weights')
              assert(cut > 0)
              src = src.slice(0, cut) + '}'
            }
            src = src.replace('import * as tf from', 'import type * as tf from')
          }
          return { contents:src, loader:'ts', resolveDir:path.dirname(file) }
        })
        if (!runtime) return
        build.onResolve({ filter:/^@tensorflow\/tfjs$/ }, () => ({ path:path.resolve('tf-wasm.js') }))
        build.onLoad({ filter:/tfjs-backend-wasm[/\\]dist[/\\]backend_wasm\.js$/ }, ({ path: file }) => {
          const src = read(file)
          const marker = 'const factoryConfig = {};'
          assert(src.includes(marker))
          return { contents:[
            "import simd from './tfjs-backend-wasm-simd.wasm'",
            "import basic from './tfjs-backend-wasm.wasm'",
            src.replace(marker,'const factoryConfig={wasmBinary:simdSupported?simd:basic};'),
          ].join('\n'), resolveDir:path.dirname(file) }
        })
      }
    }]
  })
  if (!runtime) assert(!Object.keys(result.metafile.inputs).some(k => k.includes('@tensorflow')))
  const js = result.outputFiles[0].text
  assert(!js.includes(__dirname) && !js.includes(root))
  return js
}
async function main() {
  const runtime = await bundle(true)
  const adapter = await bundle(false)
  const data = Buffer.from(JSON.stringify({ runtime, adapter }))
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, data, { flag: 'wx' })
  console.log(path.basename(output), data.length, digest(data))
}
main().catch(e => { console.error(e); process.exitCode = 1 })
