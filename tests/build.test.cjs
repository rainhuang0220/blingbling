'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const DeckIO = require('../src/io.js')
const root = path.resolve(__dirname, '..')
const sample = (ext) => path.join(root, 'examples', 'sample.' + ext)

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blingbling-build-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  function run(...args) {
    const result = spawnSync(
      'python3',
      [path.join(root, 'tools', 'offline.py'), '--cache', path.join(dir, 'empty-cache'), ...args],
      { cwd: dir, encoding: 'utf8', timeout: 30000 },
    )
    if (result.error) throw result.error
    return result
  }
  function build(file, name) {
    const output = path.join(dir, name)
    const result = run('--lite', '--deck', file, '-o', output)
    assert.equal(result.status, 0, result.stderr)
    const html = fs.readFileSync(output, 'utf8')
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1].trim())
    const bundled = scripts.filter((s) => s.startsWith('window.sampleDecks=[];window.bundledDeck='))
    assert.equal(bundled.length, 1)
    const sandbox = { window: {} }
    vm.runInNewContext(bundled[0], sandbox, { timeout: 1000 })
    assert.equal(sandbox.window.sampleDecks.length, 0)
    assert.equal(sandbox.window.injected, undefined)
    const bundle = JSON.parse(JSON.stringify(sandbox.window.bundledDeck))
    return { html, script: bundled[0], bundle, stdout: result.stdout }
  }
  return { dir, run, build }
}

test('private lite builds validate JSON, text and CSV and ship only the selected deck', (t) => {
  const { build, dir } = fixture(t)
  let expected
  for (const ext of ['json', 'csv', 'txt']) {
    const { html, bundle, stdout } = build(sample(ext), ext + '.html')
    const deck = DeckIO.parse(fs.readFileSync(sample(ext), 'utf8'), '自定义题库.' + ext)
    assert.deepEqual(bundle.deck, deck)
    assert.match(stdout, /4 questions \(mcq=1, tf=1, fill=1, match=1\)/)
    assert.equal(
      bundle.id,
      'bundle-' + createHash('sha256').update(JSON.stringify(deck.questions)).digest('hex'),
    )
    expected ??= bundle.id
    assert.equal(bundle.id, expected)
    assert(!html.includes(fs.readFileSync(path.join(root, 'src/samples.js'), 'utf8')))
    assert(html.includes(fs.readFileSync(path.join(root, 'src/vision.js'), 'utf8')))
    assert(!/<script\b[^>]*\bsrc\s*=/i.test(html))
    assert(!html.includes(root) && !html.includes(dir))
    assert(!fs.existsSync(path.join(dir, 'empty-cache')))
  }
})

test('safe inline JSON preserves hostile-looking strings, stable IDs exclude only deck title', (t) => {
  const { build, dir } = fixture(t)
  const source = path.join(dir, 'private-source-name.json')
  const content = '</ScRiPt><script>window.injected=true</script><!-- & >\u2028line\u2029end'
  const data = { title: content, questions: [{ question: content, answer: false, explanation: content }] }
  function generate(name) {
    fs.writeFileSync(source, JSON.stringify(data))
    return build(source, name + '.html')
  }
  const before = generate('first')
  assert(!/[<>&\u2028\u2029]/.test(before.script))
  assert(!before.html.includes('private-source-name'))
  assert.deepEqual(before.bundle.deck, DeckIO.normalize(data))
  data.title = 'Another title'
  assert.equal(generate('renamed').bundle.id, before.bundle.id)
  data.questions[0].answer = true
  assert.notEqual(generate('edited').bundle.id, before.bundle.id)
})

test('private builds require a new destination outside the repository', (t) => {
  const { dir, run } = fixture(t)
  const existing = path.join(dir, 'existing.html')
  fs.writeFileSync(existing, 'keep this file')
  const repoLink = path.join(dir, 'repo-link')
  fs.symlinkSync(root, repoLink, 'dir')
  const link = path.join(dir, 'broken.html')
  fs.symlinkSync(path.join(dir, 'missing.html'), link)
  for (const [args, pattern] of [
    [[], /-o/],
    [['-o', existing], /已存在/],
    [['-o', link], /已存在/],
    [['-o', path.join(root, 'index.html')], /项目目录外/],
    [['-o', path.join(repoLink, 'index.html')], /项目目录外/],
    [['-o', path.join(dir, 'output.txt')], /HTML/],
  ]) {
    const result = run('--deck', sample('json'), '--lite', ...args)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, pattern)
  }
  const upper = path.join(path.dirname(root), path.basename(root).toUpperCase())
  if (upper !== root && fs.existsSync(upper) && fs.statSync(upper).ino === fs.statSync(root).ino) {
    const result = run('--deck', sample('json'), '--lite', '-o', path.join(upper, 'index.html'))
    assert.match(result.stderr, /项目目录外/)
  }
  assert.equal(fs.readFileSync(existing, 'utf8'), 'keep this file')
  assert(!fs.existsSync(path.join(dir, 'missing.html')))
})

test('validation and offline cache failures leave no partial output', (t) => {
  const { dir, run } = fixture(t)
  const input = path.join(dir, 'invalid.txt')
  const out = path.join(dir, 'out.html')
  for (const [data, error] of [
    ['Question: Not complete\nA. Missing answer', /第 1 题/],
    [Buffer.from([0xff, 0xfe, 0x41]), /UTF-8/],
  ]) {
    fs.writeFileSync(input, data)
    const result = run('--deck', input, '--lite', '-o', out)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, error)
  }
  const unsupported = run('--deck', path.join(dir, 'other.xlsx'), '--lite', '-o', out)
  assert.notEqual(unsupported.status, 0)
  assert.match(unsupported.stderr, /\.json/)
  const full = run('--offline', '--deck', sample('txt'), '-o', out)
  assert.notEqual(full.status, 0)
  assert.match(full.stderr, /Missing cached file/)
  assert.deepEqual(fs.readdirSync(dir), ['invalid.txt'])
})

test('public lite mode keeps samples and works without cached assets', (t) => {
  const { dir, run } = fixture(t)
  const out = path.join(dir, 'public.html')
  const result = run('--lite', '--offline', '-o', out)
  assert.equal(result.status, 0, result.stderr)
  const html = fs.readFileSync(out, 'utf8')
  assert(html.includes(fs.readFileSync(path.join(root, 'src/samples.js'), 'utf8')))
  assert(!html.includes('window.sampleDecks=[];window.bundledDeck='))
})
