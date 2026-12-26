# 第三方组件与离线打包

blingbling 的题库练习和进度管理可独立使用。只有用户主动启动眼控并允许摄像头访问后，在线版才会请求下表中的文件。下载请求会连接 jsDelivr、Google Cloud Storage 和 GitHub，使用浏览器正常的网络连接。摄像头画面、眼部测量值和校准数据仅在浏览器内处理。引擎加载器不会向这些服务提交题库或摄像头内容。

## 眼控依赖

| 文件 | 来源 | 字节数 |
| --- | --- | ---: |
| vision_bundle.mjs | [MediaPipe Tasks Vision 0.10.35](https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/vision_bundle.mjs) | 136,993 |
| vision_wasm_internal.js | [同版本 WASM 加载器](https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm/vision_wasm_internal.js) | 322,044 |
| vision_wasm_internal.wasm | [同版本 WASM 二进制](https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm/vision_wasm_internal.wasm) | 11,153,617 |
| face_landmarker.task | [Google Face Landmarker float16 v1](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) | 3,758,596 |
| blingbling-gaze-v0.0.2.json | [WebEyeTrack 模型和适配程序](https://github.com/rainhuang0220/blingbling/releases/download/v0.0.2/blingbling-gaze-v0.0.2.json) | 2,764,997 |

五个文件的总大小约为 18.1 MB。浏览器和打包工具共用 [src/vision.js](../src/vision.js) 中的长度和 SHA-256 清单。若校验失败，浏览器不会执行相应文件。源码版和轻量版若因跨域策略或网络问题无法获取可选的 WebEyeTrack 附件，可使用 MediaPipe 定位。重新开启眼控时，当前页面会复用已验证的文件并新建检测器。

MediaPipe 由 Google 和 MediaPipe 贡献者开发。项目附带 [Apache 2.0 许可证及上游声明](Apache-2.0.txt)，也可查阅 [MediaPipe 上游许可](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE)。Face Landmarker 模型包由 Google 发布，详见 [Google AI Edge 模型说明](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker)。blingbling 自有代码的许可证不改变第三方文件各自的许可。发布源代码时请将模型、缓存和含有第三方资源的离线 HTML 留在仓库之外。

## WebEyeTrack 与 TensorFlow.js

[WebEyeTrack](https://github.com/RedForestAI/WebEyeTrack/tree/b1fbbaeb0118ae399236177db0ce7d4efaddbdfe/js) 的 BlazeGaze 模型、眼部图像处理和校准代码使用[上游 MIT 许可](https://github.com/RedForestAI/WebEyeTrack/blob/b1fbbaeb0118ae399236177db0ce7d4efaddbdfe/LICENSE)。本项目复用同一帧的 MediaPipe 关键点，在内存中载入预训练权重。校准在本机进行。附件包含独立的特征提取脚本和 CPU 校准脚本，两者都带有上游版权及第三方声明。

运行时使用 [TensorFlow.js 4.22.0](https://github.com/tensorflow/tfjs/tree/tfjs-v4.22.0) 及其 WASM 后端。加载器已修改，使 WASM 直接读取内嵌字节。详见 [Apache 2.0](Apache-2.0.txt) 和 [TFJS Layers 许可](../tools/gaze/tfjs-layers.LICENSE)。ml-matrix 和其他随包代码的许可也包含在相应脚本中。项目源码与模型附件分开发行。常规打包只需要已校验的附件。

维护者可从固定的上游版本重建模型附件。以下步骤会下载构建依赖和上游源码，按 [SHA-256 清单](../tools/gaze/upstream.sha256) 校验输入。输出路径须位于仓库之外且尚不存在。

```sh
npm ci --ignore-scripts --prefix tools/gaze
python3 tools/gaze/fetch.py
node tools/gaze/build.cjs ../blingbling-gaze-v0.0.2.json
```

## 生成个人离线副本

在项目根目录使用 Python 3 运行以下命令。打包器只使用标准库，缺少的文件将从上表中的固定地址下载并校验。

```sh
python3 tools/offline.py --cache ../blingbling-cache --output ../blingbling-offline.html
```

缓存目录中应直接存放上表里的五个文件。已有缓存时，可使用以下命令禁止打包过程发起网络请求。

```sh
python3 tools/offline.py --offline --cache ../blingbling-cache -o ../blingbling-offline.html
```

如果校验失败，请核对报错中的单个文件和清单。移开损坏的缓存文件，再执行第一条命令重新下载。打包工具会内联应用脚本、样式、SVG 图标和经过校验的眼控资源。离线文件内含第三方声明及许可证，无需联网加载眼控引擎。建议在支持 WebAssembly、Web Crypto 和 DecompressionStream 的新版 Chrome 中打开。

打包过程只读取项目文件和指定缓存。浏览器里的个人题库和进度需要单独导出并在新页面中恢复。
