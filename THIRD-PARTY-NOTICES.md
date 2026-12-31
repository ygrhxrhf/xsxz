# 第三方代码与许可

## Infinite Reader

`src/renderer/pages/` 下的 `realBookLeafSim.ts`、`realBookLeafMesh.ts`、
`realBookPaperMaterial.ts`、`realBookGutterFold.ts`、`realBookPhoneCurl.ts`、
`realBookCaseBinding.ts` 源自 Infinite Reader（https://github.com/dracohu2025-cloud/infinite-reader）
的 `web/src/engine/` 同名模块；`realBookBookModel.ts` 源自其
`web/src/engine/book.ts`（书体、静态页、书垛、开合、飞页、落定），
`realBookStack.ts` / `realBookCover.ts` / `realBookDesk.ts` 分别源自
`stack.ts` / `cover.ts` / `desk.ts`；`referenceBook/` 下的 `layout.ts` /
`pageRender.ts` / `types.ts` / `annotations.ts` / `typography.ts` /
`imageFootnotes.ts` / `fontCatalog.ts` / `noteFontCatalog.ts` 源自
`web/src/book/` 同名模块（`pageRender` 已接入页面纹理，`layout.paginate` 已接管 WebGL 真实书籍分页）。以上均按 Apache License 2.0 使用并修改：

- 文件改名并接入 spbf 的真实书籍场景；
- 书壳改由 `CaseBinding` 接在封面/后书板之间，书垛与书页改为从桌面向上堆叠；
  书板改用 `RoundedBoxGeometry`；
- 书体与飞页就是上游的 `BookModel` + `LeafSim` PBD 解算；
- 纸底色改为 `uPaperTint` uniform（spbf 的页面纹理已带纸色），中缝压暗改为
  `uGutter`（spbf 的页面纹理已画中缝）；
- 默认空白贴图从 Canvas 改为 DataTexture，模块在无 canvas 环境也能导入；
- `referenceBook/i18n.ts` 与 `noteMarkdown` 的最小替身只保留书页排版用到的中文串/类型。

许可全文见 `third_party/infinite-reader/LICENSE`，上游署名见
`third_party/infinite-reader/NOTICE`。

`src/renderer/pages/atlas/` 下的 `catalog.ts`、`terrainView.ts`、`mapStyle.ts`、
`hydrology.ts`、`types.ts` 及其测试源自 Infinite Reader 的 `web/src/atlas/` 与
`shared/atlas.ts`，`AtlasMap.vue` 由其 `web/src/ui/AtlasMap.tsx` 改写、
`AtlasDock.vue` 由其 `web/src/ui/AtlasDock.tsx` 改写；同样按
Apache License 2.0 使用并修改（类型改从 `./types` 取、去掉 `.ts` 扩展名、
React 改 Vue、`identifyBookMap` 支持注入地图清单用于测试、接入 spbf 的 BookMapPage 与阅读器）。
`atlas/mapPins.ts` 的范围算法取自其 `shared/textAtlas.ts`，只保留本项目需要的部分。

**书中原图自动识别**：`src/shared/atlas.ts`、`src/main/atlasRecognition.ts`、
`src/main/atlasCities.ts` 与 `resources/atlas-cities.json` 源自其 `shared/atlas.ts`、
`worker/src/atlas/recognition.ts`、`worker/src/atlas/cache.ts` 与
`worker/src/atlas/data/cities.json`，同样按 Apache License 2.0 使用并修改：

- Cloudflare Worker 的路由 / R2 缓存 / 限流换成 Electron 主进程的按书落盘缓存与既有 AI 配置；
- Cloudflare GLM 备用模型没有对应运行时，省略（只用一个模型，参数由本项目配置决定）；
- 用 `noUncheckedIndexedAccess` 下的手写校验替代 zod，保留同一组约束（上限 24 个落点、
  最多校验 64 条候选、`bounds` 与 `imagePoint` 的取值域）；
- 城市库按需从打包资源读取，并支持测试注入。

数据来源与哈希见 `resources/atlas-cities.README.md`。

## 阅读地图数据

