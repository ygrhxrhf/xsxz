# 渲染端本地状态（localStorage）

主进程把用户偏好落在 `settings.json`，渲染端另有一批 `localStorage` 键——这就是体检里说的「两套状态源」。
它们没法全部搬进 `settings.json`（有些要在主进程起来之前就读到），所以规则改为**清单化 + 判据**。

- 唯一清单：`src/renderer/storageKeys.ts`。任何 `localStorage` 键都从这里取，源码别处不许出现字面量。
- 契约测试：`src/renderer/storageKeys.contract.test.ts`（查重名、查前缀、查本文是否登记）。
- 判据：**需要跨设备/跨窗口一致，或要参与 AI、备份、镜像的** → 进 `settings.json`（主进程）；
  **只影响本机这一台设备的显示，且启动瞬间就要读到** → 留在这里。

## 键清单

| 键 | 存放处 | 含义 | 为什么留在渲染端 |
|---|---|---|---|
| `spbf.skin` | `App.vue` | 主题皮肤 | 首屏渲染前就要定主题，等主进程 IPC 会白闪 |
| `spbf:auto-update-summary-dismissed` | `pages/Library.vue` | 追更汇总「今天别再弹」 | 一次性 UI 标记，无同步价值 |
| `spore:reader-realbook-continuous:v1` | `pages/Reader.vue` | 真实书籍连续翻页 / 单页 | 本机版式偏好 |
| `spbf.aiDrawerWidth` | `pages/Reader.vue` | AI 侧栏宽度 | 与窗口尺寸绑定的本机版式 |
| `spbf.chatRecallScope` | `pages/readerAssistant.ts` | 聊书引用整本 / 读到这儿 | 本机阅读习惯，不进书库元数据 |
| `xsxz.mindmap.theme` | `pages/readerMindmapThemes.ts` | 人物图谱主题 | 纯外观 |
| `spbf.qaContextChips` | `pages/readerQaContext.ts` | 问答参考范围开关 | 纯外观/操作习惯 |
| `spbf:selection-pinned` | `pages/readerSelection.ts` | 划词气泡钉住与排序 | 纯外观 |
| `spore:reader-realbook-look:v1` | `pages/realBookLook.ts` | 桌面木色、环衬、透墨 | 本机渲染外观 |
| `spore:reader-realbook-renderer:v1` | `pages/realBookRenderer.ts` | WebGL / Canvas | 取决于本机 GPU 能力，跨设备同步反而有害 |
| `spore:reader-realbook-phone:v1` | `pages/RealBookStage.vue` | 手机版式开关 | 本机窗口形态 |
| `xsxz.classic.columns` | `pages/Reader.vue` | 经典模式单栏 / 双栏 | 本机版式 |
| `xsxz.classic.markStyle` | `pages/Reader.vue` | 下划线样式 | 纯外观 |
| `spbf.mindmap.autoGenerate` | `pages/Reader.vue` | 读完一章后自动为该章生成 AI 导图 | 本机阅读习惯开关；章末触发点在渲染端，触发与开关同处一层 |

## 三族前缀的来历

- `spbf.*` / `spbf:*`：应用自己的键，**新键一律用这一族**（点号分层存偏好，冒号存一次性标记）。
- `spore:*`：真实书籍渲染层从早期原型继承的命名。
- `xsxz.*`：经典模式那批更早的键。

前缀不统一是历史；**值不能改**——改了等于把用户已有偏好清空。新键只加 `spbf.` / `spbf:`。
