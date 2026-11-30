import { computed, ref } from 'vue'
import { DEFAULT_READER_PREFS, DEFAULT_WEB_READING_PREFS } from '@shared/types'
import { READER_THEME_COLORS } from '@shared/readerTheme'
import type { BrowseReadingPage, ReaderPrefs, SiteRule, WebAnnotation, WebReadingPrefs, WebShelfChapter } from '@shared/types'
import { decorateText, relocateRange } from '@shared/paragraphSearch'
import { autoScrollSpeedPx } from '../readingAutoScroll'

/** 选区工具条的状态：坐标 + 选区（段内换算坐标）。 */
export interface WebReadingSelection {
  x: number
  y: number
  excerpt: string
  range: { start: number; end: number; text: string }
}

/**
 * 网页阅读模式的单一状态真源（M4.5 从 Browse.vue 拆出）：
 * 偏好、页面、连读、标注、面板开关与纯排版计算都在这里；
 * 触 DOM 的函数（滚动、翻页、TTS、自动滚动）留在 Browse.vue 主组件。
 */
export function useWebReading() {
const readingPage = ref<BrowseReadingPage | null>(null)
const readingBusy = ref(false)
const readerPrefs = ref<ReaderPrefs>(DEFAULT_READER_PREFS)
const webReading = ref<WebReadingPrefs>(DEFAULT_WEB_READING_PREFS)
const readingPanel = ref(false)

const readingPageIndex = ref(0)
const readingPageCount = ref(1)

const readingChapterTitle = ref('')

/** 网页阅读模式的标注（划线/书签/备注）：归属键是当前章的规范化地址。 */
const webMarks = ref<WebAnnotation[]>([])
const webMarkLostIds = ref<Set<string>>(new Set())
const marksOpen = ref(false)
const markNoteEditingId = ref('')
const markNoteDraft = ref('')
/** 重新定位模式：设置后下一次选区就把选中的区间归到这条丢失标注。 */
const relocatingMarkId = ref('')

/** 选区工具条：选中正文后浮出，提供 复制/划线/备注/翻译/问 AI。 */
const selPopup = ref<{ x: number; y: number; excerpt: string; range: { start: number; end: number; text: string } } | null>(null)
const noteEditorOpen = ref(false)
const noteEditorDraft = ref('')

/** 书内搜索：在当前章正文里找，命中高亮并可上下跳。 */
const inBookFindOpen = ref(false)
const inBookFindQuery = ref('')
const inBookFindIndex = ref(0)

/** AI 选区结果（翻译/解释）：只在网页阅读模式里用，不落盘。 */
const webAiResult = ref('')
const webAiTitle = ref('')
const webAiLoading = ref(false)

/** 网页阅读模式的「AI」面板：说明就地可用什么、跨章 AI 要怎么拿到。 */
const webAiPanelOpen = ref(false)

/**
 * 当前网页书是否已在书库里。网页书架 id 与下载书 id 都由 `canonicalBookId(host, catalogUrl)`
 * 派生，同一本书两条路径得到同一个 id，所以直接拿书库列表比对即可，不必为此加 IPC。
 */
const webBookDownloadedId = ref<string | null>(null)
const webBookDownloadChecked = ref(false)

const readingToolsVisible = ref(true)

const catalogOpen = ref(false)
const catalogChapters = ref<WebShelfChapter[]>([])
const catalogIndex = ref(-1)
const catalogBusy = ref(false)

const readingStyle = computed(() => {
  const p = readerPrefs.value
  const colors = READER_THEME_COLORS[p.theme]
  return {
    '--web-paper': colors.paper,
    '--web-ink': colors.text,
    '--web-outer': colors.outer,
    '--web-font': p.fontFamily === 'serif' ? '"STSong", "Songti SC", "SimSun", serif'
      : p.fontFamily === 'wenkai' ? '"LXGW WenKai Screen", "LXGW WenKai", "STSong", "Songti SC", "SimSun", serif'
      : p.fontFamily === 'mono' ? '"Cascadia Mono", "Consolas", monospace'
      : '"Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
    // 页边距只作用非分栏排版；分栏的版心留白仍随 contentWidth（--web-col-pad），页对齐不受影响。
    '--web-pad': webReading.value.pageMargin === 'narrow' ? 'clamp(12px, 2vw, 28px)'
      : webReading.value.pageMargin === 'wide' ? 'clamp(40px, 10vw, 120px)'
      : 'clamp(28px, 6vw, 72px)',
    '--web-width': p.contentWidth === 'narrow' ? '32em' : p.contentWidth === 'wide' ? '46em' : '38em',
    // 分栏时版心改由左右留白控制：栏距取两倍留白，翻页步长才恰好等于一屏宽。
    '--web-col-pad': p.contentWidth === 'narrow' ? 'clamp(40px, 9vw, 120px)' : p.contentWidth === 'wide' ? 'clamp(18px, 3vw, 36px)' : 'clamp(28px, 6vw, 72px)',
    '--web-size': `${p.fontSize}px`,
    '--web-line': String(p.lineHeight),
    '--web-spacing': p.paragraphSpacing === 'compact' ? '0.2em' : p.paragraphSpacing === 'relaxed' ? '0.8em' : '0.45em',
    '--web-indent': p.paragraphIndent ? '2em' : '0',
  }
})

const readingParagraphs = computed(() => readingPage.value?.body.split(/\n\s*\n/).filter(Boolean) ?? [])
/** 规范化正文（段落以空行连接）：标注坐标与选区换算的坐标空间，与本地阅读器一致。 */
const readingNormalizedBody = computed(() => readingParagraphs.value.join('\n\n'))

/**
 * 整本连读：一次排进同屏的章节。滚到章末自动接上下一章，整本书在阅读模式里连着读，
 * 不再一章一个屏；当前章（标题、标注、进度、听书）始终由视口位置决定。
 */
const READING_SECTION_LIMIT = 4
const readingSections = ref<BrowseReadingPage[]>([])
const appendingSection = ref(false)
const prependingSection = ref(false)
const readingAppendError = ref('')

/** 某章的段落表：与 readingParagraphs 同一套切法，激活前后段落数量一致，切章不跳行。 */
function sectionParagraphs(section: BrowseReadingPage): string[] {
  return section.body.split(/\n\s*\n/).filter(Boolean)
}

const readingTailNext = computed(() => {
  const tail = readingSections.value[readingSections.value.length - 1]
  return tail?.chapter?.next ?? null
})


/** 屏内第一章的上一章：向上连读的接续点，没有就到顶。 */
const readingHeadPrevious = computed(() => readingSections.value[0]?.chapter?.previous ?? null)


/** 每段在规范化正文里的起始下标。 */
const readingParagraphStarts = computed(() => {
  const starts: number[] = []
  let acc = 0
  for (const paragraph of readingParagraphs.value) {
    starts.push(acc)
    acc += paragraph.length + 2
  }
  return starts
})
/** 当前章的标注键（规范化地址）；没有阅读页时为空串。 */
const currentMarkUrl = computed(() => readingPage.value?.url ?? '')
/** 本章有效的划线区间（漂移校正后仍找不到的会标记为丢失）。 */
const currentWebHighlights = computed(() => {
  if (!currentMarkUrl.value) return []
  const body = readingNormalizedBody.value
  const out: Array<{ start: number; end: number }> = []
  for (const item of webMarks.value) {
    if (item.kind !== 'highlight' || webMarkLostIds.value.has(item.id)) continue
    const relocated = relocateRange(body, item.start, item.end, item.excerpt)
    if (relocated) out.push(relocated)
    else webMarkLostIds.value.add(item.id)
  }
  return out
})

/** 每段内的划线区间（段内坐标），供 decorateText 叠加高亮。 */
function paragraphHighlightRanges(index: number): Array<{ start: number; end: number }> {
  const start = readingParagraphStarts.value[index] ?? 0
  const len = readingParagraphs.value[index]?.length ?? 0
  return currentWebHighlights.value
    .map((r) => ({ start: Math.max(0, r.start - start), end: Math.min(len, r.end - start) }))
    .filter((r) => r.end > r.start)
}
/** 段落渲染切片：叠加书内搜索命中与划线。 */
function readingParagraphSegments(index: number) {
  return decorateText(readingParagraphs.value[index] ?? '', inBookFindQuery.value, paragraphHighlightRanges(index))
}
/** 书内搜索命中段（用于上下跳）。 */
const inBookFindHits = computed(() => {
  const q = inBookFindQuery.value.trim().toLowerCase()
  if (!q) return [] as number[]
  return readingParagraphs.value
    .map((paragraph, index) => (paragraph.toLowerCase().includes(q) ? index : -1))
    .filter((index) => index >= 0)
})

const readingPaged = computed(() => readerPrefs.value.readingMode === 'screen')

const columnsFallback = ref(false)
const readingColumns = computed(() =>
  (readingPaged.value ? (webReading.value.columns === 2 && columnsFallback.value ? 1 : webReading.value.columns) : 0),
)

const readingChapter = computed(() => readingPage.value?.chapter ?? null)

/** 站点规则的阅读覆层排版变量：每行一条 `--web-*: 值`，按当前章的 host 匹配（去 www）。 */
const siteReadingRules = ref<SiteRule[]>([])
const siteReadingVars = computed<Record<string, string>>(() => {
  const url = readingPage.value?.url
  if (!url) return {}
  let host = ''
  try { host = new URL(url).hostname.replace(/^www\./i, '') } catch { return {} }
  const rule = siteReadingRules.value.find((item) => item.host === host)
  if (!rule?.readingVars) return {}
  const vars: Record<string, string> = {}
  for (const line of rule.readingVars.split('\n')) {
    const match = /^(--web-[a-z0-9-]+)\s*:\s*(.+)$/.exec(line.trim())
    if (match) vars[match[1]] = match[2]
  }
  return vars
})
const readingStageStyle = computed(() => ({ ...readingStyle.value, ...siteReadingVars.value }))

const readingChapterLabel = computed(() => readingChapterTitle.value || readingPage.value?.title || '')

const autoScrollSpeed = computed(() => autoScrollSpeedPx(webReading.value.autoSpeed))

const webChapterBookmark = computed(() => webMarks.value.find((item) => item.kind === 'bookmark') ?? null)
const webSortedMarks = computed(() => [...webMarks.value].sort((a, b) => a.start - b.start))

const shelfAheadNotified = ref(new Set<string>())
  return {
    READING_SECTION_LIMIT,
    readingPage, readingBusy, readerPrefs, webReading, readingPanel,
    readingPageIndex, readingPageCount, readingChapterTitle,
    webMarks, webMarkLostIds, marksOpen, markNoteEditingId, markNoteDraft, relocatingMarkId,
    selPopup, noteEditorOpen, noteEditorDraft,
    inBookFindOpen, inBookFindQuery, inBookFindIndex,
    webAiResult, webAiTitle, webAiLoading, webAiPanelOpen,
    webBookDownloadedId, webBookDownloadChecked,
    readingToolsVisible, catalogOpen, catalogChapters, catalogIndex, catalogBusy,
    readingSections, appendingSection, prependingSection, readingAppendError,
    columnsFallback, siteReadingRules, shelfAheadNotified,
    readingStyle, readingParagraphs, readingNormalizedBody, sectionParagraphs,
    readingTailNext, readingHeadPrevious, readingParagraphStarts,
    currentMarkUrl, currentWebHighlights, paragraphHighlightRanges, readingParagraphSegments,
    inBookFindHits, readingPaged, readingColumns, readingChapter,
    siteReadingVars, readingStageStyle, readingChapterLabel, autoScrollSpeed,
    webChapterBookmark, webSortedMarks,
  }
}
