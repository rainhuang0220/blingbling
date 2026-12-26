// The offline builder reads the manifest below as JSON. Keep both modes on
// the same pinned files. Nothing loads until the user explicitly starts eye mode.
(() => {
  'use strict';
  const assets = {
    "library": {
      "url": "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/vision_bundle.mjs",
      "size": 136993,
      "sha256": "55d7ab624fbb70dcc5adc4ae6d7ea9cfcb569139d3dbfbf2b1deafcb966bc0fe"
    },
    "loader": {
      "url": "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm/vision_wasm_internal.js",
      "size": 322044,
      "sha256": "e7fd9858e8e8f221d9b96eddc11f8e077f263e0b7bbd79d3cbe882b134274f8c"
    },
    "wasm": {
      "url": "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm/vision_wasm_internal.wasm",
      "size": 11153617,
      "sha256": "6a5c64584c2ab61c763b6e204afbdbc7ce1caf7f5216187322bca8df94f646bc"
    },
    "model": {
      "url": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
      "size": 3758596,
      "sha256": "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff"
    },
    "gaze": {
      "url": "https://github.com/rainhuang0220/blingbling/releases/download/v0.0.2/blingbling-gaze-v0.0.2.json",
      "size": 2764997,
      "sha256": "c51c40b5a287846a56491eda154b21530c8dbf2dd4feb1fe43e87123ddc1b8b3"
    }
  };
  let embedded = /* OFFLINE_PAYLOAD */ null;
  window.offlineVision = embedded !== null;
  let verified, loading;
  let pending = Promise.resolve();

  async function unpack(data, signal) {
    const raw = atob(data);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'), { signal });
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function load(key, signal) {
    const { url, size, sha256 } = assets[key];
    let bytes;
    if (embedded) {
      bytes = await unpack(embedded[key], signal);
    } else {
      try {
        const response = await fetch(url, {
          signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'force-cache',
        });
        if (!response.ok) throw new Error(key + ' HTTP ' + response.status);
        bytes = new Uint8Array(await response.arrayBuffer());
      } catch (err) {
        // Some browsers block cross-origin downloads from release pages.
        // In online mode the landmark tracker can still work on its own.
        signal.throwIfAborted();
        if (key === 'gaze') return [key, null];
        throw err;
      }
    }
    signal.throwIfAborted();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    signal.throwIfAborted();
    const actual = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
    if (bytes.length !== size || actual !== sha256) throw new Error(key + ' 文件校验失败');
    if (key === 'gaze') {
      // The checksum covers both programs. Decode only after verification.
      const { runtime, adapter } = JSON.parse(new TextDecoder().decode(bytes));
      if (typeof runtime !== 'string' || typeof adapter !== 'string')
        throw new Error('WebEyeTrack 文件格式错误');
      const script = (body) => new Blob([body], { type: 'text/javascript' });
      return [key, { runtime: script(runtime), adapter: script(adapter) }];
    }
    // An immutable Blob can be shared with each new worker by reference.
    // Do not transfer the only copy of the verification cache to a worker.
    const type =
      key === 'wasm'
        ? 'application/wasm'
        : key === 'model'
          ? 'application/octet-stream'
          : 'text/javascript';
    return [key, new Blob([bytes], { type })];
  }

  async function loadAll(controller) {
    const timer = setTimeout(() => controller.abort(), 50000);
    try {
      const entries = await Promise.all(Object.keys(assets).map((key) => load(key, controller.signal)));
      return Object.fromEntries(entries);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async function verifiedFiles(signal) {
    signal?.throwIfAborted();
    if (
      !window.crypto?.subtle ||
      typeof WebAssembly === 'undefined' ||
      (embedded && typeof DecompressionStream === 'undefined')
    ) {
      throw new Error('眼控需要支持 WebAssembly 和 Web Crypto 的新版浏览器。');
    }
    if (verified) return verified;

    // Share startup work, but cancel all downloads as soon as their last
    // consumer exits. An earlier session must never clear a replacement load.
    if (!loading) {
      const job = { controller: new AbortController(), users: 0 };
      loading = job;
      job.ready = loadAll(job.controller)
        .then((files) => {
          if (loading === job) {
            verified = files;
            embedded = null;
          }
          return files;
        })
        .finally(() => {
          if (loading === job) loading = null;
        });
    }
    const job = loading;
    job.users++;
    let cancel;
    try {
      if (!signal) return await job.ready;
      const aborted = new Promise((_, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
      });
      return await Promise.race([job.ready, aborted]);
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (--job.users === 0 && loading === job) {
        loading = null;
        job.controller.abort();
      }
    }
  }

  async function runModule(blob, signal) {
    signal?.throwIfAborted();
    const url = URL.createObjectURL(blob);
    try {
      await import(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    signal?.throwIfAborted();
  }

  // The CPU calibrator consumes cached features on the UI thread, even
  // if a worker runs the encoder. Both paths use the same verified bytes.
  async function gazeFiles(signal) {
    const { gaze } = await verifiedFiles(signal);
    if (gaze && !window.BlingGazeFit) await runModule(gaze.adapter, signal);
    return gaze;
  }

  window.openGazeRuntime = async (signal) => {
    const gaze = await gazeFiles(signal);
    if (!gaze) return null;
    if (!window.WebEyeEval) await runModule(gaze.runtime, signal);
    await window.WebEyeEval.init({ backend: 'wasm' });
    window.WebEyeEval.reset();
    return window.WebEyeEval;
  };

  // This factory also runs in a dedicated worker. Its only inputs are verified
  // bytes. Blob URLs are created and revoked in the same execution context.
  async function createDetector(files, signal) {
    signal?.throwIfAborted();
    const urls = [];
    function localURL(data) {
      const url = URL.createObjectURL(data);
      urls.push(url);
      return url;
    }
    let wasmLoaderPath;
    try {
      if (!createDetector.runtime) createDetector.runtime = await import(localURL(files.library));
      signal?.throwIfAborted();
      wasmLoaderPath = localURL(files.loader);
      const wasmBinaryPath = localURL(files.wasm);
      const modelAssetBuffer = new Uint8Array(await files.model.arrayBuffer());
      signal?.throwIfAborted();
      const detector = await createDetector.runtime.FaceLandmarker.createFromOptions(
        { wasmLoaderPath, wasmBinaryPath },
        {
          baseOptions: { modelAssetBuffer, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numFaces: 2,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        }
      );
      // A native detector initializing on the main thread cannot be interrupted.
      // Close it before returning if eye mode was cancelled in the meantime.
      if (signal?.aborted) {
        detector.close();
        signal.throwIfAborted();
      }
      return detector;
    } finally {
      if (wasmLoaderPath && typeof document !== 'undefined') {
        for (const script of Array.from(document.scripts)) {
          if (script.src === wasmLoaderPath) script.remove();
        }
      }
      for (const url of urls) URL.revokeObjectURL(url);
    }
  }

  // MediaPipe briefly shares ModuleFactory while loading its WASM script.
  // Serialize starts but return a fresh closable detector to every session.
  window.openEyeModel = (signal) => {
    const current = pending
      .then(() => verifiedFiles(signal))
      .then((files) => createDetector(files, signal));
    pending = current.then(
      () => {},
      () => {}
    );
    return current;
  };

  // Keep the detector and pixel refinement on exactly the same immutable
  // frame. A full camera frame is never returned to the UI thread or stored.
  function workerMain(createDetector, createDetail) {
    let model, detail, gaze, failures=0;
    self.onmessage = async ({ data }) => {
      const { image, time } = data;
      try {
        if (data.files) {
          model = await createDetector(data.files);
          detail = createDetail();
          if (data.runtime) {
            const url=URL.createObjectURL(data.runtime);
            try {
              importScripts(url);
              await self.WebEyeEval.init({backend:'wasm'});
              gaze = self.WebEyeEval;
            } catch { gaze = null; }
            finally { URL.revokeObjectURL(url); }
          }
          self.postMessage({ ready: true, neural:!!gaze });
          return;
        }
        const result = model.detectForVideo(image, time);
        const { faceLandmarks, faceBlendshapes } = result;
        const fine = detail.measure(image, faceLandmarks.length === 1 ? faceLandmarks[0] : null);
        if (data.reduced && gaze) {
          gaze.dispose();
          gaze=null;
        }
        if (gaze && faceLandmarks.length === 1) {
          try {
            const features = await gaze.extract(image, result, {live:true,subpixel:!!data.subpixel});
            if (features) {
              fine.embedding = Float32Array.from(features);
              fine.neural = gaze.predict(features);
            }
            failures = 0;
          } catch {
            if (++failures >= 3) gaze = null;
          }
        }
        fine.networkActive=!!gaze;
        self.postMessage({ time, result: { faceLandmarks, faceBlendshapes }, fine });
      } catch {
        self.postMessage({ failed: true });
      } finally {
        image?.close();
      }
    };
  }

  // Classic Blob workers also work in a self-contained file:// build. Keep
  // only one outstanding call and reject replies from a different frame.
  window.openEyeWorker = async (signal) => {
    const files = await verifiedFiles(signal);
    signal?.throwIfAborted();
    const source = [
      "'use strict';(",
      workerMain.toString(),
      ')(',
      createDetector.toString(),
      ',',
      EyeDetail.create.toString(),
      ');',
    ];
    let url,
      worker,
      request,
      stopped = false;
    function close() {
      if (stopped) return;
      stopped = true;
      worker?.terminate();
      if (request) {
        clearTimeout(request.timer);
        request.reject(new Error('Eye worker stopped'));
        request = null;
      }
    }
    function send(data, transfer, timeout) {
      return new Promise((resolve, reject) => {
        if (stopped || request) throw new Error('Eye worker unavailable');
        request = { resolve, reject, time: data.time, timer: setTimeout(close, timeout) };
        try {
          worker.postMessage(data, transfer);
        } catch {
          close();
        }
      });
    }
    try {
      url = URL.createObjectURL(new Blob(source, { type: 'text/javascript' }));
      signal?.addEventListener('abort', close, { once: true });
      worker = new Worker(url);
      worker.onerror = (event) => {
        event.preventDefault();
        close();
      };
      worker.onmessageerror = close;
      worker.onmessage = ({ data }) => {
        if (!request) return;
        if (
          data?.failed ||
          data?.time !== request.time ||
          (request.time === undefined ? !data?.ready : !data?.result || !data?.fine)
        ) {
          close();
          return;
        }
        clearTimeout(request.timer);
        request.resolve(data);
        request = null;
      };
      const gaze = await gazeFiles(signal).catch(() => null);
      signal?.throwIfAborted();
      const { library, loader, wasm, model } = files;
      await send({ files: { library, loader, wasm, model }, runtime: gaze?.runtime }, [], 9000);
      signal?.throwIfAborted();
      return { detect: (image, time, reduced=false, subpixel=false) => send({ image, time, reduced, subpixel }, [image], 1000), close };
    } catch {
      close();
      signal?.throwIfAborted();
      return null;
    } finally {
      signal?.removeEventListener('abort', close);
      if (url) URL.revokeObjectURL(url);
    }
  };
})();
