import { readdir, readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

async function browseSource(): Promise<string> {
  // 阅读覆层拆成 browse/ 下的组件与组合式后，契约断言要同时看到 Browse.vue 与 browse/ 下源码
  const parts = [await readFile(new URL('./Browse.vue', import.meta.url), 'utf-8')]
  const dir = new URL('./browse/', import.meta.url)
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.vue') || f.endsWith('.ts')).sort()) {
    parts.push(await readFile(new URL(`./browse/${file}`, import.meta.url), 'utf-8'))
  }
  return parts.join('\n')
}

describe('Browse web reading mode contract', () => {
  it('hides the app toolbar and hosts reading mode as an immersive overlay', async () => {
    const source = await browseSource()
    expect(source).toContain('v-show="!toolbarCollapsed && !readingPage"')
    expect(source).toContain('<div v-if="!readingPage" class="web-reading-controls">')
    expect(source).toContain('class="web-reading-viewport"')
    expect(source).toContain('ref="readingViewport"')
    expect(source).toContain('class="web-reading-chrome top"')
    expect(source).toContain('class="web-reading-chrome bottom"')
    // 分页不再用位移模拟，页码来自真实滚动容器
    expect(source).not.toContain('translateY(-${readingPageIndex')
    expect(source).not.toContain('class="web-page-edge')
    expect(source).toContain('visualPageCount(el.scrollHeight, el.clientHeight)')
    expect(source).toContain('scrollTopForVisualPage(next, el.scrollHeight, el.clientHeight)')
  })

  it('offers scroll, single-column and double-column page layouts', async () => {
    const source = await browseSource()
    // 排版面板里的三种翻页方式
    expect(source).toContain("setPageLayout('scroll')")
    expect(source).toContain("setPageLayout('single')")
    expect(source).toContain("setPageLayout('double')")
    expect(source).toContain("setWebReading('columns'")
    // 单栏/双栏用同一套横向分栏：一屏一页，栏距取两倍留白使翻页按屏对齐
    expect(source).toContain('reading-columns-2')
    expect(source).toContain('column-count: 2')
    expect(source).toContain('column-gap: calc(var(--web-col-pad) * 2)')
    // 页码、翻页、吸附都走横向滚动容器
    expect(source).toContain('columnPageCount(el.scrollWidth')
    expect(source).toContain('columnPageIndex(el.scrollLeft')
    expect(source).toContain('el.scrollTo({ left: columnScrollLeft(next, width), behavior })')
    expect(source).toContain('snapColumnPage()')
    expect(source).toContain("el.scrollTo({ left: columnScrollLeft(columnPageForOffset(offset, width), width), behavior })")
    // 分栏模式下触控板横扫与自动翻页也得能用
    expect(source).toContain('Math.abs(event.deltaX) > Math.abs(event.deltaY)')
    expect(source).toContain('function startColumnAutoPage')
    expect(source).toContain('turnReadingPage(1, { keepAuto: true })')
  })

  it('ships catalog, auto scroll, TTS and shelf entries inside reading mode', async () => {
    const source = await browseSource()
    expect(source).toContain('class="web-reading-catalog"')
    // 目录拆成 browse/WebReadingCatalog.vue：点章 emit('jump', index)，当前章高亮在组件里算
    expect(source).toContain('@click="emit(\'jump\', index)"')
    expect(source).toContain('@jump="jumpToCatalogChapter"')
    expect(source).toContain("window.api.browse.chapterCatalog({ catalogUrl: '', url: readingPage.value?.url })")
    expect(source).toContain('currentUrl === chapter.url || index === currentIndex')
    expect(source).toContain('const autoScroll = createAutoScroll(')
    expect(source).toContain('requestAnimationFrame(autoScrollStep)')
    expect(source).toContain('const tts = useTts({')
    expect(source).toContain('window.api.shelf.add(url)')
  })

  it('keeps reading mode alive across chapter changes and remembers the position', async () => {
    const source = await browseSource()
    // 换章不再先退出阅读模式
    const changeChapter = source.slice(source.indexOf('async function changeChapter'), source.indexOf('async function switchReadingChapter'))
    expect(changeChapter).not.toContain('exitReadingMode')
    expect(source).toContain('await window.api.browse.readingPage(url)')
    expect(source).toContain('window.api.browse.getReadingPos(url)')
    expect(source).toContain('window.api.browse.saveReadingPos({')
    expect(source).toContain('readingSaveTimer = setTimeout(write, 800)')
    expect(source).toContain('prefetchNeighborChapter')
    expect(source).toContain('window.api.browse.prefetchChapter(next.url)')
  })

  it('wires keyboard, auto continue and reading preference separation', async () => {
    const source = await browseSource()
    expect(source).toContain("if (key === 'a' || key === 'A') { event.preventDefault(); toggleAutoScroll(); return }")
    expect(source).toContain("if (key === 't' || key === 'T') { event.preventDefault(); void openCatalog(); return }")
    expect(source).toContain("if (key === 'm' || key === 'M') { event.preventDefault(); toggleReadingToolsLock(); return }")
    expect(source).toContain('setWebReading(\'autoSpeed\'')
    expect(source).toContain('setWebReading(\'autoPage\'')
    // 滚到章末附近自动接上下一章，并且只有还有下一章时才接
    expect(source).toContain('if (el.scrollHeight - el.scrollTop - el.clientHeight > 260) return')
    expect(source).toContain('if (!readingTailNext.value) return')
    expect(source).toContain('void appendNextSection()')
    // 滚动偏好只写 reader，自动滚动偏好只写 webReading
    expect(source).toContain('void window.api.settings.set({ reader: { [key]: value } })')
    expect(source).toContain('void window.api.settings.set({ webReading: { [key]: value } })')
  })

  it('reads the whole book inside reading mode without leaving the page', async () => {
    const source = await browseSource()
    // 同屏多章：整卷排进同一个正文容器，只有当前章叠加划线/搜索/行焦点
    expect(source).toContain('v-for="section in readingSections"')
    expect(source).toContain(':data-section="section.url"')
    // 章末接着排下一章：接章、按视口认当前章、不无限堆 DOM
    expect(source).toContain('function appendNextSection')
    expect(source).toContain('function maybeAppendNextSection')
    expect(source).toContain('function sectionAtViewport')
    expect(source).toContain('function activateSection')
    expect(source).toContain('readingSections.value = [...readingSections.value, res.page]')
    // 当前章由视口位置决定，章末自动接章，并且不会无限堆 DOM
    expect(source).toContain('const readingSections = ref<BrowseReadingPage[]>([])')
    expect(source).toContain('const READING_SECTION_LIMIT = 4')
    expect(source).toContain('slice(-READING_SECTION_LIMIT)')
  })

  it('starts reading mode from a prefilled web-shelf url', async () => {
    const source = await browseSource()
    expect(source).toContain('prefillReading?: boolean')
    expect(source).toContain('void go({ reading: props.prefillReading })')
    expect(source).toContain('if (options.reading) await enterReadingMode(target)')
    expect(source).toContain('const res = url ? await window.api.browse.readingPage(url) : await window.api.browse.readingPage()')
  })

  it('takes its paper colours from the shared theme source, not a local copy', async () => {
    const source = await browseSource()
    expect(source).toContain("import { READER_THEME_COLORS } from '@shared/readerTheme'")
    expect(source).toContain('const colors = READER_THEME_COLORS[p.theme]')
    // 不再自带一份色表：否则同一个「纸白」会和书库阅读器渲出两种颜色
    expect(source).not.toMatch(/const themeColors\s*=\s*\{/)
  })

  it('exposes the full typographic set in the reading-mode panel', async () => {
    const source = await browseSource()
    // 面板已拆成 browse/WebReadingPanel.vue：Browse.vue 只管挂载与回调接线
    const panel = await readFile(new URL('./browse/WebReadingPanel.vue', import.meta.url), 'utf-8')
    expect(source).toContain('<WebReadingPanel')
    expect(source).toContain('v-if="readingPanel"')
    expect(source).toContain('aria-label="阅读排版"')
    // 与书库阅读器同一份 ReaderPrefs：行距 / 段间距 / 首行缩进 / 行焦点都要能就地调
    expect(panel).toContain("setReaderPref('lineHeight'")
    expect(panel).toContain("setReaderPref('paragraphSpacing'")
    expect(panel).toContain("setReaderPref('paragraphIndent'")
    expect(panel).toContain("setReaderPref('focusMode'")
  })

  it('persists reading-mode marks by canonical chapter url', async () => {
    const source = await browseSource()
    expect(source).toContain("import { selectionRangeOffsets } from './selectionOffsets'")
    expect(source).toContain("import { decorateText, relocateRange } from '@shared/paragraphSearch'")
    expect(source).toContain('window.api.webAnnotations.add({')
    expect(source).toContain('window.api.webAnnotations.list(url)')
    expect(source).toContain('window.api.webAnnotations.update(')
    expect(source).toContain('window.api.webAnnotations.remove(')
    // 换章作废旧选区并重拉本章标注，避免把上一章的坐标当本章用
    const open = source.slice(source.indexOf('function openReadingPage'), source.indexOf('function prefetchNeighborChapter'))
    expect(open).toContain('closeSelectionTools(false)')
    expect(open).toContain('void reloadWebMarks()')
  })

  it('reports whole-book progress from the catalog, sharing the library formula', async () => {
    const source = await browseSource()
    // 目录后台侧取：不能挡住进阅读模式，拿不到就安静退回本章比例
    expect(source).toContain('async function ensureReadingCatalog()')
    const open = source.slice(source.indexOf('function openReadingPage'), source.indexOf('function prefetchNeighborChapter'))
    expect(open).toContain('void ensureReadingCatalog()')
    expect(open).toContain('void reloadWebMarks()')
    // 全书比例复用 readerHelpers 的同一公式，不再各写一份
    expect(source).toContain("import { approximateBookRatioFromIndex")
    expect(source).toContain('approximateBookRatioFromIndex(index, total, readingRatio.value)')
    // 目录没拿到时不猜百分比
    expect(source).toContain('if (index < 0 || !total) return null')
    expect(source).toContain('全书 ${Math.round(readingBookRatio.value * 100)}%')
  })

  it('reuses the reader toolbar look and pin order for the web selection bar', async () => {
    const source = await browseSource()
    // 图标与顺序跟阅读器同源：同一套 glyph、同一个钉住键、同一个顺序纯函数。
    expect(source).toContain("import { SEL_ACTION_ICON, SELECTION_ACTIONS, WEB_SELECTION_ACTION_IDS, readPinned, webSelectionActionIds, type SelectionActionId } from './readerSelection'")
    expect(source).toContain('webSelectionActionIds(WEB_SELECTION_ACTION_IDS, readPinned())')
    // 硬编码的五个文字按钮换成 v-for 驱动的图标条，每项带 title 与 data-action。
    expect(source).toContain('v-for="action in webSelActions"')
    expect(source).toContain(':d="SEL_ACTION_ICON[action.id]"')
    expect(source).toContain(':data-action="action.id"')
    expect(source).not.toContain('@click="addWebHighlight"')
    // 五个动作各自的执行分支仍在网页阅读模式里，没有搬去阅读器。
    expect(source).toContain('copy: () => void copySelectedText()')
    expect(source).toContain('highlight: () => void addWebHighlight()')
    expect(source).toContain('note: openWebNoteEditor')
    expect(source).toContain("translate: () => void askWebAi('translate')")
    expect(source).toContain("'explain-text': () => void askWebAi('explain')")
    // 胶囊图标条：单行不换行、14px 图标，不再用旧的宽度与换行。
    expect(source).toContain('.web-sel-glyph {')
    expect(source).toContain('width: 14px; height: 14px;')
    const popupRule = source.slice(source.indexOf('.web-sel-popup {'), source.indexOf('.web-sel-btn {'))
    expect(popupRule).not.toContain('flex-wrap: wrap')
    expect(popupRule).not.toContain('min(320px')
    // 定位用网页自己的实测尺寸，靠视口边缘选中时不越界。
    expect(source).toContain('const WEB_SEL_BAR_SIZE = { width: 187, height: 30 }')
    expect(source).toContain('popup: WEB_SEL_BAR_SIZE')
    // AI 结果仍可存回备注。
    expect(source).toContain('saveWebAiAsNote')
  })

  it('routes cross-chapter AI to the existing download flow instead of half-implementing it', async () => {
    const source = await browseSource()
    expect(source).toContain('v-if="webAiPanelOpen"')
    // 已下载判定复用同一 id 空间：网页书架 id 与下载书 id 都由 canonicalBookId 派生
    expect(source).toContain('readingChapter.value?.shelfBookId')
    expect(source).toContain('res.books?.some((book) => book.id === shelfId)')
    expect(source).toContain('emit(\'open-book\', id)')
    // 就地只给不依赖书库的选区级 AI
    expect(source).toContain("askWebAi('translate')")
    expect(source).toContain("askWebAi('explain')")
    expect(source).toContain('window.api.ai.explainText(')
    // 不给网页阅读模式造第二套跨章 AI
    expect(source).not.toContain('window.api.ai.storySoFar(')
    expect(source).not.toContain('window.api.ai.updateMemory(')
  })

  it('offers to start a catalog page from its first chapter', async () => {
    const source = await browseSource()
    // 目录页硬拒改为「从第一章开始读」：渲染层接住 isCatalog，章节表走既有 chapterCatalog
    expect(source).toContain('if (res.isCatalog) void offerFirstChapter()')
    expect(source).toContain('async function offerFirstChapter()')
    expect(source).toContain('window.api.browse.chapterCatalog({ url })')
    expect(source).toContain('async function startFromFirstChapter()')
    expect(source).toContain('v-if="firstChapterOffer"')
    expect(source).toContain('@click="startFromFirstChapter"')
    expect(source).toContain('从第一章开始读')
  })

  it('prepends the previous chapter when continuous reading scrolls to the top', async () => {
    const source = await browseSource()
    // 连读不再「向上就到顶」：探到顶部把上一章接上，锚定当前章补回滚动位置
    expect(source).toContain('const readingHeadPrevious = computed(')
    expect(source).toContain('async function prependPreviousSection(): Promise<void>')
    expect(source).toContain('maybePrependPreviousSection()')
    expect(source).toContain('el.scrollTop += delta')
    expect(source).toContain('[res.page, ...readingSections.value].slice(0, READING_SECTION_LIMIT)')
    // 章数窗口与向后一致：向前也只留最近 4 章
    expect(source).toContain('.slice(0, READING_SECTION_LIMIT)')
    // 与向后 append 互斥，不并发抢滚动位置（两个方向互相认对方的在途标记）
    expect(source).toContain('if (prependingSection.value || appendingSection.value || !prev?.url || !article) return')
    expect(source).toContain('if (appendingSection.value || prependingSection.value || !next?.url) return')
    // 分栏连读是横向的：触发与补位都认横向位置
    expect(source).toContain('readingColumns.value > 0 ? el.scrollLeft <= 260 : el.scrollTop <= 260')
    expect(source).toContain('if (columns) el.scrollLeft += delta')
    // 锚定用排版坐标（offsetTop/offsetLeft 不随滚动变），加载期间读者的滚动不被吃掉
    expect(source).toContain('const anchorBefore = anchor ? (columns ? anchor.offsetLeft : anchor.offsetTop) : null')
  })

  it('falls back to single column when the window is too narrow for two', async () => {
    const source = await browseSource()
    // 窄窗双栏自动回退（已拍板）：测量每栏可读宽度，低于 300px 临时回单栏，偏好不落盘改动
    expect(source).toContain('const MIN_COLUMN_WIDTH = 300')
    expect(source).toContain('function measureColumnsFit(): void')
    expect(source).toContain('webReading.value.columns === 2 && columnsFallback.value ? 1 : webReading.value.columns')
    expect(source).toContain('columnsFallback.value = next')
    expect(source).not.toContain('窗口太窄，双栏已临时改为单栏')
    expect(source).toContain('measureColumnsFit()')
    // 翻页判定翻转、DOM 落地后再量：从滚动切双栏也能触发窄窗回退；回退布局落地后再还原锚点
    expect(source).toContain('void nextTick(() => {\n    measureColumnsFit()')
    // 版心 / 字号变化会改双栏几何，变了就重测
    expect(source).toContain('watch([() => readerPrefs.value.contentWidth, () => readerPrefs.value.fontSize]')
  })

  it('offers a shared font family picker on the web reading panel', async () => {
    const source = await browseSource()
    // 字体与本地阅读器共用 readerPrefs.fontFamily：一处设置全局生效
    expect(source).toContain('<span>字体</span>')
    expect(source).toContain("setReaderPref('fontFamily', font.value)")
    // 四个共享字体档位，与本地阅读器同一枚举
    expect(source).toContain("{ value: 'serif', label: '宋体' }")
    expect(source).toContain("{ value: 'system', label: '黑体' }")
    expect(source).toContain("{ value: 'mono', label: '等宽' }")
    expect(source).toContain("{ value: 'wenkai', label: '霞鹜文楷' }")
    // 霞鹜文楷的字体栈与 Reader.vue 同一份
    expect(source).toContain('"LXGW WenKai Screen", "LXGW WenKai", "STSong", "Songti SC", "SimSun", serif')
  })

  it('applies site readingVars to the reading overlay per host', async () => {
    const source = await browseSource()
    // 站点规则的 --web-* 覆写按当前章 host 匹配，并入阅读舞台的 style 绑定
    expect(source).toContain('const siteReadingRules = ref<SiteRule[]>([])')
    expect(source).toContain('const siteReadingVars = computed<Record<string, string>>(() => {')
    expect(source).toContain('hostname.replace(/^www\\./i, \'\')')
    expect(source).toContain('const readingStageStyle = computed(() => ({ ...readingStyle.value, ...siteReadingVars.value }))')
    expect(source).toContain(':style="readingStageStyle"')
    // 进阅读模式时拉一次站点规则，失败清空不挡进门
    expect(source).toContain('siteReadingRules.value = (await window.api.siteRules.list()).rules')
    // 字体收进独立的「字体」行：版心行不再塞字体快捷按钮
    expect(source).not.toContain('readerPrefs.fontFamily === \'serif\' }" @click="setReaderPref(\'fontFamily\', \'serif\')"')
  })

  it('notifies about unread shelf chapters when the book ends', async () => {
    const source = await browseSource()
    expect(source).toContain('const shelfAheadNotified = ref(new Set<string>())')
    expect(source).toContain('async function notifyShelfChaptersAhead(chapterUrl: string): Promise<void> {')
    expect(source).toContain('if (!section.chapter?.next) void notifyShelfChaptersAhead(section.url)')
    expect(source).toContain("if (direction === 'next') void notifyShelfChaptersAhead(readingPage.value?.url ?? '')")
    expect(source).toContain('书架目录里还有')
  })

  it("lets readers relocate a lost highlight from the marks drawer", async () => {
    const source = await browseSource()
    expect(source).toContain("const relocatingMarkId = ref('')")
    expect(source).toContain('function relocateLostMarkToSelection(): void {')
    expect(source).toContain('<em v-if="lostIds.has(item.id)" class="web-mark-lost">')
    expect(source).toContain('@relocate="(item) => { relocatingMarkId = item.id; marksOpen = false }"')
    // 选区工具条也拆成了组件：归位按钮在组件里，动作回到 Browse.vue
    expect(source).toContain('<button v-if="relocating" type="button" @click="emit(\'relocate\')">归到这条标注</button>')
    expect(source).toContain('@relocate="relocateLostMarkToSelection"')
    // 归位把新选区文本一起存成摘录，否则漂移校正按旧摘录找不到会再判丢失
    expect(source).toContain('excerpt: sel.range.text')
    // 归位模式绑定丢失标注所在章：换章就作废
    expect(source).toContain('// 归位模式绑定丢失标注所在章：换章就作废，免得把别的章的标注归到当前章')
  })

  it('exports all web annotations from the marks drawer', async () => {
    const source = await browseSource()
    expect(source).toContain('async function exportAllWebMarks()')
    expect(source).toContain("window.api.dialog.openDirectory('选择标注导出目录')")
    expect(source).toContain('@export-all="exportAllWebMarks"')
    expect(source).toContain('已导出')
  })

  it('exposes an independent page margin tier scoped to the overlay', async () => {
    const source = await browseSource()
    // 页边距三档走 WebReadingPrefs，分栏版心仍随 contentWidth（--web-col-pad），页对齐不变
    expect(source).toContain("webReading.value.pageMargin === 'narrow' ? 'clamp(12px, 2vw, 28px)'")
    expect(source).toContain("webReading.value.pageMargin === 'wide' ? 'clamp(40px, 10vw, 120px)'")
    expect(source).toContain('padding: 56px var(--web-pad) 96px;')
    expect(source).toContain("<span>页边距</span>")
    expect(source).toContain("setWebReading('pageMargin', 'normal')")
    expect(source).toContain('分栏版心仍随「版心」')
  })
})
