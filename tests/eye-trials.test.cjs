'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const EyeTrials = require('../src/eye-trials.js')

test('Classic script is standalone and every card is tested on text and letter', () => {
  const browser = {}
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/eye-trials.js'), 'utf8'), browser)
  const trials = new browser.EyeTrials('grid', 0)
  const cues = []
  for (let i = 0; i < 8; i++) {
    const { index, goal, target, readyAt } = trials.current
    assert.equal(index, i)
    cues.push('ABCD'[goal] + '-' + target)
    trials.observe(readyAt + 400 + 10 * i, { lock: goal })
    trials.observe(readyAt + 600, { lock: goal })
    assert.equal(trials.choose(goal, readyAt + 980).outcome, 'hit')
  }
  assert.deepEqual(cues, [
    'A-text',
    'B-text',
    'C-text',
    'D-text',
    'B-letter',
    'A-letter',
    'D-letter',
    'C-letter',
  ])
  assert.equal(trials.current, null)
  assert.equal(trials.tick(1e9), null)
  assert.equal(trials.choose(1, 1e9), null)
  const s = trials.summary()
  assert.equal(s.total, 8)
  assert.equal(s.hits, 8)
  assert.equal(s.medianLockMs, 435)
  assert.equal(s.groups.left.medianLockMs, 435)
  assert.equal(s.groups.text.medianLockMs, 415)
  assert.equal(s.groups.letter.medianLockMs, 455)
  assert.equal(s.groups.B.total, 2)
  assert.equal(s.groups.D.hits, 2)
  assert.equal(s.recommendation, 'none')
})

test('A target that never locks still counts even if no blink was detected', () => {
  const trials = new EyeTrials('grid', 0)
  while (trials.current) {
    const { goal, readyAt, deadline } = trials.current
    if (goal % 2) {
      trials.observe(readyAt + 700, { lock: goal - 1 })
      assert.equal(trials.tick(deadline - 1), null)
      assert.deepEqual(trials.tick(deadline), { goal, selected: null, outcome: 'noLock', lockMs: null })
    } else {
      trials.observe(readyAt + 500, { lock: goal })
      trials.choose(goal, readyAt + 950)
    }
  }
  const s = trials.summary()
  assert.equal(s.hits, 4)
  assert.equal(s.noLock, 4)
  assert.equal(s.groups.left.hits, 4)
  assert.equal(s.groups.right.total, 4)
  assert.equal(s.groups.right.noLock, 4)
  assert.equal(s.groups.right.medianLockMs, null)
  assert.equal(s.recommendation, 'right')
})

test('Pre-read locks count transitions, premature blinks never score or advance a trial', () => {
  const trials = new EyeTrials('grid', 100)
  const { readyAt, deadline } = trials.current
  assert.equal(readyAt, 1150)
  assert.equal(trials.choose(0, 200), null)
  for (let t = 250; t <= 990; t += 40) trials.observe(t, { lock: 0 })
  trials.observe(1000)
  trials.observe(1040, { lock: 2 })
  trials.observe(1080, { blink: true })
  assert.equal(trials.summary().total, 0)
  assert.equal(trials.summary().readingLocks, 2)
  assert.equal(trials.summary().extraBlinks, 2)
  assert.equal(trials.observe(deadline, { lock: 0 }).outcome, 'noLock')
  assert.equal(trials.current.goal, 1)
})

test('A very late or stale frame cannot auto-fail several prompts or submit to a new one', () => {
  const trials = new EyeTrials('grid', 1000)
  const expired = trials.current.deadline + 50000
  assert.equal(trials.choose(0, expired).outcome, 'noLock')
  assert.equal(trials.current.readyAt, expired + 1050)
  assert.equal(trials.choose(1, expired - 1), null)
  trials.observe(NaN, { lock: 1, blink: true })
  assert.equal(trials.choose(-1, expired), null)
  assert.equal(trials.choose(4, expired), null)
  assert.equal(trials.summary().total, 1)
  assert.equal(trials.summary().extraBlinks, 0)
  assert.equal(trials.choose(1, expired + 1600).outcome, 'hit')
})

