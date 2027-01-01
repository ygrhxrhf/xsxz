import { readFile } from 'node:fs/promises'
import { readerSurface } from '../testSupport/readerSurface'
import { describe, expect, it } from 'vitest'

describe('Reader visual surface contract', () => {
  it('uses semantic reader surfaces for the toolbar, panels, progress, and interaction states', async () => {
    const source = await readerSurface()
    for (const token of ['--r-surface: var(--surface-2)', '--r-hover: var(--hover)', '--r-focus: var(--focus)']) {
      expect(source).toContain(token)
    }
    expect(source).toContain('background: color-mix(in srgb, var(--r-bar-bg) 94%, var(--r-surface))')
    expect(source).toContain('border-radius: var(--radius-card)')
    expect(source).toContain('border-radius: var(--radius-overlay)')
    expect(source).toContain('background: var(--r-surface)')
    expect(source).toContain('.tool-button:hover { background: var(--r-hover); }')
    // 左右侧翻章热区已去掉：切章只走章末卡片与快捷键，避免误点边缘跳章。
    expect(source).not.toContain('chapter-hotzone')
    expect(source).toContain('outline: 2px solid var(--r-focus)')
    expect(source).toContain('aria-label="专注模式"')
    expect(source).toContain('para-unfocused')
  })

  it('keeps popover and toolbar foregrounds on the app chrome palette, not the paper theme', async () => {
    const source = await readerSurface()
    // 底栏是深色半透明条，字色是奶油白；面板与顶栏刷的是浅色应用浮层底，
    // 不显式归位就会白底白字（背景面板、真实书籍顶栏的字号/平放按钮都踩过）。
    expect(source).toContain('color: var(--text);\n  animation: bottom-panel-in')
    expect(source).toContain('.bottom-panel .control-label { color: var(--text-secondary); }')
    expect(source).toContain('.reader-toolbar .bottom-button { color: inherit; }')
    // 顶栏与拖拽浮标的底是应用外壳色，夜间主题下不能用纸面字色。
    expect(source).toContain('.reader-toolbar .reader-book-title { flex: 0 1 auto; text-align: left; padding: 0 12px 0 0; font-size: 15px; color: var(--text); }')
    expect(source).toMatch(/\.reader-progress-scrub-hint \{[\s\S]*?color: var\(--text\);/)
    // 面板选项要有可见的浅底，白浮层上不再是透明按钮。
    expect(source).toContain('background: var(--r-surface);\n  color: inherit;')
  })

  it('keeps real-book chrome immersive: no app toolbar, tools in the dock, dark drawer', async () => {
    const source = await readerSurface()
    // 真实书籍不摆应用顶栏：工具栏容器只剩一个零高度锚点，入口收进底栏「更多」。
    expect(source).toContain("'reader-toolbar-realbook': isRealBook")
    expect(source).toContain('.reader-toolbar.reader-toolbar-realbook {')
    expect(source).toContain('<RealBookToolbar')
    expect(source).toContain('阅读工具')
    // 目录 / 标记抽屉跟随参考站刷成暗色。
    expect(source).toContain(':theme="realBookDrawerComponentTheme"')
    expect(source).toContain("'reader-drawer-realbook': isRealBook")
    expect(source).toContain('.reader-drawer-realbook .drawer-tab.active')
  })

  it('keeps the real-book appearance overlay on the dark dock palette', async () => {
    const source = await readerSurface()
    // 真实书籍底栏是深色图标带：外观/字体浮层必须跟着刷暗，不能被经典模式的
    // 浅色面板规则盖回白底（白底 + 继承来的奶油白字色 = 整块不可读）。
    expect(source).toContain('.reader-bottombar.is-realbook .bottom-panel {\n  border-color: rgba(233, 220, 188, 0.16);\n  background: rgba(24, 28, 25, 0.96);')
    expect(source).toContain('.reader-bottombar.is-realbook .bottom-panel .control-label { color: rgba(244, 235, 211, 0.58); }')
    expect(source).toContain('.reader-bottombar.is-realbook .bottom-panel .option-grid button {')
    expect(source).toContain('.reader-bottombar.is-realbook .bottom-panel .option-grid button.active {')
  })

  it('renders the weread appearance pack through the shared theme source and themed chrome', async () => {
    const source = await readerSurface()
    // 主题即外观包：weread 挂 is-weread，weread-night 并入 is-night 复用夜间 chrome。
    expect(source).toContain("'is-weread': isWeread")
    expect(source).toContain("'is-night': isDarkReadingTheme")
    expect(source).toContain("const isWeread = computed(() => theme.value === 'weread-light' || theme.value === 'weread-night')")
    expect(source).toContain("theme.value === 'weread-light' ? 'weread-night' : 'night'")
    // 两个新档位都出现在主题色板里。
    expect(source).toContain("{v:'weread-light',l:'微信白'},{v:'weread-night',l:'微信夜'}")
    expect(source).toContain('.theme-swatches .swatch-weread-light::before')
    expect(source).toContain('.theme-swatches .swatch-weread-night::before')
    // chrome 差异：顶栏收窄去线、底栏文字标签弱化成纯图标、正文去卡片化。
    expect(source).toContain('.reader-wrap.is-weread .reader-toolbar.is-classic {')
    expect(source).toContain('.reader-wrap.is-weread .reader-bottombar.is-classic .bottom-button-text { display: none; }')
    expect(source).toContain('.reader-wrap.is-weread.is-classic .reader-content {')
    // 底部细进度线复用既有 reader-progress-track，不为外观包另加元素。
    expect(source).not.toContain('weread-progress-line')
  })

  it('drives night schedule and rest reminders from reader prefs', async () => {
    const source = await readerSurface()
    // 窗口判断用纯函数，跨零点在共享单测里覆盖；这里只锁接线。
    // 定时夜间搬到 readerSchedule.ts 后 isNightNow 在该模块导入，normalizeClockText 仍在 Reader.vue。
    expect(source).toContain("import { isNightNow } from '@shared/readerSchedule'")
    expect(source).toContain("import { normalizeClockText } from '@shared/readerSchedule'")
    expect(source).toContain('tickNightSchedule(new Date())')
    expect(source).toContain('startReaderTicker()')
    expect(source).toContain('stopReaderTicker()')
    // 定时夜间不覆盖手动选择：记住手动主题，出窗还原，窗口内手动改浅色后本窗口不再抢。
    expect(source).toContain('theme.value = manualTheme.value')
    expect(source).toContain('nightAutoSuppressed.value = true')
    // 久坐提醒只在可见状态累计，到点弹轻提示。
    expect(source).toContain("document.visibilityState === 'hidden'")
    expect(source).toContain('起来活动一下')
    // 面板控件与持久化都在
    expect(source).toContain('nightSchedule: { ...nightSchedule.value }')
    expect(source).toContain('restReminderMinutes: restReminderMinutes.value')
    // 自动赋值与用户操作要能区分：标记在赋值前后置位，否则手动选的夜间会被当成自动的丢掉。
    expect(source).toContain('let applyingNightAuto = false')
    expect(source).toContain("{ flush: 'sync' }")
    // 时间输入走草稿，失焦才提交，逐字符输入不会被规范化回退。
    // 关掉定时夜间要立刻还原；上次若停在自动夜间，手动主题取对应浅色。
    expect(source).toContain('关掉开关时如果正是自动夜间')
    // 落盘的是手动主题：自动夜间只是呈现覆盖，不写进设置，重启才不会变成用户没选过的夜间。
    expect(source).toContain('theme: nightAutoApplied.value ? manualTheme.value : theme.value,')
    expect(source).toContain('nightStartDraft')
    expect(source).toContain('commitNightClock')
    // KeepAlive 下切页保活：只在阅读器激活时累计久坐分钟。
    expect(source).toContain('if (!readerActive.value) return')
    // 时段字段改动也要触发保存（ref 本身没换）。
    expect(source).toContain('${nightSchedule.value.enabled}|${nightSchedule.value.start}|${nightSchedule.value.end}')
    expect(source).toContain('定时夜间')
    expect(source).toContain('久坐提醒')
  })
  it('preserves the reader interaction structure and motion safety rails', async () => {
    const source = await readerSurface()
    expect(source).toContain('class="reader-toolbar"')
    expect(source).not.toContain(':class="[\'reader-toolbar\', { visible: toolsVisible }]"')
    expect(source).toContain('class="tool-panel"')
    expect(source).toContain('v-model:show="showDrawer"')
    expect(source).toContain('placement="left"')
    expect(source).toContain(`:width="drawerTab === 'mindmap' ? 560 : 320"`)
    expect(source).not.toContain('v-model:show="showAiResult"')
    // AI 侧栏改成可拖宽（360–720，默认 420），比批注栏的 340 宽这一层级关系不变。
    expect(source).toContain('v-model:show="showAiAssistant"')
    expect(source).toContain('resizable')
    expect(source).toContain(':default-width="aiDrawerWidth"')
    expect(source).toContain(':min-width="360"')
    expect(source).toContain(':max-width="720"')
    expect(source).toContain('v-model:show="showMarks"')
    expect(source).toContain(':width="340"')
    expect(source).toContain('v-model:show="showSearch" placement="right" :width="420"')
    expect(source).toContain('@media (prefers-reduced-motion: reduce)')
    expect(source).toContain('transition: none !important; animation: none !important; scroll-behavior: auto !important;')
    expect(source).toContain('.reader-toolbar .reader-book-title { min-width: 0; }')
    expect(source).toContain('readerScrollBehavior(window.matchMedia?.(\'(prefers-reduced-motion: reduce)\')?.matches === true)')
  })

  it('takes reading paper colours from the shared theme source', async () => {
    const source = await readerSurface()
    expect(source).toContain("import { READER_THEME_COLORS } from '@shared/readerTheme'")
    expect(source).toContain("READER_THEME_COLORS[theme.value].paper")
    expect(source).toContain("READER_THEME_COLORS[theme.value].text")
    // 本地不再抄一份色表：抄一份就会和网页阅读模式在同一主题下渲出两种纸色
    expect(source).not.toMatch(/const themeTokens\s*:\s*Record<ReaderTheme/)
    expect(source).not.toContain("paper: { paper: '#FFFFFF'")
  })
})

describe('排版扩展面板（P4）', () => {
  it('wires page margin, letter spacing, custom font and custom background controls', async () => {
    const source = await readerSurface()
    // 页边距三档与文字间距滑块进排版面板
    expect(source).toContain('aria-label="页边距"')
    expect(source).toContain('aria-label="文字间距"')
    // 自定义字体：选择 / 取消，字体族在选中时插到栈最前
    expect(source).toContain('pickCustomFont')
    expect(source).toContain("'spbf-custom', ")
    // 自定义背景：跟随主题 / 选图片 / 纯色取色器，纸色变量被覆盖
    expect(source).toContain('pickCustomBackgroundImage')
    expect(source).toContain('--reader-bg-image')
    expect(source).toContain("customBackground?.kind === 'color'")
    // 协议路径：主进程提供字体与背景图
    expect(source).toContain('spbf-font://u/')
    expect(source).toContain('spbf-image://b/')
  })
})
