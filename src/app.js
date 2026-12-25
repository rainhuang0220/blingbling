'use strict'
const $ = (id) => document.getElementById(id)
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const num = (n) => String(n).padStart(2, '0')
const ABC = 'ABCDEF'
const kinds = { all: '全部', mcq: '单选', tf: '判断', fill: '填空', match: '匹配' }
let byId = new Map(),
  bank = [],
  titles = [],
  deckId = '',
  deckTitle = '',
  storageKey = '',
  playing = false,
  activeRecord
function prepare(deck) {
  const labels = ['全部章节'],
    chapters = new Map()
  const items = deck.questions.map((x, i) => {
    const label = x.chapter || '综合练习'
    if (!chapters.has(label)) chapters.set(label, labels.push(label) - 1)
    return {
      id: 'q' + (i + 1),
      n: i + 1,
      kind: x.type,
      ch: chapters.get(label),
      q: x.question,
      zh: x.translation,
      why: x.explanation,
      opts: x.options,
      zopts: x.optionTranslations,
      left: x.left,
      zleft: x.leftTranslations,
      aliases: x.aliases,
      a:
        x.type === 'mcq'
          ? ABC.indexOf(x.answer)
          : x.type === 'match'
            ? x.answer.map((a) => ABC.indexOf(a))
            : x.answer,
      lab: '123456',
      right: ABC,
    }
  })
  return { items, labels, index: new Map(items.map((x) => [x.id, x])) }
}
const progressKey = (id) => 'blingbling.progress.' + id
function beginPractice(record) {
  activeRecord = record
  deckId = record.id
  deckTitle = record.deck.title
  storageKey = progressKey(deckId)
  ;({ items: bank, labels: titles, index: byId } = prepare(record.deck))
  load()
  playing = true
  keyboardMode = false
  $('library').hidden = true
  $('practice').hidden = false
  render(true)
  resumeReading()
  if (readOnly) showNotice('存档无法识别，原记录已保护。本次临时练习。')
}
function leavePractice() {
  cancelAdvance()
  if (current().learn) rememberReading()
  save()
  playing = false
  q = null
  undone = null
  $('notice').hidden = true
  $('practice').hidden = true
  $('sheet').replaceChildren()
  $('library').hidden = false
  document.title = 'blingbling'
  window.scrollTo(0, 0)
}

