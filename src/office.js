// Local OOXML import. Read a small, explicit set of ZIP entries into memory.
// No extraction to disk, remote relationships, formula evaluation or HTML rendering.
;(() => {
  'use strict'
  const MiB = 1024 * 1024
  const LIMIT = { file: 10 * MiB, xml: 16 * MiB, entries: 2048, rows: 5000, columns: 32 }
  const fail = (message) => {
    throw new Error(message)
  }
  const badArchive = () => fail('Office 文件损坏或格式不受支持。请另存为标准 .docx 或 .xlsx。')
  function decode(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      fail('无法读取 Office 内部文本，请另存为 UTF-8 CSV 或 TXT。')
    }
  }

  // CRC-32 catches damaged or incomplete member data before it reaches the parser.
  const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
    return n
  })
  function checksum(bytes) {
    let crc = -1
    for (const value of bytes) crc = crcTable[(crc ^ value) & 255] ^ (crc >>> 8)
    return (crc ^ -1) >>> 0
  }

  async function inflate(bytes, size) {
    let inflater
    try {
      inflater = new DecompressionStream('deflate-raw')
    } catch {
      fail('浏览器无法解压此文档。请升级浏览器或改用 CSV、TXT。')
    }
    const reader = new Blob([bytes]).stream().pipeThrough(inflater).getReader()
    const output = new Uint8Array(size)
    let offset = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (offset + value.byteLength > size) {
          await reader.cancel()
          badArchive()
        }
        output.set(value, offset)
        offset += value.byteLength
      }
    } catch {
      badArchive()
    }
    if (offset !== size) badArchive()
    return output
  }

  function archive(buffer) {
    const bytes = new Uint8Array(buffer),
      view = new DataView(buffer)
    if (bytes.length > LIMIT.file || bytes.length < 22) badArchive()
    const u16 = (i) => view.getUint16(i, true),
      u32 = (i) => view.getUint32(i, true)
    let end = bytes.length - 22
    const lower = Math.max(0, end - 65535)
    while (end >= lower && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
    if (end < lower || u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10)) badArchive()
    const count = u16(end + 10),
      directory = u32(end + 16)
    if (count > LIMIT.entries || directory + u32(end + 12) !== end) badArchive()
    let cursor = directory
    const members = new Map()
    for (let i = 0; i < count; i++) {
      if (cursor + 46 > end || u32(cursor) !== 0x02014b50) badArchive()
      const width = u16(cursor + 28)
      const next = cursor + 46 + width + u16(cursor + 30) + u16(cursor + 32)
      if (next > end || width > 1024) badArchive()
      const name = decode(bytes.subarray(cursor + 46, cursor + 46 + width))
      if (
        !name ||
        members.has(name) ||
        name.startsWith('/') ||
        /[\\:\x00]/.test(name) ||
        name.split('/').some((part) => part === '.' || part === '..')
      )
        badArchive()
      if (u16(cursor + 8) & 1) fail('无法读取加密文件，请先去除文档密码。')
      members.set(name, cursor)
      cursor = next
    }
    if (cursor !== end) badArchive()
    let budget = LIMIT.xml
    async function xml(name) {
      const p = members.get(name)
      if (p === undefined) badArchive()
      const method = u16(p + 10),
        packed = u32(p + 20),
        size = u32(p + 24),
        pos = u32(p + 42)
      if (size > budget) fail('文档文本解压后超过 16 MiB，请拆分题库。')
      budget -= size
      if (pos + 30 > directory || u32(pos) !== 0x04034b50 || u16(pos + 8) !== method || u16(pos + 6) & 1)
        badArchive()
      const header = pos + 30,
        len = u16(pos + 26),
        start = header + len + u16(pos + 28)
      if (start + packed > directory || decode(bytes.subarray(header, header + len)) !== name) badArchive()
      const data = bytes.subarray(start, start + packed)
      const raw = method === 0 ? data : method === 8 ? await inflate(data, size) : badArchive()
      if (raw.length !== size || checksum(raw) !== u32(p + 16)) badArchive()
      const text = decode(raw)
      if (/<!\s*(?:DOCTYPE|ENTITY)|<\?xml-stylesheet/i.test(text)) fail('文档含不支持的 XML 声明。')
      // Bound DOM allocation as well as compressed and uncompressed byte counts.
      let tags = 0
      for (let i = text.indexOf('<'); i !== -1; i = text.indexOf('<', i + 1)) {
        if (++tags > 400000) fail('文档结构过于复杂，请拆分题库。')
      }
      const doc = new DOMParser().parseFromString(text, 'application/xml')
      if (doc.getElementsByTagNameNS('*', 'parsererror').length) badArchive()
      return doc.documentElement
    }
    return { xml, has: (name) => members.has(name) }
  }

  const children = (node, name) => Array.from(node.children).filter((el) => el.localName === name)
  const one = (node, name) => children(node, name)[0]
  const csvCell = (value) => '"' + value.replace(/"/g, '""') + '"'
  function csv(rows) {
    if (rows.length < 2) fail('表格需要题库表头和至少一道题。')
    const width = rows.reduce((n, row) => Math.max(n, row.length), 0)
    if (rows.length > LIMIT.rows || width > LIMIT.columns) fail('表格最多支持 5000 行、32 列。')
    const result = []
    let remaining = LIMIT.xml
    for (const row of rows) {
      const line = Array.from({ length: width }, (_, i) => csvCell(row[i] || '')).join(',')
      remaining -= line.length + 1
      if (remaining < 0) fail('表格文本过长，请拆分文件。')
      result.push(line)
    }
    return result.join('\n')
  }

  function paragraph(p) {
    const parts = []
    for (const el of p.getElementsByTagName('*')) {
      switch (el.localName) {
        case 't':
          if (el.childElementCount) badArchive()
          parts.push(el.textContent)
          break
        case 'tab':
          parts.push(' ')
          break
        case 'br':
        case 'cr':
          parts.push('\n')
          break
      }
    }
    return parts.join('').trim()
  }

  async function word(zip) {
    const doc = await zip.xml('word/document.xml')
    const body = one(doc, 'body')
    if (!body || doc.localName !== 'document') badArchive()
    const tables = children(body, 'tbl')
    const lines = children(body, 'p').map(paragraph).filter(Boolean)
    if (tables.length) {
      if (tables.length !== 1 || lines.length)
        fail('Word 请仅保留一张带题库表头的表格，或全部使用普通段落。')
      const rows = children(tables[0], 'tr')
        .map((row) =>
          children(row, 'tc').map((cell) => {
            if (one(cell, 'tbl')) fail('Word 暂不支持嵌套表格。')
            return children(cell, 'p').map(paragraph).join('\n').trim()
          }),
        )
        .filter((row) => row.some(Boolean))
      return { text: csv(rows), ext: 'csv' }
    }
    if (!lines.length) fail('未找到文字段落。请使用可复制文字的 Word 文档。')
    const out = []
    const metadata = new Set([
      'explanation',
      'analysis',
      'why',
      'translation',
      'questiontranslation',
      'zh',
      'aliases',
      'optiontranslations',
      'lefttranslations',
      '解析',
      '解释',
      '答案解析',
      '翻译',
      '译文',
      '题干翻译',
      '题目翻译',
      '中文',
      '别名',
      '其他答案',
      '可接受答案',
      '备选答案',
      '选项翻译',
      '右列翻译',
      '选项译文',
      '左列翻译',
      '左侧翻译',
    ])
    let answered = false
    for (const line of lines
      .join('\n')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)) {
      const key = /^([^:：]{1,48})[:：]/
        .exec(line)?.[1]
        .toLowerCase()
        .replace(/[\s_-]/g, '')
      if (answered && !metadata.has(key)) {
        out.push('')
        answered = false
      }
      out.push(line)
      if (['correctanswer', 'answer', 'ans', '正确答案', '参考答案', '答案'].includes(key)) answered = true
    }
    return { text: out.join('\n'), ext: 'txt' }
  }

  function richText(node) {
    return Array.from(node.children, (item) => {
      if (item.localName === 't') return item.textContent
      if (item.localName === 'r') return one(item, 't')?.textContent || ''
      return ''
    }).join('')
  }

  async function spreadsheet(zip) {
    const book = await zip.xml('xl/workbook.xml')
    const sheets = one(book, 'sheets'),
      sheet = sheets && one(sheets, 'sheet')
    if (!sheet || book.localName !== 'workbook') badArchive()
    const id = Array.from(sheet.attributes).find((attr) => attr.localName === 'id')?.value
    const rels = await zip.xml('xl/_rels/workbook.xml.rels')
    const rel = children(rels, 'Relationship').find((r) => r.getAttribute('Id') === id)
    if (!rel || rel.getAttribute('TargetMode') === 'External') badArchive()
    const target = rel.getAttribute('Target') || ''
    const file = target.startsWith('/') ? target.slice(1) : 'xl/' + target
    if (!/^xl\/worksheets\/[\w.-]+\.xml$/.test(file)) fail('第一张工作表必须是普通数据表。')
    const shared = zip.has('xl/sharedStrings.xml')
      ? children(await zip.xml('xl/sharedStrings.xml'), 'si').map(richText)
      : []
    const worksheet = await zip.xml(file),
      data = one(worksheet, 'sheetData')
    if (!data || worksheet.localName !== 'worksheet') badArchive()
    const rows = []
    let remaining = LIMIT.xml
    for (const row of children(data, 'row')) {
      const values = []
      let next = 0
      for (const cell of children(row, 'c')) {
        if (one(cell, 'f')) fail('表格含公式，请复制并粘贴为纯值后导入。')
        const type = cell.getAttribute('t')
        const raw = one(cell, 'v')?.textContent || ''
        let text = raw
        if (type === 'inlineStr') {
          const inline = one(cell, 'is')
          text = inline ? richText(inline) : ''
        } else if (type === 's') {
          if (!/^\d+$/.test(raw) || !Object.hasOwn(shared, raw)) badArchive()
          text = shared[raw]
        } else if (type === 'b') {
          if (!/^(0|1|true|false)$/.test(raw)) badArchive()
          text = raw === '1' || raw === 'true' ? 'true' : 'false'
        } else if (type === 'e') fail('表格含错误单元格，请先修复再导入。')
        const ref = cell.getAttribute('r')
        let index = next
        if (ref) {
          const match = /^([A-Z]{1,3})[1-9]\d*$/.exec(ref)
          if (!match) badArchive()
          index = Array.from(match[1]).reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
        }
        next = index + 1
        if (!text) continue
        if (index >= LIMIT.columns || index < values.length)
          fail('表格列超出范围或顺序错误，最多支持 32 列。')
        remaining -= text.length + 1
        if (remaining < 0) fail('表格文本过长，请拆分文件。')
        values[index] = text
      }
      if (values.length) rows.push(values)
      if (rows.length > LIMIT.rows) fail('表格最多支持 5000 行。')
    }
    return { text: csv(rows), ext: 'csv' }
  }

  async function read(file) {
    if (!file || !/\.(xlsx|docx)$/i.test(file.name)) fail('请使用 .docx 或 .xlsx 文件。')
    if (file.size > LIMIT.file) fail('Office 文件过大，请拆分为 10 MiB 以内的文档。')
    const zip = archive(await file.arrayBuffer())
    const { text, ext } = await (/\.xlsx$/i.test(file.name) ? spreadsheet(zip) : word(zip))
    return { text, filename: file.name.replace(/\.[^.]+$/, '.' + ext) }
  }
  globalThis.DeckOffice = Object.freeze({ read })
})()
