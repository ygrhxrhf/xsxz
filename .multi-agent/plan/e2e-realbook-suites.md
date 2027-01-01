# 计划：4 套真实书籍 e2e 夹具/断言修复（2026-12-28，PR #73）

> 计划分层：历史归档

> 规则：勾选必须有命令证据。没有跑过的项不许勾成 `[x]`。
> 一步一个提交；`npm run plan:status` 通过才算收工。

## 目标

修复 #69 之后剩余 4 套真实书籍 e2e 的夹具/断言锈蚀，使其在最新 `master` 上全绿并可合入：
`realbook-flip-fps` / `realbook-annotations` / `realbook-selection-pitch` / `realbook-webgl`。

## 步骤

- [x] 1. 4 套书卡选择器兼容 `.shelf-recent-card, .book-open-area`
      - 验：`grep -n "shelf-recent-card" scripts/realbook-*-e2e.mjs` 四套均命中
- [x] 2. `realbook-annotations-e2e.mjs` 外观入口改走「更多 → 排版」（新增 `openRealBookAppearance`）
      - 验：`DISPLAY=:101 node scripts/realbook-annotations-e2e.mjs` → `19 项通过，0 项失败`
- [x] 3. `realbook-selection-pitch-e2e.mjs` 删除过期「工具条固定视口底部」断言，改为俯仰各角度统一检查贴合真实选区下沿
      - 验：`DISPLAY=:101 node scripts/realbook-selection-pitch-e2e.mjs` → `26 项通过，0 项失败`
- [x] 4. `realbook-flip-fps-e2e.mjs` 仅书卡选择器修复
      - 验：`DISPLAY=:101 node scripts/realbook-flip-fps-e2e.mjs` → `7 项通过，0 项失败`
- [x] 5. `realbook-webgl-e2e.mjs` 适配：外观入口「更多 → 排版」、工具坞文字期望 7 项、翻页/拖页轮询书体探针与页码、越阈拖页拖到书脊附近、Escape 派发到 `document.body`、Linux 加 SwiftShader flags
      - 验：`DISPLAY=:101 node scripts/realbook-webgl-e2e.mjs` → 全部 PASS / 0 FAIL；含 `环境具备 WebGL 且未走 CSS 3D 回退`
- [x] 6. 静态检查
      - 验：`npm run lint` 0 error（仅历史 warning）；`npm run format:changed` 通过；`git diff --check` 无输出
- [x] 7. 提交、推送、开 PR、挂 auto-merge
      - 验：commit `8708c54`；PR #73 `gh pr merge 73 --auto --squash`

## 已知边界

- WebGL 套在本机（Linux Xvfb，无 GPU）走 SwiftShader 软渲染，真机 Windows GPU 的帧率/时序未复验。
- `Browse.vue` / `Reader.vue` 全局 keydown 对合成事件 `target` 为 window 时 `closest` 非函数会抛异常；
  本轮只在脚本侧把 Escape 派发到 `document.body` 规避，未改产品代码。

## 断点记录

- 状态：4 套 e2e 全部通过；PR #73 已 squash 合并（master `063a14b`）；HANDOFF 收口记录在 PR #74
- 下一步第一条命令：`npm run plan:status`（其余未勾项属其他历史计划，非本任务范围）
- 未验证项：Windows 真机 GPU 下的 WebGL e2e 复跑
