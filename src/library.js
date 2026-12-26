'use strict'

// Keep imported questions in IndexedDB. The synchronous progress snapshots
// are small, independently keyed and checked for concurrent writers in app.js.
const Library = (() => {
  const samples = window.sampleDecks.map((deck, i) => ({
    id: 'sample-' + i,
    sample: true,
    cover: i,
    deck: DeckIO.normalize(deck),
  }))
  const bundled = window.bundledDeck
  if (bundled)
    samples.unshift({ id: bundled.id, deck: DeckIO.normalize(bundled.deck), cover: 3, bundled: true })
  let db,
    records = [],
    incoming = null,
    session = 0,
    writing = false
  const profile = 'blingbling-backup-1'
  const uid = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
  Object.assign(icons, {
    plus: 'M12 4v16M4 12h16',
    lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2Zm1 0V7a5 5 0 0 1 10 0v3m-5 4v3',
    search: 'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Zm-2 6 5 5',
    help: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01',
    more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
    file: 'M14 3H6q-2 0-2 2v14q0 2 2 2h12q2 0 2-2V9Zm0 0v6h6m-12 4h8m-8 4h5',
    trash: 'M3 6h18m-13 0 1-3h6l1 3M5 6l1 15h12l1-15m-9-11v7m4-7v7',
  })
  document.querySelectorAll('[data-icon]').forEach((el) => (el.innerHTML = ic(el.dataset.icon, 18)))
  const ui = (act, text, cls = '', id = '') =>
    `<button type="button" class="${cls}" data-ui="${act}" data-id="${esc(id)}">${text}</button>`
  const errorBox = '<div id="problem" role="alert" hidden></div>'
  const error = (message) => {
    const el = $('problem')
    if (!el) return showNotice(message)
    el.textContent = message
    el.hidden = false
    el.scrollIntoView({ block: 'nearest' })
  }
  const covers = [
    '<path d="M8 12q0-4 4-4h24q4 0 4 4v17q0 4-4 4H22l-9 7v-7q-5 0-5-4Z" fill="#fffdf5"/><path d="m16 27 6-13h3l6 13m-12-5h9"/>',
    '<rect x="5" y="8" width="38" height="32" rx="6" fill="#fffdf5"/><path d="M5 17h38m-31-4.5h.1m5 0h.1M18 23l-5 5 5 5m12-10 5 5-5 5m-4-11-4 12"/>',
    '<circle cx="24" cy="25" r="14" fill="#fffdf5"/><path d="M10 24C-6 40 19 33 32 27S48 14 36 16M37 5v7m-3.5-3.5h7M9 8v4M7 10h4"/>',
    '<path fill="#fffdf5" d="M9 15 8 38q0 3 4 3h23q3 0 3-4l1-22Z"/><path fill="#fffdf5" d="M6 34V9q0-3 4-3h20l9 9v19q0 3-4 3H10q-4 0-4-3ZM30 6v9h9m-25 6h16m-16 7h9"/>',
  ]
  function openDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('blingbling', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('decks', { keyPath: 'id' })
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error('请关闭其他页面再重试。'))
      request.onsuccess = () => resolve(request.result)
    })
  }
  function transact(method, value) {
    return new Promise((resolve, reject) => {
      if (!db) return reject(new Error('浏览器未允许本地存储。请开启网站数据权限后重试。'))
      const tx = db.transaction('decks', method === 'getAll' ? 'readonly' : 'readwrite')
      const request = tx.objectStore('decks')[method](value)
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(new Error('无法写入浏览器存储。请检查可用空间。'))
    })
  }
  function progress(id) {
    try {
      return JSON.parse(localStorage.getItem(progressKey(id)))
    } catch {
      return null
    }
  }
  function shelf() {
    const term = $('find').value.trim().toLowerCase()
    const shown = records.filter(({ deck }) => deck.title.toLowerCase().includes(term))
    $('deckCount').textContent = shown.length
    $('decks').innerHTML =
      shown
        .map(({ id, deck, sample, cover }) => {
          const saved = progress(id),
            size = deck.questions.length
          const done = Object.keys(saved?.bank?.answers || {}).length
          const mistakes = Object.keys(saved?.marks || {}).length
          const chapters = new Set(deck.questions.map((x) => x.chapter || '综合练习')).size
          return `<article class="deck">
        <div class="row">
         <div class="tile t${cover}"><svg aria-hidden="true" viewBox="0 0 48 48" width="36" height="36" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none">${covers[cover]}</svg></div>
         ${sample ? '<span class="sample">示例</span>' : ''}
         <button class="icon menu" data-ui="manage" data-id="${id}" aria-label="管理 ${esc(deck.title)}">${ic('more', 22)}</button>
        </div>
        <h3><button title="${esc(deck.title)}" data-ui="open" data-id="${id}">${esc(deck.title)}</button></h3>
        <p>${size} 道题 <b>·</b> ${chapters} 个章节</p>
        <div class="track"><div style="width:${(100 * done) / size}%"></div></div>
        <div class="row deckFoot"><span>已答 ${done} / ${size}</span>
        ${mistakes ? ui('mistakes', ic('errors', 15) + '错题 ' + mistakes, 'mistakes', id) : ''}
        <span class="go">${done || saved?.section === 'review' ? '继续练习' : '开始练习'} ${ic('arrow', 16)}</span></div>
       </article>`
        })
        .join('') ||
      '<p class="noResults">未找到匹配的练习。' + ui('resetSearch', '清空搜索', 'link') + '</p>'
  }
  async function refresh() {
    try {
      if (!db) db = await openDB()
      const own = await transact('getAll')
      records = own
        .filter((x) => /^[a-f0-9]{32}$/.test(x.id))
        .sort((a, b) => b.created - a.created)
        .concat(samples)
    } catch {
      if (!records.length) records = samples
      $('localStatus').textContent = '无法读取本机题目'
    }
    shelf()
  }
  function link(name, body, type = 'application/json') {
    const a = document.createElement('a')
    a.download = name
    a.href = URL.createObjectURL(new Blob([body], { type }))
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  }
  function backup(record, work = progress(record.id)) {
    link(
      'blingbling-backup-' + new Date().toISOString().slice(0, 10) + '.json',
      JSON.stringify({ format: profile, deck: record.deck, progress: work }),
    )
  }
  const example = `Which word means “fast”?
A. Quick
B. Quiet
Answer: A
翻译：哪个词表示“快速的”？
解析：Quick 和 fast 都可以形容速度。

Type: tf
A week has eight days.
Answer: False`
  function templates() {
    modal(
      '导入模板',
      `<div class="manager"><p>下载一份示例，替换成自己的题目。题目和答案必须成对，翻译、章节和解析按需填写。</p>
      <div class="chips">${['docx', 'xlsx', 'txt', 'csv', 'json'].map((ext) => ui('template', ic('export', 16) + ext.toUpperCase(), 'border', ext)).join('')}</div>
      <h3>Word 与 Excel</h3><p>Word 每个选项单独一行，题与题之间留一行空白。Excel 每行填一道题，只读取第一张工作表，请将公式粘贴为值。</p>
      <h3>直接粘贴</h3><pre class="example">${esc(example)}</pre></div>
      <div class="dialogFooter">${ui('import', '导入文件', 'border')}${ui('example', '试用这段文本', 'primary')}</div>`,
    )
  }
  function importer(initial = '', paste = false) {
    incoming = null
    session++
    modal(
      '导入题目',
      `<div class="tabs">${ui('import', '选择文件', paste ? '' : 'active')}${ui('paste', '粘贴文本', paste ? 'active' : '')}</div>
      ${
        paste
          ? `<textarea id="pasted" rows="10" spellcheck="false" placeholder="${esc(example)}" aria-label="题目文本">${esc(initial)}</textarea>
      <p class="hint">每道题之间留一个空行，也可以直接粘贴 JSON 或 CSV。 ${ui('example', '填入示例', 'link')}</p>`
          : `<button class="drop" data-ui="select">${ic('import', 30)}<b>点击选择文件，或拖放到这里</b><span>JSON、CSV、TXT、Word (.docx)、Excel (.xlsx)</span></button>
      <input id="upload" type="file" accept=".json,.csv,.txt,.docx,.xlsx" hidden>
      <p class="hint">支持带答案的结构化题目和 blingbling 备份。Word 每行写一个选项，Excel 每行写一道题。</p>`
      }
      ${errorBox}
      <div class="dialogFooter">${ui('templates', ic('file') + '查看模板', 'link')}<span class="spacer"></span>${paste ? ui('parse', '预览题目', 'primary') : ic('lock', 15) + '仅在本机解析'}</div>`,
      'importer',
    )
    if (paste) {
      $('pasted').focus()
      return
    }
    $('upload').onchange = (e) => fileIn(e.target.files[0])
    const drop = dlg.querySelector('.drop')
    drop.ondragover = (e) => {
      e.preventDefault()
      drop.classList.add('hover')
    }
    drop.ondragleave = () => drop.classList.remove('hover')
    drop.ondrop = (e) => {
      e.preventDefault()
      drop.classList.remove('hover')
      fileIn(e.dataTransfer.files[0])
    }
  }
  async function fileIn(file) {
    if (!file) return
    const token = ++session
    const drop = dlg.querySelector('.drop')
    drop.disabled = true
    drop.querySelector('b').textContent = '正在读取文件…'
    try {
      if (!/\.(docx|xlsx|txt|csv|json)$/i.test(file.name)) throw Error('请选择支持的文件类型。')
      if (file.size > 16 * 1024 * 1024) throw Error('文件太大，请拆成几份后导入。')
      const data = /\.(docx|xlsx)$/i.test(file.name)
        ? await DeckOffice.read(file)
        : {
            text: new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()),
            filename: file.name,
          }
      if (token === session && dlg.open && drop.isConnected) parse(data.text, data.filename)
    } catch (e) {
      if (token === session && drop.isConnected)
        error(e instanceof TypeError ? '无法读取文本，请另存为 UTF-8 再试。' : e.message)
    } finally {
      if (drop.isConnected) {
        drop.disabled = false
        drop.querySelector('b').textContent = '点击选择文件，或拖放到这里'
        $('upload').value = ''
      }
    }
  }
  function parse(text, name = '自定义练习.txt') {
    try {
      let work = null,
        deck
      if (/^\s*\{/.test(text) && text.length < 16777217) {
        let obj
        try {
          obj = JSON.parse(text)
        } catch {
          /* DeckIO adds a more useful error. */
        }
        if (obj?.format === profile) {
          deck = DeckIO.normalize(obj.deck)
          if (obj.progress != null) {
            const { labels, index } = prepare(deck)
            try {
              work = restore(JSON.stringify({ ...obj.progress, course: 'copy' }), 'copy', index, labels)
            } catch {
              throw Error('备份中的进度与题目不一致，请检查原始备份。')
            }
          }
        } else if (obj?.questions && /\.json$/i.test(name) && new Blob([text]).size > 5 * 1024 * 1024) {
          // A normalized export can be larger than its original CSV or text.
          deck = DeckIO.normalize(obj, name.slice(0, -5))
        }
      }
      deck ??= DeckIO.parse(text, name)
      const names = new Set(records.map((record) => record.deck.title))
      if (names.has(deck.title)) {
        const original = deck.title.slice(0, 236)
        let n = 2
        while (names.has(original + ' (' + n + ')')) n++
        deck.title = original + ' (' + n + ')'
      }
      incoming = { deck, work }
      preview()
    } catch (e) {
      error(e.message)
    }
  }
  function preview() {
    const { deck, work } = incoming,
      items = deck.questions
    const counts = Object.entries(kinds)
      .slice(1)
      .map(([k, t]) => [t, items.filter((q) => q.type === k).length])
      .filter(([, n]) => n)
    modal(
      work ? '恢复备份' : '预览题目',
      `<label class="field">练习名称<input id="deckTitle" maxlength="256" value="${esc(deck.title)}"></label>
      <p class="hint">共 ${items.length} 题　${counts.map(([t, n]) => t + ' ' + n).join(' · ')}</p>
      <ol class="preview">${items
        .slice(0, 8)
        .map(
          (x) =>
            `<li>${esc(x.question)}<small>${kinds[x.type]} · ${esc(x.chapter || '综合练习')}</small></li>`,
        )
        .join('')}</ol>
      ${items.length > 8 ? '<p class="hint">仅展示前 8 题。</p>' : ''}
      <p class="hint">${work ? '将恢复 ' + Object.keys(work.bank.answers).length + ' 道作答和 ' + Object.keys(work.marks).length + ' 道错题。' : ''}每次导入都会新建练习，已有进度会保留。</p>
      ${errorBox}<div class="dialogFooter">${ui('import', '重新选择', 'border')}${ui('save', '保存并练习', 'primary')}</div>`,
    )
  }
  async function saveIncoming() {
    if (writing) return
    let deck
    try {
      deck = DeckIO.normalize({
        ...incoming.deck,
        title: $('deckTitle').value.trim() || incoming.deck.title,
      })
    } catch (e) {
      return error(e.message)
    }
    const id = uid(),
      work = incoming.work
    const record = { id, deck, created: Date.now(), cover: 3 }
    const token = ++session
    writing = true
    let wrote = false
    try {
      if (work) {
        localStorage.setItem(progressKey(id), JSON.stringify({ ...work, course: id }))
        wrote = true
      }
      await transact('add', record)
    } catch (e) {
      if (wrote) localStorage.removeItem(progressKey(id))
      return error(e.name === 'QuotaExceededError' ? '本机可用空间不足，未导入。' : e.message)
    } finally {
      writing = false
    }
    records.unshift(record)
    $('find').value = ''
    shelf()
    if (!dlg.open || token !== session) return
    dlg.close()
    incoming = null
    beginPractice(record)
  }
  function manageRecord(record) {
    const { deck, sample, id } = record
    modal(
      deck.title,
      `<div class="manager">
    <h3>分享练习</h3><p>导出 JSON 只包含题目、答案和解析。其他人可以直接导入。</p>
    ${ui('share', ic('export') + '导出题目', 'border', id)}
    <h3>迁移到其他设备</h3><p>备份包含题目、个人作答、草稿、错题和进度。请妥善保管。</p>
    ${ui('backup', ic('save') + '导出完整备份', 'border', id)}
    ${sample || record.bundled ? '' : `<div class="dialogFooter">${ui('delete', ic('trash') + '删除这套练习', 'red', id)}</div>`}</div>`,
    )
  }
  function help() {
    modal(
      '使用指南',
      `<div class="manager">
       <h3>从一道题开始</h3><p>打开一套示例，或导入带答案的题目。单选、判断可直接点击，匹配题点左右两栏配对，填空题输入后按 Enter。切到「背诵」可看译文、答案与解析。</p>
       <h3>用键盘答题</h3><p>← → 切题，↑ ↓ 移动选项，空格选中，Enter 核对。答对默认自动前进，Esc 可取消这次跳转。</p>
       <h3>眨眼作答</h3><p>在单选或判断题打开「眼控」，跟随蓝点校准。看稳选项里的文字、译文或字母，等底部显示「已锁定」，单眨左眼或右眼，睁开后确认。点「视线点」可查看估计位置，点「只看不答」可检查落点。换坐姿后点「回中」或按 R。最近一轮试选报告可在眼控首页查看或删除。摄像头画面只在本机处理。${window.offlineVision ? '' : '首次使用需要联网加载识别引擎。'}</p>
       <h3>进度和错题</h3><p>每套练习有独立的错题本，可分章节复习。数据留在当前浏览器，清除网站数据、更换设备或移动本地文件前，请从练习卡片的「···」导出完整备份。</p>
       </div><div class="dialogFooter">${ui('templates', '查看导入模板', 'border')}${btn('close', '知道了', 'primary')}</div>`,
    )
  }
  // The editor keeps a scratch list until the complete deck passes validation.
  let draft = []
  function editor() {
    draft = []
    modal(
      '手动出题',
      `<label class="field">练习名称<input id="deckTitle" maxlength="256" placeholder="我的练习"></label>
     <div class="editGrid"><label class="field">题型<select id="type"><option value="mcq">单选题</option><option value="tf">判断题</option><option value="fill">填空题</option><option value="match">匹配题</option></select></label><label class="field">章节（可选）<input id="chapter" maxlength="200"></label></div>
     <label class="field">题目<textarea id="prompt" rows="2" placeholder="写下题干"></textarea></label>
     <div id="answerFields"></div>
     <details><summary>添加翻译与解析</summary><label class="field">题干翻译<textarea id="translation" rows="2"></textarea></label><label class="field">答案解析<textarea id="explanation" rows="2"></textarea></label></details>
     <div id="draftList"></div>${errorBox}
     <div class="dialogFooter">${ui('add', ic('plus') + '再加一题', 'border')}${ui('finish', '保存并练习', 'primary')}</div>`,
      'editor',
    )
    $('type').onchange = answerFields
    answerFields()
  }
  function answerFields() {
    const type = $('type').value
    const options =
      type === 'mcq'
        ? `<label class="field">选项（每行一项，2–4 项）<textarea id="options" rows="4" placeholder="按 A、B、C、D 顺序输入，不用写字母"></textarea></label>`
        : type === 'match'
          ? `<div class="editGrid"><label class="field">左栏（每行一项）<textarea id="left" rows="3"></textarea></label><label class="field">右栏（按 A–F 顺序）<textarea id="options" rows="3"></textarea></label></div>`
          : ''
    const keys = type === 'tf' ? ['True', 'False'] : type === 'mcq' ? ['A', 'B', 'C', 'D'] : []
    $('answerFields').innerHTML =
      options +
      `<label class="field">正确答案${keys.length ? '<select id="solution">' + keys.map((x) => '<option>' + x + '</option>').join('') + '</select>' : `<input id="solution" placeholder="${type === 'match' ? '按左栏顺序填写右栏字母，如 B A C' : '区分大小写'}">`}</label>`
  }
  function addQuestion(finish) {
    const lines = (id) =>
      $(id)
        ?.value.split('\n')
        .map((s) => s.trim())
        .filter(Boolean) || []
    const fields = {
      chapter: $('chapter').value,
      question: $('prompt').value,
      type: $('type').value,
      options: lines('options'),
      left: lines('left'),
      answer: $('solution').value,
      translation: $('translation').value,
      explanation: $('explanation').value,
    }
    const empty =
      !fields.question.trim() &&
      !fields.left.length &&
      !fields.options.length &&
      !fields.explanation &&
      !fields.translation &&
      !($('solution').tagName === 'INPUT' && fields.answer)
    const items = finish && draft.length && empty ? draft : [...draft, fields]
    try {
      const deck = DeckIO.normalize({ title: $('deckTitle').value || '我的练习', questions: items })
      if (finish) {
        incoming = { deck }
        saveIncoming()
        return
      }
      draft = deck.questions
      $('problem').hidden = true
      for (const id of ['prompt', 'translation', 'explanation']) $(id).value = ''
      answerFields()
      draftList()
      $('prompt').focus()
    } catch (e) {
      error(e.message)
    }
  }
  function draftList() {
    $('draftList').innerHTML = draft
      .map(
        (x, i) =>
          `<div class="row"><span>${i + 1}. ${esc(x.question)}</span>${ui('discard', '移除', 'link', i)}</div>`,
      )
      .join('')
  }
  $('find').oninput = shelf
  dlg.addEventListener('close', () => {
    session++
  })
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-ui]')
    if (!el || el.disabled || writing) return
    const { ui: act, id } = el.dataset
    const record = records.find((r) => r.id === id)
    switch (act) {
      case 'home':
        leavePractice()
        refresh()
        break
      case 'resetSearch':
        $('find').value = ''
        shelf()
        break
      case 'open':
      case 'mistakes':
        beginPractice(record)
        if (act === 'mistakes') switchTo('review')
        break
      case 'help':
        help()
        break
      case 'manage':
        manageRecord(record)
        break
      case 'share':
        link('blingbling-deck.json', JSON.stringify(record.deck))
        break
      case 'backup':
        backup(record)
        break
      case 'delete':
        modal(
          '删除这套练习？',
          `<p>「${esc(record.deck.title)}」的题目、作答和错题都将从此浏览器删除。请先确认已备份。</p>${errorBox}<div class="dialogFooter">${btn('close', '取消', 'border')}${ui('confirmDelete', '确认删除', 'border red', id)}</div>`,
        )
        break
      case 'confirmDelete':
        try {
          await transact('delete', id)
          localStorage.removeItem(progressKey(id))
          dlg.close()
          refresh()
        } catch (e) {
          error(e.message)
        }
        break
      case 'import':
        importer()
        break
      case 'paste':
        importer('', true)
        break
      case 'example':
        importer(example, true)
        break
      case 'templates':
        templates()
        break
      case 'template':
        link(
          'sample.' + id,
          Uint8Array.from(atob(window.publicTemplates[id]), (c) => c.charCodeAt(0)),
          'application/octet-stream',
        )
        break
      case 'parse':
        parse($('pasted').value)
        break
      case 'save':
        saveIncoming()
        break
      case 'select':
        $('upload').click()
        break
      case 'new':
        editor()
        break
      case 'discard':
        draft.splice(+id, 1)
        draftList()
        break
      case 'add':
      case 'finish':
        addQuestion(act === 'finish')
        break
    }
  })
  window.addEventListener('storage', (e) => {
    if (!playing && e.key?.startsWith('blingbling.progress.')) shelf()
  })
  window.addEventListener('focus', () => {
    if (!playing && !dlg.open) refresh()
  })
  records = samples
  shelf()
  refresh()
  if (bundled) beginPractice(samples[0])
  return { backup }
})()
