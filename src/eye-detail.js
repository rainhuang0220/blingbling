// Refine the two iris estimates using only the current eye patches. Coordinates
// follow the original frame, projected onto each eye's corner-to-corner axis.
const EyeDetail = (() => {
  'use strict'
  // This factory is shared verbatim with the worker and must be self-contained.
  function create() {
    const clamp = (x) => Math.max(0, Math.min(1, x))
    const patch =
      typeof document === 'undefined' ? new OffscreenCanvas(224, 112) : document.createElement('canvas')
    patch.width = 224
    patch.height = 112
    const ctx = patch.getContext('2d', { willReadFrequently: true })
    const hist = new Uint32Array(256)
    let stopped = false
    function measure(video, f) {
      const fail = { darkX: 0, darkY: 0, quality: 0, eyePixels: 0 }
      if (stopped || !ctx || !video || !f || f.length < 478) return fail
      const w = video.videoWidth ?? video.width,
        h = video.videoHeight ?? video.height
      if (!(w > 0 && h > 0)) return fail
      const width = (a, b) => Math.hypot((f[b].x - f[a].x) * w, (f[b].y - f[a].y) * h)
      const left = width(33, 133),
        right = width(362, 263),
        small = Math.min(left, right)
      if (!Number.isFinite(small)) return fail
      fail.eyePixels = small
      if (small < 18 || Math.max(left, right) > small * 1.65 || Math.max(left, right) > w * 0.38)
        return fail
      function area(a, b, iris, upper, lower, d) {
        const ox = f[a].x * w,
          oy = f[a].y * h,
          ux = (f[b].x * w - ox) / d,
          uy = (f[b].y * h - oy) / d
        const relY = (i) => ((f[i].y * h - oy) * ux - (f[i].x * w - ox) * uy) / d
        const ix = f[iris].x * w,
          iy = f[iris].y * h
        const px = ((ix - ox) * ux + (iy - oy) * uy) / d,
          py = relY(iris)
        const top = relY(upper),
          bottom = relY(lower)
        if (
          !(
            px > 0.12 &&
            px < 0.88 &&
            bottom - top > 0.12 &&
            py > top - 0.04 &&
            py < bottom + 0.04 &&
            Math.abs(py) < 0.35
          )
        )
          return null
        const r = Math.ceil(0.39 * d),
          sx = Math.floor(ix) - r,
          sy = Math.floor(iy) - r
        if (sx < 0 || sy < 0 || sx + 2 * r > w || sy + 2 * r > h) return null
        const n = Math.min(112, 2 * r),
          step = (2 * r) / n
        return { ox, oy, ux, uy, px, py, top, bottom, r, sx, sy, n, step, d }
      }
      function pupil({ ox, oy, ux, uy, px, py, top, bottom, sx, sy, n, step, d }, rgba, stride, offset) {
        hist.fill(0)
        let count = 0,
          core = 0,
          glare = 0,
          coreSum = 0,
          edge = 0
        // First estimate the local tonal range and check for glare or lost focus.
        // The second pass uses a soft dark-pixel threshold near the iris prior.
        let cutoff = 0,
          span = 0,
          sxw = 0,
          syw = 0,
          sum = 0
        for (let pass = 0; pass < 2; pass++) {
          for (let j = 0; j < n; j++) {
            let prev = -1
            const dy = (sy + (j + 0.5) * step - oy) / d
            for (let i = 0; i < n; i++) {
              const dx = (sx + (i + 0.5) * step - ox) / d
              const x = dx * ux + dy * uy,
                y = dy * ux - dx * uy
              if (x < 0.07 || x > 0.93 || y < top + 0.012 || y > bottom - 0.012) continue
              const k = 4 * (j * stride + offset + i),
                lum = (77 * rgba[k] + 150 * rgba[k + 1] + 29 * rgba[k + 2]) >> 8
              const r2 = (x - px) ** 2 + (y - py) ** 2
              if (!pass) {
                count++
                hist[lum]++
                if (prev >= 0) edge = Math.max(edge, Math.abs(prev - lum))
                prev = lum
                if (r2 < 0.013) {
                  core++
                  coreSum += lum
                  if (lum > 243) glare++
                }
              } else if (r2 < 0.045 && lum < cutoff) {
                const weight = (1 - r2 / 0.045) * clamp((cutoff - lum) / span)
                sum += weight
                sxw += x * weight
                syw += y * weight
              }
            }
          }
          if (!pass) {
            if (count < 36 || core < 7 || glare / core > 0.15) return null
            function quantile(q) {
              let total = 0
              for (let i = 0; i < 256; i++) if ((total += hist[i]) >= q * count) return i
              return 255
            }
            const low = quantile(0.07),
              high = quantile(0.82)
            span = high - low
            // An edge much broader than a fraction of the eye width is
            // unreliable, especially when the eyes occupy only a few pixels.
            if (
              span < 30 ||
              high - coreSum / core < 20 ||
              edge < Math.max(10, span * Math.min(0.3, (6.5 * step) / d))
            )
              return null
            cutoff = low + Math.min(40, span * 0.35)
          }
        }
        if (sum < core * 0.045) return null
        const x = sxw / sum,
          y = syw / sum,
          shift = Math.hypot(x - px, y - py)
        if (shift > 0.127) return null
        const quality =
          clamp((span - 22) / 74) *
          clamp((edge - 6) / 22) *
          clamp((d - 14) / 16) *
          clamp((0.15 - glare / core) / 0.105) *
          clamp((0.13 - shift) / 0.06)
        return { x, y, quality }
      }
      try {
        const a = area(33, 133, 468, 159, 145, left),
          b = area(362, 263, 473, 386, 374, right)
        if (!a || !b) return fail
        // Put only the two eye crops next to each other for a single readback.
        ctx.drawImage(video, a.sx, a.sy, 2 * a.r, 2 * a.r, 0, 0, a.n, a.n)
        ctx.drawImage(video, b.sx, b.sy, 2 * b.r, 2 * b.r, a.n, 0, b.n, b.n)
        const stride = a.n + b.n,
          rgba = ctx.getImageData(0, 0, stride, Math.max(a.n, b.n)).data
        const l = pupil(a, rgba, stride, 0),
          r = pupil(b, rgba, stride, a.n)
        if (!l || !r) return fail
        return {
          darkX: (l.x + r.x) / 2,
          darkY: (l.y + r.y) / 2,
          quality: Math.min(l.quality, r.quality),
          eyePixels: small,
        }
      } catch {
        return fail
      } finally {
        ctx.clearRect(0, 0, 224, 112)
        hist.fill(0)
      }
    }
    function close() {
      stopped = true
      patch.width = patch.height = 0
      hist.fill(0)
    }
    return { measure, close }
  }

  // A session owns a single backend. Do not queue frames while processing,
  // re-use a previous gaze sample or let a late frame cross an exit/resize.
  async function openPipeline(signal) {
    signal?.throwIfAborted()
    let worker,
      model,
      detail,
      stopped = false,
      busy = false,
      last = -Infinity,
      stale = 0,
      cancel
    try {
      if (
        typeof Worker === 'function' &&
        typeof createImageBitmap === 'function' &&
        typeof OffscreenCanvas === 'function' &&
        window.openEyeWorker
      ) {
        worker = await window.openEyeWorker(signal)
      }
      signal?.throwIfAborted()
      if (!worker) await useMain()
      signal?.throwIfAborted()
      signal?.addEventListener('abort', close, { once: true })
    } catch (error) {
      close()
      throw error
    }
    async function useMain() {
      worker?.close()
      worker = null
      const local = await window.openEyeModel(signal)
      if (stopped) return local.close()
      model = local
      detail = create()
    }

    function close() {
      if (stopped) return
      stopped = true
      signal?.removeEventListener('abort', close)
      cancel?.()
      worker?.close()
      detail?.close()
      model?.close()
    }
    // Capture once before crossing the worker boundary. Recycle a late bitmap
    // even when a tab switch or a stalled decoder has cancelled the request.
    function capture(video) {
      return new Promise((resolve, reject) => {
        const abort = () => {
          if (cancel !== abort) return
          cancel = null
          clearTimeout(timer)
          reject(new Error('Eye capture interrupted'))
        }
        const timer = setTimeout(abort, 800)
        cancel = abort
        try {
          createImageBitmap(video).then((bitmap) => {
            if (cancel !== abort) {
              bitmap.close()
              return
            }
            clearTimeout(timer)
            cancel = null
            resolve(bitmap)
          }, abort)
        } catch {
          abort()
        }
      })
    }
    async function detect(video, time) {
      if (stopped || busy || !Number.isFinite(time) || time <= last) return null
      const width = video.videoWidth ?? video.width,
        height = video.videoHeight ?? video.height
      if (!(width > 0 && height > 0)) return null
      last = time
      busy = true
      const started = performance.now()
      try {
        let data
        if (worker) {
          let image
          try {
            image = await capture(video)
            if (stopped || image.width !== width || image.height !== height) return null
            data = await worker.detect(image, time)
          } catch {
            // A backend failure never reruns inference on a different frame
            // with the same timestamp. Resume with a fresh main-thread frame.
            if (!stopped) await useMain()
            return null
          } finally {
            image?.close()
          }
        } else {
          const result = model.detectForVideo(video, time)
          const fine = detail.measure(
            video,
            result.faceLandmarks.length === 1 ? result.faceLandmarks[0] : null,
          )
          data = { result, fine }
        }
        if (
          stopped ||
          width !== (video.videoWidth ?? video.width) ||
          height !== (video.videoHeight ?? video.height)
        )
          return null
        // A worker can keep responding after the usable frame window, yet
        // before its hard timeout. Avoid an endless stream of discarded frames.
        if (performance.now() - started > 280) {
          if (worker && ++stale >= 3) await useMain()
          return null
        }
        stale = 0
        return { result: data.result, fine: data.fine }
      } finally {
        busy = false
      }
    }
    return {
      detect,
      close,
      get backend() {
        return worker ? 'worker' : 'main'
      },
    }
  }
  return { create, openPipeline }
})()
