// Eight prompted trials. This module receives only option numbers and elapsed
// time from the host. No images, gaze coordinates or quiz content are needed.
;(function (root) {
  'use strict'
  const order = [0, 1, 2, 3, 1, 0, 3, 2]
  const readingMs = 1050
  const answerMs = 7000
  const isOption = (i) => Number.isInteger(i) && i >= 0 && i <= 3

  function counts(rows) {
    const delays = rows
      .map((r) => r.lockMs)
      .filter(Number.isFinite)
      .sort((a, b) => a - b)
    const n = delays.length
    const tally = (name) => rows.filter((r) => r.outcome === name).length
    return {
      total: rows.length,
      hits: tally('hit'),
      wrong: tally('wrong'),
      noLock: tally('noLock'),
      unconfirmed: tally('unconfirmed'),
      medianLockMs: n ? Math.round((delays[(n - 1) >> 1] + delays[n >> 1]) / 2) : null,
    }
  }

  // Compare equal-sized groups only after the entire run. A single miss in
  // four trials does not justify changing a working calibration.
  function suggest(all, groups, readingLocks) {
    if (all.total < order.length) return ['none', '完成 8 次试选后再比较各组表现。']
    if (all.unconfirmed >= 2 && all.unconfirmed >= all.wrong + all.noLock) {
      return ['blink', '目标能锁定，但多次未确认。选项边框变蓝后慢眨，必要时调整眨眼灵敏度。']
    }
    const misses = (group) => group.wrong + group.noLock
    const dx = misses(groups.right) - misses(groups.left)
    const dy = misses(groups.top) - misses(groups.bottom)
    if (Math.abs(dx) >= 2 && Math.abs(dx) >= Math.abs(dy)) {
      return dx > 0
        ? ['right', '右侧漏选或误选较多，建议单独校准右侧，再试一次。']
        : ['left', '左侧漏选或误选较多，建议单独校准左侧，再试一次。']
    }
    if (Math.abs(dy) >= 2) {
      return dy > 0
        ? ['top', '上方漏选或误选较多，建议单独校准上方，再试一次。']
        : ['bottom', '下方漏选或误选较多，建议单独校准下方，再试一次。']
    }
    if (groups.letter.total && misses(groups.text) - misses(groups.letter) >= 2) {
      return ['full', '看选项文字时较难锁定。建议完整校准，留意靠近中间的四个点。']
    }
    if (misses(all) >= 2) return ['full', '请检查光线和坐姿，再做一次完整校准。']
    if (readingLocks >= 2) return ['none', '读题时出现多次锁定，可以试试静读模式。']
    return ['none', '本轮没有明显的方向偏差。换位置后可再试一次。']
  }

  class EyeTrials {
    #rows = []
    #time = -Infinity
    #lockMs = null
    #earlyLock = -1
    #readingLocks = 0
    #extraBlinks = 0

    constructor(mode, now, translations=false, balanced=false) {
      if (mode !== 'grid') throw new RangeError('Unsupported eye mode')
      if (!Number.isFinite(now)) throw new TypeError('Expected a monotonic timestamp in milliseconds')
      this.mode = mode
      this.translations = translations
      this.balanced=translations && balanced
      this.#time = now
      this.#start(now)
    }

    #start(now) {
      const index = this.#rows.length
      const readyAt = now + readingMs
      this.current =
        index === order.length
          ? null
          : Object.freeze({
              index,
              goal: this.balanced?[0,3,1,2,3,0,2,1][index]:order[index],
              target: this.balanced?([0,3,4,7].includes(index)?'text':'translation'):index < 4 ? 'text' : this.translations ? 'translation' : 'letter',
              readyAt,
              deadline: readyAt + answerMs,
            })
      this.#lockMs = null
      this.#earlyLock = -1
      this.extended = false
    }

    extendPreview(ms) {
      const t=this.current
      if(!this.balanced || !t || this.extended || this.#time>=t.readyAt ||
          !Number.isInteger(ms) || ms<=0 || ms>550)return false
      this.current=Object.freeze({...t,readyAt:t.readyAt+ms,deadline:t.deadline+ms})
      this.extended=true
      return true
    }

    #settle(now, selected) {
      const { goal, target } = this.current
      const outcome =
        selected == null
          ? this.#lockMs == null
            ? 'noLock'
            : 'unconfirmed'
          : selected === goal
            ? 'hit'
            : 'wrong'
      const result = Object.freeze({ goal, selected, outcome, lockMs: this.#lockMs })
      this.#rows.push({ goal, target, outcome, lockMs: this.#lockMs })
      // Do not backfill unseen trials after dropped frames or a paused tab.
      this.#start(now)
      return result
    }

    // A late blink belongs to the expired prompt, never to its successor.
    tick(now) {
      if (!this.current || !Number.isFinite(now) || now < this.#time) return null
      this.#time = now
      return now >= this.current.deadline ? this.#settle(now, null) : null
    }

    // lock identifies the card under the fixation. blink is a one-frame
    // pulse for a slow blink without a locked option.
    observe(now, { lock = -1, blink = false } = {}) {
      const timeout = this.tick(now)
      if (timeout || !this.current || now !== this.#time) return timeout
      if (blink) this.#extraBlinks++
      const { goal, readyAt } = this.current
      if (now < readyAt) {
        if (isOption(lock) && lock !== this.#earlyLock) this.#readingLocks++
        this.#earlyLock = lock
      } else if (lock === goal && this.#lockMs == null) {
        this.#lockMs = Math.round(now - readyAt)
      }
      return null
    }

    // Call this only for confirmed blink selections, never mouse clicks.
    choose(i, now) {
      const timeout = this.tick(now)
      if (timeout || !this.current || now !== this.#time || !isOption(i)) return timeout
      if (now < this.current.readyAt) {
        this.#extraBlinks++
        return null
      }
      return this.#settle(now, i)
    }

    // Anonymous aggregates only. No sample sequence, timestamps or per-user ID.
    summary() {
      const group = (predicate) => counts(this.#rows.filter(predicate))
      const groups = {
        left: group((r) => r.goal % 2 === 0),
        right: group((r) => r.goal % 2 === 1),
        top: group((r) => r.goal < 2),
        bottom: group((r) => r.goal >= 2),
        text: group((r) => r.target === 'text'),
        letter: group((r) => r.target === 'letter'),
      }
      for (let i = 0; i < 4; i++) groups['ABCD'[i]] = group((r) => r.goal === i)
      if(this.translations)groups.translation = group(r=>r.target==='translation')
      const all = counts(this.#rows)
      const [recommendation, advice] = suggest(all, groups, this.#readingLocks)
      return {
        mode: this.mode,
        ...all,
        readingLocks: this.#readingLocks,
        extraBlinks: this.#extraBlinks,
        groups,
        recommendation,
        advice,
      }
    }
  }

  root.EyeTrials = EyeTrials
  if (typeof module === 'object' && module.exports) module.exports = EyeTrials
})(globalThis)
