// Validate UTF-8 input from stdin with the same parser used by the browser.
// Receive only an extension so private source paths never become deck titles.
'use strict'
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const DeckIO = require('../src/io.js')

try {
  const ext = process.argv[2]
  if (!['.json', '.txt', '.csv'].includes(ext)) throw new Error('仅支持 JSON、CSV 或 TXT 题库')
  const input = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(0))
  const deck = DeckIO.parse(input, '自定义题库' + ext)
  // Normalization gives every field a stable order and replaces source IDs.
  // Keep order significant because progress uses each question's position.
  const hash = createHash('sha256').update(JSON.stringify(deck.questions)).digest('hex')
  process.stdout.write(JSON.stringify({ id: 'bundle-' + hash, deck }))
} catch (error) {
  console.error(
    error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' ? '请使用 UTF-8 编码保存题库' : error.message,
  )
  process.exitCode = 1
}
