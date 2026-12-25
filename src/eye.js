;(() => {
  'use strict'
  const eye = $('eye'),
    cam = $('eyeCam'),
    bar = $('eyeTop'),
    panel = $('eyeBody'),
    foot = $('eyeFoot')
  icons.eye = 'M2 12Q6 4.5 12 4.5T22 12Q18 19.5 12 19.5T2 12ZM15 12A3 3 0 1 1 9 12A3 3 0 0 1 15 12'
  icons.pause = 'M8 5v14m8-14v14'
  const action = (id, text, cls = '') =>
    '<button type="button" class="' + cls + '" data-eye="' + id + '">' + text + '</button>'
  const closeButton = action('exit', ic('close', 19) + '<span>退出</span>', 'eyeExit')
  const modeName = { grid: '四角定位', sides: '左右分选', scan: '轮流高亮' }
  const points = [
    [50, 50],
    [10, 20],
    [90, 20],
    [10, 80],
    [90, 80],
    [10, 50],
    [90, 50],
    [30, 26],
    [70, 26],
    [30, 74],
    [70, 74],
    [50, 50],
  ]
  const rightSteps = [0, 2, 4, 6, 8, 10, 11]
  let detail,
    initialGroups,
    initialProfile,
    eyeQuality = '',
    qualityTime = 0
  let practiceScore,
    qualityLabel = ''
  let readingStyle = 'auto',
    guide = {},
    calAttempts = 0,
    issueSince = 0
  let session = 0,
    stream,
    model,
    raf,
    watchdog,
    advance,
    phase,
    profile,
    tracker,
    mode,
    cal,
    blinkMs = 240
  let options = [],
    items = [],
    focus = [],
    replay = false,
    inMenu = false,
    zh,
    questionId
  let readScroll = [],
    lastFrame = 0,
    frameCallback = false,
    preference = 'auto'
  $('eyeStart').innerHTML = ic('eye', 18) + '眼控'
  $('eyeStart').onclick = () => {
    if (!eyeEligible(q)) return
    cancelAdvance()
    keyboardMode = false
    if (current().learn) {
      rememberReading()
      calculate()
    }
    zh = current().translate
    intro()
    eye.showModal()
  }
  function resetFrame() {
    clearTimeout(advance)
    advance = null
    options = []
    readScroll = []
    tracker?.clear(performance.now() + 380)
    cam.hidden = true
    eye.className = 'live'
    panel.className = ''
    panel.scrollTop = 0
    eye.dataset.phase = phase
  }
  function stop() {
    session++
    if (frameCallback) cam.cancelVideoFrameCallback(raf)
    else cancelAnimationFrame(raf)
    clearTimeout(watchdog)
    clearTimeout(advance)
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    cam.pause()
    cam.srcObject = null
    try {
      model?.close()
    } catch {}
    model = null
    detail?.close()
    detail = null
    initialProfile = initialGroups = null
    eyeQuality = ''
    qualityTime = 0
    cal = profile = tracker = null
    lastFrame = 0
    options = []
    readScroll = []
    delete eye.dataset.mode
    delete eye.dataset.reading
    delete eye.dataset.quality
    practiceScore = null
    qualityLabel = ''
    if (eyeScope) {
      eyeScope = false
      render()
    }
  }
  function finish() {
    stop()
    phase = 'off'
    panel.innerHTML = ''
    foot.innerHTML = ''
    bar.innerHTML = ''
    if (eye.open) eye.close()
    resumeReading()
  }
  function intro(message = '') {
    stop()
    phase = 'intro'
    resetFrame()
    eye.className = 'setup'
    bar.innerHTML = '<b>' + ic('eye', 21) + ' 眼控刷题</b>' + closeButton
    panel.innerHTML =
      '<div class="eyeWelcome"><div class="eyeDiagram" aria-hidden="true"><i>A</i><i>B</i><i>C</i><i>D</i>' +
      ic('eye', 38) +
      '</div>' +
      '<h2>看向选项，眨眼确认</h2><p>单选和判断可直接看选项文字。坐在距屏幕约半米的位置，保持正脸，跟着 12 个蓝点移动视线。</p>' +
      '<div class="eyeSteps"><p><b>注视</b>读完题后，看住选项文字约半秒。</p><p><b>慢眨</b>字母变蓝后，双眼轻闭约 0.4 秒再睁开。</p><p><b>长闭</b>闭眼约 1.3 秒再睁开，打开或收起菜单。</p></div>' +
      '<label>定位方式<select id="eyePreference"><option value="auto">自动 · 优先四角</option><option value="sides">仅用左右视线</option><option value="scan">轮流高亮 · 只眨眼</option></select></label>' +
      '<label>读题保护<select id="eyeReading"><option value="auto">自动 · 注视后选</option><option value="quiet">静读 · 慢眨后选</option></select></label>' +
      '<label>眨眼灵敏度<select id="blinkTime"><option value="240">慢眨 · 减少误选</option><option value="110">轻眨 · 更灵敏</option><option value="370">长一点 · 更稳妥</option></select></label>' +
      (message ? '<p class="eyeError" role="alert">' + esc(message) + '</p>' : '') +
      action('start', '开启摄像头并校准 ' + ic('arrow', 18), 'primary') +
      '<small>' +
      (window.offlineVision ? '识别引擎已内置。' : '首次开启可能需联网下载约 15 MB 的识别引擎。') +
      '画面只在本机处理，不录音、不保存或上传影像。退出或切到后台即关闭摄像头。</small></div>'
    $('eyeReading').value = readingStyle
    $('eyePreference').value = preference
    $('blinkTime').value = String(blinkMs)
    foot.innerHTML = ''
  }
  function issue(error, loading = false) {
    if (error?.name) console.warn('Eye mode', error.name, error.message)
    const messages = {
      NotAllowedError: '没有摄像头权限。请允许此页面访问摄像头，并检查系统的相机权限。',
      NotFoundError: '没有找到摄像头，请检查连接。',
      NotReadableError: '摄像头暂时无法使用，请检查是否被其他应用占用。',
      SecurityError: '浏览器限制了摄像头，请在新版 Chrome 中检查网站权限。',
    }
    intro(
      messages[error.name] ||
        (loading
          ? window.offlineVision
            ? '内置引擎加载失败，请使用新版 Chrome 重试。'
            : '识别引擎加载失败，请检查网络或使用离线版。'
          : '视频中断了。请检查摄像头后重新开启。'),
    )
  }
  async function start() {
    readingStyle = $('eyeReading').value
    preference = $('eyePreference').value
    blinkMs = Number($('blinkTime').value)
    if (!navigator.mediaDevices?.getUserMedia)
      return intro('此浏览器无法访问摄像头。请在新版 Chrome 中使用 HTTPS 或 localhost 打开此页面。')
    phase = 'loading'
    resetFrame()
    const token = ++session
    panel.innerHTML =
      '<div class="eyeLoading">' + ic('eye', 46) + '<h2>请允许访问摄像头</h2><p>准备本地识别模型…</p></div>'
    let loading = false
    try {
      const source = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      })
      if (token !== session) {
        source.getTracks().forEach((t) => t.stop())
        return
      }
      stream = source
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (token === session) issue({})
      })
      cam.srcObject = source
      panel.querySelector('h2').textContent = '正在启动眼控'
      watchdog = setTimeout(
        () => {
          if (token === session) issue({}, true)
        },
        window.offlineVision ? 16000 : 60000,
      )
      await cam.play()
      if (token !== session) return
      loading = true
      panel.querySelector('p').textContent = window.offlineVision
        ? '正在加载内置引擎…'
        : '正在加载识别引擎，首次可能需要下载约 15 MB…'
      const detector = await window.openEyeModel()
      if (token !== session) {
        detector.close()
        return
      }
      model = detector
      detail = EyeDetail.create()
      clearTimeout(watchdog)
      loading = false
      watchdog = setTimeout(() => {
        if (session === token) issue({})
      }, 4200)
      calibrate()
      loop(token)
    } catch (error) {
      if (token === session) issue(error, loading)
    }
  }
  function loop(token) {
    if (token !== session) return
    const time = performance.now()
    if (
      cam.readyState >= 2 &&
      cam.currentTime !== lastFrame &&
      (frameCallback || time - (loop.prev || 0) > 26)
    ) {
      loop.prev = time
      lastFrame = cam.currentTime
      clearTimeout(watchdog)
      watchdog = setTimeout(() => {
        if (session === token) issue({})
      }, 4200)
      let point
      try {
        const result = model.detectForVideo(cam, time)
        point = EyeInput.read(result, cam.videoWidth, cam.videoHeight)
        if (!point.error) {
          const fine = detail.measure(cam, result.faceLandmarks[0])
          if (fine.eyePixels > 0) Object.assign(point, fine)
          if (time - qualityTime > 450) {
            qualityTime = time
            const width = Math.round(point.eyePixels)
            eyeQuality =
              '单眼宽约 ' +
              width +
              ' px · ' +
              (width < 28 ? '细节少，稍靠近' : fine.quality > 0.16 ? '双眼细节增强' : '使用眼部关键点')
            if ($('eyeSignal')) $('eyeSignal').textContent = eyeQuality
          }
        }
      } catch (error) {
        issue(error)
        return
      }
      if (phase === 'calibrate') sample(point, time)
      else if (tracker) {
        if (point.error && advance) {
          clearTimeout(advance)
          advance = null
          $('eyeAuto')?.remove()
        }
        const event = tracker.update(point, time, options.length, mode, blinkMs, guide)
        if (advance && tracker.down !== null && time - tracker.down > 340) {
          clearTimeout(advance)
          advance = null
          $('eyeAuto')?.remove()
        }
        if (event.wake) {
          guide.reading = false
          guide.quietUntil = time + 350
          delete eye.dataset.reading
          highlight({ idx: -1 })
        } else if (event.menu) menuToggle()
        else if (event.choose) select(event.idx, true)
        else highlight(event)
        autoRead(time)
      }
    }
    if (token === session) {
      frameCallback = typeof cam.requestVideoFrameCallback === 'function'
      raf = frameCallback
        ? cam.requestVideoFrameCallback(() => loop(token))
        : requestAnimationFrame(() => loop(token))
    }
  }
  function calibrate(again = false, rightOnly = false) {
    if (!again) calAttempts = 0
    phase = 'calibrate'
    tracker = null
    resetFrame()
    delete eye.dataset.mode
    const right = rightOnly && !!initialGroups
    bar.innerHTML =
      '<b>' +
      ic('eye', 20) +
      (right ? ' 右侧校准' : ' 视线校准') +
      '</b><span id="eyeStep"></span>' +
      closeButton
    panel.innerHTML = '<div id="eyeDot"><i></i></div>'
    foot.innerHTML =
      '<b id="eyeHint">保持头部不动，注视蓝点</b><span id="eyeSignal">' +
      esc(eyeQuality || '正在检查眼部细节') +
      '</span>'
    cal = {
      groups: [],
      start: 0,
      frames: [],
      last: 0,
      right,
      retries: 0,
      retry: '',
      unstable: 0,
      steps: right ? rightSteps : points.map((_, i) => i),
    }
    dot()
  }
  function dot() {
    const step = cal.groups.length,
      i = cal.steps[step],
      [x, y] = points[i]
    $('eyeStep').textContent = '第 ' + (step + 1) + ' / ' + cal.steps.length + ' 点'
    Object.assign($('eyeDot').style, { left: x + '%', top: y + '%' })
    $('eyeDot').style.setProperty('--turn', '0deg')
    $('eyeDot').dataset.point = i
    cam.hidden = step !== 0
  }
  function sample(point, t) {
    const c = cal
    const err =
      point.error ||
      (point.le < 0.075 || point.re < 0.075 || Math.min(point.lb, point.rb) > 0.63
        ? '请睁开双眼注视蓝点'
        : '')
    if (t - c.last > 300 || point.error || (err && c.start && t - c.lastValid > 180)) {
      c.start = 0
      c.frames = []
    }
    c.last = t
    const msg =
      err ||
      c.retry ||
      (calAttempts
        ? '中心偏差较大，保持头部不动再试一次'
        : c.right
          ? '只校准右侧 · 请跟随蓝点'
          : '保持头部不动，注视蓝点')
    if ($('eyeHint').textContent !== msg) $('eyeHint').textContent = msg
    if (err) {
      if (!c.start) $('eyeDot').style.setProperty('--turn', '0deg')
      return
    }
    c.lastValid = t
    if (!c.start) c.start = t
    const elapsed = t - c.start
    if (elapsed > 520) c.frames.push(point)
    const need = c.groups.length ? 1140 : 1500
    $('eyeDot').style.setProperty('--turn', Math.min(360, (elapsed * 360) / need) + 'deg')
    if (elapsed < need || c.frames.length < 8) return
    const quality = EyeInput.fixation(c.frames)
    // One automatic retry per point, at most four per pass. Never trap
    // someone with an unsteady gaze in an unbounded retry cycle.
    if (!quality.stable && !c.retry && c.retries < 4 && preference !== 'scan') {
      c.retry = quality.reason + '，继续注视当前蓝点'
      c.retries++
      c.start = 0
      c.frames = []
      dot()
      return
    }
    if (!quality.stable) c.unstable++
    c.retry = ''
    c.groups.push(c.frames)
    c.frames = []
    c.start = 0
    if (c.groups.length < c.steps.length) {
      dot()
      return
    }
    cal = null
    if (c.right) {
      const merged = initialGroups.slice()
      c.steps.forEach((k, i) => (merged[k] = c.groups[i]))
      const tuned = c.unstable ? null : EyeInput.tuneRight(initialProfile, EyeInput.calibrate(merged))
      if (tuned) {
        profile = tuned
        if (preference === 'auto') mode = profile.mode
      }
      reportQuality()
      tracker = new EyeInput.Tracker(profile)
      practice(tuned ? '右侧已更新，左侧保留原校准' : '这次右侧信号不稳定，已沿用原校准')
      return
    }
    profile = EyeInput.calibrate(c.groups)
    if (profile.drift && preference !== 'scan' && calAttempts++ === 0) {
      calibrate(true)
      return
    }
    if (c.unstable) profile.noisy = true
    if (c.unstable >= 3) profile.mode = 'scan'
    initialGroups = c.groups
    initialProfile = profile
    tracker = new EyeInput.Tracker(profile)
    mode = profile.mode
    if (profile.drift && mode === 'grid') mode = 'sides'
    if (preference === 'scan' || (preference === 'sides' && mode === 'grid')) mode = preference
    reportQuality()
    if (!eyeScope) {
      eyeScope = true
      calculate()
    }
    loadQuestion()
  }
  function reportQuality() {
    const caution = profile.mode !== 'grid' || profile.noisy || profile.drift
    eye.dataset.quality = caution ? 'caution' : 'stable'
    qualityLabel =
      profile.mode === 'scan'
        ? '视线区分度低'
        : profile.drift
          ? '中心有偏移'
          : profile.mode === 'sides'
            ? '上下区分度低'
            : profile.noisy
              ? '视线有波动'
              : '校准稳定'
  }
  function practice(message = '试选不计分，请按提示看选项并慢眨。') {
    practiceScore = { index: 0, hits: 0, total: 0 }
    drawPractice(message)
  }
  function drawPractice(message) {
    inMenu = true
    const labels = ['A quiet morning', 'A bright afternoon', 'A cool evening', 'A starry night']
    const score = practiceScore,
      goal = ABC[score.index]
    const tryChoice = (i, byBlink) => {
      if (!byBlink) {
        drawPractice('点击了 ' + ABC[i] + '，请用慢眨进行检测。')
        return
      }
      const correct = i === score.index
      score.total++
      if (correct) score.hits++
      score.index = (score.index + 1) % 4
      const tip =
        score.total % 4 === 0 && score.hits / score.total < 0.75
          ? mode === 'scan'
            ? ' · 等字母变蓝再慢眨'
            : ' · 建议重新校准'
          : ''
      drawPractice((correct ? '命中 ' : '目标 ' + goal + '，选中 ') + ABC[i] + tip)
    }
    const scoreText = score.total ? ' · 眨眼命中 ' + score.hits + ' / ' + score.total : ''
    screen(
      'practice',
      '<h2>请看 ' +
        goal +
        ' · ' +
        esc(labels[score.index]) +
        '</h2><p>' +
        esc(message + scoreText) +
        '</p><p id="eyeSignal">' +
        esc(eyeQuality) +
        '</p>',
      labels.map((txt, i) => task(ABC[i], txt, (blink) => tryChoice(i, blink))),
    )
  }
  function openPractice() {
    if (phase === 'practice') resume()
    else practice()
  }
  function status() {
    const position = q
      ? '第 ' + num(q.ch) + ' 章　' + esc(kinds[q.kind]) + '　' + (pos + 1) + ' / ' + group.length
      : '当前分组'
    bar.innerHTML =
      '<b><i></i>' +
      modeName[mode] +
      '<small>' +
      qualityLabel +
      '</small></b><span>' +
      (review() ? '错题本' : '练习区') +
      '　' +
      position +
      (!persistent ? '　临时练习' : '') +
      '</span><div>' +
      (phase === 'practice'
        ? action('test', '返回答题')
        : action('menu', ic('list', 18) + '菜单') + action('test', '试选')) +
      action('rightTune', '右侧校准') +
      action('calibrate', ic('refresh', 16) + '校准') +
      closeButton +
      '</div>'
    foot.innerHTML =
      '<b id="eyeHint" role="status"></b><span>慢眨确认　·　闭眼 1.3 秒' +
      (inMenu || focus.length ? '返回' : '打开菜单') +
      '</span>'
    $('eyeHint').textContent = hint()
  }
  function hint() {
    if (guide.reading)
      return mode === 'scan' ? '静读中 · 慢眨一次，开始轮选' : '静读中 · 慢眨一次，开始选答案'
    if (mode === 'scan') return '等目标字母变蓝时慢眨'
    if (focus.length) return '请在这组中选择，长闭眼可返回'
    if (mode === 'sides' && items.length > 2) return '先看左或右选一组，再选具体选项'
    if (options.length === 2) return '看下方选项的文字，等对应字母变蓝'
    return '看选项文字约半秒，字母变蓝后慢眨'
  }
  function highlight(e) {
    const target = e.ready ? options[e.idx] : null
    // No hover preview. Don't repaint the answer cards on every camera frame.
    if (guide.visible !== (target ? e.idx : -1)) {
      guide.visible = target ? e.idx : -1
      panel
        .querySelectorAll('.eyeTarget')
        .forEach((el, i) => el.classList.toggle('armed', guide.visible === i))
    }
    if (e.hint && !issueSince) issueSince = performance.now()
    if (!e.hint) issueSince = 0
    const text =
      e.hint && performance.now() - issueSince > 320
        ? e.hint
        : target
          ? '已锁定 ' + target.tag + (target.list ? '　·　慢眨展开' : '　·　慢眨确认')
          : hint()
    if ($('eyeHint').textContent !== text) $('eyeHint').textContent = text
  }
  function autoRead(t) {
    for (const r of readScroll) {
      const max = r.el.scrollHeight - r.el.clientHeight
      if (max <= 3) continue
      // Oversized code/answer text pans in a loop on small screens.
      const delay = 3100,
        ms = max * 36
      const offset = ((t - r.start) % (2 * delay + ms)) - delay
      r.el.scrollTop = Math.max(0, Math.min(max, offset / 36))
    }
  }
  function cardText(x) {
    return (
      '<span class="eyeOpt"><strong>' +
      esc(x.tag) +
      '</strong><span>' +
      esc(x.label) +
      (x.cn ? '<small>' + esc(x.cn) + '</small>' : '') +
      '</span></span>'
    )
  }
  function tile(item, i) {
    return (
      '<button class="eyeTarget" data-option="' +
      i +
      '" type="button">' +
      (item.list ? item.list.map(cardText).join('') : cardText(item)) +
      '</button>'
    )
  }
  function split(list) {
    const k = Math.ceil(list.length / 2)
    return [list.slice(0, k), list.slice(k)].map((a) =>
      a.length === 1
        ? a[0]
        : {
            list: a,
            tag: a.map((x) => x.tag).join(' / '),
            run: () => display(a),
          },
    )
  }
  let caption = ''
  function screen(type, html, list) {
    phase = type
    caption = html
    focus = []
    items = []
    display(list)
  }
  function display(list) {
    if (items.length && items !== list) focus.push(items)
    items = list
    resetFrame()
    eye.dataset.mode = mode
    options =
      mode === 'sides' && list.length > 2
        ? split(list)
        : list.length === 3 && phase !== 'question'
          ? [...list, task('↩', '返回', back)]
          : list
    const fresh = phase === 'question' && !focus.length
    const reading =
      (fresh && (mode === 'scan' || readingStyle === 'quiet')) || (phase === 'feedback' && mode === 'scan')
    eye.dataset.reading = reading ? 'quiet' : 'auto'
    guide = {
      reading,
      visible: -1,
      quietUntil: performance.now() + (fresh ? 1050 : 380),
      dwell: profile.noisy ? 580 : mode === 'sides' ? 550 : 460,
    }
    issueSince = 0
    status()
    const grid = options.length >= 3
    const prompt = '<div class="eyeQ">' + caption + '</div>'
    panel.className = grid ? (options.length === 3 ? 'eyeGrid eyeThree' : 'eyeGrid') : 'eyeSides'
    panel.innerHTML =
      (grid ? '' : prompt) + options.map((v, i) => (grid && i === 2 ? prompt : '') + tile(v, i)).join('')
    // The center dead zone grows with the actual question block (code, bilingual text).
    updateReadingBand()
    readScroll = [...panel.querySelectorAll('.eyeQ,.eyeTarget')].map((el) => ({
      el,
      start: performance.now(),
    }))
  }
  function updateReadingBand() {
    const prompt = panel.querySelector('.eyeQ')
    if (!prompt) return
    const textHeight = prompt.getBoundingClientRect().height
    guide.minY = Math.max(0.54, Math.min(0.84, textHeight / Math.max(1, panel.clientHeight) / 0.6 + 0.08))
  }
  window.addEventListener('resize', () => {
    if (eye.open && tracker) {
      tracker.clear(performance.now() + 460)
      updateReadingBand()
    }
  })
  function task(tag, label, run, cn) {
    return { tag, label, run, cn }
  }
  function select(i, byBlink = false) {
    options[i]?.run(byBlink)
  }
  function back() {
    if (focus.length) {
      const list = focus.pop()
      items = []
      display(list)
    } else if (inMenu) resume()
    else menu()
  }
  function loadQuestion() {
    replay = false
    questionId = q?.id
    inMenu = false
    resume()
  }
  function resume() {
    inMenu = false
    if (questionId !== q?.id) return loadQuestion()
    if (!q || !eyeEligible(q)) {
      const hasMarks = base().some(eyeEligible)
      screen(
        'empty',
        '<h2>' +
          (hasMarks ? '本组没有单选或判断题' : '当前题库没有可用题目') +
          '</h2><p>眼控只练单选和判断，其他题型请在普通模式查看。</p>',
        [
          task('⇄', review() ? '练习区' : '错题本', () => changeBank(review() ? 'bank' : 'review')),
          hasMarks
            ? task('→', review() ? '全部错题' : '全部题目', () => {
                selectCategory(0, 'all')
                loadQuestion()
              })
            : task('×', '退出眼控', finish),
        ],
      )
      return
    }
    const result = current().answers[q.id]
    if (!replay && result) return feedback(result, false)
    const tf = q.kind === 'tf',
      opts = tf ? ['True', 'False'] : q.opts
    screen(
      'question',
      questionPrompt(q, zh),
      opts.map((label, i) =>
        task(
          tf ? label[0] : ABC[i],
          label,
          () => submit(tf ? i === 0 : i),
          zh ? (tf ? ['正确', '错误'][i] : q.zopts?.[i]) : '',
        ),
      ),
    )
  }
  function submit(value) {
    if (!eyeEligible(q) || q.id !== questionId || !validValue(q, value)) return
    const s = current()
    // A previous grade survives until the user explicitly retries AND submits.
    if (replay) delete s.answers[q.id]
    s.learn = false
    answer(value, true)
    replay = false
    feedback(s.answers[q.id], true)
  }
  function answerText(v) {
    if (v === null) return '未作答'
    if (q.kind === 'tf') return v ? 'True · 正确' : 'False · 错误'
    return ABC[v] + '. ' + q.opts[v] + '　' + (q.zopts?.[v] || '')
  }
  function feedback(result, justAnswered) {
    const right = result.ok,
      auto = right && justAnswered && state.autoNext && canMove(1)
    const msg = right
      ? '回答正确'
      : !state.marks[q.id]
        ? '回答错误'
        : review()
          ? '回答错误 · 保留在错题本'
          : '回答错误 · 已加入错题本'
    const prompt =
      '<b class="' +
      (right ? 'green' : 'red') +
      '">' +
      msg +
      '</b>' +
      '<h2>' +
      esc(answerText(q.a)) +
      '</h2>' +
      (!right ? '<p>你的选择　' + esc(answerText(result.v)) + '</p>' : '') +
      '<p>' +
      esc(q.zh) +
      '</p><p class="eyeWhy">' +
      esc(q.why) +
      '</p>' +
      (auto ? '<p id="eyeAuto">即将进入下一题</p>' : '')
    screen('feedback', prompt, [
      task('↺', '重做本题', () => {
        replay = true
        resume()
      }),
      nextChoice(),
    ])
    if (auto) guide.quietUntil = performance.now() + 1550
    if (auto)
      advance = setTimeout(() => {
        advance = null
        if (eye.open && phase === 'feedback' && !document.hidden) move(1)
      }, 1550)
  }
  function canMove(n) {
    return !!(
      group[pos + n] ||
      adjacent(n) ||
      (n > 0 && group.some((x) => x !== q && !current().answers[x.id]))
    )
  }
  function move(n) {
    if (n === 1 && pos === group.length - 1) {
      const other = group.find((x) => x !== q && !current().answers[x.id])
      if (other) {
        pick(other.id)
        loadQuestion()
        return
      }
    }
    if (!group[pos + n]) {
      const ch = adjacent(n)
      if (!ch) return
      selectCategory(ch, current().kind)
      const target = n > 0 ? group[0] : group.at(-1)
      if (target) pick(target.id)
    } else switchQuestion(n)
    loadQuestion()
  }
  function nextChoice() {
    if (!canMove(1))
      return task('✓', '本组完成', () => {
        inMenu = true
        screen(
          'complete',
          '<h2>已到本组末尾</h2><p>本组答对 ' + stats(group).right + ' / ' + group.length + ' 题</p>',
          [
            task('↺', '回到首题', () => {
              pick(group[0].id)
              loadQuestion()
            }),
            task('⇄', review() ? '返回练习区' : '去错题本', () => changeBank(review() ? 'bank' : 'review')),
            task('…', '更多操作', toolsMenu),
            task('×', '退出眼控', finish),
          ],
        )
      })
    const skip = !group[pos + 1] && group.some((x) => x !== q && !current().answers[x.id])
    return task('→', group[pos + 1] ? '下一题' : skip ? '去未答题' : '下一章', () => move(1))
  }
  function changeBank(key) {
    switchTo(key)
    zh = current().translate
    loadQuestion()
  }
  function menuToggle() {
    if (focus.length) {
      back()
      return
    }
    if (inMenu) resume()
    else menu()
  }
  function menu() {
    inMenu = true
    screen('menu', '<h2>眼控菜单</h2><p>再次长闭眼返回本题</p>', [
      canMove(-1) ? task('←', '上一题', () => move(-1)) : task('↩', '回到本题', resume),
      q ? nextChoice() : task('↩', '返回', resume),
      task(
        '⇄',
        review() ? '练习区' : '错题本 · ' + bank.filter((x) => eyeEligible(x) && state.marks[x.id]).length,
        () => changeBank(review() ? 'bank' : 'review'),
      ),
      task('…', '更多操作', toolsMenu, '选章、中文、校准、退出'),
    ])
  }
  function toolsMenu() {
    inMenu = true
    screen('tools', '<h2>更多操作</h2><p>长闭眼返回本题</p>', [
      task('译', zh ? '隐藏中文' : '显示中文', () => {
        zh = !zh
        resume()
      }),
      task('章', '章节与题型', chaptersMenu),
      task('◎', '眼控设置', trackingMenu, '校准、切换识别方式、暂停'),
      task('×', '退出眼控', finish),
    ])
  }
  function chaptersMenu() {
    const sizes = new Map()
    let total = 0
    for (const x of base()) {
      if (!eyeEligible(x)) continue
      sizes.set(x.ch, (sizes.get(x.ch) || 0) + 1)
      total++
    }
    if (!total) {
      resume()
      return
    }
    const ids = [...sizes.keys()].sort((a, b) => a - b)
    const all = task('全', '全部章节', () => kindMenu(0), total + ' 题')
    function choices(list, limit) {
      // At most four visible cards. Label ranges by actual chapter numbers
      // even when the active review bank only contains sparse entries.
      const result = [],
        size = Math.ceil(list.length / limit)
      for (let start = 0; start < list.length; start += size) {
        const batch = list.slice(start, start + size),
          i = batch[0]
        if (batch.length === 1) {
          result.push(task(num(i), titles[i], () => kindMenu(i), sizes.get(i) + ' 题'))
        } else {
          result.push(
            task(
              num(i),
              '第 ' + i + ' 至 ' + batch.at(-1) + ' 章',
              () => {
                screen('chapter', '<h2>选择章节</h2>', choices(batch, 4))
              },
              batch.length + ' 个章节',
            ),
          )
        }
      }
      return result
    }
    screen(
      'chapters',
      '<h2>' + (review() ? '错题本' : '练习区') + ' · 选择章节</h2><p>下一步选择题型</p>',
      [all, ...choices(ids, 3)],
    )
  }
  function kindMenu(ch) {
    const list = filterCh(base().filter(eyeEligible), ch)
    if (!list.length) {
      resume()
      return
    }
    const choices = ['all', 'mcq', 'tf'].flatMap((k) => {
      const n = filterKind(list, k).length
      return n
        ? [
            task(
              k === 'all' ? '全' : kinds[k][0],
              (k === 'all' ? '单选和判断' : kinds[k]) + ' · ' + n + ' 题',
              () => {
                selectCategory(ch, k)
                loadQuestion()
              },
            ),
          ]
        : []
    })
    screen('kinds', '<h2>' + esc(titles[ch]) + ' · 选择题型</h2>', choices)
  }
  function trackingMenu() {
    const toggle = mode === 'grid' ? 'sides' : mode === 'sides' ? 'scan' : profile.mode
    screen('tracking', '<h2>眼控设置</h2><p>当前使用' + modeName[mode] + '，切到后台会关闭摄像头。</p>', [
      task('◎', '校准与试选', () => {
        screen('adjust', '<h2>校准与试选</h2><p>试选不会修改答题进度</p>', [
          task('右', '只校准右侧', () => calibrate(false, true)),
          task('试', '试选', () => practice()),
          task('全', '重新校准全部', () => calibrate()),
          task('↩', '返回答题', resume),
        ])
      }),
      toggle !== mode
        ? task('⇄', '切到' + modeName[toggle], () => {
            mode = toggle
            resume()
          })
        : task('↩', '回到本题', resume),
      task('Ⅱ', '暂停答题', () => {
        inMenu = true
        screen('pause', '<h2>已暂停答题</h2><p>仍在本机识别双眼，长闭眼或选择继续即可返回。</p>', [
          task('▷', '继续', resume),
          task('×', '退出并关闭摄像头', finish),
        ])
      }),
      task('×', '退出眼控', finish),
    ])
  }
  eye.addEventListener('click', (e) => {
    const button = e.target.closest('button')
    if (!button) return
    if (button.dataset.option !== undefined) {
      select(+button.dataset.option)
      return
    }
    const handlers = {
      exit: finish,
      start,
      menu: menuToggle,
      test: openPractice,
      rightTune: () => calibrate(false, true),
      calibrate,
    }
    handlers[button.dataset.eye]?.()
  })
  eye.addEventListener('cancel', (e) => {
    e.preventDefault()
    finish()
  })
  document.addEventListener(
    'keydown',
    (e) => {
      if (!eye.open) return
      e.stopImmediatePropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        finish()
      }
    },
    true,
  )
  window.addEventListener('pagehide', () => {
    if (eye.open) finish()
  })
  window.addEventListener('hashchange', () => {
    if (eye.open) finish()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && eye.open) finish()
  })
})()
