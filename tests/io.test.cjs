'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { parse, normalize } = require('../src/io.js')
const sample = (ext) =>
  parse(fs.readFileSync(path.join(__dirname, '../examples/sample.' + ext), 'utf8'), 'sample.' + ext)
const one = { type: 'mcq', question: 'Which is a vowel?', options: ['A', 'B'], answer: 'A' }

test('classic scripts and CommonJS expose the same API without DOM access', () => {
  const context = vm.createContext({ TextEncoder })
  vm.runInContext(fs.readFileSync(require.resolve('../src/io.js'), 'utf8'), context)
  assert.deepEqual(Object.keys(context.DeckIO), ['parse', 'normalize'])
  assert.equal(context.DeckIO.parse('One is odd.\nAnswer: True').questions[0].answer, true)
})
test('all three templates produce identical normalized questions and preserve false', () => {
  const deck = sample('json')
  for (const ext of ['csv', 'txt']) assert.deepEqual(sample(ext).questions, deck.questions)
  assert.deepEqual(
    deck.questions.map((q) => q.answer),
    ['A', false, 'three', ['C', 'A', 'B']],
  )
  assert.deepEqual(parse(JSON.stringify(deck)), deck)
  assert.deepEqual(normalize(deck), deck)
})
test('no mutation or collapsing repeated questions, untrusted IDs are discarded', () => {
  const q = Object.freeze({ ...one, id: '__proto__', options: Object.freeze(['A', 'B']) })
  const deck = normalize(Object.freeze([q, q]), 'Demo')
  assert.equal(deck.title, 'Demo')
  assert.deepEqual(
    deck.questions.map((q) => q.id),
    ['q1', 'q2'],
  )
  assert.deepEqual(deck.questions[0], {
    ...one,
    id: 'q1',
    chapter: '',
    translation: '',
    explanation: '',
    optionTranslations: [],
    left: [],
    leftTranslations: [],
    aliases: [],
  })
  deck.questions[0].options[0] = 'different'
  assert.equal(deck.questions[1].options[0], 'A')
})
test('JSON content stays plain text, inherited answers and prototype keys never enter output', () => {
  const deck = parse(
    '[{"question":"<img src=x onerror=alert(1)>","answer":false,"__proto__":{"polluted":true},"constructor":"bad"}]',
  )
  assert.equal(deck.questions[0].question, '<img src=x onerror=alert(1)>')
  assert.equal(Object.hasOwn(deck.questions[0], '__proto__'), false)
  assert.equal(Object.hasOwn(deck.questions[0], 'constructor'), false)
  assert.equal({}.polluted, undefined)
  assert.throws(
    () => normalize([Object.create({ answer: 'A' }, { question: { value: 'Hello' } })]),
    /缺少答案/,
  )
  assert.throws(() => parse('question,answer,__proto__\nabc,true,1'), /列名/)
})
test('BOM, mixed Chinese and English CSV headings, quotes, commas and embedded newlines', () => {
  const raw =
    '\uFEFF题型,章节,题干,选项A,选项B,正确答案,解析\r\n单选,1,"Which, if any?",A,"""B""",ｂ,"line 1\r\nline 2"\r\n'
  const deck = parse(raw, 'lesson.CSV')
  assert.equal(deck.title, 'lesson')
  assert.deepEqual(deck.questions[0].options, ['A', '"B"'])
  assert.equal(deck.questions[0].answer, 'B')
  assert.equal(deck.questions[0].chapter, '1')
  assert.equal(deck.questions[0].explanation, 'line 1\nline 2')
  assert.deepEqual(parse(raw).questions, deck.questions)
})
test('pasted bilingual blocks, full-width punctuation, automatic number boundaries and lists', () => {
  const raw =
    '1. Pick a color.\nA. Blue B. Soft\nAnswer: a\n2）地球有两颗天然卫星。\n答案：错误\n\nType: match\nPair the words.\nLeft: Sea | Sky\n（A）天空\nB、海洋\n参考答案：Ｂ，Ａ'
  const deck = parse(raw)
  assert.deepEqual(
    deck.questions.map((q) => q.answer),
    ['A', false, ['B', 'A']],
  )
  assert.equal(deck.questions[0].question, 'Pick a color.')
  assert.equal(deck.questions[1].question, '地球有两颗天然卫星。')
  assert.deepEqual(deck.questions[2].options, ['天空', '海洋'])
  const fill = parse('章节：问候\n题目：Good ____!\n答案：morning\n别名：Morning｜MORNING').questions[0]
  assert.deepEqual(fill.aliases, ['Morning', 'MORNING'])
})
test('validation is atomic and names the offending question or input line', () => {
  assert.throws(() => normalize([one, { ...one, answer: 'C' }]), /第 2 题.*答案/)
  assert.throws(
    () => parse('A statement.\nAnswer: true\n\nType: mcq\nQ: Missing answer?\nA. a\nB. b'),
    /第 4 行，第 2 题.*答案/,
  )
  assert.throws(() => parse('question,answer\n"one\ntwo",false\nthree,'), /第 4 行，第 2 题.*答案/)
  assert.throws(() => parse('Q: a\nA. x\nA. y\n答案：A'), /第 3 行.*重复/)
  assert.throws(() => parse('Q: a\nA. one\nC. three\nAnswer: A'), /连续/)
  assert.throws(() => parse('Q: a\nAnswer: A'), /题型/)
  assert.throws(() => parse('One\n答案：对\ngarbage'), /第 3 行/)
  assert.throws(() => parse('[{"question":"A","answer":true},]', 'bad.json'), /JSON 格式错误/)
})
test('bad CSV is rejected rather than truncating or combining rows', () => {
  for (const [s, re] of [
    ['question,answer,答案\nx,true,false', /重复/],
    ['question,chapter\nx,1', /答案/],
    ['question,answer\nx,true,extra', /列数/],
    ['question,answer\n"x,true', /没有闭合/],
    ['question,answer\n"x"oops,true', /多余/],
    ['question,answer\nx"x,true', /引号/],
    ['question,answer\n,', /题干/],
    ['question,options,A,B,answer\nx,one|two,one,two,A', /分列/],
  ])
    assert.throws(() => parse(s, 'deck.csv'), re)
})
test('invalid types, incomplete choices and invalid one-to-one mappings are rejected', () => {
  const pair = {
    question: 'Pair.',
    type: 'match',
    options: ['one', 'two'],
    left: ['一', '二'],
    answer: ['A', 'B'],
  }
  for (const q of [
    null,
    { ...one, type: 'essay' },
    { ...one, question: {} },
    { ...one, answer: 0 },
    { ...one, options: ['only'] },
    { ...one, options: ['', 'B'] },
    { ...one, options: ['one', 'one'] },
    { ...one, options: ['A', 'B', 'C', 'D', 'E'] },
    { ...one, optionTranslations: ['一'] },
    { ...one, type: 'tf', answer: true },
    { ...one, type: 'tf', options: [], answer: 'perhaps' },
    { ...one, aliases: ['Hi'] },
    { ...one, chapter: '\u202eabc' },
    { ...pair, left: ['one'] },
    { ...pair, left: ['x', 'x'] },
    { ...pair, answer: 'AA' },
    { ...pair, answer: 'A,,B' },
    { ...pair, answer: ['A'] },
    { ...pair, answer: ['A', 'C'] },
    { ...pair, options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
    { ...pair, leftTranslations: ['x'] },
  ])
    assert.throws(() => normalize([q]), /第 1 题/)
})
test('six-way matching and answers in compact letter form', () => {
  const d = parse(
    'Question: Match.\nLeft: 1|2|3|4|5|6\nOptions: red|blue|green|yellow|gray|orange\nAnswer: fedcba',
  )
  assert.deepEqual(d.questions[0].answer, ['F', 'E', 'D', 'C', 'B', 'A'])
})
test('blank, binary and oversized content fail early', () => {
  for (const val of ['', '\uFEFF   ', '\u0000bad', '[]', '{}']) assert.throws(() => parse(val))
  assert.throws(() => parse('日'.repeat(1800000)), /5 MiB/)
  assert.throws(() => normalize(Array(5001).fill(one)), /5000/)
  assert.throws(() => normalize([{ ...one, question: 'a'.repeat(12001) }]), /12000/)
})
