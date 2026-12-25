// blingbling import boundary. The parser never evaluates content or creates DOM nodes.
// Returned strings are plain text. Render with textContent (or escape at the HTML sink).
;(function (root) {
  'use strict'
  const MAX_BYTES = 5 * 1024 * 1024,
    MAX_QUESTIONS = 5000
  const alphabet = 'ABCDEF'
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
  const isRecord = (o) => o !== null && typeof o === 'object' && !Array.isArray(o)
  const fail = (message) => {
    throw new Error(message)
  }
  const field = (o, k) => (own(o, k) ? o[k] : undefined)
  const cleanKey = (s) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s_-]/g, '')
  function string(value, name, max = 2000, required = false) {
    if (value === undefined) value = ''
    if (typeof value !== 'string') fail(name + '必须是文本')
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)) {
      fail(name + '包含不可见控制字符')
    }
    const s = value.replace(/\r\n?/g, '\n').trim()
    if (required && !s) fail('缺少' + name)
    if (s.length > max) fail(name + '不能超过 ' + max + ' 个字符')
    return s
  }
  function list(value, name, max = 6) {
    if (value === undefined) return []
    if (!Array.isArray(value)) fail(name + '必须是数组')
    if (value.length > max) fail(name + '最多 ' + max + ' 项')
    return Array.from(value, (v, i) => string(v, name + '第 ' + (i + 1) + ' 项', 2000, true))
  }
  const types = new Map()
  for (const [type, names] of [
    [
      'mcq',
      [
        'mcq',
        'choice',
        'single choice',
        'multiple choice',
        '单选',
        '单选题',
        '选择',
        '选择题',
        '单项选择题',
      ],
    ],
    ['tf', ['tf', 'true/false', 'truefalse', 'boolean', '判断', '判断题', '是非题']],
    ['fill', ['fill', 'blank', 'fill in the blank', '填空', '填空题']],
    ['match', ['match', 'matching', '匹配', '匹配题', '配对', '配对题', '连线题']],
  ])
    for (const name of names) types.set(cleanKey(name), type)
  function boolean(value) {
    if (typeof value === 'boolean') return value
    if (typeof value !== 'string') return undefined
    const answer = value.trim().toLowerCase()
    if (['true', 't', '正确', '对', '是', '真', '√', '✓'].includes(answer)) return true
    if (['false', 'f', '错误', '错', '否', '假', '×', '✗'].includes(answer)) return false
  }
  function letter(value, count) {
    const s = string(value, '答案', 16, true).normalize('NFKC').toUpperCase()
    const match = /^(?:\(([A-F])\)|([A-F])[.)、]?)$/.exec(s)
    const key = match && (match[1] || match[2])
    if (!key || !alphabet.slice(0, count).includes(key))
      fail('答案应为 A 至 ' + alphabet[count - 1] + ' 中的一个字母')
    return key
  }
  function question(o, n) {
    if (!isRecord(o)) fail('每道题必须是对象')
    const get = (k) => field(o, k)
    const prompt = string(get('question'), '题干', 12000, true)
    const ch = get('chapter')
    const chapter = string(Number.isFinite(ch) ? String(ch) : ch, '章节', 200)
    const options = list(get('options'), '选项'),
      left = list(get('left'), '匹配左列')
    const optionTranslations = list(get('optionTranslations'), '选项翻译')
    const leftTranslations = list(get('leftTranslations'), '左列翻译')
    const aliases = list(get('aliases'), '可接受的其他答案', 32)
    const translation = string(get('translation'), '题干翻译', 12000)
    const explanation = string(get('explanation'), '解析', 12000)
    let answer = get('answer')
    if (answer == null || (typeof answer === 'string' && !answer.trim())) fail('缺少答案')
    let type
    const label = string(get('type'), '题型', 64)
    if (label) {
      type = types.get(cleanKey(label))
      if (!type) fail('无法识别题型，请使用 mcq、tf、fill 或 match')
    } else if (left.length) type = 'match'
    else if (options.length) type = 'mcq'
    else if (/_{2,}|[（(]\s*[)）]|□/.test(prompt)) type = 'fill'
    else if (boolean(answer) !== undefined) type = 'tf'
    else fail('无法判断题型，请补齐选项或注明题型（例如 Type: fill）')

    if (type !== 'match' && left.length) fail('只有匹配题可以填写左列')
    if (type !== 'fill' && aliases.length) fail('只有填空题可以填写其他答案')
    if (type === 'mcq' || type === 'match') {
      const max = type === 'mcq' ? 4 : 6
      if (options.length < 2 || options.length > max) fail('请提供 2 至 ' + max + ' 个选项')
      if (new Set(options).size !== options.length) fail('选项内容不能重复')
    } else if (options.length) fail('判断题和填空题不需要选项，请移除选项或检查题型')
    for (const [source, translations, label] of [
      [options, optionTranslations, '选项'],
      [left, leftTranslations, '左列'],
    ]) {
      if (translations.length && translations.length !== source.length)
        fail(label + '翻译的数量与原文不一致')
    }
    if (type === 'mcq') answer = letter(answer, options.length)
    else if (type === 'tf') {
      answer = boolean(answer)
      if (answer === undefined) fail('判断题答案请用 True、False、正确或错误')
    } else if (type === 'fill') answer = string(answer, '填空答案', 2000, true)
    else {
      if (left.length !== options.length) fail('匹配题左右列数量必须相同')
      if (new Set(left).size !== left.length) fail('左列内容不能重复')
      if (typeof answer === 'string') {
        const a = answer.trim().normalize('NFKC').toUpperCase()
        if (!/^[A-F](?:(?:\s*[,、|]\s*|\s+)?[A-F]){1,5}$/.test(a)) fail('匹配答案按左列顺序填写，例如 B A')
        answer = a.match(/[A-F]/g)
      }
      if (!Array.isArray(answer) || answer.length !== left.length) fail('每一项都需要一个匹配答案')
      answer = Array.from(answer, (a) => letter(a, left.length))
      if (new Set(answer).size !== answer.length) fail('匹配答案必须一一对应，不能重复')
    }
    return {
      id: 'q' + n,
      type,
      chapter,
      question: prompt,
      options,
      answer,
      left,
      translation,
      optionTranslations,
      leftTranslations,
      explanation,
      aliases,
    }
  }
  function normalize(obj, fallbackTitle, lines) {
    if (Array.isArray(obj)) obj = { questions: obj }
    if (!isRecord(obj) || !Array.isArray(field(obj, 'questions')))
      fail('需要题目数组，或包含 questions 数组的题库')
    const title =
      string(field(obj, 'title'), '题库标题', 256) || string(fallbackTitle, '题库标题', 256) || '自定义题库'
    if (!obj.questions.length) fail('题库中没有题目')
    if (obj.questions.length > MAX_QUESTIONS) fail('每份题库最多 5000 道题')
    const questions = Array.from(obj.questions, (o, i) => {
      try {
        return question(o, i + 1)
      } catch (e) {
        fail((lines ? '第 ' + lines[i] + ' 行，' : '') + '第 ' + (i + 1) + ' 题：' + e.message)
      }
    })
    return { title, questions }
  }

  const names = new Map()
  for (const [key, labels] of Object.entries({
    id: ['编号', '序号', '题号'],
    type: ['kind', '题型', '类型'],
    chapter: ['section', '章', '章节', '分类'],
    question: ['q', 'prompt', '题干', '问题', '题目'],
    options: ['choices', 'right', '选项', '右列', '右侧'],
    answer: ['ans', 'correct answer', '答案', '正确答案', '参考答案'],
    left: ['left column', '左列', '左侧', '匹配左列'],
    aliases: ['别名', '其他答案', '可接受答案', '备选答案'],
    translation: ['zh', 'question translation', '翻译', '译文', '题干翻译', '题目翻译', '中文'],
    optionTranslations: ['选项翻译', '右列翻译', '选项译文'],
    leftTranslations: ['左列翻译', '左侧翻译'],
    explanation: ['why', 'analysis', '解析', '解释', '答案解析'],
  }))
    for (const name of [key, ...labels]) names.set(cleanKey(name), key)
  for (const a of alphabet) for (const key of [a, '选项' + a, 'option' + a]) names.set(cleanKey(key), a)
  const column = (key) => names.get(cleanKey(key))
  const lists = new Set(['options', 'left', 'aliases', 'optionTranslations', 'leftTranslations'])
  function unpack(record, line) {
    const obj = Object.create(null)
    for (const [k, value] of Object.entries(record)) {
      if (!value || alphabet.includes(k)) continue
      obj[k] = lists.has(k) ? value.split(/[|｜]/, 33).map((s) => s.trim()) : value
    }
    for (const a of alphabet) {
      if (!record[a]) continue
      if (record.options) fail('第 ' + line + ' 行：请在选项列表和 A 至 F 分列之间任选一种')
      if (!obj.options) obj.options = []
      if (alphabet[obj.options.length] !== a) fail('第 ' + line + ' 行：选项请从 A 开始连续填写')
      obj.options.push(record[a])
    }
    return obj
  }

  // RFC-style CSV including escaped quotes and embedded newlines.
  function csv(text, title) {
    let headers,
      row = [],
      cell = '',
      quoted = false,
      closed = false,
      start = 1,
      line = 1
    const items = [],
      lines = []
    function storeCell() {
      if (row.length >= 32) fail('第 ' + start + ' 行：CSV 列数过多')
      row.push(cell.trim())
      cell = ''
      closed = false
    }
    function storeRow() {
      if (row.length === 1 && !row[0]) return
      if (!headers) {
        headers = row.map(
          (s, i) => column(s) || fail('第 ' + start + ' 行：无法识别第 ' + (i + 1) + ' 列的列名'),
        )
        if (new Set(headers).size !== headers.length) fail('第 ' + start + ' 行：列名重复')
        if (!headers.includes('question') || !headers.includes('answer'))
          fail('第 ' + start + ' 行：CSV 必须包含题目和答案两列')
        return
      }
      if (row.length !== headers.length)
        fail('第 ' + start + ' 行：CSV 列数与表头不一致，含逗号的单元格请用英文双引号括住')
      const record = Object.create(null)
      headers.forEach((key, i) => {
        record[key] = row[i]
      })
      items.push(unpack(record, start))
      lines.push(start)
      if (items.length > MAX_QUESTIONS) fail('每份题库最多 5000 道题')
    }
    for (let i = 0; i <= text.length; i++) {
      const c = text[i]
      if (quoted) {
        if (c === undefined) fail('第 ' + start + ' 行：CSV 双引号没有闭合')
        if (c === '"' && text[i + 1] === '"') {
          cell += '"'
          i++
        } else if (c === '"') {
          quoted = false
          closed = true
        } else {
          cell += c
          if (c === '\n') line++
        }
      } else if (c === ',' || c === '\n' || c === undefined) {
        storeCell()
        if (c !== ',') {
          storeRow()
          row = []
          start = ++line
        }
      } else if (closed) {
        if (!/\s/.test(c)) fail('第 ' + line + ' 行：CSV 引号后出现多余内容')
      } else if (c === '"') {
        if (cell.trim()) fail('第 ' + line + ' 行：CSV 双引号位置错误')
        quoted = true
        cell = ''
      } else cell += c
      if (cell.length > 65536) fail('第 ' + start + ' 行：CSV 单元格过长')
    }
    return normalize(items, title, lines)
  }
  function blocks(text, title) {
    const items = [],
      lines = []
    let record = Object.create(null),
      start = 0,
      line = 0,
      last = ''
    function end() {
      if (!start) return
      items.push(unpack(record, start))
      lines.push(start)
      if (items.length > MAX_QUESTIONS) fail('每份题库最多 5000 道题')
      record = Object.create(null)
      last = ''
      start = 0
    }
    function put(key, value) {
      if (own(record, key)) fail('第 ' + line + ' 行：字段或选项重复，请在题目之间留一空行')
      if (!value.trim()) fail('第 ' + line + ' 行：字段或选项不能为空')
      record[key] = value.trim()
      last = key
    }
    // One pass over the input. Only blank lines or a new numbered/labeled
    // question following an answer can start another record.
    const number =
      /^(?:第\s*\d+\s*题\s*[:：.、]?|[(（]\d+[)）]|(?:Q(?:uestion)?\s*)?\d+\s*[.):：、．）]|Q[.．])\s*/i
    const choice = /^(?:[(（]([A-Za-zＡ-Ｚａ-ｚ])[)）]|([A-Za-zＡ-Ｚａ-ｚ])[.．、:：)）])\s*(.*)$/
    for (const part of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
      line++
      let s = part[0].trim()
      if (!s) {
        end()
        continue
      }
      if (s.length > 65536) fail('第 ' + line + ' 行：单行内容过长')
      const numbered = number.test(s)
      if (numbered) s = s.replace(number, '')
      const label = /^([^:：]{1,48})[:：]\s*(.*)$/.exec(s)
      const key = label && column(label[1])
      if (record.answer && (numbered || key === 'question' || key === 'type')) end()
      if (!start) start = line
      if (key && !alphabet.includes(key)) {
        put(key, label[2])
        continue
      }
      if (numbered) {
        put('question', s)
        continue
      }
      const option = choice.exec(s)
      if (option && (record.question || /^[A-Fa-fＡ-Ｆａ-ｆ]/.test(option[1] || option[2]))) {
        // Allow A. one B. two on a single line as well as one option per line.
        const chunks = s.split(/\s+(?=(?:[(（][A-FＡ-Ｆ][)）]|[A-FＡ-Ｆ][.．、)）])\s+)/)
        for (const chunk of chunks) {
          const m = choice.exec(chunk)
          const a = (m[1] || m[2]).normalize('NFKC').toUpperCase()
          if (!alphabet.includes(a)) fail('第 ' + line + ' 行：选项字母应为 A 至 F')
          put(a, m[3])
        }
      } else if (key) put(key, label[2])
      else if (!record.question && !record.answer) put('question', s)
      else if (last === 'question' || last === 'explanation' || last === 'translation') {
        if (record[last].length + s.length > 12000) fail('第 ' + line + ' 行：文本过长')
        record[last] += '\n' + s
      } else fail('第 ' + line + ' 行：无法识别内容，请检查选项和答案标记')
    }
    end()
    return normalize(items, title, lines)
  }
  function parse(text, fileName = '') {
    if (typeof text !== 'string') fail('请提供 UTF-8 文本')
    if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES)
      fail('文件大小不能超过 5 MiB')
    text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    if (!text.trim()) fail('没有可导入的题目')
    if (/\u0000/.test(text)) fail('请使用 UTF-8 编码的 JSON、CSV 或纯文本')
    const name = typeof fileName === 'string' ? fileName.split(/[\\/]/).pop() : ''
    const title = name.replace(/\.[^.]+$/, '')
    if (
      /\.json$/i.test(name) ||
      (!/\.csv$/i.test(name) && /^\s*(?:\[\s*(?:[\]{}"\[0-9-]|null|false|true)|\{)/.test(text))
    ) {
      let obj
      try {
        obj = JSON.parse(text)
      } catch (e) {
        const pos = /position (\d+)/.exec(e.message)
        const line = pos ? text.slice(0, Number(pos[1])).split('\n').length : null
        fail((line ? '第 ' + line + ' 行：' : '') + 'JSON 格式错误，请检查双引号、括号和逗号')
      }
      return normalize(obj, title)
    }
    const first = text.trimStart().split('\n', 1)[0].slice(0, 2048)
    const keys = first.split(',').map((v) => column(v.replace(/"/g, '')))
    if (/\.csv$/i.test(name) || (keys.includes('question') && keys.includes('answer')))
      return csv(text, title)
    return blocks(text, title)
  }
  const api = Object.freeze({ parse, normalize })
  root.DeckIO = api
  if (typeof module === 'object' && module.exports) module.exports = api
})(globalThis)