`src/renderer/public/atlas/` 的数据沿用 Infinite Reader 的 `web/public/atlas/`：

- `relief/**`：85 张 0–3 级地形瓦片，来自 Mapzen terrain / Tilezen 与 Natural Earth
  land mask；署名与链接见 `src/renderer/public/atlas/README.md`。
- `rivers.json` / `water.json`：Natural Earth 1:10m 物理矢量（公共领域），
  构建方式与哈希见同一份 README。
- 在线高程与详细水系分别来自 Mapzen/AWS Terrarium 与 OpenFreeMap（© OpenMapTiles、
  © OpenStreetMap contributors），界面由 MapLibre 的 attribution 控件显示。

## maplibre-gl

`maplibre-gl@6.15.0` 为 BSD-3-Clause；许可文本见
`third_party/maplibre-gl/LICENSE.txt`。

<!-- 以下为脚本生成的生产依赖许可表，勿手改 -->

## 生产依赖许可表

随包发布的第三方开源组件如下（含打进渲染 bundle 的 vue / naive-ui 等），完整许可文本见安装目录内对应包的 LICENSE 文件与 third_party 目录。

| 组件 | 版本 | 许可 |
| --- | --- | --- |
| @anthropic-ai/sdk | 0.91.1 | MIT |
| @asamuzakjp/css-color | 6.0.7 | MIT |
| @asamuzakjp/dom-selector | 8.3.2 | MIT |
| @aws-sdk/client-bedrock-runtime | 3.1177.0 | Apache-2.0 |
| @aws-sdk/core | 3.981.2 | Apache-2.0 |
| @aws-sdk/credential-provider-env | 3.972.86 | Apache-2.0 |
| @aws-sdk/credential-provider-http | 3.972.88 | Apache-2.0 |
| @aws-sdk/credential-provider-ini | 3.973.32 | Apache-2.0 |
| @aws-sdk/credential-provider-login | 3.972.94 | Apache-2.0 |
| @aws-sdk/credential-provider-node | 3.972.99 | Apache-2.0 |
| @aws-sdk/credential-provider-process | 3.972.86 | Apache-2.0 |
| @aws-sdk/credential-provider-sso | 3.973.30 | Apache-2.0 |
| @aws-sdk/credential-provider-web-identity | 3.972.92 | Apache-2.0 |
| @aws-sdk/eventstream-handler-node | 3.972.43 | Apache-2.0 |
| @aws-sdk/middleware-eventstream | 3.972.39 | Apache-2.0 |
| @aws-sdk/middleware-websocket | 3.972.68 | Apache-2.0 |
| @aws-sdk/nested-clients | 3.998.5 | Apache-2.0 |
| @aws-sdk/signature-v4-multi-region | 3.996.52 | Apache-2.0 |
| @aws-sdk/token-providers | 3.1177.0 | Apache-2.0 |
| @aws-sdk/types | 3.975.1 | Apache-2.0 |
| @aws-sdk/xml-builder | 3.972.43 | Apache-2.0 |
| @aws/lambda-invoke-store | 0.3.0 | Apache-2.0 |
| @babel/helper-string-parser | 7.29.7 | MIT |
| @babel/helper-validator-identifier | 7.29.7 | MIT |
| @babel/parser | 7.29.9 | MIT |
| @babel/runtime | 7.29.15 | MIT |
| @babel/types | 7.29.8 | MIT |
| @bramus/specificity | 2.4.2 | MIT |
| @css-render/plugin-bem | 0.15.14 | MIT |
| @css-render/vue3-ssr | 0.15.14 | MIT |
| @csstools/color-helpers | 6.1.0 | MIT-0 |
| @csstools/css-calc | 3.3.0 | MIT |
| @csstools/css-color-parser | 4.1.10 | MIT |
| @csstools/css-parser-algorithms | 4.0.0 | MIT |
| @csstools/css-syntax-patches-for-csstree | 1.1.7 | MIT-0 |
| @csstools/css-tokenizer | 4.0.0 | MIT |
| @emotion/hash | 0.8.0 | MIT |
| @exodus/bytes | 1.15.1 | MIT |
| @ghostery/adblocker | 2.18.2 | MPL-2.0 |
| @ghostery/adblocker-content | 2.18.2 | MPL-2.0 |
| @ghostery/adblocker-extended-selectors | 2.18.2 | MPL-2.0 |
| @ghostery/url-parser | 1.3.1 | MPL-2.0 |
| @google/genai | 1.52.0 | Apache-2.0 |
| @hono/node-server | 2.1.6 | MIT |
| @jridgewell/sourcemap-codec | 1.5.5 | MIT |
| @juggle/resize-observer | 3.4.0 | Apache-2.0 |
| @mapbox/jsonlint-lines-primitives | 2.0.3 | MIT |
| @mapbox/point-geometry | 1.1.0 | ISC |
| @mapbox/tiny-sdf | 2.3.0 | BSD-2-Clause |
| @mapbox/unitbezier | 1.0.0 | BSD-2-Clause |
| @mapbox/vector-tile | 3.0.0 | BSD-3-Clause |
| @maplibre/geojson-vt | 6.3.3 | ISC |
| @maplibre/maplibre-gl-style-spec | 26.11.0 | ISC |
| @maplibre/mlt | 1.3.0 | (MIT OR Apache-2.0) |
| @maplibre/vt-pbf | 4.3.3 | MIT |
| @mariozechner/pi-agent-core | 0.73.1 | MIT |
| @mariozechner/pi-ai | 0.73.1 | MIT |
| @mistralai/mistralai | 2.7.0 | Apache-2.0 |
| @modelcontextprotocol/sdk | 1.32.2 | MIT |
| @mozilla/readability | 0.6.0 | Apache-2.0 |
| @opentelemetry/semantic-conventions | 1.45.0 | Apache-2.0 |
| @protobufjs/aspromise | 1.1.2 | BSD-3-Clause |
| @protobufjs/base64 | 1.1.2 | BSD-3-Clause |
| @protobufjs/codegen | 2.0.5 | BSD-3-Clause |
| @protobufjs/eventemitter | 1.1.1 | BSD-3-Clause |
| @protobufjs/fetch | 1.1.1 | BSD-3-Clause |
| @protobufjs/float | 1.0.2 | BSD-3-Clause |
| @protobufjs/path | 1.1.2 | BSD-3-Clause |
| @protobufjs/pool | 1.1.0 | BSD-3-Clause |
| @protobufjs/utf8 | 1.1.2 | BSD-3-Clause |
| @remusao/guess-url-type | 2.1.0 | MPL-2.0 |
| @remusao/small | 2.1.0 | MPL-2.0 |
| @remusao/smaz | 2.2.0 | MPL-2.0 |
| @remusao/smaz-compress | 2.2.0 | MPL-2.0 |
| @remusao/smaz-decompress | 2.2.0 | MPL-2.0 |
| @remusao/trie | 2.1.0 | MPL-2.0 |
| @smithy/core | 3.41.1 | Apache-2.0 |
| @smithy/credential-provider-imds | 4.5.2 | Apache-2.0 |
| @smithy/fetch-http-handler | 5.8.1 | Apache-2.0 |
| @smithy/node-http-handler | 4.14.2 | Apache-2.0 |
| @smithy/signature-v4 | 5.7.5 | Apache-2.0 |
| @smithy/types | 4.20.0 | Apache-2.0 |
| @tootallnate/quickjs-emscripten | 0.23.0 | MIT |
| @types/debug | 4.1.13 | MIT |
| @types/geojson | 7946.0.16 | MIT |
| @types/lodash | 4.17.25 | MIT |
| @types/lodash-es | 4.17.12 | MIT |
| @types/mdast | 4.0.4 | MIT |
| @types/ms | 2.1.0 | MIT |
| @types/node | 26.2.0 | MIT |
| @types/retry | 0.12.0 | MIT |
| @types/unist | 3.0.3 | MIT |
| @vue/compiler-core | 3.5.44 | MIT |
| @vue/compiler-dom | 3.5.44 | MIT |
| @vue/compiler-sfc | 3.5.44 | MIT |
| @vue/compiler-ssr | 3.5.44 | MIT |
| @vue/reactivity | 3.5.44 | MIT |
| @vue/runtime-core | 3.5.44 | MIT |
| @vue/runtime-dom | 3.5.44 | MIT |
| @vue/server-renderer | 3.5.44 | MIT |
| @vue/shared | 3.5.44 | MIT |
| accepts | 2.0.0 | MIT |
| agent-base | 7.1.4 | MIT |
| ajv | 8.20.0 | MIT |
| ajv-formats | 3.0.1 | MIT |
| ast-types | 0.13.4 | MIT |
| async-validator | 4.2.5 | MIT |
| bail | 2.0.2 | MIT |
| base64-js | 1.5.1 | MIT |
| basic-ftp | 5.3.1 | MIT |
| bidi-js | 1.1.0 | MIT |
| bignumber.js | 9.3.1 | MIT |
| bmp-js | 0.1.0 | MIT |
| body-parser | 2.4.0 | MIT |
| bowser | 2.15.1 | MIT |
| buffer-equal-constant-time | 1.0.1 | BSD-3-Clause |
| bytes | 3.1.2 | MIT |
| call-bind-apply-helpers | 1.0.2 | MIT |
| call-bound | 1.0.4 | MIT |
| ccount | 2.0.1 | MIT |
| chalk | 5.6.2 | MIT |
| character-entities | 2.0.2 | MIT |
| content-disposition | 2.0.1 | MIT |
| content-type | 1.0.5 | MIT |
| content-type | 2.1.0 | MIT |
| cookie | 0.7.2 | MIT |
| cookie-signature | 1.2.2 | MIT |
| core-util-is | 1.0.3 | MIT |
| cors | 2.8.6 | MIT |
| cross-spawn | 7.0.6 | MIT |
| css-render | 0.15.14 | MIT |
| css-tree | 3.2.1 | MIT |
| csstype | 3.0.11 | MIT |
| csstype | 3.2.3 | MIT |
| data-uri-to-buffer | 4.0.1 | MIT |
| data-uri-to-buffer | 6.0.2 | MIT |
| data-urls | 7.0.0 | MIT |
| date-fns | 4.4.0 | MIT |
| date-fns-tz | 3.2.0 | MIT |
| debug | 4.4.3 | MIT |
| decimal.js | 10.6.0 | MIT |
| decode-named-character-reference | 1.3.0 | MIT |
| degenerator | 5.0.1 | MIT |
| depd | 2.0.0 | MIT |
| dequal | 2.0.3 | MIT |
| devlop | 1.1.0 | MIT |
| dunder-proto | 1.0.1 | MIT |
| earcut | 3.2.4 | ISC |
| ecdsa-sig-formatter | 1.0.11 | Apache-2.0 |
| ee-first | 1.1.1 | MIT |
| encodeurl | 2.0.1 | MIT |
| entities | 7.0.1 | BSD-2-Clause |
| entities | 8.0.0 | BSD-2-Clause |
| es-define-property | 1.0.1 | MIT |
| es-errors | 1.3.0 | MIT |
| es-object-atoms | 1.1.2 | MIT |
| escape-html | 1.0.3 | MIT |
| escape-string-regexp | 5.0.0 | MIT |
| escodegen | 2.1.0 | BSD-2-Clause |
| esprima | 4.0.1 | BSD-2-Clause |
| estraverse | 5.3.0 | BSD-2-Clause |
| estree-walker | 2.0.2 | MIT |
| esutils | 2.0.3 | BSD-2-Clause |
| etag | 1.8.1 | MIT |
| eventsource | 3.0.7 | MIT |
| eventsource-parser | 3.1.1 | MIT |
| evtd | 0.2.4 | MIT |
| express | 5.3.0 | MIT |
| express-rate-limit | 8.7.3 | MIT |
| extend | 3.0.2 | MIT |
| fast-deep-equal | 3.1.3 | MIT |
| fast-uri | 3.1.9 | BSD-3-Clause |
| fetch-blob | 3.2.0 | MIT |
| finalhandler | 2.1.1 | MIT |
| formdata-polyfill | 4.0.10 | MIT |
| forwarded | 0.2.0 | MIT |
| fresh | 2.0.0 | MIT |
| function-bind | 1.1.2 | MIT |
| gaxios | 7.3.1 | Apache-2.0 |
| gcp-metadata | 8.1.2 | Apache-2.0 |
| get-intrinsic | 1.3.0 | MIT |
| get-proto | 1.0.1 | MIT |
| get-uri | 6.0.5 | MIT |
| gl-matrix | 3.4.4 | MIT |
| google-auth-library | 10.9.1 | Apache-2.0 |
| google-logging-utils | 1.1.3 | Apache-2.0 |
| gopd | 1.2.0 | MIT |
| has-symbols | 1.1.0 | MIT |
| hasown | 2.0.4 | MIT |
| highlight.js | 11.12.0 | BSD-3-Clause |
| hono | 4.13.16 | MIT |
| html-encoding-sniffer | 6.0.0 | MIT |
| http-errors | 2.0.1 | MIT |
| http-proxy-agent | 7.0.2 | MIT |
| https-proxy-agent | 7.0.6 | MIT |
| iconv-lite | 0.7.3 | MIT |
| idb-keyval | 6.3.0 | Apache-2.0 |
| immediate | 3.0.6 | MIT |
| inherits | 2.0.4 | ISC |
| ip-address | 10.7.5 | MIT |
| ipaddr.js | 1.9.1 | MIT |
| is-plain-obj | 4.1.0 | MIT |
| is-potential-custom-element-name | 1.0.1 | MIT |
| is-promise | 4.0.0 | MIT |
| is-url | 1.2.4 | MIT |
| isarray | 1.0.0 | MIT |
| isexe | 2.0.0 | ISC |
| jose | 6.2.15 | MIT |
| jsdom | 30.0.1 | MIT |
| json-bigint | 1.0.0 | MIT |
| json-schema-to-ts | 3.1.1 | MIT |
| json-schema-traverse | 1.0.0 | MIT |
| json-schema-typed | 8.0.2 | BSD-2-Clause |
| json-stringify-pretty-compact | 4.0.0 | MIT |
| jszip | 3.10.1 | (MIT OR GPL-3.0-or-later) |
| jwa | 2.0.1 | MIT |
| jws | 4.0.1 | MIT |
| kdbush | 4.1.0 | ISC |
| lie | 3.3.0 | MIT |
| lodash | 4.18.1 | MIT |
| lodash-es | 4.18.1 | MIT |
| long | 5.3.2 | Apache-2.0 |
| longest-streak | 3.1.0 | MIT |
| lru-cache | 11.5.2 | BlueOak-1.0.0 |
| lru-cache | 7.18.3 | ISC |
| lxgw-wenkai-screen-webfont | 1.7.0 | MIT |
| magic-string | 0.30.21 | MIT |
| maplibre-gl | 6.15.0 | BSD-3-Clause |
| markdown-table | 3.1.0 | MIT |
| math-intrinsics | 1.1.0 | MIT |
| mdast-util-find-and-replace | 3.0.5 | MIT |
| mdast-util-from-markdown | 2.1.0 | MIT |
| mdast-util-gfm | 3.1.0 | MIT |
| mdast-util-gfm-autolink-literal | 2.1.2 | MIT |
| mdast-util-gfm-footnote | 2.1.0 | MIT |
| mdast-util-gfm-strikethrough | 2.0.1 | MIT |
| mdast-util-gfm-table | 2.0.1 | MIT |
| mdast-util-gfm-task-list-item | 2.0.1 | MIT |
| mdast-util-phrasing | 4.1.0 | MIT |
| mdast-util-to-markdown | 2.2.4 | MIT |
| mdast-util-to-string | 4.0.0 | MIT |
| mdn-data | 2.27.1 | CC0-1.0 |
| media-typer | 1.1.1 | MIT |
| merge-descriptors | 2.0.0 | MIT |
| micromark | 4.0.3 | MIT |
| micromark-core-commonmark | 2.0.4 | MIT |
| micromark-extension-gfm | 3.0.0 | MIT |
| micromark-extension-gfm-autolink-literal | 2.1.0 | MIT |
| micromark-extension-gfm-footnote | 2.1.0 | MIT |
| micromark-extension-gfm-strikethrough | 2.1.0 | MIT |
| micromark-extension-gfm-table | 2.1.2 | MIT |
| micromark-extension-gfm-tagfilter | 2.0.0 | MIT |
| micromark-extension-gfm-task-list-item | 2.1.0 | MIT |
| micromark-factory-destination | 2.0.1 | MIT |
| micromark-factory-label | 2.0.1 | MIT |
| micromark-factory-space | 2.1.0 | MIT |
| micromark-factory-title | 2.0.1 | MIT |
| micromark-factory-whitespace | 2.0.1 | MIT |
| micromark-util-character | 2.1.1 | MIT |
| micromark-util-chunked | 2.0.1 | MIT |
| micromark-util-classify-character | 2.0.1 | MIT |
| micromark-util-combine-extensions | 2.0.1 | MIT |
| micromark-util-decode-numeric-character-reference | 2.0.2 | MIT |
| micromark-util-decode-string | 2.0.1 | MIT |
| micromark-util-edit-map | 1.0.0 | MIT |
| micromark-util-encode | 2.0.1 | MIT |
| micromark-util-html-tag-name | 2.0.1 | MIT |
| micromark-util-normalize-identifier | 2.0.1 | MIT |
| micromark-util-resolve-all | 2.0.1 | MIT |
| micromark-util-sanitize-uri | 2.0.1 | MIT |
| micromark-util-subtokenize | 2.1.0 | MIT |
| micromark-util-symbol | 2.0.1 | MIT |
| micromark-util-types | 2.0.3 | MIT |
| mime-db | 1.54.0 | MIT |
| mime-types | 3.0.2 | MIT |
| minimist | 1.2.8 | MIT |
| ms | 2.1.3 | MIT |
| murmurhash-js | 1.0.0 | MIT |
| naive-ui | 2.44.1 | MIT |
| nanoid | 3.3.20 | MIT |
| negotiator | 1.1.0 | MIT |
| netmask | 2.1.2 | MIT |
| node-domexception | 1.0.0 | MIT |
| node-fetch | 2.7.0 | MIT |
| node-fetch | 3.3.2 | MIT |
| object-assign | 4.1.1 | MIT |
| object-inspect | 1.13.4 | MIT |
| on-finished | 2.4.2 | MIT |
| once | 1.4.0 | ISC |
| openai | 6.26.0 | Apache-2.0 |
| opencollective-postinstall | 2.0.3 | MIT |
| p-retry | 4.6.2 | MIT |
| pac-proxy-agent | 7.2.0 | MIT |
| pac-resolver | 7.0.1 | MIT |
| pako | 1.0.11 | (MIT AND Zlib) |
| parse5 | 8.0.1 | MIT |
| parseurl | 1.3.3 | MIT |
| partial-json | 0.1.7 | MIT |
| path-key | 3.1.1 | MIT |
| path-to-regexp | 8.4.2 | MIT |
| pbf | 5.2.0 | BSD-3-Clause |
| picocolors | 1.1.1 | ISC |
| pkce-challenge | 5.0.1 | MIT |
| postcss | 8.5.30 | MIT |
| potpack | 2.1.0 | ISC |
| process-nextick-args | 2.0.1 | MIT |
| protobufjs | 7.6.6 | BSD-3-Clause |
| protocol-buffers-schema | 3.6.1 | MIT |
| proxy-addr | 2.0.8 | MIT |
| proxy-agent | 6.5.0 | MIT |
| proxy-from-env | 1.1.0 | MIT |
| punycode | 2.3.1 | MIT |
| qs | 6.17.1 | BSD-3-Clause |
| quickselect | 3.0.0 | ISC |
| range-parser | 1.3.0 | MIT |
| raw-body | 3.0.2 | MIT |
| readable-stream | 2.3.8 | MIT |
| regenerator-runtime | 0.13.11 | MIT |
| remark-gfm | 4.0.1 | MIT |
| remark-parse | 11.0.0 | MIT |
| remark-stringify | 11.0.0 | MIT |
| require-from-string | 2.0.2 | MIT |
| retry | 0.13.1 | MIT |
| router | 2.2.0 | MIT |
| safe-buffer | 5.1.2 | MIT |
| safer-buffer | 2.1.2 | MIT |
| saxes | 6.0.0 | ISC |
| seemly | 0.3.10 | MIT |
| send | 1.2.1 | MIT |
| serve-static | 2.2.1 | MIT |
| setimmediate | 1.0.5 | MIT |
| setprototypeof | 1.2.0 | ISC |
| shebang-command | 2.0.0 | MIT |
| shebang-regex | 3.0.0 | MIT |
| side-channel | 1.1.1 | MIT |
| side-channel-list | 1.0.1 | MIT |
| side-channel-map | 1.0.1 | MIT |
| side-channel-weakmap | 1.0.2 | MIT |
| smart-buffer | 4.2.0 | MIT |
| socks | 2.8.11 | MIT |
| socks-proxy-agent | 8.0.5 | MIT |
| source-map-js | 1.2.2 | BSD-3-Clause |
| statuses | 2.0.2 | MIT |
| string_decoder | 1.1.1 | MIT |
| symbol-tree | 3.2.4 | MIT |
| tesseract.js | 7.0.0 | Apache-2.0 |
| tesseract.js-core | 7.0.0 | Apache-2.0 |
| three | 0.187.0 | MIT |
| tinyqueue | 3.0.0 | ISC |
| tldts | 7.4.10 | MIT |
| tldts-core | 7.4.16 | MIT |
| tldts-experimental | 7.4.16 | MIT |
| toidentifier | 1.0.1 | MIT |
| tough-cookie | 6.0.2 | BSD-3-Clause |
| tr46 | 0.0.3 | MIT |
| tr46 | 6.0.0 | MIT |
| treemate | 0.3.11 | MIT |
| trough | 2.2.0 | MIT |
| ts-algebra | 2.0.0 | MIT |
| tslib | 2.9.1 | 0BSD |
| type-is | 2.1.0 | MIT |
| typebox | 1.4.7 | MIT |
| undici | 7.30.1 | MIT |
| undici | 8.12.2 | MIT |
| undici-types | 8.3.0 | MIT |
| unified | 11.0.5 | MIT |
| unist-util-is | 6.0.1 | MIT |
| unist-util-stringify-position | 4.0.0 | MIT |
| unist-util-visit | 5.2.0 | MIT |
| unist-util-visit-parents | 6.1.0 | MIT |
| unpipe | 1.0.0 | MIT |
| util-deprecate | 1.0.2 | MIT |
| vary | 1.1.2 | MIT |
| vdirs | 0.1.8 | MIT |
| vfile | 6.0.3 | MIT |
| vfile-message | 4.0.4 | MIT |
| vooks | 0.2.12 | MIT |
| vue | 3.5.44 | MIT |
| vueuc | 0.4.65 | MIT |
| w3c-xmlserializer | 5.0.0 | MIT |
| wasm-feature-detect | 1.9.0 | Apache-2.0 |
| web-streams-polyfill | 3.3.3 | MIT |
| webidl-conversions | 3.0.1 | BSD-2-Clause |
| webidl-conversions | 8.0.1 | BSD-2-Clause |
| whatwg-mimetype | 5.0.0 | MIT |
| whatwg-url | 16.0.1 | MIT |
| whatwg-url | 17.1.0 | MIT |
| whatwg-url | 5.0.0 | MIT |
| which | 2.0.2 | ISC |
| wrappy | 1.0.2 | ISC |
| ws | 8.23.0 | MIT |
| xml-name-validator | 5.0.0 | Apache-2.0 |
| xmlchars | 2.2.0 | MIT |
| zlibjs | 0.3.1 | MIT |
| zod | 4.6.7 | MIT |
| zod-to-json-schema | 3.25.2 | ISC |
| zwitch | 2.0.4 | MIT |
