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
    }
  };
  const embedded = /* OFFLINE_PAYLOAD */ null;
  window.offlineVision = embedded !== null;
  let runtime, verified;
  let pending = Promise.resolve();

  async function unpack(data) {
    const raw = atob(data);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function load(key, signal) {
    const {url, size, sha256} = assets[key];
    let bytes;
    if (embedded) {
      bytes = await unpack(embedded[key]);
    } else {
      const response = await fetch(url, {
        signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'force-cache'
      });
      if (!response.ok) throw new Error(key + ' HTTP ' + response.status);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const actual = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    if (bytes.length !== size || actual !== sha256) throw new Error(key + ' 文件校验失败');
    return [key, bytes];
  }

  async function loadAll() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 50000);
    try {
      const entries = await Promise.all(Object.keys(assets).map(key => load(key, controller.signal)));
      return Object.fromEntries(entries);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async function create() {
    if (!window.crypto?.subtle || typeof WebAssembly === 'undefined' ||
        (embedded && typeof DecompressionStream === 'undefined')) {
      throw new Error('眼控需要支持 WebAssembly 和 Web Crypto 的新版浏览器。');
    }
    // Verify all four inputs before executing any downloaded JavaScript.
    if (!verified) verified = await loadAll();
    const urls = [];
    function localURL(data, type) {
      const url = URL.createObjectURL(new Blob([data], {type}));
      urls.push(url);
      return url;
    }
    let wasmLoaderPath;
    try {
      if (!runtime) runtime = await import(localURL(verified.library, 'text/javascript'));
      wasmLoaderPath = localURL(verified.loader, 'text/javascript');
      const wasmBinaryPath = localURL(verified.wasm, 'application/wasm');
      return await runtime.FaceLandmarker.createFromOptions(
        {wasmLoaderPath, wasmBinaryPath},
        {
          baseOptions: {modelAssetBuffer: verified.model.slice(), delegate: 'CPU'},
          runningMode: 'VIDEO',
          numFaces: 2,
          outputFaceBlendshapes: true,
        }
      );
    } finally {
      if (wasmLoaderPath) {
        for (const script of Array.from(document.scripts)) {
          if (script.src === wasmLoaderPath) script.remove();
        }
      }
      for (const url of urls) URL.revokeObjectURL(url);
    }
  }

  // MediaPipe briefly shares ModuleFactory while loading its WASM script.
  // Serialize starts but return a fresh closable detector to every session.
  window.openEyeModel = () => {
    const current = pending.then(create);
    pending = current.then(() => {}, () => {});
    return current;
  };
})();