const icons = {
  book: 'M12 6c-3-2-7-2.5-10-1.5V19c3-1 7-.5 10 1.5 3-2 7-2.5 10-1.5V4.5C19 3.5 15 4 12 6Zm0 0v14.5',
  library: 'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z',
  errors: 'M5 3h14q1.5 0 1.5 1.5v15q0 1.5-1.5 1.5H5zM2.5 7h5m-5 5h5m-5 5h5m4-7 5 5m0-5-5 5',
  save: 'M9 18H6a4.5 4.5 0 0 1-.4-9A6.5 6.5 0 0 1 18 8a5 5 0 0 1 .8 10H16m-7-4 2.5 2.5L16 12',
  done: 'M20 12a8 8 0 1 1-8-8 8 8 0 0 1 8 8ZM8.5 12l2.4 2.5L16 9.5',
  settings: 'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h4m4 0h10M7 4h4v4H7zM14 10h4v4h-4zM7 16h4v4H7z',
  stacked: 'M2 7l10-5 10 5-10 5L2 7zm0 5 10 5 10-5M2 17l10 5 10-5',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  down: 'm6 9 6 6 6-6',
  mark: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z',
  translate: 'M2 5h12M8 2v3M5 8c1 3 4 6 8 8M12 5c-1 6-5 10-10 12m10 4 5-12 5 12m-8-4h6',
  grid: 'M4 4h3v3H4zM10.5 4h3v3h-3zM17 4h3v3h-3zM4 10.5h3v3H4zM10.5 10.5h3v3h-3zM17 10.5h3v3h-3zM4 17h3v3H4zM10.5 17h3v3h-3zM17 17h3v3h-3z',
  refresh: 'M4 11a8 8 0 1 1 1 6M4 4v7h7',
  shuffle:
    'M3 6h2c8 0 6 12 14 12h2m-3-3 3 3-3 3M3 18h2c2.2 0 3.5-.9 5-3M14 9c1.4-2 2.5-3 5-3h2m-3-3 3 3-3 3',
  check: 'm4 12 5 5L20 6',
  cross: 'm6 6 12 12M6 18 18 6',
  close: 'm5 5 14 14m0-14L5 19',
  edit: 'M4 20l4-1 13-13-3-3L5 16l-1 4zm11-14 3 3M12 21h9',
  list: 'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  info: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0ZM12 11v5m0-9v.4',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  import: 'M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5',
}
const ic = (name, size = 17) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`
const btn = (act, label, cls = '', extra = '') =>
  `<button type="button" data-act="${act}" class="${cls}" ${extra}>${label}</button>`
const press = (flag) => `aria-pressed="${!!flag}"`
const data = (v) => `data-val="${esc(v)}"`
const makeSet = (ch) => ({
  ch,
  kind: 'all',
  learn: false,
  translate: false,
  choose: false,
  seed: 0,
  at: {},
  answers: {},
  draft: {},
})
const fresh = () => ({
  version: 2,
  course: deckId,
  autoNext: true,
  section: 'bank',
  bank: makeSet(0),
  review: makeSet(0),
  marks: {},
  pending: null,
})
let state = fresh(),
  persistent = true,
  timer,
  undone,
  latest = null,
  readOnly = false
function validValue(x, v) {
  if (v === null) return true
  if (x.kind === 'match')
    return (
      Array.isArray(v) &&
      v.length === x.a.length &&
      v.every((k) => Number.isInteger(k) && k >= -1 && k < x.a.length) &&
      new Set(v.filter((k) => k >= 0)).size === v.filter((k) => k >= 0).length
    )
  if (x.kind === 'tf') return typeof v === 'boolean'
  if (x.kind === 'mcq') return Number.isInteger(v) && v >= 0 && v < x.opts.length
  return typeof v === 'string' && v.length <= 4096
}
function normalize(s) {
  return s.trim().replace(/[Ａ-Ｚａ-ｚ０-９（）]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248))
}
function correct(x, v) {
  if (v === null) return false
  if (x.kind === 'fill') return [x.a, ...(x.aliases || [])].some((a) => normalize(a) === normalize(v))
  if (x.kind === 'match') return x.a.every((a, i) => a === v[i])
  return v === x.a
}
function restore(raw, subject = deckId, index = byId, labels = titles) {
  const obj = JSON.parse(raw)
  if (obj?.course !== subject || obj.version !== 2 || !['bank', 'review'].includes(obj.section))
    throw Error('题库不匹配')
  const out = fresh()
  out.course = subject
  out.section = obj.section
  out.autoNext = obj.autoNext !== false
  for (const [id, x] of Object.entries(obj.marks)) {
    if (!index.has(id) || !Number.isSafeInteger(x.errors) || x.errors < 0) throw Error('无效题号')
    out.marks[id] = { errors: x.errors }
  }
  if (index.has(obj.pending) && out.marks[obj.pending]) out.pending = obj.pending
  for (const key of ['bank', 'review']) {
    const d = obj[key],
      t = out[key]
    if (
      !Number.isInteger(d.ch) ||
      !labels[d.ch] ||
      typeof d.kind !== 'string' ||
      !Object.hasOwn(kinds, d.kind)
    )
      throw Error('无效分组')
    t.ch = d.ch
    t.kind = d.kind
    t.learn = !!d.learn
    t.translate = !!d.translate
    t.choose = !!d.choose
    t.seed = Number(d.seed) >>> 0
    for (const [k, v] of Object.entries(d.at)) {
      if (/^\d+-(all|fill|mcq|tf|match)$/.test(k) && index.has(v)) t.at[k] = v
    }
    for (const [id, x] of Object.entries(d.answers)) {
      const item = index.get(id)
      if (!item || !x || !validValue(item, x.v)) throw Error('无效答案')
      if (key === 'bank' || out.marks[id]) t.answers[id] = { v: x.v, ok: correct(item, x.v) }
    }
    for (const [id, v] of Object.entries(d.draft)) {
      const x = index.get(id)
      if (!x || v == null || (key === 'review' && !out.marks[id])) continue
      if (x.kind !== 'match' && validValue(x, v) && !t.answers[id]) t.draft[id] = v
      if (
        x.kind === 'match' &&
        v.p &&
        validValue(x, v.p) &&
        Number.isInteger(v.i) &&
        v.i >= -1 &&
        v.i < x.a.length
      )
        t.draft[id] = { p: v.p, i: v.i }
    }
  }
  return out
}
function load() {
  latest = null
  state = fresh()
  readOnly = false
  persistent = true
  undone = null
  try {
    latest = localStorage.getItem(storageKey)
  } catch {
    persistent = false
    return
  }
  if (latest)
    try {
      state = restore(latest)
    } catch {
      readOnly = true
    }
}
function save() {
  try {
    if (!readOnly && localStorage.getItem(storageKey) !== latest) {
      readOnly = true
      showNotice('其他页面已有新进度。为防覆盖，请导出本页或刷新。')
    }
    if (readOnly) throw Error()
    const raw = JSON.stringify(state)
    localStorage.setItem(storageKey, raw)
    latest = raw
    persistent = true
  } catch {
    persistent = false
  }
  $('saved').innerHTML = persistent ? ic('done', 16) + '已保存到本机' : ic('info') + '临时练习 · 请导出'
  $('saved').classList.toggle('warn', !persistent)
}

const review = () => state.section === 'review'
const current = () => state[state.section]
// Only restrict the active exercise list. Stored groups, drafts and grades keep their original IDs.
let eyeScope = false
const eyeEligible = (x) => x?.kind === 'mcq' || x?.kind === 'tf'
const activeKind = () => (eyeScope && !eyeEligible(current()) ? 'all' : current().kind)
const groupKey = () => current().ch + '-' + activeKind()
const base = () => {
  const list = review() ? bank.filter((q) => state.marks[q.id]) : bank
  return eyeScope ? list.filter(eyeEligible) : list
}
const filterCh = (arr, ch) => (ch ? arr.filter((q) => q.ch === ch) : arr)
const filterKind = (arr, k) => (k === 'all' ? arr : arr.filter((q) => q.kind === k))
function order(arr, seed) {
  if (!seed) return arr
  arr = arr.slice()
  for (let i = arr.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const j = Math.floor((seed / 4294967296) * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}
let pool, chapter, group, pos, q
function calculate() {
  const s = current()
  pool = base()
  chapter = filterCh(pool, s.ch)
  group = order(filterKind(chapter, activeKind()), s.seed)
  pos = group.findIndex((x) => x.id === s.at[groupKey()])
  if (pos < 0)
    pos = Math.max(
      0,
      group.findIndex((x) => !s.answers[x.id]),
    )
  q = group[pos]
  if (q) s.at[groupKey()] = q.id
}
function stats(arr) {
  let right = 0,
    answered = 0
  for (const x of arr) {
    const r = current().answers[x.id]
    if (r) {
      answered++
      if (r.ok) right++
    }
  }
  return { right, answered, total: arr.length, wrong: answered - right }
}
function showNotice(msg, undo = false) {
  clearTimeout(timer)
  $('notice').innerHTML = esc(msg) + (undo ? btn('undo', '撤销') : '')
  $('notice').hidden = false
  timer = setTimeout(
    () => {
      $('notice').hidden = true
    },
    undo ? 5200 : 2500,
  )
}
function sidebar() {
  const s = current(),
    r = review(),
    tot = stats(pool)
  const counts = titles.map(() => ({ answered: 0, total: 0 }))
  counts[0] = tot
  for (const item of pool) {
    counts[item.ch].total++
    if (s.answers[item.id]) counts[item.ch].answered++
  }
  let content =
    '<div class="sideTitle">' +
    (r ? '错题章节' : '章节目录') +
    '<span>' +
    (r ? '收录数' : '进度') +
    '</span></div>'
  for (let i = 0; i < titles.length; i++) {
    const c = counts[i],
      per = (c.answered / Math.max(1, c.total)) * 100
    const count =
      r || !i
        ? `<span class="count">${c.total}</span>`
        : per === 100
          ? ic('done', 17)
          : `<span class="pie" style="--pct:${per}%"></span>`
    const icon = i ? num(i) : ic('stacked', 18)
    content += btn(
      'ch',
      `<span class="index">${icon}</span><span class="chname">${esc(titles[i])}</span>${count}`,
      'chapter' + (i === s.ch ? ' sel' : '') + (r && !c.total ? ' none' : ''),
      data(i) + ' ' + press(i === s.ch) + ` title="${esc(titles[i])} · 已答 ${c.answered} / ${c.total}"`,
    )
  }
  content += `<div class="overview"><div>${r ? '错题重练' : '总练习进度'}<b>${+((tot.answered / Math.max(tot.total, 1)) * 100).toFixed(1)}%</b></div><div class="meter"><div style="width:${(tot.answered / Math.max(tot.total, 1)) * 100}%"></div></div><span>已答 ${tot.answered} / ${tot.total} 题</span>${btn('settings', '管理')}</div>`
  return content
}
function renderNav() {
  const s = current(),
    r = review(),
    cnt = Object.keys(state.marks).length
  $('modes').innerHTML =
    btn('bank', ic('library', 18) + '练习区', r ? '' : 'sel', press(!r)) +
    btn(
      'review',
      ic('errors', 19) + '错题本 <span class="badge">' + cnt + '</span>',
      r ? 'sel' : '',
      press(r),
    )
  $('side').innerHTML = sidebar()
  const sub = s.ch
    ? deckTitle
    : r
      ? '作答独立保存，掌握后可手动移出。'
      : titles.length - 1 + ' 个章节 · ' + bank.length + ' 道题'
  const top = s.ch ? 'CHAPTER ' + num(s.ch) : r ? 'REVIEW' : 'ALL CHAPTERS'
  $('heroText').innerHTML =
    `<div class="eyebrow">${r ? '错题本　/　' : ''}${top}</div><h1>${s.ch ? esc(titles[s.ch]) : r ? '全部错题' : esc(deckTitle)}${btn('chapters', ic('down', 20), 'mobileCh', 'aria-label="选择章节"')}</h1><p>${esc(sub)}</p>`
  $('controls').innerHTML = `<div class="types" role="group" aria-label="选择题型">${Object.entries(kinds)
    .filter(([k]) => k === 'all' || bank.some((x) => x.kind === k))
    .map(([k, t]) =>
      btn(
        'kind',
        t + '<span>' + filterKind(chapter, k).length + '</span>',
        k === s.kind ? 'sel' : '',
        data(k) +
          ' ' +
          press(k === s.kind) +
          (k !== 'all' && !chapter.some((x) => x.kind === k) ? ' disabled' : ''),
      ),
    )
    .join(
      '',
    )}</div><div class="switch">${btn('quiz', ic('edit', 15) + '自测', s.learn ? '' : 'sel', press(!s.learn))}${btn('learn', ic('book', 16) + '背诵', s.learn ? 'sel' : '', press(s.learn))}</div>`
}
function render(reset = false) {
  cancelAdvance()
  calculate()
  renderNav()
  $('eyeStart').hidden = !eyeEligible(q)
  document.title = (review() ? '错题本 · ' : '') + deckTitle + ' · blingbling'
  const s = current(),
    st = stats(group)
  $('sheet').innerHTML = !q ? empty() : s.learn ? study() : card(q)
  $('under').innerHTML = !q
    ? ''
    : `<span class="summary">已答 <b>${st.answered} / ${st.total}</b><i></i>正确 <b class="green">${st.right}</b><i></i>答错 <b class="red">${st.wrong}</b></span><span class="more">${s.learn ? '' : autoControl()}${btn('shuffle', ic('shuffle', 16) + (s.seed ? '恢复顺序' : '随机练习'), s.seed ? 'on' : '', press(s.seed))}${btn('reset', ic('refresh', 16) + '本组重练', '', 'title="重新练习当前分组"')}</span>`
  $('keys').hidden = !!s.learn || !q
  connect()
  save()
  if (reset) window.scrollTo(0, 0)
  if (keyboardMode && reset && q && !s.learn && !s.answers[q.id]) focusOption()
}
function empty() {
  const any = pool.length > 0,
    action = any ? btn('allErrors', '查看全部错题', 'primary') : btn('bank', '返回练习', 'primary')
  return `<section class="card empty">${ic(any ? 'errors' : 'done', 43)}<h2>${any ? '当前筛选下没有错题' : '错题本是空的'}</h2><p>${any ? '切换章节或题型，查看其他错题。' : '答错的题会自动收录，也可以点书签手动加入。'}</p>${action}</section>`
}
function markButton(x) {
  const inBook = !!state.marks[x.id]
  const text = inBook ? (review() ? '移出错题' : '已加入错题') : '加入错题'
  return btn(
    'mark',
    ic('mark', 17) + text,
    'mark' + (inBook ? ' flagged' : ''),
    data(x.id) + ' ' + press(inBook),
  )
}
function meta(x, i) {
  return `<div class="meta"><span class="tag">${kinds[x.kind]}题</span><b>${num(i + 1)} <span>/ ${num(group.length)}</span></b><small>CH ${num(x.ch)} · 原题 ${x.n}</small></div>`
}
function questionPrompt(x, zh) {
  const decorate = (s) => esc(s).replace(/_{3,}/g, '<span class="blank">________</span>')
  return `<h2 class="prompt" dir="auto">${decorate(x.q)}</h2>${zh && x.zh ? '<p class="translation">' + decorate(x.zh) + '</p>' : ''}`
}
function choices(x, zh, ans, learn = false) {
  const tf = x.kind === 'tf'
  const options = tf ? ['True', 'False'] : x.opts,
    chs = tf ? ['正确', '错误'] : x.zopts
  return `<div class="choices${tf ? ' tf' : ''}">${options
    .map((opt, i) => {
      const value = tf ? i === 0 : i,
        yes = (ans || learn) && x.a === value,
        no = !learn && ans && !yes && ans.v === value
      const picked = !learn && !ans && current().draft[x.id] === value
      const cls = 'option' + (yes ? ' right' : no ? ' wrong' : picked ? ' chosen' : '')
      const label = `<span class="key">${tf ? opt[0] : ABC[i]}</span><span class="optText" lang="en">${esc(opt)}${zh && chs[i] ? `<span lang="zh-CN">${esc(chs[i])}</span>` : ''}</span>${yes || no ? ic(yes ? 'check' : 'cross', 20) : picked ? '<span class="pickedDot" aria-hidden="true"></span>' : ''}`
      return learn
        ? `<div class="${cls}">${label}</div>`
        : btn('opt', label, cls, data(i) + ' ' + press(picked) + (ans ? ' disabled' : ''))
    })
    .join('')}</div>`
}
function wordChoices(x) {
  const seed = x.n * 43 + x.ch * 17
  let words = [...new Set(bank.filter((y) => y.kind === 'fill' && !correct(x, y.a)).map((y) => y.a))]
  return order([...order(words, seed).slice(0, 3), x.a], seed + 34)
}
function fillBox(x, ans) {
  const s = current(),
    draft = s.draft[x.id] || ''
  if (ans) return `<div class="yourFill">你的答案　<b>${esc(ans.v || '未作答')}</b></div>`
  const canChoose = wordChoices(x).length > 1,
    choose = s.choose && canChoose
  const box = choose
    ? `<div class="words">${wordChoices(x)
        .map((word) =>
          btn('word', esc(word), draft === word ? 'sel' : '', data(word) + ' ' + press(draft === word)),
        )
        .join('')}</div>`
    : `<input id="word" aria-label="填空答案" placeholder="输入答案" value="${esc(draft)}" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="2000">`
  return `<div class="fillbox"><div class="row"><span>${choose ? '选词练习' : '输入答案'}</span>${canChoose ? btn('inputMode', choose ? '切换键盘输入' : '切换点选填空', 'link') : ''}</div>${box}<div class="row"><small>${choose ? '选项由本套题答案组成' : '注意大小写、括号和下划线'}</small>${btn('check', '核对答案', 'primary', draft.trim() && (!choose || wordChoices(x).includes(draft)) ? '' : 'disabled')}</div></div>`
}
const newPair = (item) => ({ i: 0, p: item.a.map(() => -1) })
function pairs(x, zh) {
  const d = current().draft[x.id] || newPair(x),
    n = d.p.filter((k) => k >= 0).length,
    size = x.a.length
  const cells = (items, left) =>
    items
      .map((val, j) => {
        const partner = left ? d.p[j] : d.p.indexOf(j),
          active = left && j === d.i
        const selected = partner >= 0,
          clr = left ? j : partner
        const z = (left ? x.zleft : x.zopts)[j]
        const content = `<span class="id">${left ? x.lab[j] : x.right[j]}</span><span>${esc(val)}${zh && z ? `<span class="pairzh">${esc(z)}</span>` : ''}</span>`
        const classes = 'pair ' + (selected ? 'linked c' + clr : '') + (active ? ' focus' : '')
        return `<div class="${classes}">${btn(left ? 'term' : 'def', content, 'pairmain', data(j) + ' ' + press(left ? active : selected))}${selected ? btn('unlink', left ? x.right[partner] : x.lab[partner], 'pin', data(clr) + ` title="取消第 ${clr + 1} 项配对" aria-label="取消第 ${clr + 1} 项配对"`) : ''}</div>`
      })
      .join('')
  return `<div class="matchtop"><b><span lang="en">${esc(x.q)}</span></b><span>${n} / ${size} 已配对</span></div><p class="how">${zh ? esc(x.zh) + ' ' : ''}已选中左栏时，直接点右栏配对。点彩色编号可撤销。</p>
 <div class="pairs" style="--items:${size}"><div>${cells(x.left, true)}</div><div>${cells(x.opts, false)}</div><svg id="wires" aria-hidden="true"></svg></div>
 <div class="row confirmPair">${btn('clearPairs', ic('refresh', 15) + '清空配对', '', n ? '' : 'disabled')}${btn('check', '核对配对', 'primary', n === size ? '' : 'disabled')}</div>`
}
function connect() {
  const wire = $('wires')
  if (!wire || !q || q.kind !== 'match') return
  const rec = wire.getBoundingClientRect(),
    w = rec.width
  if (!w) return
  const ends = [...document.querySelectorAll('.pairs>div')]
  const path = (current().draft[q.id] || newPair(q)).p
    .map((j, i) => {
      if (j < 0) return ''
      const point = (el) => {
        const r = el.getBoundingClientRect()
        return (r.top + r.bottom) / 2 - rec.top
      }
      const a = point(ends[0].children[i]),
        b = point(ends[1].children[j])
      return `<path class="c${i}" d="M0 ${a} C${w * 0.45} ${a} ${w * 0.55} ${b} ${w} ${b}"/>`
    })
    .join('')
  if (wire.innerHTML !== path) wire.innerHTML = path
}
const lineObserver = new ResizeObserver(connect)
lineObserver.observe($('sheet'))
function pairAnswers(x, ans) {
  const score = x.a.filter((k, i) => ans?.v?.[i] === k).length
  return `<div class="pairResult"><div class="row"><b>${esc(x.zh)}</b><strong>${ans ? '配对正确 ' + score + ' / ' + x.a.length : '逐项对照'}</strong></div><p class="matchintro" lang="en">${esc(x.q)}</p>${x.a
    .map((a, i) => {
      const chosen = ans?.v?.[i],
        error = ans && chosen !== a
      return `<div class="matched${error ? ' miss' : ''}"><span class="linkcode">${x.lab[i]} → ${x.right[a]}${error ? '<small>' + (chosen >= 0 ? '你选了 ' + x.right[chosen] : '未配对') + '</small>' : ''}</span><div><b>${esc(x.left[i])}</b><span>${esc(x.zleft[i])}</span></div><div>${esc(x.opts[a])}<span>${esc(x.zopts[a])}</span></div></div>`
    })
    .join('')}</div>`
}
function explanation(x, ans) {
  const simple =
    x.kind === 'mcq'
      ? ABC[x.a]
      : x.kind === 'tf'
        ? x.a
          ? 'True · 正确'
          : 'False · 错误'
        : x.kind === 'fill'
          ? x.a
          : x.a.map((k) => x.right[k]).join('')
  const alias = x.kind === 'fill' && ans?.ok && normalize(ans.v) !== normalize(x.a)
  const caseOnly =
    x.kind === 'fill' && ans && !ans.ok && ans.v && normalize(ans.v).toLowerCase() === x.a.toLowerCase()
  const result = ans
    ? `<strong class="${ans.ok ? 'green' : 'red'}">${ic(ans.ok ? 'check' : 'cross', 18)}${ans.ok ? (alias ? '近义写法' : '回答正确') : ans.v === null ? '未作答' : caseOnly ? '检查大小写' : '回答错误'}</strong>`
    : ''
  const comment = ans && !ans.ok && state.marks[x.id] ? (review() ? '保留在错题本' : '已加入错题本') : ''
  return `<div class="explanation" role="status"><div>${result}<b>题库答案　${esc(simple)}</b><small>${comment}</small></div>${alias ? '<p>此写法也在可接受答案中。</p>' : ''}<p>${esc(x.why)}</p></div>`
}
function adjacent(delta) {
  const s = current()
  if (!s.ch) return 0
  const allowed = new Set(filterKind(base(), activeKind()).map((x) => x.ch))
  for (let i = s.ch + delta; i > 0 && i < titles.length; i += delta) if (allowed.has(i)) return i
  return 0
}
function controlBar(ans) {
  const last = pos === group.length - 1
  const remaining = group.find((x) => x !== q && !current().answers[x.id])
  let go = btn('next', '下一题' + ic('right'), 'primary')
  if (last) {
    if (remaining) go = btn('jump', '去未答题' + ic('right'), 'primary', data(remaining.id))
    else if (ans && adjacent(1)) go = btn('nextCh', '下一章' + ic('right'), 'primary')
    else go = btn('map', '本组概览' + ic('right'), 'primary')
  }
  if (!ans && (q.kind === 'mcq' || q.kind === 'tf') && q.id in current().draft)
    go = btn('check', '核对答案', 'primary')
  const redo = ans
    ? btn('retry', ic('refresh', 16) + '重做本题', 'replay')
    : btn('skip', '不会，查看答案', 'skip')
  return `<div class="actions">${btn('prev', ic('left') + '上一题', 'border', pos || adjacent(-1) ? '' : 'disabled')}${btn('map', ic('grid', 17) + '答题卡', 'map')}<span class="spacer"></span>${redo}${go}</div>`
}
function card(x) {
  const s = current(),
    ans = s.answers[x.id],
    zh = !!ans || s.translate
  let content =
    x.kind === 'match'
      ? ans
        ? pairAnswers(x, ans)
        : pairs(x, zh)
      : questionPrompt(x, zh) + (x.kind === 'fill' ? fillBox(x, ans) : choices(x, zh, ans))
  return `<section class="card${x.kind === 'match' ? ' matching' : ''}"><div class="cardTop">${meta(x, pos)}<div class="topright">${!ans && (x.zh || x.zopts.length || x.zleft.length || x.kind === 'tf') ? btn('translate', ic('translate', 17) + (s.translate ? '隐藏翻译' : '显示翻译'), s.translate ? 'on' : '', press(s.translate)) : ''}${markButton(x)}</div></div>${content}${ans ? explanation(x, ans) : ''}${controlBar(ans)}</section>`
}
function study() {
  return (
    `<div class="studyTop">${btn('map', ic('grid') + '跳转题号', 'link')}${btn('top', ic('list') + '回到顶部', '')}</div>` +
    group
      .map(
        (x, i) =>
          `<article id="item-${x.id}" class="card studyCard"><div class="cardTop">${meta(x, i)}<div class="topright">${btn('try', current().answers[x.id] ? '查看作答' : '练这题', 'link', data(x.id))}${markButton(x)}</div></div>${x.kind === 'match' ? pairAnswers(x) : questionPrompt(x, true, true) + (x.kind === 'fill' ? '' : choices(x, true, null, true))}${explanation(x)}</article>`,
      )
      .join('')
  )
}
let nextTimer = null,
  keyboardMode = false
function autoControl() {
  return btn(
    'auto',
    '<span class="autoSwitch" aria-hidden="true"></span>答对自动下一题',
    'autoToggle',
    press(state.autoNext),
  )
}
function cancelAdvance() {
  if (nextTimer !== null) {
    clearTimeout(nextTimer)
    nextTimer = null
    document.querySelector('.card.advancing')?.classList.remove('advancing')
  }
}
function advanceAfterAnswer() {
  const s = current(),
    id = q.id
  const next = document.querySelector('.actions .primary')
  if (!state.autoNext || !next || next.dataset.act === 'map' || document.hidden) return false
  document.querySelector('.card').classList.add('advancing')
  nextTimer = setTimeout(() => {
    cancelAdvance()
    if (
      !document.hidden &&
      !dlg.open &&
      current() === s &&
      q?.id === id &&
      state.autoNext &&
      s.answers[id]?.ok &&
      next.isConnected
    )
      next.click()
  }, 540)
  return true
}
function answer(v, viaEye = false) {
  const s = current()
  if (!q || s.learn || s.answers[q.id] || !validValue(q, v)) return
  const ok = correct(q, v)
  s.answers[q.id] = { v, ok }
  delete s.draft[q.id]
  if (!ok) {
    const entry = (state.marks[q.id] ??= { errors: 0 })
    entry.errors++
    if (!review()) state.pending = q.id
  }
  render()
  if (viaEye) return
  if (ok && advanceAfterAnswer()) return
  const actions = document.querySelector('.actions')
  if (actions && actions.getBoundingClientRect().bottom > innerHeight - 12)
    actions.scrollIntoView({ block: 'nearest' })
}
function pairAction(act, j) {
  const s = current(),
    d = (s.draft[q.id] ??= newPair(q))
  if (act === 'clearPairs') s.draft[q.id] = newPair(q)
  else if (act === 'term') d.i = j
  else if (act === 'unlink') {
    d.p[j] = -1
    d.i = j
  } else {
    let i = d.i,
      previous = d.p.indexOf(j)
    if (i < 0) {
      if (previous >= 0) {
        d.p[previous] = -1
        d.i = previous
      }
    } else if (previous === i) {
      d.p[i] = -1
    } else {
      if (previous >= 0) d.p[previous] = d.p[i]
      d.p[i] = j
      d.i = -1
      for (let k = 1; k <= q.a.length; k++) {
        const next = (i + k) % q.a.length
        if (d.p[next] < 0) {
          d.i = next
          break
        }
      }
    }
  }
  $('sheet').innerHTML = card(q)
  connect()
  save()
}
function setMark(id) {
  const r = state.review,
    idx = group.findIndex((x) => x.id === id)
  if (state.marks[id]) {
    undone = {
      id,
      entry: state.marks[id],
      answer: r.answers[id],
      draft: r.draft[id],
      pending: state.pending,
    }
    delete state.marks[id]
    delete r.answers[id]
    delete r.draft[id]
    if (state.pending === id) state.pending = null
    if (review() && q?.id === id) r.at[groupKey()] = (group[idx + 1] || group[idx - 1])?.id
    showNotice('已移出错题本', true)
  } else {
    state.marks[id] = { errors: 0 }
    state.pending = id
    showNotice('已加入错题本')
  }
  render()
}
function rememberReading() {
  if (!current().learn || !group.length || dlg.open) return
  const y = Math.min(innerHeight / 2, $('modes').getBoundingClientRect().bottom + 118)
  const rect = $('sheet').getBoundingClientRect()
  const card = document.elementFromPoint(rect.left + rect.width * 0.5, y)?.closest('.studyCard')
  const id = card?.id.slice(5)
  if (id && byId.has(id)) current().at[groupKey()] = id
}
function resumeReading() {
  if (current().learn && q && pos > 0) $('item-' + q.id)?.scrollIntoView({ block: 'start' })
}
window.addEventListener('pagehide', () => {
  if (playing && current().learn) {
    rememberReading()
    save()
  }
})
function switchTo(section) {
  if (state.section === section) return
  rememberReading()
  state.section = section
  if (review() && state.pending && (!eyeScope || eyeEligible(byId.get(state.pending)))) {
    const v = state.review,
      x = byId.get(state.pending)
    if (v.ch !== x.ch && v.ch) v.ch = 0
    if (v.kind !== 'all' && v.kind !== x.kind) v.kind = 'all'
    v.at[groupKey()] = x.id
    v.learn = false
    state.pending = null
  }
  render(true)
  resumeReading()
}
function pick(id) {
  if (!id || !byId.has(id)) return
  current().at[groupKey()] = id
  if (current().learn) {
    pos = group.findIndex((x) => x.id === id)
    q = byId.get(id)
    save()
    $('item-' + id)?.scrollIntoView({ block: 'start' })
  } else render(true)
}
function selectCategory(ch, kind) {
  const s = current()
  s.ch = ch
  s.kind = kind
  if (filterCh(pool, ch).length && !filterKind(filterCh(pool, ch), kind).length) s.kind = 'all'
  render(true)
}
function retry(id) {
  const s = current()
  delete s.answers[id]
  delete s.draft[id]
  s.learn = false
  pick(id)
}

const dlg = $('dialog')
function modal(title, body, cls = '') {
  cancelAdvance()
  dlg.className = cls
  dlg.innerHTML = `<div class="modalHead"><h2 id="dTitle">${esc(title)}</h2>${btn('close', ic('close', 21), 'icon', 'aria-label="关闭" autofocus')}</div><div class="modalBody">${body}</div>`
  if (!dlg.open) dlg.showModal()
  dlg.querySelector('.modalBody').scrollTop = 0
}
function answerMap() {
  const s = current(),
    st = stats(group),
    first = group.find((x) => !s.answers[x.id])
  let head = '',
    grid = ''
  for (const [i, x] of group.entries()) {
    const label = (!s.ch ? '第 ' + x.ch + ' 章 · ' : '') + kinds[x.kind] + '题'
    if (label !== head && !s.seed) {
      head = label
      grid += `<h4>${head}</h4>`
    }
    const flag = !s.answers[x.id] ? '' : s.answers[x.id].ok ? 'right' : 'wrong'
    grid += btn(
      'jump',
      i + 1,
      flag + (i === pos ? ' here' : ''),
      data(x.id) + ` title="CH ${num(x.ch)} · 原题 ${x.n}"`,
    )
  }
  modal(
    (review() ? '错题本' : '练习区') + ' · 答题卡',
    `<div class="mapIntro"><b>${esc(titles[s.ch])} · ${kinds[s.kind]}</b><p>已答 ${st.answered} / ${st.total}　<span class="green">正确 ${st.right}</span>　<span class="red">答错 ${st.wrong}</span>　未答 ${st.total - st.answered}</p></div><div class="numbers">${grid}</div><div class="dialogFooter">${review() && st.right ? btn('clearMastered', '移出已掌握', 'link') : ''}${btn('reset', '本组重练', 'border')}${first ? btn('jump', '去未答题' + ic('right'), 'primary', data(first.id)) : st.wrong ? btn('wrongOnly', '重置答错的题', 'primary') : adjacent(1) ? btn('nextCh', '下一章' + ic('right'), 'primary') : btn('close', '完成', 'primary')}</div>`,
  )
}
function manage() {
  modal(
    '设置与备份',
    `<div class="manager"><h3>练习设置</h3><div class="row">${autoControl()}</div>
 <h3>本机进度</h3><p>${persistent ? '当前浏览器保存本页的作答、草稿、错题与位置。更换浏览器或移动文件前，请先导出。' : '当前记录不会自动保存，请先导出进度。'}</p>
 <div class="row">${btn('export', ic('export') + '导出题目与进度', 'primary')}</div><p>在首页导入备份即可恢复为独立副本。</p>
 <h3>快捷键与触摸板</h3><p>← → 切题，↑ ↓ 移动，空格选中，Enter 核对。单选和判断也可直接点击选项判题。答对默认自动前进，Esc 可暂停本次跳转。</p>
 <p>匹配题预选左栏第一项，顺次点右栏即可。点左栏换题，点连线端的彩色编号取消。用键盘时，↑ ↓ 在右栏移动，空格配对，最后按 Enter。</p>
 <p>填空按原题大小写、符号核对。框内可输入空格、移动光标，按 Esc 后用左右键切题。也可改用点选填空。</p>
 <h3>独立错题本</h3><p>答错或点「不会」自动收录。两个区域分别保存作答、筛选和进度。答对后题目仍保留，可单独移出，或在错题答题卡里移出本组已答对的题。重练本组只重置当前区域、章节和题型下的作答及草稿。</p>
 </div>`,
  )
}
function clearMastered() {
  const ids = group.filter((x) => state.review.answers[x.id]?.ok).map((x) => x.id)
  if (!review() || !ids.length) return
  modal(
    '移出已掌握的题',
    `<div class="manager"><p>仅从错题本移出「${esc(titles[current().ch])} · ${kinds[current().kind]}」中重练答对的 ${ids.length} 题。练习区作答不变。</p><div class="dialogFooter">${btn('close', '取消', 'border')}${btn('removeSolved', '确认移出', 'primary')}</div></div>`,
  )
  dlg.querySelector('[data-act="removeSolved"]').onclick = () => {
    for (const id of ids) {
      delete state.marks[id]
      delete state.review.answers[id]
      delete state.review.draft[id]
      if (state.pending === id) state.pending = null
    }
    dlg.close()
    render(true)
    showNotice('已移出 ' + ids.length + ' 道题')
  }
}

function confirmReset(wrongOnly) {
  const s = current(),
    ids = group.filter((x) => !wrongOnly || (s.answers[x.id] && !s.answers[x.id].ok)).map((x) => x.id)
  if (!ids.length) return
  modal(
    wrongOnly ? '重置答错的题' : '重新练习本组',
    `<div class="manager"><p>将清除「${review() ? '错题本' : '练习区'} · ${esc(titles[s.ch])} · ${kinds[s.kind]}」中${wrongOnly ? '本轮答错的 ' : ''}${ids.length} 道题的作答和草稿。错题本收录名单和${review() ? '练习区' : '错题本'}的作答会保留。</p><div class="dialogFooter">${btn('close', '取消', 'border')}${btn('clear', '确认重练', 'primary')}</div></div>`,
  )
  dlg.querySelector('[data-act="clear"]').onclick = () => {
    for (const id of ids) {
      delete s.answers[id]
      delete s.draft[id]
    }
    s.learn = false
    dlg.close()
    pick(ids[0])
  }
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'word') {
    current().draft[q.id] = e.target.value
    document.querySelector('[data-act="check"]').disabled = !e.target.value.trim()
    save()
  }
})
function availableOptions() {
  return [
    ...$('sheet').querySelectorAll(
      'button:is([data-act="opt"],[data-act="word"],[data-act="def"]):not(:disabled)',
    ),
  ]
}
function optionIndex(options) {
  const index = options.indexOf(document.activeElement)
  if (index >= 0) return index
  if (q.kind === 'match') return 0
  return Math.max(
    0,
    options.findIndex((el) => el.getAttribute('aria-pressed') === 'true'),
  )
}
function focusOption(index) {
  const options = availableOptions()
  const el = options[index ?? optionIndex(options)] || $('word')
  if (!el) return
  el.focus({ preventScroll: true })
  const r = el.getBoundingClientRect()
  if (r.top < document.querySelector('.top').offsetHeight + 8 || r.bottom > innerHeight - 12)
    el.scrollIntoView({ block: 'nearest' })
}
function chooseByKey() {
  const options = availableOptions(),
    index = optionIndex(options)
  const el = options[index]
  if (!el) {
    $('word')?.focus()
    return
  }
  const v = el.dataset.val
  if (q.kind === 'match') {
    pairAction('def', Number(v))
    focusOption(0)
    return
  }
  current().draft[q.id] = q.kind === 'tf' ? v === '0' : q.kind === 'mcq' ? Number(v) : v
  $('sheet').innerHTML = card(q)
  save()
  focusOption(index)
}
function switchQuestion(delta) {
  cancelAdvance()
  const s = current()
  const target = group[pos + delta]
  if (target) {
    pick(target.id)
    return
  }
  const next = adjacent(delta)
  if (next) {
    s.ch = next
    const chapterGroup = order(filterKind(filterCh(base(), s.ch), activeKind()), s.seed)
    s.at[groupKey()] = (delta < 0 ? chapterGroup.at(-1) : chapterGroup[0]).id
    render(true)
    resumeReading()
    return
  }
  if (delta > 0 && !s.learn) {
    const other = group.find((x) => !s.answers[x.id] && x !== q)
    if (other) pick(other.id)
  }
}
document.addEventListener('pointerdown', () => {
  keyboardMode = false
  cancelAdvance()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelAdvance()
})
document.addEventListener('keydown', (e) => {
  if (
    dlg.open ||
    e.defaultPrevented ||
    e.isComposing ||
    e.keyCode === 229 ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.shiftKey ||
    !q
  )
    return
  const key = e.key,
    editing = e.target.id === 'word',
    horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
  if (key === 'Escape') {
    if (editing) {
      e.target.blur()
      e.preventDefault()
    }
    if (nextTimer !== null) {
      cancelAdvance()
      e.preventDefault()
    }
    return
  }
  if (editing) {
    if (key === 'Enter') {
      e.preventDefault()
      keyboardMode = true
      if (!e.repeat) $('sheet').querySelector('[data-act="check"]')?.click()
      return
    }
    if (!horizontal || e.target.value) return
  } else if (e.target.matches('input,textarea,select,[contenteditable="true"]')) return
  if (horizontal) {
    e.preventDefault()
    if (!e.repeat) {
      keyboardMode = true
      if (current().learn) {
        rememberReading()
        calculate()
      }
      switchQuestion(key === 'ArrowLeft' ? -1 : 1)
    }
    return
  }
  if (current().learn || current().answers[q.id]) return
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const options = availableOptions()
    if (!options.length) return
    e.preventDefault()
    keyboardMode = true
    const i = optionIndex(options)
    focusOption((i + (key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
    return
  }
  if (key !== ' ' && key !== 'Enter') return
  if (e.target.closest('button') && !['opt', 'word', 'def'].includes(e.target.dataset.act)) return
  e.preventDefault()
  if (e.repeat) return
  keyboardMode = true
  if (key === ' ') {
    chooseByKey()
    return
  }
  const check = $('sheet').querySelector('[data-act="check"]')
  if (check && !check.disabled) {
    check.click()
    return
  }
  focusOption()
  if (!$('word'))
    showNotice(q.kind === 'match' ? '请完成全部 ' + q.a.length + ' 项配对' : '请先按空格选中答案')
})

dlg.addEventListener('click', (e) => {
  const r = dlg.getBoundingClientRect()
  if (
    e.target === dlg &&
    (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
  )
    dlg.close()
})
document.addEventListener('click', (e) => {
  if (
    e.target.closest('#heroText') &&
    !e.target.closest('button') &&
    matchMedia('(max-width:900px)').matches
  ) {
    $('heroText').querySelector('button').click()
    return
  }
  const el = e.target.closest('button[data-act]')
  if (!el || el.disabled) return
  const act = el.dataset.act,
    v = el.dataset.val,
    s = current()
  switch (act) {
    case 'close':
      dlg.close()
      break
    case 'bank':
    case 'review':
      switchTo(act)
      break
    case 'allErrors':
      selectCategory(0, 'all')
      break
    case 'chapters':
      modal(review() ? '错题章节' : '章节目录', sidebar(), 'chDlg')
      break
    case 'ch':
      dlg.close()
      rememberReading()
      selectCategory(+v, s.kind)
      resumeReading()
      break
    case 'kind':
      rememberReading()
      s.kind = v
      render(true)
      resumeReading()
      break
    case 'quiz':
    case 'learn':
      rememberReading()
      s.learn = act === 'learn'
      render(true)
      resumeReading()
      break
    case 'top':
      window.scrollTo(0, 0)
      break
    case 'translate':
      s.translate = !s.translate
      render()
      break
    case 'mark': {
      rememberReading()
      const focus = el.closest('article'),
        offset = focus?.getBoundingClientRect().top
      setMark(v)
      const replacement = $('item-' + v)
      if (focus && replacement) window.scrollBy(0, replacement.getBoundingClientRect().top - offset)
      break
    }
    case 'undo': {
      if (!undone) break
      const { id, entry, draft, answer: old, pending } = undone
      if (!state.marks[id]) {
        state.marks[id] = entry
        if (draft !== undefined) state.review.draft[id] = draft
        if (old) state.review.answers[id] = old
        if (!state.pending && state.marks[pending]) state.pending = pending
        if (review()) s.at[groupKey()] = id
      }
      $('notice').hidden = true
      undone = null
      render()
      break
    }
    case 'auto': {
      state.autoNext = !state.autoNext
      cancelAdvance()
      document
        .querySelectorAll('[data-act="auto"]')
        .forEach((b) => b.setAttribute('aria-pressed', String(state.autoNext)))
      el.blur()
      save()
      break
    }
    case 'opt':
      answer(q.kind === 'tf' ? v === '0' : +v)
      break
    case 'word':
      s.draft[q.id] = v
      render()
      break
    case 'inputMode':
      s.choose = !s.choose

      render()
      if (!s.choose) $('word')?.focus()
      break
    case 'check': {
      const draft = s.draft[q.id]
      if ((q.kind === 'tf' || q.kind === 'mcq') && draft !== undefined) answer(draft)
      if (q.kind === 'match' && draft?.p?.every((n) => n >= 0)) answer(draft.p)
      if (q.kind === 'fill' && draft?.trim()) answer(draft.trim())
      break
    }
    case 'term':
    case 'def':
    case 'unlink':
    case 'clearPairs':
      pairAction(act, +v)
      break
    case 'skip':
      answer(q.kind === 'match' && s.draft[q.id] ? s.draft[q.id].p : null)
      break
    case 'try':
      s.learn = false
      pick(v)
      break
    case 'retry':
      retry(q.id)
      break
    case 'prev':
    case 'next':
      switchQuestion(act === 'prev' ? -1 : 1)
      break
    case 'nextCh':
      dlg.close()
      switchQuestion(1)
      break
    case 'shuffle':
      s.seed = s.seed ? 0 : Math.floor(Math.random() * 4294967294) + 1
      delete s.at[groupKey()]
      render(true)
      showNotice(s.seed ? '已打乱题序，作答已保留' : '已恢复原题顺序')
      break
    case 'map':
      answerMap()
      break
    case 'jump':
      dlg.close()
      pick(v)
      break
    case 'reset':
    case 'wrongOnly':
      confirmReset(act === 'wrongOnly')
      break
    case 'settings':
      manage()
      break
    case 'export':
      Library.backup(activeRecord, state)
      break
    case 'clearMastered':
      clearMastered()
      break
  }
})
$('settings').innerHTML = ic('settings', 19)
