// A single anonymous, completed trial. Keep the report separate from study
// progress. Do not serialize arbitrary fields, free text or per-frame data.
;(function (root) {
  'use strict'
  const key = 'blingbling.eye.last-trial.v1'
  const kind = 'blingbling.eye.trial'
  const version = 1
  const limit = 32768

  function check(ok) {
    if (!ok) throw new TypeError('Invalid eye trial')
  }
  // Build new objects on both paths. Never stringify the original report, even
  // temporarily. Diagnostic builds may attach images, prompts or a frame log.
  const record = schema => input => {
    check(input && typeof input === 'object' && !Array.isArray(input))
    const out = {}
    for (const [name, read] of Object.entries(schema)) {
      const value = read(Object.hasOwn(input, name) ? input[name] : undefined)
      if (value !== undefined) out[name] = value
    }
    return out
  }
  const optional = read => value => value === undefined ? undefined : read(value)
  const nullable = read => value => value === null ? null : read(value)
  const list = (read, max, min = max) => values => {
    check(Array.isArray(values) && values.length >= min && values.length <= max)
    const out = []
    for (let i = 0; i < values.length; i++) {
      check(Object.hasOwn(values, i))
      out.push(read(values[i]))
    }
    return out
  }
  const oneOf = (...choices) => v => { check(choices.includes(v)); return v }
  const integer = (lo, hi) => v => { check(Number.isInteger(v) && v >= lo && v <= hi); return v }
  const count = integer(0, 9999999)
  const pixels = integer(-999999, 999999)
  const flag = oneOf(true, false)
  const label = choices => v => choices.includes(v) ? v : ''
  const engine = label(['分轴校准','双眼细节融合','双眼＋头动补偿','WebEyeTrack 个人版',
    '原有融合','几何定位','原版定位','双轴组合','双眼图像','WebEyeTrack 融合','WebEyeTrack'])
  const reason = label(['正中样本不足','回到原位时两次落点相差较大','有效画面不足','未测到明显头动',
    '动作方向过于相似','复测未显示稳定改善','回中时姿势超出已测范围，请重新回中',
    '未测到可重复的头动','回中偏差无法由复测解释，请重新回中'])
  const cautions = ['有效样本不足，无法判断标记词的定位偏差。','上排落点偏下、下排偏上，建议点「校正上下」后再测。',
    '落点偏差仍然较大。选中整张卡片并不代表对准了词，请重新校正落点。']
  const advice = label([...cautions, '看稳后单眨任意一只眼，另一只眼保持睁开。',
    '目标能锁定，但多次未确认。选项边框变蓝后慢眨，必要时调整眨眼灵敏度。',
    '右侧漏选或误选较多，建议单独校准右侧，再试一次。','左侧漏选或误选较多，建议单独校准左侧，再试一次。',
    '上方漏选或误选较多，建议单独校准上方，再试一次。','下方漏选或误选较多，建议单独校准下方，再试一次。',
    '看选项文字时较难锁定。建议完整校准，留意靠近中间的四个点。','请检查光线和坐姿，再做一次完整校准。',
    '读题时出现多次锁定，可以试试静读模式。','本轮没有明显的方向偏差。换位置后可再试一次。'])

  const counts = {total:count, hits:count, wrong:count, noLock:count, unconfirmed:count, medianLockMs:nullable(count)}
  const group = record(counts)
  const motion = record({used:list(flag,2), before:optional(list(count,2)), after:optional(list(count,2)),
    bins:optional(list(count,11)),extra:optional(list(integer(0,960),11)),
    needsCenter:optional(flag), reason:optional(reason)})
  const personal = record({skipped:flag, measured:count, holdMs:list(count,2,0), requiredMs:optional(count),
    adjusted:flag, gain:count, wink:optional(flag), sides:optional(count),
    grid:optional(record({visits:list(count,13,7),horizontal:count,response:list(nullable(count),2),
      review:optional(oneOf('prior','sparse','cross','range')),
      axes:optional(list(nullable(record({before:count,after:count,scale:count,shear:pixels})),2)),
      local:optional(record({applied:flag,kind:optional(oneOf('tilt','scale')),source:optional(engine),gains:optional(list(count,4)),before:optional(count),after:optional(count),
        check:optional(record({centers:integer(0,3),pairs:integer(0,4),drift:optional(count),residuals:optional(list(list(nullable(pixels),2),4))}))})),
      decision:list(oneOf('center','scaled','central','noise','coverage','drift','conflict','validation'),2)}))})
  const detection = record({edges:count, below:count, short:count, unarmed:count, invalid:count, span:count,
    shortAfterLock:optional(count), framesClosed:optional(count), frameMs:optional(nullable(count)),
    winks:optional(count), recovered:optional(count), conflicts:optional(count), uncertain:optional(count), unlocked:optional(count),
    interrupted:optional(count), attempts:optional(count), expired:optional(count),
    empty:optional(count), noFace:optional(count), slow100:optional(count), peakMs:optional(count),
    capturePeakMs:optional(count), captureExpired:optional(count)})
  const row = record({
    goal:integer(0,3), kind:oneOf('英文','翻译','字母'), outcome:oneOf('hit','wrong','noLock','unconfirmed'),
    frames:count, missing:count, seen:count, inside:count, ready:count, lost:count, relit:count,
    first:nullable(count), wrongFirst:flag, offTarget:flag, blank:flag, interrupted:count,
    closed:count, peakGap:count, medianPx:nullable(count), dyPx:nullable(pixels),
    dxPx:optional(nullable(pixels)),
    access:optional(record({runs:count,longestMs:count,afterMs:count,retry:count,firstInside:nullable(count),
      firstReady:nullable(count),edge:list(count,4),outside:count})),
    center:optional(record({frames:count, extraMs:optional(count), local:optional(flag), changed:optional(flag),
      revisedX:optional(pixels),applied:list(pixels,2), accepted:list(flag,2)})),
    detection:optional(detection)
  })
  const measurements = record({
    build:optional(oneOf('4.1','4.2','4.3','4.4')),
    rows:list(row,8), bySite:record({'英文':list(count,2),'翻译':list(count,2),'字母':list(count,2)}),
    seen:count, frames:count, missing:count, inside:count, ready:count, topDy:nullable(pixels),
    bottomDy:nullable(pixels), interrupted:count, lost:count, relit:count, wrongFirst:count,
    offTarget:count, blank:count, maxGap:count, medianPx:nullable(count), caution:label(cautions),
    engine, changedDuringTrial:flag, personal:optional(nullable(personal)), balanced:optional(flag),
    confirm:optional(oneOf('wink','blink')), blinkMs:count, headMotion:optional(nullable(motion)),
    comparison:optional(nullable(record({tested:count, changed:count, off:nullable(count), on:nullable(count), worse:flag}))),
    gridCheck:optional(record({tested:count,previous:nullable(count),current:nullable(count),worse:flag,
      words:optional(list(list(nullable(count),2),8))})),
    v41:optional(record({tested:count,previous:nullable(count),current:nullable(count),worse:flag,
      words:optional(list(list(nullable(count),2),8))})),
    reviewCheck:optional(record({tested:count,previous:nullable(count),current:nullable(count),worse:flag,
      words:optional(list(list(nullable(count),2),8))})),
    centerCheck:optional(record({tested:count,previous:nullable(count),current:nullable(count),worse:flag,
      words:optional(list(list(nullable(count),2),8))})),
    automatic:optional(nullable(record({previous:optional(engine), engine, axes:optional(list(engine,2)),
      rejected:optional(flag), corrected:flag, motion:optional(nullable(motion))})))
  })
  const report = record({mode:oneOf('grid'), ...counts, readingLocks:count, extraBlinks:count,
    groups:record({left:group, right:group, top:group, bottom:group, text:group, letter:group,
      A:group, B:group, C:group, D:group, translation:optional(group)}),
    recommendation:oneOf('none','blink','left','right','top','bottom','full'), advice, measurements})

  function complete(input) {
    const out = report(input)
    const {rows} = out.measurements
    check(out.total === 8)
    for (const outcome of ['hit','wrong','noLock','unconfirmed']) {
      check(out[outcome === 'hit' ? 'hits' : outcome] === rows.filter(r => r.outcome === outcome).length)
    }
    for (const goal of [0,1,2,3]) {
      const visits = rows.filter(r => r.goal === goal)
      check(visits.length === 2 && visits.filter(r => r.kind === '英文').length === 1)
    }
    return out
  }

  root.EyeArchive = Object.freeze({
    sanitize(input) {
      try { return complete(input) } catch { return null }
    },
    save(input) {
      try {
        const raw = JSON.stringify({kind, version, report:complete(input)})
        if (raw.length > limit) return false
        // Atomic replacement: leave the last good report intact on quota errors.
        root.localStorage.setItem(key, raw)
        return true
      } catch { return false }
    },
    load() {
      try {
        const raw = root.localStorage.getItem(key)
        if (!raw || raw.length > limit) return null
        const entry = JSON.parse(raw)
        if (entry?.kind !== kind || entry.version !== version) return null
        return complete(entry.report)
      } catch { return null }
    },
    clear() {
      try {
        root.localStorage.removeItem(key)
        return true
      } catch { return false }
    }
  })
})(window)
