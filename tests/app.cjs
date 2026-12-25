'use strict'
// End-to-end tests use an isolated profile and block remote requests.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')
const root = path.resolve(__dirname, '..')
const file = (name) => pathToFileURL(path.resolve(root, name)).href

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.BLING_CHROME === '1' ? { channel: 'chrome' } : {}),
  })
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'blingbling-test-'))
  try {
    const page = await browser.newPage({
      offline: true,
      permissions: [],
      viewport: { width: 1280, height: 800 },
    })
    const errors = [],
      remote = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (/^https?:/.test(r.url())) remote.push(r.url())
    })
    page.setDefaultTimeout(4500)
    const ui = (act, id) =>
      page.click('[data-ui="' + act + '"]' + (id == null ? '' : '[data-id="' + id + '"]'))
    const act = (action, value) =>
      page.click('[data-act="' + action + '"]' + (value == null ? '' : '[data-val="' + value + '"]'))
    const visible = (selector) => page.waitForSelector(selector, { state: 'visible' })
    const press = (key) => page.keyboard.press(key)
    const read = (selector) => page.locator(selector).first().innerText()
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem(storageKey)))
    const home = async () => {
      await ui('home')
      await visible('.deck')
    }
    const open = async (id) => {
      await ui('open', id)
      await visible('#sheet .card')
    }
    const upload = async (src) => {
      await ui('import')
      await page.setInputFiles('#upload', src)
      await visible('[data-ui=save]')
    }
    const save = async () => {
      await ui('save')
      await visible('#sheet .card')
    }
    const download = async (name) => {
      const start = page.waitForEvent('download')
      await ui(name)
      return JSON.parse(await fs.readFile(await (await start).path(), 'utf8'))
    }
    const source = process.argv[2] || 'index.html'
    await page.goto(file(source))
    await visible('.deck')
    assert.equal(await page.title(), 'blingbling')
    assert.equal(await page.locator('.deck').count(), 3)
    await page.fill('#find', 'java')
    assert.equal(await page.locator('.deck').count(), 1)
    await page.fill('#find', '')
    await open('sample-0')
    await act('translate')
    assert.match(await read('.translation'), /咖啡/)
    await page.click('#eyeStart')
    await visible('#eyeReading')
    await press('Escape')
    assert.equal(await page.locator('#eye').isVisible(), false)
    await press('ArrowDown')
    await press('Space')
    assert.equal((await saved()).bank.draft.q1, 1)
    await press('Enter')
    await visible('.choices.tf')
    assert.equal((await saved()).bank.answers.q1.ok, true)
    await act('opt', 0)
    assert.equal((await saved()).bank.answers.q2.ok, false)
    await act('review')
    assert.equal((await saved()).review.answers.q2, undefined)
    await act('ch', 1)
    await act('opt', 1)
    const review = await saved()
    assert.equal(review.review.answers.q2.ok, true)
    assert.equal(review.bank.answers.q2.ok, false)
    await act('mark', 'q2')
    assert.equal(Object.keys((await saved()).marks).length, 0)
    await act('undo')
    assert.equal((await saved()).marks.q2.errors, 1)
    await act('bank')
    await press('ArrowRight')
    await press('ArrowLeft')
    assert.match(await read('.prompt'), /out of oat milk/)
    await home()
    await ui('mistakes', 'sample-0')
    assert.equal((await saved()).review.ch, 1)
    await home()
    console.log('PASS keyboard, auto-advance, independent reviews and undo')

    await ui('templates')
    for (const ext of ['docx', 'xlsx', 'json', 'csv', 'txt']) {
      const pending = page.waitForEvent('download')
      await ui('template', ext)
      const asset = await pending
      assert.equal(asset.suggestedFilename(), 'sample.' + ext)
      assert.deepEqual(
        await fs.readFile(await asset.path()),
        await fs.readFile(path.join(root, 'examples', 'sample.' + ext)),
      )
    }
    await act('close')
    for (const ext of ['txt', 'csv', 'json', 'docx', 'xlsx']) {
      await upload(path.join(root, 'examples', 'sample.' + ext))
      assert.match(await read('#dialog .hint'), /共 4 题/)
      await act('close')
    }
    await upload(path.join(root, 'examples', 'sample.docx'))
    await save()
    const id = (await saved()).course
    await act('kind', 'match')
    assert.equal(await page.isVisible('#eyeStart'), false)
    await act('def', 2)
    await act('def', 0)
    await act('def', 1)
    assert.equal(await page.locator('#wires path').count(), 3)
    await act('check')
    assert.equal((await saved()).bank.answers.q4.ok, true)
    await act('kind', 'fill')
    assert.equal(await page.isVisible('#eyeStart'), false)
    await page.fill('#word', 'Three')
    await press('Enter')
    assert.equal((await saved()).bank.answers.q3.ok, true)
    await act('kind', 'mcq')
    await act('opt', 2)
    await home()
    await ui('manage', id)
    const share = await download('share')
    assert.equal(share.progress, undefined)
    assert.equal(share.questions.length, 4)
    const full = await download('backup')
    assert.equal(full.progress.marks.q1.errors, 1)
    await act('close')
    await upload({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(full)),
    })
    assert.notEqual(await page.inputValue('#deckTitle'), share.title)
    await save()
    const copy = await saved()
    assert.notEqual(copy.course, id)
    assert.deepEqual(copy.bank, full.progress.bank)
    assert.deepEqual(copy.marks, full.progress.marks)
    await act('retry')
    await home()
    await page.reload()
    await open(id)
    assert.equal((await saved()).bank.answers.q1.ok, false)
    await home()
    await ui('manage', copy.course)
    await ui('delete', copy.course)
    await ui('confirmDelete', copy.course)
    await page.waitForSelector('[data-ui=open][data-id="' + copy.course + '"]', { state: 'detached' })
    await open(id)
    await home()
    console.log('PASS five formats, matching, aliases, backup isolation, reload and removal')

    await ui('new')
    await page.fill('#deckTitle', 'Example')
    await page.fill('#prompt', 'Which one?')
    await page.fill('#options', 'First\nSecond\nThird')
    await page.selectOption('#solution', 'B')
    await ui('add')
    await page.selectOption('#type', 'tf')
    await page.fill('#prompt', 'A new question')
    await ui('finish')
    await visible('.choices')
    assert.equal(await page.locator('.option').count(), 3)
    await act('learn')
    assert.equal(await page.locator('.studyCard').count(), 2)
    await home()
    await ui('import')
    await ui('paste')
    await page.fill('#pasted', 'Question with no answer')
    await ui('parse')
    await visible('#problem')
    const hostile = '</script><img src="bad" onerror="window.injection=1">'
    const deck = {
      title: hostile,
      questions: [{ type: 'tf', chapter: hostile, question: hostile, answer: true, explanation: hostile }],
    }
    await page.fill('#pasted', JSON.stringify(deck))
    await ui('parse')
    await save()
    await act('ch', 1)
    await act('opt', 1)
    await act('map')
    assert.equal(await page.locator('img[src=bad]').count(), 0)
    assert.equal(await page.evaluate(() => window.injection), undefined)
    await act('close')
    await home()
    const narrow = async () => {
      const size = await page.evaluate(() => [document.body.scrollWidth, innerWidth])
      if (size[0] > size[1])
        console.log(
          await page.evaluate(() =>
            Array.from(document.querySelectorAll('body *'))
              .filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
              .map((e) => [e.className, e.nodeName, e.id, e.getBoundingClientRect().width, e.scrollWidth])
              .slice(0, 12),
          ),
        )
      assert.ok(size[0] <= size[1], size.join(' > '))
    }
    for (const width of [320, 390, 768, 1024]) {
      await page.setViewportSize({ width, height: 800 })
      await narrow()
      await open('sample-0')
      await act('bank')
      await narrow()
      await act('kind', 'match')
      await narrow()
      await home()
    }
    console.log('PASS manual editor, invalid paste, escaped markup and responsive layouts')
    const sourceFile = path.join(tmp, 'questions.json'),
      html = path.join(tmp, 'practice.html')
    await fs.writeFile(sourceFile, JSON.stringify(deck))
    execFileSync('python3', [
      path.join(root, 'tools', 'offline.py'),
      '--deck',
      sourceFile,
      '--lite',
      '-o',
      html,
    ])
    await page.goto(file(html))
    await visible('.prompt')
    assert.equal(await read('.prompt'), hostile)
    assert.equal(await page.locator('img[src=bad]').count(), 0)
    assert.equal(await page.evaluate(() => window.injection), undefined)
    await act('opt', 0)
    await page.reload()
    await visible('.explanation')
    assert.equal((await saved()).bank.answers.q1.ok, true)
    await home()
    assert.equal(await page.locator('.sample').count(), 0)
    assert.deepEqual(errors, [])
    assert.deepEqual(remote, [])
    console.log('PASS portable file opens directly, persists progress and makes no web requests')
  } finally {
    await browser.close()
    await fs.rm(tmp, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
