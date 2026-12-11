/**
 * 渲染端 localStorage 的唯一清单。
 *
 * 为什么单独一份：这些键散在九个组件/工具模块里各写一遍时，谁都说不清「用户偏好到底存在哪」——
 * 主进程有 settings.json，渲染端又有十几个 localStorage 键，两套状态源就此出现。
 * 清单化之后保证三件事：键不重名、前缀可辨、新增偏好时一眼看出该进 settings.json 还是留在这里。
 *
 * 前缀是历史遗留（spbf / spore / xsxz 三族），**值不能改**：改了等于丢掉用户已有的偏好。
 * 新键统一用 `spbf.`（点分层级）或 `spbf:`（一次性标记），并在 docs/renderer-local-state.md 登记。
 */

/** 主题皮肤（light / dark / …），App 启动时先读它再拉主进程设置，避免白闪。 */
export const SKIN_STORAGE_KEY = 'spbf.skin'

/** 追更汇总提示「今天别再弹」的时间戳。 */
export const AUTO_UPDATE_DISMISS_KEY = 'spbf:auto-update-summary-dismissed'

/** 真实书籍：连续翻页还是单页。 */
export const REALBOOK_CONT_KEY = 'spore:reader-realbook-continuous:v1'

/** AI 侧栏宽度（px）。 */
export const AI_DRAWER_WIDTH_KEY = 'spbf.aiDrawerWidth'

/** 聊书引用范围：整本还是读到这儿。 */
export const CHAT_RECALL_SCOPE_KEY = 'spbf.chatRecallScope'

/** 人物图谱主题。 */
export const MINDMAP_THEME_KEY = 'xsxz.mindmap.theme'

/** 前情回顾：读完一章后自动在后台为该章生成 AI 导图；默认关（花用户自己的 API 额度）。 */
export const MINDMAP_AUTO_GENERATE_KEY = 'spbf.mindmap.autoGenerate'

/** 问答上下文开关（章节 / 标注 / 额外）。 */
export const QA_CONTEXT_STORAGE_KEY = 'spbf.qaContextChips'

/** 划词气泡里被钉住与自定义排序的动作。 */
export const SEL_PIN_STORAGE_KEY = 'spbf:selection-pinned'

/** 真实书籍外观：桌面木色、环衬、透墨强度。 */
export const REALBOOK_LOOK_KEY = 'spore:reader-realbook-look:v1'

/** 真实书籍渲染器偏好（WebGL / Canvas）。 */
export const REALBOOK_RENDERER_KEY = 'spore:reader-realbook-renderer:v1'

/** 真实书籍手机版式开关。 */
export const REALBOOK_PHONE_KEY = 'spore:reader-realbook-phone:v1'

/** 经典模式：单栏还是双栏。 */
export const CLASSIC_COLUMNS_KEY = 'xsxz.classic.columns'

/** 经典模式：下划线样式（line / wave / …）。 */
export const CLASSIC_MARK_STYLE_KEY = 'xsxz.classic.markStyle'

/** 清单本身：契约测试拿它核对「源码里没有第二份字面量」。 */
export const RENDERER_STORAGE_KEYS = [
  SKIN_STORAGE_KEY,
  AUTO_UPDATE_DISMISS_KEY,
  REALBOOK_CONT_KEY,
  AI_DRAWER_WIDTH_KEY,
  CHAT_RECALL_SCOPE_KEY,
  MINDMAP_THEME_KEY,
  QA_CONTEXT_STORAGE_KEY,
  SEL_PIN_STORAGE_KEY,
  REALBOOK_LOOK_KEY,
  REALBOOK_RENDERER_KEY,
  REALBOOK_PHONE_KEY,
  CLASSIC_COLUMNS_KEY,
  CLASSIC_MARK_STYLE_KEY,
] as const

export type RendererStorageKey = (typeof RENDERER_STORAGE_KEYS)[number]