test('A locked but unconfirmed target and an incorrect choice have distinct outcomes', () => {
  const trials = new EyeTrials('grid', 0)
  while (trials.current) {
    const { goal, readyAt, deadline, index } = trials.current
    assert.equal(deadline - readyAt, 7000)
    trials.observe(readyAt + 1600, { lock: goal })
    trials.observe(readyAt + 1800)
    if (index === 0) {
      assert.equal(trials.choose(3, readyAt + 2300).outcome, 'wrong')
    } else {
      assert.equal(trials.tick(deadline).outcome, 'unconfirmed')
    }
  }
  const s = trials.summary()
  assert.equal(s.wrong, 1)
  assert.equal(s.groups.A.wrong, 1)
  assert.equal(s.groups.D.wrong, 0)
  assert.equal(s.unconfirmed, 7)
  assert.equal(s.noLock, 0)
  assert.equal(s.recommendation, 'blink')
})

test('An uncalibrated fallback cannot fabricate a timed spatial trial', () => {
  for (const mode of ['unavailable', 'scan', 'sides'])
    assert.throws(() => new EyeTrials(mode, 0), RangeError)
})

test('Only completed, balanced runs trigger directional or text recalibration advice', () => {
  for (const group of ['left', 'top', 'bottom', 'text']) {
    const trials = new EyeTrials('grid', 0)
    while (trials.current) {
      assert.equal(trials.summary().recommendation, 'none')
      const { goal, readyAt, target } = trials.current
      const miss = { left: goal % 2 === 0, top: goal < 2, bottom: goal >= 2, text: target === 'text' }[
        group
      ]
      trials.choose(miss ? (goal + 1) % 4 : goal, readyAt + 1200)
    }
    const s = trials.summary()
    assert.equal(s.recommendation, group === 'text' ? 'full' : group)
    assert.equal(s.groups[group].wrong, 4)
    if (group !== 'text') assert.match(s.advice, /单独校准/)
  }
})

test('Exports are detached anonymous aggregates, never frames, timestamps or raw choices', () => {
  const trials = new EyeTrials('grid', 123456789)
  const t = trials.current.readyAt
  trials.observe(t + 600, { lock: 0, id: 'private', device: 'secret', coords: [0, 1] })
  trials.choose(0, t + 1000)
  const s = trials.summary()
  assert.doesNotMatch(JSON.stringify(s), /private|secret|123456789|coords|readyAt|deadline|selected|goal/)
  s.groups.A.total = 1000
  assert.equal(trials.summary().groups.A.total, 1)
  assert.throws(() => new EyeTrials('bad-mode', 0), RangeError)
  assert.throws(() => new EyeTrials('grid', NaN), TypeError)
})

test('Bilingual targets cover the two rows in both languages with full answer time', () => {
  const trials = new EyeTrials('grid', 0, true, true)
  const seen = []
  while (trials.current) {
    const { readyAt, deadline, goal, target } = trials.current
    seen.push('ABCD'[goal] + '-' + target)
    assert.equal(trials.extendPreview(551), false)
    assert.equal(trials.extendPreview(510), true)
    assert.equal(trials.extendPreview(510), false)
    assert.equal(trials.current.readyAt, readyAt + 510)
    assert.equal(trials.current.deadline, deadline + 510)
    assert.equal(trials.current.deadline - trials.current.readyAt, 7000)
    assert.equal(trials.choose(goal, readyAt + 100), null)
    assert.equal(trials.choose(goal, readyAt + 1500).outcome, 'hit')
  }
  const result = trials.summary()
  assert.deepEqual(seen, [
    'A-text', 'D-translation', 'B-translation', 'C-text',
    'D-text', 'A-translation', 'C-translation', 'B-text',
  ])
  assert.equal(result.groups.text.hits, 4)
  assert.equal(result.groups.translation.hits, 4)
  assert.equal(result.groups.letter.total, 0)
  assert.equal(result.hits, 8)
  assert.equal(result.extraBlinks, 8)
  assert.equal(result.recommendation, 'none')
})
