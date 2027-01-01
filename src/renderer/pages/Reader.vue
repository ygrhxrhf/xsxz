<script setup lang="ts">
import { onActivated, onDeactivated, onMounted, onUnmounted, ref, watch, nextTick, computed } from 'vue'
import ReadingLineAid from './ReadingLineAid.vue'
import ClassicChapterImage from './ClassicChapterImage.vue'
import './readingAidGutter.css'
import { readerSpanOfElement, scrollReaderBy } from './readerAxis'
import { AI_DRAWER_WIDTH_KEY, CLASSIC_COLUMNS_KEY, CLASSIC_MARK_STYLE_KEY } from '../storageKeys'

import {
  NButton, NColorPicker, NConfigProvider, NDrawer, NDrawerContent, NEmpty, NInput, NList, NListItem, NModal,
  NPopconfirm, NRadioButton, NRadioGroup, NSelect, NSlider, NSpace, NSwitch, NTabPane, NTabs, NTag, darkTheme,
  useMessage,
} from 'naive-ui'
import { DEFAULT_READER_PREFS, FAIL_CODE_ZH } from '@shared/types'
import { READER_THEME_COLORS } from '@shared/readerTheme'
import { ReaderMarkdown } from './readerMarkdown'
import type {
  AiBookUsage, AiBudgetEstimate, AiBudgetEvent, AiChapterNote, AiCitation, AiFollowCoverage, AiFollowMode,
  AiMaterialCoverage, AiMemoryBase, AiMemoryFile, AiResumeCardView, AiSpoilerRequestEvent, AiTimelineView, AiUsage,
  Book, ChapterMeta, DownloadProgress, ReaderBookView, ReaderContentWidth, ReaderFocusMode, ReaderLineGuide,
  ReaderFontFamily, ReaderHandwritingFont, ReaderReadingMode, ReaderParagraphSpacing, ReaderPrefs,
  ReaderSheetColumns, ReaderTextOrientation, ReadingProgress, ReaderTheme, ReaderNightSchedule,
} from '@shared/types'
import {
  approximateBookRatio, catalogWindowRange, charsPerMinuteFromStats, clampRatio, failAdvice, filterCatalogChapters,
  readerProgressLabel, readerScrollBehavior, remainingChapterCount, remainingChapterLabel, isParagraphInFocus,
  paragraphIndexAtViewportCenter, resolveFocusAnchor, resolveImmersiveKey, resolveReaderKey, readerContentZone,
  readerTapCanPage, selectionPopupPosition, catalogChapterBadge, shouldResetReaderToolsOnEntry,
  isCurrentBookDownloading, shouldForceToolsForDownload, shouldRevealToolsForPreference, resolveDownloadToolsPolicy,
} from './readerHelpers'
import type {
  ReaderDownloadSignal as DownloadSignal, ReaderImmersiveMode, ReaderDownloadToolsIntent,
} from './readerHelpers'
import { DEFAULT_TILT_DEG } from './realBookPitch'
import {
  adjacentVisualPage, scrollTopForParagraphPage, scrollTopForVisualPage, snapScrollTopToParagraph, visualPageCount,
  visualPageIndex,
} from './readerPager'
import type { ReaderParagraphSpan } from './readerPager'
import { clampTtsRate, splitIntoParagraphs } from './useTts'

import { REALBOOK_BATCH_SIZE } from './realBookBatchWindow'
import RealBookStage from './RealBookStage.vue'

import { detectWebGL, readRealBookRenderer, type RealBookRenderer } from './realBookRenderer'
import {
  DEFAULT_REALBOOK_LOOK, REALBOOK_SHOW_THROUGH_OPTIONS, readRealBookLook, type RealBookLook,
} from './realBookLook'
import {
  DEFAULT_ZOOM, DESK_PALETTES, ENDPAPER_PALETTES, type RealBookDesk, type RealBookEndpaper,
} from './realBookWebGLModel'

import { useReaderMarks } from './readerMarks'
import { chapterMatches, nextMatchFrom } from './readerSearchHits'
import { SEL_ACTION_ICON } from './readerSelection'

import { normalizeClockText } from '@shared/readerSchedule'

import { ttsBridge } from './ttsBridge'
import { isTtsMediaKeyAction } from '@shared/ttsMediaKey'
import { useReaderAssistant } from './readerAssistant'

import { selectionRangeOffsets } from './selectionOffsets'

import AiBudgetConfirm from '../components/AiBudgetConfirm.vue'
import RealBookToolbar from '../components/RealBookToolbar.vue'
import ReaderMindmap from '../components/ReaderMindmap.vue'
import MemoryGraph from '../components/MemoryGraph.vue'
import MarkdownBlock from '../components/MarkdownBlock.vue'

import BookMapPage from './BookMapPage.vue'
import AtlasDock from './atlas/AtlasDock.vue'
import { aiSaveRecoveryActive, runAiSaveRecovery } from '../aiSaveRecoveryLock'
import { locateMemorySourceParagraph } from './memorySourceLocator'

import { claimCitationLines, evidenceVerificationLabel } from './readerChatMessage'
import { displayAiServiceOrigin } from './aiAssistantTransparency'
import {
  assistantKindForJob, type AssistantJobKind, type AssistantPanelTab, type AssistantSaveTokenState,
  type AssistantStageState, clearRetriedAssistantSaveToken, currentAssistantStage as resolveAssistantStage,
  describeAssistantStage, removeAssistantStage, updateAssistantSaveToken,
} from './aiAssistantStatus'
import { createChapterPrefetch } from './readerPrefetch'
import { createReaderProgressWriter } from './readerProgressWriter'

import { autoScrollSpeedPx, createAutoScroll } from './readingAutoScroll'

import { useReaderRenderWindow } from './readerRenderWindow'
import { useReaderTts } from './readerTts'
import { useReaderSelectionPanel } from './readerSelectionPanel'
import { useReaderPagedStage } from './readerPagedStage'
import { useReaderScrollProgress } from './readerScrollProgress'
import { useReaderSearch } from './readerSearch'
import { useReaderMindmapPanel } from './readerMindmapPanel'
import { useReaderMemoryPanel } from './readerMemoryPanel'
import { useReaderAiSettings } from './readerAiSettings'
import { useReaderSchedule } from './readerSchedule'

// active 缺省 true 必须写进 withDefaults：Vue 会把缺席的 Boolean prop 铸成 false，
// 只靠 `props.active !== false` 判断的话，直接挂 Reader（测试、独立预览）会恒为失活。
const props = withDefaults(defineProps<{ bookId?: string; appSkin?: string; active?: boolean }>(), { active: true })
const emit = defineEmits<{
  (e: 'back'): void
  (e: 'go-browse', url?: string): void
  (e: 'go-settings'): void
}>()

/**
 * 本页此刻是否可见。
 *
 * App 用 v-show 让四个页签常驻，所以「不可见」不等于「卸载」：不把可见性传进来，
 * 真实书籍的 WebGL 场景和命中层帧循环会在书库/设置页背后一直跑，
 * 渲染进程常年占着一个核，按钮就跟着变卡。
 *
 * 缺省 true：直接挂 Reader 的地方（测试、独立预览）行为不变。
 */
const readerKeptActive = ref(true)
onActivated(() => { readerKeptActive.value = true })
onDeactivated(() => {
  readerKeptActive.value = false
  stopAutoScroll()
})
const readerActive = computed(() => props.active !== false && readerKeptActive.value)
const message = useMessage()

const book = ref<Book | null>(null)
const downloadProgress = ref<DownloadProgress | null>(null)
// 下载 running 期间用户自己点过中区（收起或展开）：自动逻辑不再跟他抢，结束后按他的选择收场。
const downloadToolsIntent = ref<ReaderDownloadToolsIntent>('untouched')
const chapters = ref<ChapterMeta[]>([])
const bookChapterChars = ref<Record<string, number>>({})
const currentChapterChars = computed(() => Math.max(0, bookChapterChars.value[currentChapter.value?.id ?? ''] ?? 0))
const bookTotalChars = computed(() => Object.values(bookChapterChars.value).reduce((sum, chars) => sum + chars, 0))
const currentChapter = ref<ChapterMeta | null>(null)
/** 当前章 id：开书流程里 currentChapter 先置 null，await 后直接读会被类型收窄误判，走函数取最新值。 */
function currentChapterId(): string | undefined {
  return currentChapter.value?.id
}
const chapterPrefetch = createChapterPrefetch()
const chapterBody = ref('')
/** chapterBody 所属的书 id 快照：换书时 book 先切新书、正文后到，图片 src 必须按正文所属书拼，否则旧章图片会串到新书同名文件。 */
const chapterBookId = ref('')
const chapterError = ref('')
const hasBodyRaw = ref(false)
const chapterLoading = ref(false)
// 导航代次：每次换书/换章递增。await 回来后若代次已变，说明这次加载已被更新的导航取代，
// 必须丢弃结果，否则慢的旧响应会覆盖新章/新书（快速连点下一章、快速连开两本书）。
let navEpoch = 0
const contentRef = ref<HTMLElement | null>(null)
const legacyReadProposal = ref<ReadingProgress | null>(null)
const resumeCardView = ref<AiResumeCardView | null>(null)
const resumeCardLoading = ref(false)
const resumeCardWarning = ref('')
const showDrawer = ref(false)
// 导图整屏时控件被 Teleport 到 body：抽屉的焦点陷阱会让让位，否则 Tab 会被拽回抽屉。
const mindmapFullscreen = ref(false)
/** 书中地图抽屉；两种阅读模式共用同一份入口与内容。 */
const showMap = ref(false)
/** 章节抽屉的两个视图：目录（章节列表）与导图（本章结构）。 */
const drawerTab = ref<'catalog' | 'mindmap'>('catalog')
const catalogItemRefs = new Map<string, HTMLElement>()
/**
 * 目录行的固定高度与滚动状态：目录动辄几千章（本机最大的一本 6928 章），
 * 一次性渲染几千个 n-list-item 时点开抽屉要卡好几秒。这里只渲染视口内的行。
 * 行高写死成常量，索引与像素一一对应，不必逐行测量。
 */
const CATALOG_ROW_HEIGHT = 40
const catalogScrollRef = ref<HTMLElement | null>(null)
const catalogScrollTop = ref(0)
const catalogViewportHeight = ref(600)
const catalogRange = computed(() =>
  catalogWindowRange(
    filteredCatalog.value.length,
    catalogScrollTop.value,
    catalogViewportHeight.value,
    CATALOG_ROW_HEIGHT,
  ),
)
const catalogWindowStart = computed(() => catalogRange.value.start)
const catalogWindow = computed(() => filteredCatalog.value.slice(catalogRange.value.start, catalogRange.value.end))

function syncCatalogViewport() {
  const el = catalogScrollRef.value
  if (el) catalogViewportHeight.value = el.clientHeight || catalogViewportHeight.value
}

function onCatalogScroll(event: Event) {
  const el = event.target as HTMLElement
  catalogScrollTop.value = el.scrollTop
  if (el.clientHeight) catalogViewportHeight.value = el.clientHeight
}

// Reader prefs (from settings)
const fontSize = ref(DEFAULT_READER_PREFS.fontSize)
const lineHeight = ref(DEFAULT_READER_PREFS.lineHeight)
const theme = ref<ReaderTheme>(DEFAULT_READER_PREFS.theme)
// 应用皮肤切到深色时，没自己选过阅读主题（还停在默认「纸白」）的书跟着进夜间；
// 显式选过其它主题的不动。切回浅色也不回退（夜间正文在浅色界面同样可读），
// 只有用户自己在「外观」里改主题才覆盖。App 那边同时把持久化落到 settings。
watch(() => props.appSkin, (s) => {
  if (s === 'dark' && theme.value === 'paper') theme.value = 'night'
  if (s === 'dark' && theme.value === 'weread-light') theme.value = 'weread-night'
})
const fontFamily = ref<ReaderFontFamily>(DEFAULT_READER_PREFS.fontFamily)
/** 真实书籍的书页字体；参考站默认霞鹜文楷，与经典模式的正文字体分开存。 */
const bookFontFamily = ref<ReaderFontFamily>(DEFAULT_READER_PREFS.bookFontFamily ?? 'wenkai')
/** 真实书籍模式的字号/行距：与经典模式的 fontSize/lineHeight 独立存，切模式不互相覆盖。 */
const realBookFontSize = ref(DEFAULT_READER_PREFS.realBookFontSize ?? 22)
const realBookTextOrientation = ref<ReaderTextOrientation>(DEFAULT_READER_PREFS.realBookTextOrientation ?? 'horizontal')
const realBookLineHeight = ref(DEFAULT_READER_PREFS.realBookLineHeight ?? 1.5)
const contentWidth = ref<ReaderContentWidth>(DEFAULT_READER_PREFS.contentWidth)
const paragraphSpacing = ref<ReaderParagraphSpacing>(DEFAULT_READER_PREFS.paragraphSpacing)
const paragraphIndent = ref(DEFAULT_READER_PREFS.paragraphIndent)
const focusMode = ref<ReaderFocusMode>(DEFAULT_READER_PREFS.focusMode)
const lineGuide = ref<ReaderLineGuide>(DEFAULT_READER_PREFS.lineGuide ?? 'off')
const gutterBar = ref(DEFAULT_READER_PREFS.gutterBar ?? false)
/** 排版方向：竖排只作用于经典阅读的连续滚动，缺省横排。 */
const textOrientation = ref<ReaderTextOrientation>(DEFAULT_READER_PREFS.textOrientation ?? 'horizontal')
const readingMode = ref<ReaderReadingMode>(DEFAULT_READER_PREFS.readingMode)
// 阅读界面与批注手写体偏好已持久化；真实书籍渲染层是 M2 的独立组件，数据层与经典模式共用。
// sheet 仅用于兼容旧设置；界面统一为 classic / realbook。
const bookView = ref<ReaderBookView>('classic')
/** 经典阅读模式：采用微信读书式顶部简洁栏 + 右侧垂直圆形悬浮工具栏 + 清爽纸面排版。 */
const isClassic = computed(() => bookView.value === 'classic')
/** 记录上次浅色主题，供右侧悬浮栏一键日/夜切换时恢复。 */
const lastLightTheme = ref<ReaderTheme>('paper')
/** 微信读书风格外观包（weread-light / weread-night）：chrome 与排版观感由主题驱动。 */
const isWeread = computed(() => theme.value === 'weread-light' || theme.value === 'weread-night')
/** 深色阅读主题：夜间与微信读书夜都算，日/夜切换按钮与系统联动都认这个口径。 */
const isDarkReadingTheme = computed(() => theme.value === 'night' || theme.value === 'weread-night')
function toggleClassicNightTheme() {
  if (isDarkReadingTheme.value) {
    // 微信读书夜直接回微信读书浅色：外观包家族内切换，不落到普通纸白。
    theme.value = theme.value === 'weread-night' ? 'weread-light' : lastLightTheme.value
  } else {
    lastLightTheme.value = theme.value
    // 微信读书浅色切夜保持同一外观包，普通浅色切标准夜间。
    theme.value = theme.value === 'weread-light' ? 'weread-night' : 'night'
  }
}
function toggleClassicReadingMode() {
  setReadingMode(readingMode.value === 'scroll' ? 'screen' : 'scroll')
}

/** 切渲染层（经典/真实书籍）前先 flush：改值后 watch 里再抓，上下文键已换、旧脏标记会被丢。 */
function setBookView(value: ReaderBookView) {
  if (value === bookView.value) return
  void readerProgress.writeNow()
  bookView.value = value
}
/** 经典模式双栏排布开关（微信读书式双栏阅读，与单栏共用正文 DOM 与锚点）。 */
const classicDoubleColumn = ref<boolean>((() => {
  try { return localStorage.getItem(CLASSIC_COLUMNS_KEY) === 'double' } catch { return false }
})())
function toggleClassicColumns() {
  if (pagedView.value) {
    sheetColumns.value = sheetColumns.value === 'double' ? 'single' : 'double'
    return
  }
  const host = contentRef.value
  let anchorPara = viewportCenterPara.value >= 0 ? viewportCenterPara.value : -1
  if (host && anchorPara < 0) {
    const hostTop = host.getBoundingClientRect().top
    const el = Array.from(host.querySelectorAll<HTMLElement>('[data-p]'))
      .find((node) => node.getBoundingClientRect().bottom >= hostTop + 8)
    if (el) anchorPara = Number(el.dataset.p)
  }
  classicDoubleColumn.value = !classicDoubleColumn.value
  try { localStorage.setItem(CLASSIC_COLUMNS_KEY, classicDoubleColumn.value ? 'double' : 'single') } catch {}
  if (anchorPara >= 0) {
    void nextTick(() => {
      const target = contentRef.value?.querySelector<HTMLElement>(`[data-p="${anchorPara}"]`)
      target?.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior })
    })
  }
}
/** 经典模式划线样式：微信读书默认波浪线，支持波浪线 / 直线 / 荧光背景切换。 */
type ClassicMarkStyle = 'wavy' | 'line' | 'bg'
const CLASSIC_MARK_STYLE_LABELS: Record<ClassicMarkStyle, string> = {
  wavy: '波浪线',
  line: '直线',
  bg: '荧光',
}
const classicMarkStyle = ref<ClassicMarkStyle>((() => {
  try {
    const saved = localStorage.getItem(CLASSIC_MARK_STYLE_KEY)
    if (saved === 'wavy' || saved === 'line' || saved === 'bg') return saved
  } catch {}
  return 'wavy'
})())
/** 面板与划词条共用一个真源：改了就落盘，重启不丢。 */
function setClassicMarkStyle(style: ClassicMarkStyle) {
  classicMarkStyle.value = style
  try { localStorage.setItem(CLASSIC_MARK_STYLE_KEY, style) } catch {}
}
function cycleClassicMarkStyle() {
  const order: ClassicMarkStyle[] = ['wavy', 'line', 'bg']
  setClassicMarkStyle(order[(order.indexOf(classicMarkStyle.value) + 1) % order.length])
}
/** 真实书籍的底栏由 Reader 自己画（参考图的图标条），舞台内悬浮条让位。 */
const isRealBook = computed(() => bookView.value === 'realbook')
/** 渲染层偏好：WebGL 复刻；没有 WebGL 的机器和测试环境自动留在 CSS 3D。 */
const webglSupported = detectWebGL()
const storedRenderer = readRealBookRenderer()
// 支持 WebGL 时默认走复刻层；用户显式选过 CSS 3D 才回退，无 WebGL 的机器/测试环境保持 CSS。
const realBookRenderer = ref<RealBookRenderer>(webglSupported && storedRenderer !== 'css' ? 'webgl' : 'css')
/** WebGL 运行时失败后舞台实际走 CSS：分批判定必须跟实际渲染器走，不能只看偏好。 */
const realBookWebglFailed = ref(false)
const realBookLook = ref<RealBookLook>(readRealBookLook())
const realBookOpen = ref(true)
/** 真实书籍底栏显示的缩放倍率：真源在舞台内，靠 update:zoom 同步上来。 */
const realBookZoom = ref(realBookRenderer.value === 'webgl' ? DEFAULT_ZOOM : 1)
const realBookDeskOptions = Object.entries(DESK_PALETTES).map(([id, palette]) => ({ id: id as RealBookDesk, ...palette }))
const realBookEndpaperOptions = Object.entries(ENDPAPER_PALETTES).map(([id, palette]) => ({ id: id as RealBookEndpaper, ...palette }))
const realBookPitchPresets = [
  { value: 1, label: '平视' },
  { value: DEFAULT_TILT_DEG, label: '默认' },
  { value: 52, label: '斜视' },
]
const showThroughActive = (value: number) => Math.abs(realBookLook.value.showThrough - value) < 0.001
const sheetColumns = ref<ReaderSheetColumns>(DEFAULT_READER_PREFS.sheetColumns ?? 'double')
/** 分页渲染层：书页模式与真实书籍共用同一套页表舞台，分支点集中在这一个判据上。 */
const pagedView = computed(() => isRealBook.value || (isClassic.value && readingMode.value === 'screen'))
/** 竖排：经典阅读的连续滚动才有正文滚动容器；屏幕翻页走书页排版，真实书籍是 WebGL 纹理。 */
const verticalText = computed(() => isClassic.value && !pagedView.value && textOrientation.value === 'vertical')
/** 竖排下强制单栏：双栅格会把从右往左的竖排流撕成两块。 */
const effectiveClassicDouble = computed(() => classicDoubleColumn.value && !verticalText.value)
const readerViewportWidth = ref(window.innerWidth)
// 窄窗口只排单栏，保留用户的双栏偏好，窗口变宽后自动恢复。
const effectiveSheetColumns = computed(() => readerViewportWidth.value < 900 ? 1 : sheetColumns.value === 'double' ? 2 : 1)
const classicColumnsActive = computed(() => pagedView.value ? effectiveSheetColumns.value === 2 : classicDoubleColumn.value)
const handwritingFont = ref<ReaderHandwritingFont>(DEFAULT_READER_PREFS.handwritingFont ?? 'none')
const handwritingNoteClass = computed(() => `handwriting-${handwritingFont.value}`)
const showInlineNotes = ref(DEFAULT_READER_PREFS.showInlineNotes ?? true)
const autoScrollSpeed = ref(DEFAULT_READER_PREFS.autoScrollSpeed ?? 3)
const autoNextChapter = ref(DEFAULT_READER_PREFS.autoNextChapter === true)
const dim = ref(DEFAULT_READER_PREFS.dim ?? 0)
// 渲染层整段净化（字体面板「净化」）接持久偏好 hideSiteTail，缺字段按缺省 true。
const hideSiteTail = ref(DEFAULT_READER_PREFS.hideSiteTail ?? true)
// 「工具一直显示」是持久偏好 hideReaderChrome 的反义：hideReaderChrome=false 才常显。
const hideReaderChrome = ref(DEFAULT_READER_PREFS.hideReaderChrome ?? true)
const highlightColor = ref(DEFAULT_READER_PREFS.highlightColor ?? '#ffe45c')
const highlightOpacity = ref(DEFAULT_READER_PREFS.highlightOpacity ?? 35)
// 经典模式排版扩展：页边距档位 / 文字间距 / 自定义背景 / 自定义正文字体。
const pageMargin = ref<NonNullable<ReaderPrefs['pageMargin']>>(DEFAULT_READER_PREFS.pageMargin ?? 'normal')
const letterSpacing = ref(DEFAULT_READER_PREFS.letterSpacing ?? 0)
const customBackground = ref<ReaderPrefs['customBackground']>(undefined)
const customFontName = ref<string | undefined>(undefined)
/** 定时夜间：进入窗口自动切夜间主题、出窗还原手动主题（分钟级对时）。 */
const nightSchedule = ref<ReaderNightSchedule>({ ...(DEFAULT_READER_PREFS.nightSchedule ?? { enabled: false, start: '22:00', end: '07:00' }) })
/** 用户显式选的主题：定时夜间只覆盖呈现，不改这里，出窗按它还原。 */
const manualTheme = ref<ReaderTheme>(theme.value)
/** 久坐提醒间隔（分钟，0 = 关）。 */
const restReminderMinutes = ref(DEFAULT_READER_PREFS.restReminderMinutes ?? 0)
/** 定时夜间是否已经接管过主题；窗口内用户手动改回浅色后本窗口不再抢。 */
const nightAutoApplied = ref(false)
const nightAutoSuppressed = ref(false)
/** 时间输入的草稿：逐字符输入时不能拿上一次的值去规范化，否则永远改不动。 */
const nightStartDraft = ref(nightSchedule.value.start)
const nightEndDraft = ref(nightSchedule.value.end)

function commitNightClock(field: 'start' | 'end'): void {
  const draft = field === 'start' ? nightStartDraft : nightEndDraft
  const committed = normalizeClockText(draft.value, nightSchedule.value[field])
  nightSchedule.value[field] = committed
  draft.value = committed
}
/** 已注册到 document.fonts 的自定义字体；换字体或清空时撤下旧的。 */
let loadedCustomFont: FontFace | null = null
const alwaysShowTools = computed({
  get: () => hideReaderChrome.value === false,
  set: (value: boolean) => { hideReaderChrome.value = value !== true },
})
// 「本章显示原文」只是内存态，换章/重开书即恢复净化，绝不落盘。
const showRawThisChapter = ref(false)
const viewportCenterPara = ref(-1)
// AI state
const aiLoading = ref(false)
const cleanRunning = ref(false)
const cleanJobId = ref('')
const cleanProgress = ref('')
const lastCleanOriginal = ref('')
const aiResult = ref('')
const aiResultTitle = ref('')
const cleanBudget = ref<AiBudgetEstimate | null>(null)
const cleanBudgetMessage = ref('')
const showCleanBudgetConfirm = ref(false)
const lastCleanBudget = ref<AiBudgetEstimate | null>(null)
const catalogQuery = ref('')
const scrollRatioView = ref(0)
const visualPageIndexView = ref(0)
const visualPageCountView = ref(1)
const retryingChapter = ref(false)

// 沉浸工具层
const immersiveMode = ref<ReaderImmersiveMode>('normal')
const toolsVisible = ref(false)
const chapterFadeIn = ref(false)
const temporaryToolReveal = ref(false)
const pointerInToolbar = ref(false)
const activeToolPanel = ref<'tts' | 'shortcuts' | null>(null)
const editingMemoryId = ref('')
type BottomPanel = 'catalog' | 'progress' | 'background' | 'font' | 'view' | 'more'
const activeBottomPanel = ref<BottomPanel | null>(null)
const realBookAppearanceTab = ref<'layout' | 'paper' | 'notes'>('layout')
const realBookAppearanceTabs = [
  { id: 'layout', label: '排版' }, { id: 'paper', label: '纸面' }, { id: 'notes', label: '批注' },
] as const
let realBookPanelTrigger = 'font'
const realBookActiveTool = computed(() => {
  if (showDrawer.value) return 'catalog'
  if (showSearch.value) return 'search'
  if (showMarks.value) return 'marks'
  if (showAiAssistant.value) return 'ai'
  return activeToolPanel.value ?? activeBottomPanel.value
})

/**
 * 目录 / 标记抽屉与参考站左侧面板一致：暗底奶油白字。
 * 关键是不能只在真实书籍里给 darkTheme：下面那组 theme-overrides 是无条件生效的，
 * 经典模式下 theme 为 undefined 时抽屉照样被刷成近黑底，可文字还是浅色主题那套深灰，
 * 目录里除了当前章几乎整片看不清。所以抽屉恒用暗色主题。
 */
const realBookDrawerTheme = computed(() => darkTheme)
const realBookDrawerComponentTheme = computed(() => darkTheme.Drawer)
const realBookDrawerThemeOverrides = {
  common: {
    bodyColor: 'rgba(24, 28, 25, 0.96)',
    cardColor: 'rgba(24, 28, 25, 0.96)',
    modalColor: 'rgba(24, 28, 25, 0.96)',
    popoverColor: 'rgba(24, 28, 25, 0.96)',
    inputColor: 'rgba(244, 235, 211, 0.06)',
    actionColor: 'rgba(244, 235, 211, 0.06)',
    hoverColor: 'rgba(244, 235, 211, 0.08)',
    textColorBase: '#f4ebd3',
    textColor1: 'rgba(244, 235, 211, 0.92)',
    textColor2: 'rgba(244, 235, 211, 0.78)',
    textColor3: 'rgba(244, 235, 211, 0.56)',
    borderColor: 'rgba(244, 235, 211, 0.16)',
    dividerColor: 'rgba(244, 235, 211, 0.12)',
    primaryColor: '#f2d887',
    primaryColorHover: '#f6e3a8',
    primaryColorPressed: '#e6c96f',
    primaryColorSuppl: '#f2d887',
    closeIconColor: 'rgba(244, 235, 211, 0.6)',
    closeIconColorHover: 'rgba(244, 235, 211, 0.9)',
    closeIconColorPressed: 'rgba(244, 235, 211, 0.9)',
  },
}

const aiDrawerThemeOverrides = {
  common: {
    ...realBookDrawerThemeOverrides.common,
    bodyColor: '#181612',
    cardColor: '#1e1a15',
    modalColor: '#1e1a15',
    popoverColor: '#242019',
    inputColor: 'rgba(244, 235, 211, 0.05)',
    actionColor: 'rgba(244, 235, 211, 0.05)',
    borderColor: 'rgba(242, 216, 135, 0.15)',
    dividerColor: 'rgba(242, 216, 135, 0.11)',
  },
}
/**
 * 真实书籍底栏收起后只剩底边那根小横条（iPhone 的 Home 指示条读法）：
 * 不交互时把整条图标带收走，书桌照完整露出来；点横条或点书页中区再展开。
 * 面板 / 目录抽屉开着时必须保持展开，否则它们会挂在一个看不见的栏上。
 */
const realBookBarCollapsed = computed(() =>
  isRealBook.value && !toolsVisible.value && !activeBottomPanel.value && !showDrawer.value)
let lastToolActivityAt = Date.now()
let toolHideTimer: ReturnType<typeof setTimeout> | null = null
// 阅读页用 v-show 常驻挂载：靠根元素的真实尺寸判断「是不是又回到这一页」。
const readerRootRef = ref<HTMLElement | null>(null)
// 上一次观测到的「本页是否在屏幕上」：null 表示还没观测过。
let readerOnScreen: boolean | null = null
let readerVisibilityObserver: ResizeObserver | null = null

const prefsReady = ref(false)
let prefsSaveTimer: ReturnType<typeof setTimeout> | null = null
let pendingReaderPrefs: ReaderPrefs | null = null
let prefsSaveChain: Promise<void> = Promise.resolve()
let prefsFailureNotified = false

/** 当前章在目录中的位置与下一章：听书续播/自动下一章与统计共用，定义提前到接线处之前。 */
const currentChapterIndex = computed(() => chapters.value.findIndex((chapter) => chapter.id === currentChapter.value?.id))
const followingChapter = computed(() => currentChapterIndex.value >= 0 && currentChapterIndex.value < chapters.value.length - 1 ? chapters.value[currentChapterIndex.value + 1] : null)
const chapterReady = computed(() => Boolean(currentChapter.value && currentChapter.value.status === 'ready' && chapterBody.value))
const paras = computed(() => splitIntoParagraphs(chapterBody.value))
// 经典正文窗口化渲染：整块逻辑搬到了 readerRenderWindow.ts，这里只接线（名字保持原样，模板与调用点都不用改）
const { visibleParaIndexes, renderedCount, renderWindowStart, isLargeChapter, avgParaHeight, topGapHeight,
  bottomGapHeight, topGapStyle, bottomGapStyle, refreshAvgParaHeight, followRenderWindow, waitForParagraph,
  currentRenderGeneration, invalidateMeasuredWindow, disposeRenderWindow } = useReaderRenderWindow({
  chapterBody, contentRef, fontSize, lineHeight, verticalText, hideSiteTail, showRawThisChapter, paras,
  syncVisualPage, collectParagraphSpans, contentAxis: (pane) => contentAxis(pane), scrollContentTo: (position, behavior) => scrollContentTo(position, behavior)})
// 听书（TTS）：整块逻辑搬到了 readerTts.ts，这里只接线（名字保持原样，模板与调用点都不用改）
const { ttsRate, ttsAutoNext, ttsSource, ttsRoleVoices, ttsRoleCount, ttsVoiceURI, ttsVoices, ttsSavedPosition, chapterBodyHash,
  refreshTtsVoices, ttsSupported, ttsSpeaking, ttsPaused, spokenPara, ttsError, ttsSleepMinutes, ttsStart, ttsPause,
  ttsResume, ttsRetry, ttsNext, ttsPrevious, setTtsSleepMinutes, updateTtsRate, withTtsRoles, stopTts,
  ttsStartCurrent, ttsStartBeginning, ttsCommands, ttsContinueSaved, releaseTtsMediaKeys } = useReaderTts({
  message, book, chapters, currentChapter, chapterBody, contentRef, viewportCenterPara, followingChapter,
  chapterReady, paras, waitForParagraph, openChapter})
/** 本机是否要求减少动效：翻页/跳转的滚动行为统一走这里。 */
function hereScrollBehavior(): ScrollBehavior {
  return readerScrollBehavior(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true)
}

let pendingScrollPara = -1
// 本书内全文搜索：整块逻辑搬到了 readerSearch.ts，这里只接线（名字保持原样，模板与调用点都不用改）
// 接线里的 getter/回调都是惰性调用：pendingRealBookAnchor、openChapter 等声明在后面，
// 只要不在接线当下求值就没问题；pendingScrollPara 已提前声明，get/set 直接读写它。
const { showSearch, searchQuery, searchHighlightCenter, searching, searchHits, hitNav, chapterMatchList, openSearch,
  runSearch, onSearchEnter, jumpToHit, searchNavVisible, searchNavLabel, stepSearchMatch, invalidateSearchRuns } = useReaderSearch({
  message, book, chapters, currentChapter, contentRef, pagedView, verticalText, viewportCenterPara, paras,
  currentRenderGeneration, waitForParagraph,
  pendingScrollPara: { get: () => pendingScrollPara, set: (value) => { pendingScrollPara = value } },
  pendingRealBookAnchor: () => pendingRealBookAnchor, openChapter})

// 书签 / 划线笔记：整块逻辑搬到了 readerMarks.ts，这里只接线（名字保持原样，模板与调用点都不用改）
const marks = useReaderMarks({
  bookId: () => book.value?.id,
  currentChapterId: () => currentChapter.value?.id,
  normalizedBody: () => normalizedBody.value,
  chapterOrder: () => new Map(chapters.value.map((chapter, index) => [chapter.id, index])),
  notify: (kind, text) => {
    if (kind === 'error') message.error(text)
    else if (kind === 'info') message.info(text)
    else message.success(text)
  },
  onAnnotationAdded: (annotation) => {
    if (!annotation.note) return
    showInlineNotes.value = true
    // 分页书台/书页要跳到卡片所在页；经典模式滚到被批注段落即可。
    if (pagedView.value) revealRealBookNote(annotation.id)
    else {
      const paragraph = paraNormStarts.value.findIndex((start, index) =>
        start <= annotation.start && annotation.start < start + (paras.value[index]?.length ?? 0) + 2)
      if (paragraph >= 0) void waitForParagraph(paragraph).then(() => scrollToParagraphOffset(paragraph, 0, 0))
    }
  },
})
const {
  annotations,
  lostHighlightIds,
  showMarks,
  editingNoteId,
  noteDraft,
  currentHighlightRanges,
  chapterBookmark,
  sortedMarks,
  markGroups,
  markColors,
  setColor,
  wordbookHighlights,
  wordbookTerms,
  wordbookTrimmed,
  reload: reloadAnnotations,
  resolveCurrentChapter: resolveCurrentAnnotations,
  toggleBookmark,
  saveNoteText,
  saveNote,
  remove: deleteAnnotation,
  deleteConfirmText,
} = marks
const restoringChat = ref(false)

// 批注与选区工具条：整块逻辑搬到了 readerSelectionPanel.ts，这里只接线（名字保持原样，模板与调用点都不用改）
const { normalizedBody, paraNormStarts, realBookInlineNotes, classicInlineNotes, inlineNoteMarks, inlineNoteRevealId,
  inlineNoteRevealToken, revealRealBookNote, inlineNoteEditor, inlineNoteDraft, inlineNoteTagsDraft,
  inlineNoteSaving, inlineNoteDeleteArmed, inlineNoteError, inlineNoteExcerpt, openInlineNoteEditor, lastSelRect, applySelPopupPosition,
  closeInlineNoteEditor, saveInlineNote, deleteInlineNote, selection, selPopupX, selPopupY, showSelPopup,
  selectedExcerpt, selectedRange, showDirectNote, directNoteDraft, selectionOffsets, onContentMouseup,
  presentSelectionRange, closeSelectionTools, saveDirectNote, SELECTION_ACTIONS, isPinned, SEL_AI_ACTIONS,
  pinnedBarActions, SEL_MENU_DIVIDER_AT, showModelMenu, modelMenuQuery, aiModelValue, aiModelOptions, aiModelLabel,
  modelMenuOptions, toggleModelMenu, loadAiModelOptions, applyAiModel, onTogglePin, pinDragFrom, pinDragOver,
  pinnedIndexOf, onPinDragStart, onPinDragOver, onPinDragLeave, onPinDragEnd, onPinDrop, movePinnedByOne,
  runSelectionAction, exportMarksMarkdown, showSelMenu, inlineAskStyle, copyInlineAnswer, stopInlineAsk,
  selMenuStyle } = useReaderSelectionPanel({
  message, book, currentChapter, contentRef, theme, bookView, pagedView, showInlineNotes, paras, marks, saveNoteText,
  annotations, deleteAnnotation, lostHighlightIds, realBookPitch: () => realBookPitch.value,
  realBookBatchedChapter: () => realBookBatchedChapter.value, gotoRealBookAnchor: (anchor) => gotoRealBookAnchor(anchor), askSelectedText: (kind) => askSelectedText(kind), openMemoryGraphAt: (name) => openMemoryGraphAt(name),
  readSelectionAloud, explainSelection: (kind) => explainSelection(kind), getSelectedText: () => getSelectedText(),
  askSelectionInAgent: (question) => askSelectionInAgent(question), openInlineAsk: () => openInlineAsk(),
  translateSelectedText: () => translateSelectedText(), inlineAsk: () => inlineAsk})

// 分页舞台（渲染切片/真实书籍分批连排）：整块逻辑搬到了 readerPagedStage.ts，这里只接线（名字保持原样）
const { renderedParas, visibleParas, realBookStageRef, realBookHostRef, realBookAnchor, realBookRestoreAnchor,
  realBookPage, realBookPageCount, realBookPitch, realBookRestoreToken, pendingRealBookAnchor, realBookVisibleParas,
  realBookParagraphTexts, realBookBatchedChapter, realBookBatchStart, realBookBatch, realBookBatchHead,
  realBookBatchTail, gotoRealBookAnchor, onRealBookBatchForward, onRealBookBatchBackward, realBookStageNotes,
  realBookPageLabel, realBookContinuous, setRealBookContinuous, realBookWindow, realBookContinuousActive,
  effectiveRealBookParagraphs, effectiveRealBookParagraphIndexes, effectiveRealBookWindowChapters,
  realBookVerticalAnnotations, onRealBookAnchorUpdate, realBookHighlightSpans, realBookRatio, positionRatio } = useReaderPagedStage({
  book, chapterBookId, chapters, currentChapter, chapterBody, contentRef, realBookTextOrientation, bookView, isRealBook,
  realBookRenderer, realBookWebglFailed, realBookLook, realBookOpen, realBookZoom, pagedView, scrollRatioView, paras,
  renderedCount, visibleParaIndexes, renderWindowStart, showSearch, searchQuery, searchHighlightCenter, hitNav,
  lostHighlightIds, currentHighlightRanges, resolveCurrentAnnotations, annotations, paraNormStarts, inlineNoteMarks,
  realBookInlineNotes, stopAutoScroll, readerProgress: () => readerProgress, paragraphAnchor: () => paragraphAnchor(),
  scrollToParagraphAnchor: (progress) => scrollToParagraphAnchor(progress), scrollToRatio: (ratio) => scrollToRatio(ratio)})

// 选区提问与记忆：整块逻辑搬到了 readerMemoryPanel.ts，这里只接线（名字保持原样，模板与调用点都不用改）
const { askSelectedText, saveAnswerAsSelectionNote, canSaveSelectionNote, visibleMemoryCharacters,
  visibleMemoryRelations, visibleMemoryForeshadows, visibleMemoryEvents, visibleMemoryCount, memoryGraphUpto,
  memoryGraphCurrentIndex, memoryGraphCounts, memoryGraphOpen, memoryGraphFocus, memoryGraphPanel, openMemoryGraphAt,
  memoryRevealNames, memoryName, memoryCharacterLabel, jumpToAnnotation } = useReaderMemoryPanel({
  message, book, chapters, currentChapter, pagedView, paras,
  pendingScrollPara: { get: () => pendingScrollPara, set: (value) => { pendingScrollPara = value } }, marks,
  restoringChat, selectionOffsets, selectedRange, showSelPopup, closeSelectionTools, paraNormStarts, selectedExcerpt,
  pendingRealBookAnchor, openChapter, scrollToRatio: (ratio) => scrollToRatio(ratio),
  aiAssistantTab: () => aiAssistantTab, sendChat: () => sendChat(), memoryData: () => memoryData,
  chatAssistantIndex: () => chatAssistantIndex, showAiAssistant: () => showAiAssistant,
  selectionNoteSaving: () => selectionNoteSaving, selectionNoteTarget: () => selectionNoteTarget,
  chatInput: () => chatInput, getSelectedText: () => getSelectedText(), chatJobId: () => chatJobId,
  chatMessages: () => chatMessages, memoryQuery: () => memoryQuery, chatLoading: () => chatLoading})
// 序号守卫：慢加载的旧字体回来时名字已换，不得再注册（否则残留多个 spbf-custom 字面）。
// customFontReady 是注册完成信号（含撤下/失败），书页 stage 等不到未注册字面的 fonts.load，
// 靠它触发重排版。
let customFontLoadSeq = 0
const customFontReady = ref(0)
watch(customFontName, async (name) => {
  const seq = ++customFontLoadSeq
  if (loadedCustomFont) {
    document.fonts.delete(loadedCustomFont)
    loadedCustomFont = null
  }
  if (!name) {
    customFontReady.value++
    return
  }
  try {
    const face = new FontFace('spbf-custom', `url(spbf-font://u/${encodeURIComponent(name)})`)
    await face.load()
    if (seq !== customFontLoadSeq) return
    document.fonts.add(face)
    loadedCustomFont = face
    customFontReady.value++
  } catch {
    if (seq === customFontLoadSeq) {
      message.warning('自定义字体加载失败，已回退默认字体')
      customFontReady.value++
    }
  }
})
// 换章后导航态必须跟着重建：章内命中列表按新章正文就地枚举，
// 落点对齐视口中心；本章不在命中列表里就收掉导航，避免用上一章的列表步进。
watch(() => currentChapter.value?.id, () => {
  if (!hitNav.value || pagedView.value) return
  const q = searchQuery.value.trim()
  chapterMatchList.value = chapterMatches(paras.value, q)
  const hitIndex = searchHits.value.findIndex((h) => h.chapterId === currentChapter.value?.id)
  if (hitIndex < 0 || !chapterMatchList.value.length) {
    hitNav.value = null
    chapterMatchList.value = []
    return
  }
  const local = nextMatchFrom(chapterMatchList.value, viewportCenterPara.value, 1) ?? chapterMatchList.value[0]!
  hitNav.value = { hitIndex, matchIndex: chapterMatchList.value.indexOf(local) }
})

function scrollToPendingPara() {
  if (pendingScrollPara < 0 || !contentRef.value) return
  const i = pendingScrollPara
  pendingScrollPara = -1
  const generation = currentRenderGeneration()
  void waitForParagraph(i, generation).then(async (ready) => {
    if (!ready) return
    await nextTick()
    contentRef.value?.querySelector(`[data-p="${i}"]`)?.scrollIntoView({ block: 'center' })
  })
}

// Keyboard shortcuts
const FONT_MIN = 12
const FONT_MAX = 36

function anyDrawerOpen() {
  return (
    showDrawer.value ||
    showMap.value ||
    showAiAssistant.value ||
    showSearch.value ||
    showMarks.value ||
    Boolean(inlineNoteEditor.value) ||
    activeToolPanel.value !== null ||
    activeBottomPanel.value !== null
  )
}

function selectionOpen() {
  return showSelPopup.value || showDirectNote.value || Boolean(selectedExcerpt.value)
}

function clearToolHideTimer() {
  if (!toolHideTimer) return
  clearTimeout(toolHideTimer)
  toolHideTimer = null
}

function scheduleToolHide() {
  clearToolHideTimer()
  // 点按显隐由正文中区决定，不再按空闲秒数把工具收回去。
  // 面板、选区、工具栏焦点仍阻止误收。下载 running 只挡 Esc，不在这里扩大。
}

/**
 * 进入阅读页时把工具层收回默认态：正文和左侧书脊优先。
 * 例外：当前书正在下载，正文没被点过也得让「已下 x / y 章」和「取消」看得见。
 * 进页面算新的一次进入，上一次下载期留下的显隐意图在这里作废。
 */
function collapseToolsForEntry() {
  toolsVisible.value = false
  temporaryToolReveal.value = false
  pointerInToolbar.value = false
  lastToolActivityAt = Date.now()
  clearToolHideTimer()
  downloadToolsIntent.value = 'untouched'
  revealToolsForDownload()
  // 下载 running 优先；没在下载时才按「工具一直显示」偏好把顶栏留在屏幕上。
  revealToolsForPreference()
}

/** 当前下载状态里顶栏关心的两个字段，供纯函数判定。 */
function currentDownloadSignal(): { status: string; bookId: string } | null {
  const p = downloadProgress.value
  if (!p) return null
  return { status: p.status, bookId: p.bookId }
}

/** 下载 running 期间自动露出顶栏；这不是「禁止收起」，用户点中区照样能收。 */
function revealToolsForDownload() {
  if (!shouldForceToolsForDownload(downloadProgress.value, book.value?.id)) return
  if (downloadToolsIntent.value === 'collapsed') return
  toolsVisible.value = true
  temporaryToolReveal.value = false
  lastToolActivityAt = Date.now()
  clearToolHideTimer()
}

/** 偏好「工具一直显示」打开时，进页面与下载结束都按偏好把顶栏留在屏幕上。 */
function revealToolsForPreference() {
  if (!shouldRevealToolsForPreference(hideReaderChrome.value)) return
  toolsVisible.value = true
  temporaryToolReveal.value = false
  lastToolActivityAt = Date.now()
  clearToolHideTimer()
}

/**
 * 下载状态变化时同步顶栏：
 * 开始 running → 自动露出；由 running 变结束 → 用户没表态过就回到收起。
 * 判定集中在 resolveDownloadToolsPolicy，这里只落状态。
 */
function applyDownloadToolsPolicy(previous: DownloadSignal | null, next: DownloadSignal | null) {
  const decision = resolveDownloadToolsPolicy({
    previous,
    next,
    currentBookId: book.value?.id,
    intent: downloadToolsIntent.value,
  })
  downloadToolsIntent.value = decision.intent
  if (decision.visible === true) {
    toolsVisible.value = true
    temporaryToolReveal.value = false
    lastToolActivityAt = Date.now()
    clearToolHideTimer()
  } else if (decision.visible === false) {
    collapseToolsForEntry()
  }
}

/**
 * 本页离开又回来（书库点书卡、从其他页返回）时工具默认收起。
 * 首次观测只登记，常驻可见期间不打断正在阅读的人。
 * 只动工具层，不动阅读位置、沉浸模式和面板状态。
 */
function applyReaderOnScreen(isOnScreen: boolean) {
  const wasOnScreen = readerOnScreen
  readerOnScreen = isOnScreen
  if (shouldResetReaderToolsOnEntry(wasOnScreen, isOnScreen)) collapseToolsForEntry()
}

function startReaderVisibilityWatch() {
  const el = readerRootRef.value
  if (!el || readerVisibilityObserver || typeof ResizeObserver === 'undefined') return
  // v-show 切到 display:none 时尺寸归零，切回来时恢复：这是「重入本页」的真实信号。
  readerVisibilityObserver = new ResizeObserver((entries) => {
    const rect = entries[entries.length - 1]?.contentRect
    const onScreen = rect ? rect.width > 0 && rect.height > 0 : el.clientWidth > 0 || el.clientHeight > 0
    applyReaderOnScreen(onScreen)
  })
  readerVisibilityObserver.observe(el)
}

function stopReaderVisibilityWatch() {
  readerVisibilityObserver?.disconnect()
  readerVisibilityObserver = null
  readerOnScreen = null
}

/**
 * 切出本页：自动滚屏这类帧循环必须停。
 *
 * Reader 的实例由 KeepAlive 保留，或在嵌入场景由 active 控制。
 * 切出页面时暂停滚屏，避免后台继续占用 CPU；切回仍保留阅读状态。
 */
watch(readerActive, (active) => {
  if (active) {
    // 失活时没抓成的待捕获进度，回来后重新排期补抓。
    if (readerProgress.pending()) readerProgress.schedule()
    return
  }
  stopAutoScroll()
  // 切出本页前 flush 待捕获进度（容器随即隐藏，几何就抓不准了）。
  void readerProgress.writeNow()
})

function revealTools(temporary = false) {
  toolsVisible.value = true
  temporaryToolReveal.value = temporary
  lastToolActivityAt = Date.now()
  scheduleToolHide()
}

/** 只用于 Esc 与进页面自动露出：下载 running 时不收顶栏。点按中区不受这条限制。 */
function downloadKeepsTools(): boolean {
  return isCurrentBookDownloading(downloadProgress.value, book.value?.id)
}

/**
 * 关掉底栏的面板 / 目录抽屉，不再经过 toggleBottomPanel——那个入口会顺手把
 * 工具层重新露出来，收起底栏时反而把它顶回展开态。
 */
function closeBottomPanel() {
  if (activeBottomPanel.value === 'catalog') showDrawer.value = false
  activeBottomPanel.value = null
}

/** 从底边横条展开底栏：横条本身随即卸载，键盘焦点要跟着落进底栏第一个按钮。 */
function revealReaderToolsFromDock() {
  toggleReaderTools()
  void nextTick(() => {
    const bar = readerRootRef.value?.querySelector<HTMLElement>('.reader-bottombar')
    bar?.querySelector<HTMLElement>('button:not([disabled])')?.focus()
  })
}

function toggleReaderTools() {
  const downloading = isCurrentBookDownloading(downloadProgress.value, book.value?.id)
  if (toolsVisible.value) {
    toolsVisible.value = false
    temporaryToolReveal.value = false
    clearToolHideTimer()
    // 面板是底栏的子浮层：底栏要收进横条，面板不能跟着一起消失在半空。
    closeBottomPanel()
    if (isRealBook.value) {
      activeToolPanel.value = null
      void nextTick(() => readerRootRef.value?.querySelector<HTMLButtonElement>('.real-book-dock')?.focus())
    }
    // 手动收起也算表过态：下载 running 期间不再被自动逻辑顶回来。
    if (downloading) downloadToolsIntent.value = 'collapsed'
    return
  }
  revealTools(immersiveMode.value === 'locked')
  if (downloading) downloadToolsIntent.value = 'revealed'
}

/**
 * 全屏开关：底栏的全屏按钮走浏览器 Fullscreen API。
 * Electron 窗口支持时直接进/出全屏；不支持（或权限被拒）时静默失败，
 * 按钮状态由 fullscreenchange 事件回写，不会卡在「已全屏」。
 */
const isFullscreen = ref(false)
function syncFullscreenState() {
  isFullscreen.value = document.fullscreenElement != null
}
async function toggleReaderFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    // 环境不支持全屏：按钮不生效，不弹错。
  }
}

/** 点正文三分区：中区只显隐工具，左右翻屏。选区条仍由 onContentMouseup 自己出。 */
function onContentZoneMouseup(e: MouseEvent) {
  onContentMouseup(e)
  if (!book.value || e.button !== 0) return
  const el = contentRef.value
  if (!el) return
  const zone = readerContentZone({
    clientX: e.clientX,
    contentLeft: el.getBoundingClientRect().left,
    contentWidth: el.clientWidth,
    target: e.target,
    selectionCollapsed: window.getSelection()?.isCollapsed !== false,
  })
  if (!zone) return
  if (zone === 'center') {
    toggleReaderTools()
    return
  }
  // 章首 / 章末停住：点按只在本章内翻屏，不换章（换章走章末的「下一章」卡片与 ←/→ 快捷键）。
  const axis = contentAxis(el)
  if (!axis) return
  if (!readerTapCanPage({
    zone,
    scrollTop: axis.position,
    scrollHeight: axis.extent,
    clientHeight: axis.viewport,
  })) return
  // 竖排从右往左读：点左边是往后读，点右边是回退，与横排正好相反。
  const forwardSign = verticalText.value ? -1 : 1
  pageByScreen((zone === 'left' ? -forwardSign : forwardSign) as 1 | -1)
}

/**
 * 书页 / 真实书籍：纸面也分三区——左右区翻页，中区显隐工具条。
 * 纸面宽度与经典模式不同（书台是整个舞台，书页是那张纸），所以按舞台给的纸面元素分区。
 * 点按钮或用于选字的那一下不算，否则选完词工具条会自己闪出来。
 */
function onPagedZoneMouseup(e: MouseEvent) {
  if (!book.value || e.button !== 0 || e.defaultPrevented) return
  if (window.getSelection()?.isCollapsed === false) return
  const target = e.target as HTMLElement | null
  if (target?.closest('button, a, input, textarea, select, label, [contenteditable="true"], [role="button"]')) return
  const paper = realBookStageRef.value?.paperEl ?? realBookHostRef.value
  if (!paper) return
  const rect = paper.getBoundingClientRect()
  const width = rect.width || paper.clientWidth
  // 纸面还没量出宽度（首帧、窗口刚打开）时不分区：按中区处理，只显隐工具，
  // 不能因为量不到宽度就把点击丢掉——那样点纸面什么反应都没有。
  const zone = width > 0
    ? readerContentZone({
      clientX: e.clientX,
      contentLeft: rect.left,
      contentWidth: width,
      target: e.target,
      selectionCollapsed: true,
    })
    : 'center'
  if (!zone) return
  if (zone === 'center') {
    toggleReaderTools()
    return
  }
  const forwardSide = realBookStageRef.value?.isVertical ? 'left' : 'right'
  pageByScreen(zone === forwardSide ? 1 : -1)
}

function onToolbarEnter() {
  pointerInToolbar.value = true
  revealTools(immersiveMode.value === 'locked')
}

function onToolbarLeave() {
  pointerInToolbar.value = false
  if (immersiveMode.value === 'locked' && temporaryToolReveal.value && !anyDrawerOpen() && !selectionOpen()) {
    toolsVisible.value = false
    temporaryToolReveal.value = false
    return
  }
  lastToolActivityAt = Date.now()
  scheduleToolHide()
}

function onReaderFocusIn(e: FocusEvent) {
  const target = e.target as HTMLElement | null
  // 收起态返回键一点击就会获得焦点；若因此展开工具条，它会在 mouseup 前被卸载。
  if (target?.closest('.real-book-dock, .real-book-back, .reader-float-back')) return
  revealTools(immersiveMode.value === 'locked')
}

function toggleToolPanel(panel: 'tts' | 'shortcuts') {
  if (isRealBook.value) realBookPanelTrigger = panel === 'tts' ? 'tts' : 'more'
  activeToolPanel.value = activeToolPanel.value === panel ? null : panel
  if (activeToolPanel.value) activeBottomPanel.value = null
  revealTools(immersiveMode.value === 'locked')
}

/** 顶栏 AI 按钮一键开关侧栏，不再先弹一层小菜单。 */
function toggleAiAssistant() {
  activeToolPanel.value = null
  activeBottomPanel.value = null
  if (showAiAssistant.value) showAiAssistant.value = false
  else void openAiAssistant('qa')
}

function toggleBottomPanel(panel: BottomPanel) {
  if (isRealBook.value) realBookPanelTrigger = panel === 'background' || panel === 'font' ? 'more' : panel
  if (panel === 'catalog') {
    activeBottomPanel.value = null
    activeToolPanel.value = null
    showDrawer.value = !showDrawer.value
    revealTools(immersiveMode.value === 'locked')
    return
  }
  const next = activeBottomPanel.value === panel ? null : panel
  if (next) {
    activeBottomPanel.value = next
    activeToolPanel.value = null
  } else {
    closeBottomPanel()
  }
  revealTools(immersiveMode.value === 'locked')
}

function restoreRealBookToolFocus() {
  if (!isRealBook.value) return
  void nextTick(() => readerRootRef.value?.querySelector<HTMLButtonElement>(`[data-rb-action="${realBookPanelTrigger}"]`)?.focus())
}

function closeRealBookPanel() {
  activeBottomPanel.value = null
  activeToolPanel.value = null
  restoreRealBookToolFocus()
}

function onRealBookToolbarAction(action: string) {
  if (action === 'prev') { realBookStageRef.value?.prevPage(); return }
  if (action === 'next') { realBookStageRef.value?.nextPage(); return }
  if (action === 'library') { emit('back'); return }
  if (action === 'collapse') { toggleReaderTools(); return }
  realBookPanelTrigger = action
  if (action === 'catalog') toggleBottomPanel('catalog')
  else if (action === 'search') { closeBottomPanel(); activeToolPanel.value = null; openSearch() }
  else if (action === 'marks') { closeBottomPanel(); activeToolPanel.value = null; showMarks.value = !showMarks.value }
  else if (action === 'tts') toggleToolPanel('tts')
  else if (action === 'ai') toggleAiAssistant()
  else if (action === 'font' || action === 'view' || action === 'more' || action === 'progress') toggleBottomPanel(action)
}

function onRealBookAppearanceKeydown(e: KeyboardEvent) {
  const index = realBookAppearanceTabs.findIndex((tab) => tab.id === realBookAppearanceTab.value)
  const next = e.key === 'ArrowRight' ? (index + 1) % 3 : e.key === 'ArrowLeft' ? (index + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1
  if (next < 0) return
  e.preventDefault()
  e.stopPropagation()
  realBookAppearanceTab.value = realBookAppearanceTabs[next]!.id
  void nextTick(() => readerRootRef.value?.querySelector<HTMLButtonElement>(`[data-appearance-tab="${realBookAppearanceTab.value}"]`)?.focus())
}

function toggleImmersiveLock() {
  const result = resolveImmersiveKey('m', immersiveMode.value)
  if (!result) return
  immersiveMode.value = result.mode
  toolsVisible.value = result.toolsVisible
  temporaryToolReveal.value = result.temporaryReveal
  lastToolActivityAt = Date.now()
  scheduleToolHide()
}

function closeTopReaderOverlay() {
  if (inlineNoteEditor.value) closeInlineNoteEditor()
  else if (showMap.value) showMap.value = false
  else if (showAiAssistant.value) showAiAssistant.value = false
  else if (showSearch.value) showSearch.value = false
  else if (showMarks.value) showMarks.value = false
  else if (showDrawer.value) showDrawer.value = false
  else if (activeBottomPanel.value) activeBottomPanel.value = null
  else if (activeToolPanel.value) activeToolPanel.value = null
  else if (hitNav.value) {
    // 只有命中导航还活着：收掉浮层与高亮。
    hitNav.value = null
    chapterMatchList.value = []
  }
  restoreRealBookToolFocus()
}

/**
 * 浮层打开时的 Esc 兜底：焦点落在抽屉里的按钮/输入框时，Naive UI 的焦点陷阱会在容器层
 * 吃掉气泡阶段的事件，`onReaderKeydown` 里的 `close-drawer` 就轮不到执行。
 * 捕获阶段先关一次，并阻止冒泡，避免同一次 Esc 被处理两遍。
 * 输入法组合期间（isComposing）不接管，否则会抢走取消候选词的 Esc。
 */
function onOverlayEscapeCapture(e: KeyboardEvent) {
  // 失活（切到书库/浏览等页签，KeepAlive 下本页不卸载）时不接管 Esc，
  // 否则会吞掉当前页对话框的 Esc，与 Browse/Library 的 active 门控一致。
  if (!readerActive.value) return
  if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
  // 导图全屏时 Esc 归导图自己处理（退出全屏），抽屉不能跟着一起关
  if (mindmapFullscreen.value) return
  if (!anyDrawerOpen()) {
    // 抽屉全关但命中导航还活着：Esc 收掉浮层与高亮。
    if (hitNav.value) {
      e.preventDefault()
      hitNav.value = null
      chapterMatchList.value = []
    }
    return
  }
  e.preventDefault()
  e.stopPropagation()
  closeTopReaderOverlay()
  revealTools(immersiveMode.value === 'locked')
}

function toggleTtsFromShortcut() {
  if (isRealBook.value) {
    activeBottomPanel.value = null
    realBookPanelTrigger = 'tts'
  }
  activeToolPanel.value = 'tts'
  revealTools(immersiveMode.value === 'locked')
  if (!ttsSupported) return
  if (!ttsSpeaking.value) void ttsContinueSaved()
  else if (ttsPaused.value && ttsError.value) ttsRetry()
  else if (ttsPaused.value) ttsResume()
  else ttsPause()
}

/**
 * 经典模式段落朗读按钮的 roving tabindex：整章只留一个 Tab 停靠点
 * （曾每段一个、长章可达 2000 个，Tab 穿越正文等于灾难）。
 * 焦点落在按钮上时 ↑/↓ 逐段移动、Home/End 到首/末段，Enter/Space 仍是
 * 原生按钮激活；鼠标点击照旧。窗口化渲染时 roving 段可能不在当前窗口，
 * 停靠点回退到窗口首段，保证 Tab 永远进得来。
 */
const classicTtsRovingPara = ref(0)
const classicTtsTabPara = computed(() => {
  const indexes = visibleParas.value.map((para) => para.index)
  return indexes.includes(classicTtsRovingPara.value) ? classicTtsRovingPara.value : (indexes[0] ?? -1)
})

function onParaTtsKeydown(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if (!dir && e.key !== 'Home' && e.key !== 'End') return
  // Home/End 在全局键盘里是滚到章首/章尾；焦点在段落按钮上时先归段落导航。
  e.preventDefault()
  e.stopPropagation()
  const buttons = [...(contentRef.value?.querySelectorAll<HTMLButtonElement>('.para-tts-start') ?? [])]
  const at = buttons.indexOf(e.currentTarget as HTMLButtonElement)
  const next = e.key === 'Home' ? buttons[0] : e.key === 'End' ? buttons[buttons.length - 1] : buttons[at + dir]
  if (!next) return
  const para = Number(next.closest('[data-p]')?.getAttribute('data-p'))
  if (Number.isFinite(para)) classicTtsRovingPara.value = para
  next.focus()
  next.scrollIntoView({ block: 'nearest' })
}

function startTtsFromParagraph(index: number) {
  if (!chapterReady.value || !ttsSupported || !paras.value[index]) return
  closeSelectionTools()
  revealTools(immersiveMode.value === 'locked')
  void withTtsRoles(() => ttsStart(index))
}

/**
 * 划词工具栏的「朗读」：从选区所在的那一段开始读。
 * 选区不跨段时就是该段；找不到对应段就退回当前正在读的段，不静默无反应。
 */
function readSelectionAloud() {
  if (!ttsSupported) {
    message.warning('当前环境不支持朗读')
    return
  }
  const range = selectedRange.value ?? selectionOffsets()
  const excerpt = selectedExcerpt.value || getSelectedText()
  let index = -1
  if (range) {
    let cursor = 0
    for (let i = 0; i < paras.value.length; i += 1) {
      const start = cursor
      const end = start + paras.value[i]!.length
      if (range.start >= start && range.start <= end) { index = i; break }
      cursor = end + 2
    }
  }
  if (index < 0 && excerpt) {
    const probe = excerpt.trim().slice(0, 30)
    if (probe) index = paras.value.findIndex((paragraph) => paragraph.includes(probe))
  }
  startTtsFromParagraph(Math.max(0, index))
}

function syncVisualPage() {
  const el = contentRef.value
  const axis = contentAxis(el)
  if (!el || !axis) {
    visualPageIndexView.value = 0
    visualPageCountView.value = 1
    return
  }
  visualPageCountView.value = visualPageCount(axis.extent, axis.viewport)
  visualPageIndexView.value = visualPageIndex(axis.position, axis.extent, axis.viewport)
}

function snapToVisualPage() {
  const el = contentRef.value
  if (!el || readingMode.value !== 'screen') return
  const spans = collectParagraphSpans(el)
  let targetTop: number
  if (spans.length) {
    // 回吸也落段落边界：停在半段时收到该段段首；超长段保持原地，不硬拽回很远的段首。
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
    targetTop = Math.max(0, Math.min(snapScrollTopToParagraph(spans, el.scrollTop, 2, el.clientHeight), maxTop))
  } else {
    const index = visualPageIndex(el.scrollTop, el.scrollHeight, el.clientHeight)
    targetTop = scrollTopForVisualPage(index, el.scrollHeight, el.clientHeight)
  }
  // 已经对齐就别再滚：省掉一次无意义的平滑滚动，也避免它触发 scroll 事件再回吸。
  if (Math.abs(el.scrollTop - targetTop) < 1) return

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
  // 抑制这段时间内的自动回吸，否则 smooth 滚动的中间帧会被当成"用户停在半页"。
  suppressPageSnapFor(reduceMotion ? 200 : 520)
  el.scrollTo({
    top: targetTop,
    behavior: reduceMotion ? 'auto' : 'smooth',
  })
  syncVisualPage()
}

function onReaderResize() {
  readerViewportWidth.value = window.innerWidth
  if (selectionOpen()) closeSelectionTools()
  snapToVisualPage()
}

/** 量出每个段落相对正文内容头的范围，供段落对齐翻页使用；竖排量的是列方向。 */
function collectParagraphSpans(el: HTMLElement): ReaderParagraphSpan[] {
  const axis = contentAxis(el)
  if (!axis) return []
  const nodes = el.querySelectorAll<HTMLElement>('.para[data-p]')
  const spans: ReaderParagraphSpan[] = []
  nodes.forEach((node) => {
    const span = readerSpanOfElement(node, el, verticalText.value, axis.position)
    if (span) spans.push(span)
  })
  return spans
}

/**
 * 「下一页」翻到章末时接管：确实没有下一页了才换章。
 * 大章节还有段落没排完就先不跳，避免在半截正文处换章。
 */
function continueToNextChapter(): boolean {
  if (!followingChapter.value) return false
  if (renderedCount.value < paras.value.length) return false
  nextChapter()
  return true
}

function pageByScreen(direction: 1 | -1) {
  // 分页渲染层没有滚动容器：翻一页就是舞台翻一页（书页版式按整张纸翻）。
  // 舞台自己知道本章还有没有下一页：没有就发出「下一章」，由父组件换章。
  if (pagedView.value) {
    const stage = realBookStageRef.value
    if (!stage) return
    if (direction < 0) {
      stage.prevPage()
      return
    }
    stage.nextPage()
    return
  }
  const el = contentRef.value
  if (!el) return
  const behavior = readerScrollBehavior(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true)
  if (readingMode.value === 'screen') {
    const spans = collectParagraphSpans(el)
    if (spans.length) {
      // 段落对齐：被屏底切断的段落下一屏从段首开始，超长段只前进一屏。
      const target = scrollTopForParagraphPage({
        paragraphs: spans,
        scrollTop: el.scrollTop,
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
        direction,
      })
      // 抑制回吸：翻页本身就是在对齐，别让防抖回吸再插一脚。
      suppressPageSnapFor(behavior === 'auto' ? 200 : 520)
      if (Math.abs(el.scrollTop - target) < 1) {
        // 这一屏已经是章末：再翻就是下一章。
        if (direction > 0 && continueToNextChapter()) return
        syncVisualPage()
        return
      }
      el.scrollTo({ top: target, behavior })
      syncVisualPage()
      return
    }
    // 还没量出段落（空章 / 正在排版）：退回整页对齐，不越界。
    const count = visualPageCount(el.scrollHeight, el.clientHeight)
    const current = visualPageIndex(el.scrollTop, el.scrollHeight, el.clientHeight)
    const next = adjacentVisualPage(current, direction, count)
    // 已到末页且没有可去的下一屏：整章的最后一页，翻过去就是下一章。
    if (next === current && direction > 0 && continueToNextChapter()) return
    suppressPageSnapFor(behavior === 'auto' ? 200 : 520)
    el.scrollTo({ top: scrollTopForVisualPage(next, el.scrollHeight, el.clientHeight), behavior })
    return
  }
  // 连续滚动：不吸附、不拦截滚轮，只按一屏净高度的一小截前进，留出行间重叠。
  // 已经贴底（差 2px 容差内）时「下一页」就是下一章，别在原地空转。
  const axis = contentAxis(el)
  if (!axis) return
  if (direction > 0 && axis.extent - axis.viewport - axis.position <= 2 && continueToNextChapter()) return
  scrollReaderBy(el, verticalText.value, direction * axis.viewport * 0.9, behavior)
}

// ---------------------------------------------------------------------------
// 自动滚屏（本地阅读器）
// 复用阅读模式那套纯计算（readingAutoScroll.ts），推进节奏由 rAF 驱动。
// ---------------------------------------------------------------------------
const autoScrolling = ref(false)
let autoScrollRaf: number | null = null
let autoScrollLastAt = 0
const autoScroll = createAutoScroll(
  {
    // 阅读轴：横排是纵向滚动量，竖排是（负 scrollLeft 换算出的）横向推进量。
    scrollTop: () => contentAxis()?.position ?? 0,
    scrollHeight: () => contentAxis()?.extent ?? 0,
    viewportHeight: () => contentAxis()?.viewport ?? 0,
    setScrollTop: (value) => { scrollContentTo(value) },
    onTick: () => { syncVisualPage() },
    onReachEnd: () => {
      // 到底：开了「自动续章」且还有下一章就接上，否则停下（避免无声空转）。
      if (!autoNextChapter.value || !followingChapter.value) return false
      // 章末还有分批渲染没排完：先等排版，别在半截正文处跳章。
      if (renderedCount.value < paras.value.length) return false
      void openChapter(followingChapter.value, 0, undefined, false, true)
      return true
    },
  },
  { speedPx: () => autoScrollSpeedPx(autoScrollSpeed.value) },
)

function autoScrollStep(timestamp: number) {
  if (!autoScrolling.value) return
  const elapsed = autoScrollLastAt ? timestamp - autoScrollLastAt : 16
  autoScrollLastAt = timestamp
  if (!autoScroll.tick(elapsed)) {
    autoScrolling.value = false
    autoScrollLastAt = 0
    return
  }
  readerProgress.schedule()
  autoScrollRaf = requestAnimationFrame(autoScrollStep)
}

function startAutoScroll() {
  if (autoScrolling.value || !chapterReady.value) return
  autoScrolling.value = true
  autoScrollLastAt = 0
  autoScroll.start()
  autoScrollRaf = requestAnimationFrame(autoScrollStep)
}

function stopAutoScroll() {
  if (!autoScrolling.value && autoScrollRaf == null) return
  autoScrolling.value = false
  autoScroll.stop()
  if (autoScrollRaf != null) { cancelAnimationFrame(autoScrollRaf); autoScrollRaf = null }
  autoScrollLastAt = 0
}

function toggleAutoScroll() {
  if (autoScrolling.value) {
    stopAutoScroll()
    message.info('已暂停自动滚屏')
    return
  }
  startAutoScroll()
  if (autoScrolling.value) message.info(`自动滚屏中（速度 ${autoScrollSpeed.value}）`)
  else message.warning('当前章节还不能自动滚屏')
}

function setFontSize(next: number) {
  fontSize.value = Math.max(FONT_MIN, Math.min(FONT_MAX, next))
}

function onReaderKeydown(e: KeyboardEvent) {
  // 只在本页可见时响应：App 用 v-show/KeepAlive 常驻本页，不加门控会在书库页
  // 也把方向键/空格吃掉后台换章、抢走 Ctrl+F，与 Browse/Library 的 active 门控一致。
  if (!readerActive.value) return
  if (e.defaultPrevented || !book.value) return
  const target = e.target as HTMLElement | null
  const isTextEntry = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT' || Boolean(target?.isContentEditable)
  // 让原生按钮保留 Enter / Space 激活语义，避免阅读器翻屏快捷键抢走段落起读等可聚焦控件。
  if (target?.tagName === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
    if (isTextEntry) return
    e.preventDefault()
    openSearch()
    revealTools(immersiveMode.value === 'locked')
    return
  }
  // 命中导航：焦点不在输入框内时，Enter / Shift+Enter 在全书命中间步进（浏览器 Ctrl+F 同款）。
  if (e.key === 'Enter' && !isTextEntry && searchNavVisible.value) {
    e.preventDefault()
    void stepSearchMatch(e.shiftKey ? -1 : 1)
    return
  }
  if (e.key === 'Escape' && selectionOpen()) {
    e.preventDefault()
    closeSelectionTools()
    revealTools(immersiveMode.value === 'locked')
    return
  }
  if (e.key === 'Escape' && !isTextEntry && !(e.ctrlKey || e.metaKey) && !anyDrawerOpen() && !selectionOpen()) {
    if (toolsVisible.value && !downloadKeepsTools()) {
      e.preventDefault()
      toolsVisible.value = false
      temporaryToolReveal.value = false
      clearToolHideTimer()
      if (isRealBook.value) void nextTick(() => readerRootRef.value?.querySelector<HTMLButtonElement>('.real-book-dock')?.focus())
    }
    return
  }
  if (!isTextEntry && !(e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'm' || e.key === 'Alt')) {
    const result = resolveImmersiveKey(e.key, immersiveMode.value)
    if (result) {
      e.preventDefault()
      immersiveMode.value = result.mode
      toolsVisible.value = result.toolsVisible
      temporaryToolReveal.value = result.temporaryReveal
      lastToolActivityAt = Date.now()
      scheduleToolHide()
      return
    }
  }
  // WebGL 真实书籍借用参考站的 T：循环 平视/默认/斜视。CSS 3D 与经典模式仍保留 T=目录。
  if (
    !isTextEntry
    && !(e.ctrlKey || e.metaKey)
    && !e.shiftKey
    && isRealBook.value
    && realBookRenderer.value === 'webgl'
    && e.key.toLowerCase() === 't'
    && !anyDrawerOpen()
  ) {
    e.preventDefault()
    const values = realBookPitchPresets.map((preset) => preset.value)
    const nearest = values.findIndex((value) => Math.abs(value - realBookPitch.value) < 0.6)
    realBookPitch.value = values[nearest >= 0 ? (nearest + 1) % values.length : 0]!
    return
  }
  // 参考站的 fit-book：0 把整本书收进视口。复原回到的是 90% 的默认构图，
  // 比整书略推近——两者是不同的动作，别把 0 做成第二个复原。
  if (!isTextEntry && !(e.ctrlKey || e.metaKey) && !e.shiftKey && isRealBook.value && e.key === '0' && (!anyDrawerOpen() || activeBottomPanel.value === 'view')) {
    e.preventDefault()
    realBookStageRef.value?.fitBook?.()
    return
  }
  // 竖排从右往左读：← 往后读、→ 往回翻，Shift 保留换章。
  if (
    (verticalText.value || realBookStageRef.value?.isVertical)
    && !isTextEntry
    && !e.shiftKey
    && !(e.ctrlKey || e.metaKey || e.altKey)
    && !anyDrawerOpen()
    && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
  ) {
    e.preventDefault()
    pageByScreen(e.key === 'ArrowLeft' ? 1 : -1)
    return
  }
  const action = resolveReaderKey({
    key: e.key,
    targetTag: target?.tagName ?? null,
    isContentEditable: Boolean(target?.isContentEditable),
    anyDrawerOpen: anyDrawerOpen(),
    ctrlOrMeta: e.ctrlKey || e.metaKey,
    shift: e.shiftKey,
    // 分页渲染层（书页 / 真实书籍）里左右键翻页：那里没有滚动条，
    // 按换章会直接跳过整章，读者根本没法一页一页读。
    paged: pagedView.value,
  })
  if (!action) return
  switch (action) {
    case 'prev-chapter':
      prevChapter()
      break
    case 'next-chapter':
      nextChapter()
      break
    case 'page-down':
      e.preventDefault()
      pageByScreen(1)
      break
    case 'page-up':
      e.preventDefault()
      pageByScreen(-1)
      break
    case 'scroll-top':
      e.preventDefault()
      scrollContentTo(0, hereScrollBehavior())
      break
    case 'scroll-bottom':
      e.preventDefault()
      scrollContentTo(contentAxis()?.extent ?? 0, hereScrollBehavior())
      break
    case 'font-larger':
      setFontSize(fontSize.value + 1)
      break
    case 'font-smaller':
      setFontSize(fontSize.value - 1)
      break
    case 'open-catalog':
      toggleBottomPanel('catalog')
      break
    case 'open-appearance':
      toggleBottomPanel('font')
      break
    case 'open-assistant':
      void openAiAssistant('recap')
      break
    case 'open-note':
      void openAiAssistant('notes')
      break
    case 'toggle-tts':
      toggleTtsFromShortcut()
      break
    case 'open-shortcuts':
      toggleToolPanel('shortcuts')
      break
    case 'close-drawer':
      closeTopReaderOverlay()
      revealTools(immersiveMode.value === 'locked')
      break
  }
}

// Debounced scroll save：只经读者进度状态机排期和落盘。schedule 只登记脏标记，
// capture 延迟到滚动停稳；上下文键让漏 flush 的旧脏标记在切章后被丢弃而非串章。
const readerProgress = createReaderProgressWriter(() => captureProgressWrite(), {
  contextKey: () =>
    `${book.value?.id ?? ''}|${currentChapter.value?.id ?? ''}|${currentRenderGeneration()}|${pagedView.value ? 'paged' : 'classic'}|${verticalText.value ? 'vertical' : 'horizontal'}`,
})
let unsubDownload: (() => void) | null = null
let unsubTtsMediaKeys: (() => void) | null = null

function cancelReaderDownload() {
  void window.api.download.cancel()
}
let unsubAiChunk: (() => void) | null = null
let unsubAiStage: (() => void) | null = null
let unsubAiExternalSources: (() => void) | null = null
let unsubAiBudget: (() => void) | null = null
let unsubAiDone: (() => void) | null = null
let unsubAiSpoilerRequest: (() => void) | null = null
let unsubAiSpoilerResolved: (() => void) | null = null

/** 模型请求越过已读边界的一次性授权卡；同一时刻最多一张（侧栏或划词卡片）。 */
const spoilerRequest = ref<AiSpoilerRequestEvent | null>(null)
async function respondSpoilerAccess(allow: boolean) {
  const request = spoilerRequest.value
  if (!request) return
  spoilerRequest.value = null
  try {
    const res = await window.api.ai.respondSpoilerAccess(request.requestId, allow)
    if (!res.ok) message.warning(res.message)
  } catch {
    message.warning('授权应答失败，请重试')
  }
}

// 纸色真源在 @shared/readerTheme：与网页阅读模式共用，避免同一主题两处渲染出不同颜色。
// 外圈画布跟随阅读主题（不再绑 --app-bg）：夜间纸面配浅色应用外观时，亮外圈会把整块深色阅读区
// 包在一条亮边里，既刺眼又破坏沉浸——主题自带 outer 就是为了解决这个。
const fontStacks: Record<ReaderFontFamily, string> = {
  serif: '"STSong", "Songti SC", "SimSun", serif',
  system: '"Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
  mono: '"Cascadia Mono", "Consolas", monospace',
  wenkai: '"LXGW WenKai Screen", "LXGW WenKai", "STSong", "Songti SC", "SimSun", serif',
}
/**
 * 真实书籍的页面排印：参考站是 22px / 行距 1.5 的 640×920 版心。
 * 字号/行距走独立的 realBookFontSize / realBookLineHeight 偏好，
 * 与经典模式的 fontSize / lineHeight 各自持有、切换模式不互相覆盖。
 */
const realBookFontFamilyStack = computed(() => fontStacks[bookFontFamily.value])
/** 书页（经典翻屏）的正文字体栈：自定义字体注册为 spbf-custom，插在栈最前。 */
const sheetFontFamilyStack = computed(() =>
  customFontName.value ? `'spbf-custom', ${fontStacks[fontFamily.value]}` : fontStacks[fontFamily.value],
)
const widthValues: Record<ReaderContentWidth, string> = { narrow: '32em', medium: '38em', wide: '46em' }
const spacingValues: Record<ReaderParagraphSpacing, string> = { compact: '0.2em', normal: '0.45em', relaxed: '0.8em' }
/** 段间距的数值形式（em）：真实书籍分页要按像素算段间距，不能用 CSS 字符串。 */
const spacingEmValues: Record<ReaderParagraphSpacing, number> = { compact: 0.2, normal: 0.45, relaxed: 0.8 }
const readerThemeStyle = computed(() => {
  const style: Record<string, string> = {
    '--reader-paper': READER_THEME_COLORS[theme.value].paper,
    '--reader-paper-text': READER_THEME_COLORS[theme.value].text,
    '--reader-outer': READER_THEME_COLORS[theme.value].outer,
    '--hl-color': highlightColor.value,
    '--hl-opacity': `${highlightOpacity.value}%`,
  }
  // 自定义背景覆盖主题纸色（纯色）或叠加背景图（铺满正文纸面）；文字色仍跟随主题。
  const bg = customBackground.value
  if (bg?.kind === 'color') style['--reader-paper'] = bg.color
  else if (bg?.kind === 'image') style['--reader-bg-image'] = `url("spbf-image://b/${bg.image}")`
  return style
})
const contentStyle = computed(() => {
  const isClassicDouble = bookView.value === 'classic' && effectiveClassicDouble.value
  const singleWidth = widthValues[contentWidth.value]
  // 微信读书外观包的页边距观感整体加宽：边距真源只留 contentStyle 这一处，
  // 避免 CSS 里的宽边距被内联 paddingInline 覆盖而不生效。
  const marginTable = isWeread.value
    ? { narrow: 32, normal: 56, wide: 88 }
    : { narrow: 8, normal: 32, wide: 64 }
  const margin = marginTable[pageMargin.value]
  return {
    fontSize: fontSize.value + 'px',
    lineHeight: lineHeight.value,
    fontFamily: customFontName.value ? `'spbf-custom', ${fontStacks[fontFamily.value]}` : fontStacks[fontFamily.value],
    letterSpacing: letterSpacing.value > 0 ? `${letterSpacing.value}px` : undefined,
    paddingInline: verticalText.value ? '24px' : `${margin}px`,
    // 竖排里物理左右边距是块方向（padding-block），横排照旧是行内方向。
    paddingBlock: verticalText.value ? `${margin}px` : undefined,
    width: isClassicDouble ? 'min(calc(100vw - 140px), 1320px)' : verticalText.value ? '100%' : `min(100%, ${singleWidth})`,
    maxWidth: isClassicDouble ? '1320px' : verticalText.value ? 'none' : singleWidth,
    flexBasis: isClassicDouble ? 'min(calc(100vw - 140px), 1320px)' : verticalText.value ? '100%' : singleWidth,
    // 竖排的「一行多长」是列高：宽度档位改挂到高度上。
    height: verticalText.value ? `min(100%, ${singleWidth})` : undefined,
    maxHeight: verticalText.value ? singleWidth : undefined,
    '--paragraph-spacing': spacingValues[paragraphSpacing.value],
    '--paragraph-indent': paragraphIndent.value ? '2em' : '0',
  }
})
// 章节导图面板：整块逻辑搬到了 readerMindmapPanel.ts，这里只接线（名字保持原样，模板与调用点都不用改）
const { aiMindmapResult, aiMindmapLoading, aiMindmapError, canGenerateAiMindmap, mindmapView, recapListLoading,
  autoMindmapEnabled, recapTree, onMindmapSelect, maybeAutoGenerateMindmap, generateChapterAiMindmap, chapterMindmap } = useReaderMindmapPanel({
  message, book, chapters, currentChapter, showDrawer, mindmapFullscreen, drawerTab, pagedView, chapterReady, paras,
  visibleParaIndexes, isLargeChapter,
  pendingScrollPara: { get: () => pendingScrollPara, set: (value) => { pendingScrollPara = value } },
  pendingRealBookAnchor, openChapter,
  scrollToParagraphOffset: (index, offset, fallbackRatio) => scrollToParagraphOffset(index, offset, fallbackRatio),
  jumpToTextAnchor: (anchor) => jumpToTextAnchor(anchor)})
const canRetryChapter = computed(() => {
  const ch = currentChapter.value
  if (!book.value || !ch) return false
  if (book.value.importType !== 'download') return false
  return ch.status === 'failed' || ch.status === 'empty' || ch.status === 'pending'
})
const filteredCatalog = computed(() => filterCatalogChapters(chapters.value, catalogQuery.value))
function catalogBadge(ch: { id: string; status: typeof chapters.value[number]['status']; failCode?: typeof chapters.value[number]['failCode']; unlockedBy?: string }) {
  return catalogChapterBadge({
    status: ch.status,
    chapterId: ch.id,
    currentChapterId: currentChapter.value?.id,
    progressChapterId: book.value?.progress?.chapterId,
    chapters: chapters.value,
    unlockedBy: ch.unlockedBy,
  })
}
const previousChapter = computed(() => currentChapterIndex.value > 0 ? chapters.value[currentChapterIndex.value - 1] : null)
const weightedBookProgress = computed(() => {
  const entries = chapters.value.map((chapter) => ({
    id: chapter.id,
    chars: Math.max(0, bookChapterChars.value[chapter.id] ?? 0),
  }))
  const total = entries.reduce((sum, entry) => sum + entry.chars, 0)
  const index = Math.max(0, currentChapterIndex.value)
  if (total <= 0) return approximateBookRatio(chapters.value, currentChapter.value?.id, positionRatio.value)
  const before = entries.slice(0, index).reduce((sum, entry) => sum + entry.chars, 0)
  const current = entries[index]?.chars ?? 0
  return Math.max(0, Math.min(1, (before + current * positionRatio.value) / total))
})
const bookProgressRatio = computed(() => weightedBookProgress.value)
const chapterPercent = computed(() => Math.round(positionRatio.value * 100))
const bookPercent = computed(() => Math.round(bookProgressRatio.value * 100))
const remainingChapters = computed(() => remainingChapterCount(chapters.value, currentChapter.value?.id))
/** 个人阅读速度（字/分钟）；统计缺失或样本不足为 null，文案函数里回退默认速度。 */
const readingCpm = ref<number | null>(null)
/** 本章是否可读：未下载 / 失败 / 空章没有「剩余」可言，不得显示读完或剩余时间。 */
const chapterReadable = computed(() =>
  Boolean(currentChapter.value && currentChapter.value.status === 'ready' && chapterBody.value),
)
/** 当前章剩余字数：按已读比例折算，章没正文或已读完为 0。 */
const chapterRemainingChars = computed(() => {
  const chars = currentChapterChars.value
  if (chars <= 0) return 0
  return Math.max(0, Math.round(chars * (1 - clampRatio(positionRatio.value))))
})
const chapterRemainingLabel = computed(() =>
  chapterReadable.value ? remainingChapterLabel(chapterRemainingChars.value, readingCpm.value) : '',
)
/** 全书百分比的口径文案：字数统计在手时是加权值，统计缺失走章节等权回退，两种都要说真话。 */
const bookPercentBasis = computed(() => (bookTotalChars.value > 0 ? '按字数加权' : '按章节估算'))
const bookProgressDetail = computed(() => {
  const tail = chapterRemainingLabel.value ? ` · ${chapterRemainingLabel.value}` : ''
  return `全书约 ${bookPercent.value}% · 本章 ${chapterPercent.value}% · 还剩 ${remainingChapters.value} 章${tail}`
})
const progressSummary = computed(() =>
  readerProgressLabel(chapters.value, currentChapter.value?.id, positionRatio.value),
)
const chapterFailHint = computed(() => failAdvice(currentChapter.value?.failCode))
/**
 * 全书字数的后台取数。openChapter 会自增 navEpoch，所以这里用自己的序号判断「这次结果还算不算数」，
 * 不能拿 navEpoch 比——那样开完章立刻就被判成过期，统计永远填不上。
 */
let charStatsSeq = 0

async function loadChapterCharStats(bookId: string) {
  const seq = ++charStatsSeq
  const stats = await window.api.library.readBookStats?.(bookId).catch(() => null)
  if (seq !== charStatsSeq || book.value?.id !== bookId) return
  // 读到结果时当前章已经就地填过字数，二者同源，覆盖不会跳变。
  bookChapterChars.value = Object.fromEntries((stats?.stats ?? []).map((item) => [item.chapterId, Math.max(0, item.chars)]))
}

/**
 * 个人阅读速度只服务剩余时间估算：打开书后取一次近 30 天统计就够，不必每章刷新。
 * 与 charStatsSeq 同理，换书后的迟到结果不能覆盖新书：结果回来先核对 bookId。
 */
async function loadReadingSpeed() {
  const bookId = book.value?.id
  try {
    const res = await window.api.library.getReadingStats?.(30)
    if (!res || !res.ok) return
    if (book.value?.id !== bookId) return
    readingCpm.value = charsPerMinuteFromStats(res.stats?.days)
  } catch {
    if (book.value?.id === bookId) readingCpm.value = null
  }
}

async function loadBook(bookId: string) {
  assistantBudgets.value = {}
  // 换书也是一次「进入阅读页」：新书不能沿用上一本展开着的工具层。
  if (book.value?.id !== bookId) {
    collapseToolsForEntry()
    // 全书搜索随书作废：递增序号让在途的旧书结果迟到也不赋值/不跳转，
    // 旧命中列表与导航态一并清掉（章节 id 跨书同名，留着必然串）。
    invalidateSearchRuns()
    searchHits.value = []
    hitNav.value = null
    chapterMatchList.value = []
    searching.value = false
  }
  // 重开书不继承「本章显示原文」：只看净化开关。
  showRawThisChapter.value = false
  const epoch = ++navEpoch
  stopTts()
  ttsSavedPosition.value = null
  if (book.value && book.value.id !== bookId) {
    stopFollowPolling()
    follow.value = null
    materialCoverage.value = null
    showFollowBudgetConfirm.value = false
    followBudget.value = null
    chapterNoteJobId.value = ''
    chapterNotes.value = []
    currentChapterNote.value = null
    chapterNoteText.value = ''
    chapterNoteDraft.value = ''
    noteOverwritePrompt.value = ''
    notesBudget.value = null
    showNotesBudgetConfirm.value = false
  }
  chapterPrefetch.onBookChange(bookId)
  const previousBookId = book.value?.id
  if (previousBookId !== bookId) bookChapterChars.value = {}
  // 只有同一本书才沿用「当前章」：换书时两本书都有 c0001，
  // 沿用会让新书从第一章开始读，把这本书自己的阅读进度跳过去。
  const previousChapterId = previousBookId === bookId ? currentChapter.value?.id : undefined
  void readerProgress.writeNow()
  const res = await window.api.library.get(bookId)
  if (epoch !== navEpoch) return
  if (res.book) {
    book.value = res.book
    // 这本书正在下载：进阅读页就直接露出顶栏，不必等用户点正文。
    revealToolsForDownload()
    const frontierResult = await window.api.library.getReadFrontier?.(bookId)
    if (epoch !== navEpoch) return
    legacyReadProposal.value = frontierResult?.ok ? frontierResult.frontier.legacyProposal : null
    void loadResumeCard()
    ttsSavedPosition.value = await (window.api.tts?.getPosition?.(bookId) ?? Promise.resolve(null)).catch(() => null)
    if (epoch !== navEpoch) return
    // 追剧状态是主进程的真源：开书就拉一次，界面才知道该显示哪种模式、排了几章。
    void loadAssistantMaterial()
    chapters.value = res.book.chapters
    // 全书字数只喂加权阅读进度，换了本书也不能把旧书的数带过来。
    bookChapterChars.value = {}
    // 6928 章的书要读十几秒盘：绝不挡在开章之前，开完章再后台补。
    void loadChapterCharStats(bookId)
    // 个人阅读速度只服务剩余时间估算：打开书后取一次就够，不必每章刷新。
    void loadReadingSpeed()
    currentChapter.value = null
    lostHighlightIds.value = new Set()
    await reloadAnnotations()
    if (epoch !== navEpoch) return
    if (previousChapterId) {
      const retained = chapters.value.find((chapter) => chapter.id === previousChapterId)
      if (retained) {
        await openChapter(retained, scrollRatioView.value)
        return
      }
      if (chapters.value.length > 0) message.info('原章节已不存在，已打开第一章。')
    }
    if (res.book.progress) {
      const ch = chapters.value.find((c) => c.id === res.book!.progress!.chapterId)
      if (ch) {
        // 追更收件箱：这本书有新增待读章时，先跳到首章未读，再保留原进度。
        const firstUnreadId = res.book.unreadUpdateChapterIds?.[0]
        const unread = firstUnreadId ? chapters.value.find((c) => c.id === firstUnreadId) : undefined
        if (unread && unread.id !== ch.id) {
          await openChapter(unread, 0)
          const openedChapterId = currentChapterId()
          if (openedChapterId === unread.id) {
            message.info(`《${res.book.title}》有 ${res.book.unreadUpdateChapterIds!.length} 章新内容，已跳到首章未读：${unread.title}`)
          }
          return
        }
        const resumeRatio = res.book.progress.scrollRatio ?? 0
        const resumeIndex = chapters.value.findIndex((c) => c.id === ch.id)
        await openChapter(ch, resumeRatio, res.book.progress)
        // openChapter 内部会自增 navEpoch，不能用外层 epoch 判断（那样永远早退）；
        // 改判「是否仍落在续读这一章」：被别的导航顶掉时 currentChapter 已不是 ch，就不提示。
        const openedChapterId = currentChapterId()
        if (openedChapterId !== ch.id) return
        // 续读不再是静默跳转：只有确实跳到了上次的非起点位置才提示，刚开书从头读不打扰。
        if (resumeIndex > 0 || resumeRatio > 0.02) {
          message.info(`已回到上次读到：第 ${resumeIndex + 1} 章 · ${ch.title}`)
        }
        return
      }
    }
    // 没有旧进度的书也可能有追更待读：打开首章未读，而不是从头开第一章。
    const firstUnreadForNew = res.book.unreadUpdateChapterIds?.[0]
    const unreadForNew = firstUnreadForNew ? chapters.value.find((c) => c.id === firstUnreadForNew) : undefined
    if (unreadForNew) {
      await openChapter(unreadForNew, 0)
      const openedChapterId = currentChapterId()
      if (openedChapterId === unreadForNew.id) {
        message.info(`《${res.book.title}》有 ${res.book.unreadUpdateChapterIds!.length} 章新内容，已跳到首章未读：${unreadForNew.title}`)
      }
      return
    }
    if (chapters.value.length > 0) await openChapter(chapters.value[0], 0)
  }
}

async function openChapter(ch: ChapterMeta, scrollRatio = 0, progress?: ReadingProgress, continueListening = false, continueScrolling = false) {
  if (!book.value) return
  // 手动翻章/跳章时停掉自动滚屏（避免"我明明换章了它还在滚"）；自动续章传 continueScrolling=true 才保留。
  if (!continueScrolling) stopAutoScroll()
  const epoch = ++navEpoch
  const openingBookId = book.value.id
  // 「这一章读完了」只有渲染层判得出来（主进程拿不到滚动位置），判出来就把实测比率交给主进程排队。
  const finishedRatio = currentChapter.value && currentChapter.value.id !== ch.id &&
    currentChapter.value.status === 'ready' && contentRef.value
    ? currentChapterRatio(contentRef.value)
    : 0
  const finishedChapter = currentChapter.value && finishedRatio >= 0.999
    ? { bookId: openingBookId, chapterId: currentChapter.value.id, ratio: finishedRatio }
    : null
  chapterPrefetch.beginNavigation()
  closeSelectionTools()
  stopTts(continueListening)
  // 「本章显示原文」只活在当前章内存里：任何一次 openChapter（换章、续章、重开书）都回到净化状态。
  showRawThisChapter.value = false
  // 段落朗读的 Tab 停靠点回到章首，不沿用上一章的段号。
  classicTtsRovingPara.value = 0
  // 切章（含同章重载）前 flush 待捕获进度：capture 延迟后，正文一换旧位置就抓不回来了。
  const progressSave = readerProgress.writeNow().then((outcome) => {
    if (outcome !== 'failed') return true
    message.warning(finishedChapter ? '阅读进度保存失败，已跳过本章自动整理' : '阅读进度保存失败')
    return false
  })
  chapterLoading.value = true
  try {
    const cached = chapterPrefetch.get(book.value.id, ch.id)
    const res = cached
      ? { chapter: cached }
      : await window.api.library.readChapter(book.value.id, ch.id)
    // 这次加载已被更新的导航取代：丢弃结果，别用旧章覆盖新章。
    if (epoch !== navEpoch) return
    if (res.chapter) {
      currentChapter.value = { ...ch, status: res.chapter.status, failCode: res.chapter.failCode }
      chapterBookId.value = openingBookId
      chapterBody.value = res.chapter.body || ''
      // 当前章的字数就地填上（正文就在手里）：全书统计还在后台读盘时，
      // 进度条的分子也不该是 0。
      if (currentChapter.value.id) bookChapterChars.value[currentChapter.value.id] = chapterBody.value.length
      hasBodyRaw.value = Boolean(res.chapter.bodyRaw) && res.chapter.bodyRaw !== res.chapter.body
      
      // Trigger fade-in animation by toggling class
      chapterFadeIn.value = false
      requestAnimationFrame(() => {
        chapterFadeIn.value = true
      })
      
      const failText = res.chapter.failCode ? FAIL_CODE_ZH[res.chapter.failCode] : ''
      if (res.chapter.status !== 'ready' || !res.chapter.body) {
        chapterError.value = failText || (res.chapter.status === 'pending' ? '这一章还没下载' : '这一章没有正文')
      } else {
        chapterError.value = ''
      }
      showDrawer.value = false
      if (activeBottomPanel.value === 'catalog') activeBottomPanel.value = null
      scrollRatioView.value = scrollRatio
      resolveCurrentAnnotations()
      await nextTick()
      if (pagedView.value) {
        // 回翻上一章（比例 1）没有段落锚点：分批窗口里比例会落到第一批的末页，
        // 得先把批次放到最后一窗，页表末页才是这一章真正的结尾。
        if (realBookBatchedChapter.value && !pendingRealBookAnchor.value && scrollRatio >= 0.999) {
          realBookBatchStart.value = Math.max(0, realBookParagraphTexts.value.length - REALBOOK_BATCH_SIZE)
        }
        // 分页渲染层的恢复走页表：先把锚点交给舞台，页表重排后自行落位。
        // 比例 0 显式给章首锚点（带 chapterId）：连排窗口装配后合并段落含
        // 前后章，只靠比例落位会停在合并书首（上一章），回报的陈旧锚点
        // 还会把 currentChapter 路由回去。锚点落位等页表含这一段才执行。
        realBookRestoreAnchor.value = pendingRealBookAnchor.value
          ?? (progress && progress.paragraphIndex !== undefined
            ? { paragraph: progress.paragraphIndex, offset: progress.paragraphOffset ?? 0, chapterId: progress.chapterId }
            : scrollRatio <= 0
              ? { paragraph: 0, offset: 0, chapterId: ch.id }
              : null)
        pendingRealBookAnchor.value = null
        realBookRestoreToken.value += 1
      } else if (pendingScrollPara >= 0) {
        scrollToPendingPara()
      } else if (progress && scrollRatio < 0.999 && scrollToParagraphAnchor(progress)) {
        // Anchor restore is scheduled after layout; old books use the ratio below.
      } else {
        scrollToRatio(scrollRatio)
      }
      chapterPrefetch.scheduleNeighbors({
        bookId: book.value.id,
        currentChapterId: ch.id,
        previous: previousChapter.value,
        following: followingChapter.value,
        readChapter: (bookId, chapterId) => window.api.library.readChapter(bookId, chapterId),
      })
      if (finishedChapter) void progressSave.then((saved) => {
        if (saved && book.value?.id === openingBookId) void reportFinishedChapter(finishedChapter)
      })
    } else {
      currentChapter.value = ch
      chapterBookId.value = openingBookId
      chapterBody.value = ''
      hasBodyRaw.value = false
      chapterError.value = res.message || '无法打开这一章'
    }
  } finally {
    // 只有最新一次导航才能关掉加载态；被取代的旧调用不能把新章的 loading 提前关掉。
    if (epoch === navEpoch) chapterLoading.value = false
  }
}

// 滚动锚点与进度：整块逻辑搬到了 readerScrollProgress.ts，这里只接线（名字保持原样，模板与调用点都不用改）
const { contentAxis, scrollContentTo, paragraphAnchor, scrollToParagraphOffset, scrollToParagraphAnchor,
  jumpToTextAnchor, scrollToRatio, onRealBookMouseup, onRealBookSelectRange, onRealBookPage, captureProgressWrite,
  confirmLegacyFrontier, currentChapterRatio, updateViewportFocusAnchor, setTextOrientation, setReadingMode,
  onContentWheel, onScroll, goBrowseForChapter, retryThisChapter, prevChapter, nextChapter, goToChapterId,
  scrubLabel, scrubOrdinal, scrubTitle, scrubbing, scrubPercent, progressTrackRef, startProgressScrub,
  moveProgressScrub, endProgressScrub, cancelProgressScrub, rbProgressRef, rbScrub, rbPercent, rbScrubLabel,
  startRbScrub, moveRbScrub, endRbScrub, onProgressTrackKeydown, setCatalogItemRef, scrollCatalogToCurrent,
  suppressPageSnapFor, disposeScrollProgress } = useReaderScrollProgress({
  emit, message, book, chapters, currentChapter, chapterBody, chapterLoading, navEpoch: () => navEpoch, contentRef,
  legacyReadProposal, showDrawer, showMap, catalogItemRefs, CATALOG_ROW_HEIGHT, catalogScrollRef, catalogScrollTop,
  syncCatalogViewport, textOrientation, readingMode, isClassic, pagedView, verticalText, autoNextChapter,
  viewportCenterPara, scrollRatioView, retryingChapter, immersiveMode, currentChapterIndex, followingChapter,
  chapterReady, paras, waitForParagraph, currentRenderGeneration, followRenderWindow, renderedCount,
  refreshAvgParaHeight, isLargeChapter, chapterBodyHash, showSearch, searchHighlightCenter, paraNormStarts,
  presentSelectionRange, onContentMouseup, closeSelectionTools, realBookPage, realBookVisibleParas,
  gotoRealBookAnchor, realBookRatio, realBookAnchor, onRealBookAnchorUpdate, realBookStageRef,
  realBookContinuousActive, selectionOpen, revealTools, syncVisualPage, snapToVisualPage, autoScrolling,
  readerProgress, filteredCatalog, bookProgressRatio, bookProgressDetail, openChapter})
function currentReaderPrefs(): ReaderPrefs {
  return {
    fontSize: fontSize.value,
    lineHeight: lineHeight.value,
    // 存手动主题：定时夜间只是临时的呈现覆盖，存显示值会让重启后「夜间」变成用户从没选过的选择。
    theme: nightAutoApplied.value ? manualTheme.value : theme.value,
    fontFamily: fontFamily.value,
    bookFontFamily: bookFontFamily.value,
    realBookFontSize: realBookFontSize.value,
    realBookTextOrientation: realBookTextOrientation.value,
    realBookLineHeight: realBookLineHeight.value,
    contentWidth: contentWidth.value,
    paragraphSpacing: paragraphSpacing.value,
    paragraphIndent: paragraphIndent.value,
    focusMode: focusMode.value,
    lineGuide: lineGuide.value,
    gutterBar: gutterBar.value,
    textOrientation: textOrientation.value,
    readingMode: readingMode.value,
    bookView: bookView.value,
    sheetColumns: sheetColumns.value,
    handwritingFont: handwritingFont.value,
    showInlineNotes: showInlineNotes.value,
    autoScrollSpeed: autoScrollSpeed.value,
    autoNextChapter: autoNextChapter.value,
    dim: dim.value,
    hideSiteTail: hideSiteTail.value,
    hideReaderChrome: hideReaderChrome.value,
        highlightColor: highlightColor.value,
    highlightOpacity: highlightOpacity.value,
    pageMargin: pageMargin.value,
    letterSpacing: letterSpacing.value,
    customBackground: customBackground.value,
    customFontName: customFontName.value,
    nightSchedule: { ...nightSchedule.value },
    restReminderMinutes: restReminderMinutes.value,
  }
}

async function saveReaderPrefsSnapshot(snapshot: ReaderPrefs) {
  try {
    await window.api.settings.set({ reader: snapshot })
    prefsFailureNotified = false
  } catch {
    if (!prefsFailureNotified) {
      prefsFailureNotified = true
      message.error('阅读设置保存失败，重启后可能无法保留。')
    }
  }
}

function flushReaderPrefsSave() {
  if (prefsSaveTimer) {
    clearTimeout(prefsSaveTimer)
    prefsSaveTimer = null
  }
  const snapshot = pendingReaderPrefs
  pendingReaderPrefs = null
  if (!snapshot) return prefsSaveChain
  prefsSaveChain = prefsSaveChain.then(() => saveReaderPrefsSnapshot(snapshot))
  return prefsSaveChain
}

function scheduleReaderPrefsSave() {
  pendingReaderPrefs = currentReaderPrefs()
  if (prefsSaveTimer) clearTimeout(prefsSaveTimer)
  prefsSaveTimer = setTimeout(() => { void flushReaderPrefsSave() }, 300)
}

async function pickCustomFont() {
  if (!window.api?.library?.pickReaderAsset) return
  const res = await window.api.library.pickReaderAsset('font')
  if (res.ok) {
    customFontName.value = res.fileName
    message.success('自定义字体已应用')
  } else if (res.message !== '未选择文件') {
    message.error(res.message)
  }
}

async function pickCustomBackgroundImage() {
  if (!window.api?.library?.pickReaderAsset) return
  const res = await window.api.library.pickReaderAsset('background')
  if (res.ok) customBackground.value = { kind: 'image', image: res.fileName }
  else if (res.message !== '未选择文件') message.error(res.message)
}

/** 自定义纯色背景的双向包装：取色器给字符串，偏好存结构化对象。 */
const customBackgroundColor = computed({
  get: () => (customBackground.value?.kind === 'color' ? customBackground.value.color : READER_THEME_COLORS.paper.paper),
  set: (value: string) => {
    customBackground.value = /^#[0-9a-fA-F]{6}$/.test(value) ? { kind: 'color', color: value } : undefined
  },
})

/** 关窗口不会走 Vue 卸载：退出前把还在节流里的进度和阅读偏好立刻写出去。 */
function flushPendingReaderWrites() {
  void flushReaderPrefsSave()
  void readerProgress.writeNow()
}

/** 窗口转入后台（最小化 / 切走）时 flush 待捕获进度，别等防抖在后台被节流拖住。 */
function onReaderVisibilityChange() {
  if (document.visibilityState === 'hidden') void readerProgress.writeNow()
  else if (readerProgress.pending()) readerProgress.schedule()
}

function restoreDefaultReaderPrefs() {
  fontSize.value = DEFAULT_READER_PREFS.fontSize
  lineHeight.value = DEFAULT_READER_PREFS.lineHeight
  theme.value = DEFAULT_READER_PREFS.theme
  fontFamily.value = DEFAULT_READER_PREFS.fontFamily
  bookFontFamily.value = DEFAULT_READER_PREFS.bookFontFamily ?? 'wenkai'
  realBookFontSize.value = DEFAULT_READER_PREFS.realBookFontSize ?? 22
  realBookTextOrientation.value = DEFAULT_READER_PREFS.realBookTextOrientation ?? 'horizontal'
  realBookLineHeight.value = DEFAULT_READER_PREFS.realBookLineHeight ?? 1.5
  contentWidth.value = DEFAULT_READER_PREFS.contentWidth
  paragraphSpacing.value = DEFAULT_READER_PREFS.paragraphSpacing
  paragraphIndent.value = DEFAULT_READER_PREFS.paragraphIndent
  focusMode.value = DEFAULT_READER_PREFS.focusMode
  lineGuide.value = DEFAULT_READER_PREFS.lineGuide ?? 'off'
  gutterBar.value = DEFAULT_READER_PREFS.gutterBar ?? false
  textOrientation.value = DEFAULT_READER_PREFS.textOrientation ?? 'horizontal'
  readingMode.value = DEFAULT_READER_PREFS.readingMode
  bookView.value = DEFAULT_READER_PREFS.bookView ?? 'classic'
  sheetColumns.value = DEFAULT_READER_PREFS.sheetColumns ?? 'double'
  handwritingFont.value = DEFAULT_READER_PREFS.handwritingFont ?? 'none'
  showInlineNotes.value = DEFAULT_READER_PREFS.showInlineNotes ?? true
  autoScrollSpeed.value = DEFAULT_READER_PREFS.autoScrollSpeed ?? 3
  autoNextChapter.value = DEFAULT_READER_PREFS.autoNextChapter === true
  dim.value = DEFAULT_READER_PREFS.dim ?? 0
  // 净化与「工具一直显示」同样回到缺省（净化开、工具收起）；「本章显示原文」是临时态。
  hideSiteTail.value = DEFAULT_READER_PREFS.hideSiteTail ?? true
  hideReaderChrome.value = DEFAULT_READER_PREFS.hideReaderChrome ?? true
  highlightColor.value = DEFAULT_READER_PREFS.highlightColor ?? '#ffe45c'
  highlightOpacity.value = DEFAULT_READER_PREFS.highlightOpacity ?? 35
  pageMargin.value = DEFAULT_READER_PREFS.pageMargin ?? 'normal'
  letterSpacing.value = DEFAULT_READER_PREFS.letterSpacing ?? 0
  customBackground.value = undefined
  customFontName.value = undefined
  nightSchedule.value = { ...(DEFAULT_READER_PREFS.nightSchedule ?? { enabled: false, start: '22:00', end: '07:00' }) }
  restReminderMinutes.value = DEFAULT_READER_PREFS.restReminderMinutes ?? 0
  nightAutoApplied.value = false
  nightAutoSuppressed.value = false
  showRawThisChapter.value = false
  // 顶栏只按两条露出规则重算：下载 running 优先，恢复默认不丢「已下 x / y 章」与「取消」。
  toolsVisible.value = false
  temporaryToolReveal.value = false
  clearToolHideTimer()
  revealToolsForDownload()
  revealToolsForPreference()
  message.success('已恢复默认阅读设置')
}

async function loadPrefs() {
  const s = await window.api.settings.get()
  fontSize.value = s.reader.fontSize
  lineHeight.value = s.reader.lineHeight
  theme.value = s.reader.theme
  fontFamily.value = s.reader.fontFamily
  bookFontFamily.value = s.reader.bookFontFamily ?? 'wenkai'
  realBookFontSize.value = s.reader.realBookFontSize ?? 22
  realBookTextOrientation.value = s.reader.realBookTextOrientation ?? 'horizontal'
  realBookLineHeight.value = s.reader.realBookLineHeight ?? 1.5
  contentWidth.value = s.reader.contentWidth
  paragraphSpacing.value = s.reader.paragraphSpacing
  paragraphIndent.value = s.reader.paragraphIndent
  focusMode.value = s.reader.focusMode
  lineGuide.value = s.reader.lineGuide ?? 'off'
  gutterBar.value = s.reader.gutterBar ?? false
  textOrientation.value = s.reader.textOrientation ?? 'horizontal'
  // 旧书页界面迁移为经典分页，栏数与进度继续使用原字段。
  readingMode.value = s.reader.bookView === 'sheet' ? 'screen' : s.reader.readingMode
  bookView.value = s.reader.bookView === 'realbook' ? 'realbook' : 'classic'
  sheetColumns.value = s.reader.sheetColumns ?? 'double'
  handwritingFont.value = s.reader.handwritingFont ?? 'none'
  showInlineNotes.value = s.reader.showInlineNotes ?? true
  autoScrollSpeed.value = s.reader.autoScrollSpeed ?? 3
  autoNextChapter.value = s.reader.autoNextChapter === true
  dim.value = s.reader.dim ?? 0
  // 旧设置文件缺这两项时按缺省 true（净化开、工具收起）。
  hideSiteTail.value = s.reader.hideSiteTail ?? DEFAULT_READER_PREFS.hideSiteTail ?? true
  hideReaderChrome.value = s.reader.hideReaderChrome ?? DEFAULT_READER_PREFS.hideReaderChrome ?? true
  pageMargin.value = s.reader.pageMargin ?? 'normal'
  letterSpacing.value = s.reader.letterSpacing ?? 0
  customBackground.value = s.reader.customBackground
  customFontName.value = s.reader.customFontName
  nightSchedule.value = { ...(s.reader.nightSchedule ?? DEFAULT_READER_PREFS.nightSchedule ?? { enabled: false, start: '22:00', end: '07:00' }) }
  restReminderMinutes.value = s.reader.restReminderMinutes ?? 0
  // 落盘的是手动主题（见 currentReaderPrefs），所以这里直接就是用户的选择；
  // 若此刻在夜间窗口内，下一次心跳会把呈现切到夜间。
  manualTheme.value = theme.value
  ttsRate.value = clampTtsRate(s.tts?.rate ?? 1)
  ttsAutoNext.value = s.tts?.autoNextChapter ?? true
  ttsSource.value = s.tts?.source === 'online' ? 'online' : 'system'
  ttsVoiceURI.value = s.tts?.systemVoiceURI ?? ''
  ttsRoleVoices.value = { ...(s.tts?.roleVoices ?? {}) }
  recapLength.value = s.ai?.recapLength ?? 'standard'
  autoFollowEnabled.value = s.ai?.autoReadingFollow ?? false
  aiServiceOrigin.value = displayAiServiceOrigin(s.baseUrl)
  aiVerifyEvidence.value = s.ai?.verifyEvidenceAnswers !== false
  aiApiKeyConfigured.value = Boolean(s.apiKeyConfigured)
}

// AI actions
async function runCleanBody(confirmOverBudget: boolean) {
  if (!book.value || !currentChapter.value) return
  if (!confirmOverBudget) lastCleanBudget.value = null
  aiLoading.value = true
  cleanRunning.value = true
  aiResultTitle.value = '清正文'
  try {
    const jobId = `clean-${Date.now()}`
    cleanJobId.value = jobId
    cleanProgress.value = '准备清理…'
    const res = await window.api.ai.clean(book.value.id, currentChapter.value.id, confirmOverBudget, jobId)
    if (res.ok) {
      aiResult.value = res.result.cleaned
      lastCleanOriginal.value = res.result.original
      lastCleanBudget.value = res.budget
      showAiOutput()
      void loadAssistantMaterial()
      return
    }
    if ('confirmationRequired' in res && res.confirmationRequired) {
      cleanBudget.value = res.budget
      cleanBudgetMessage.value = res.message
      showCleanBudgetConfirm.value = true
      return
    }
    if ('stopped' in res && res.stopped) {
      message.info('已停止生成')
      return
    }
    message.error(res.message || '清正文失败')
  } finally {
    aiLoading.value = false
    cleanRunning.value = false
    cleanJobId.value = ''
    cleanProgress.value = ''
  }
}

async function aiCleanBody() {
  await runCleanBody(false)
}

async function confirmOverBudgetClean() {
  showCleanBudgetConfirm.value = false
  await runCleanBody(true)
}

function cancelOverBudgetClean() {
  showCleanBudgetConfirm.value = false
  cleanBudget.value = null
}

async function stopCleanBody() {
  await window.api.ai.cancel()
}

async function copyAiResult() {
  const text = aiResult.value.trim()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    message.success('已复制结果')
  } catch {
    message.error('复制失败，请重试')
  }
}

async function applyCleanedBody() {
  if (!book.value || !currentChapter.value || !aiResult.value) return
  const bookId = book.value.id
  const chapterId = currentChapter.value.id
  // 清理结果基于当时那份正文：中途换源、重下或手修过就拒绝覆盖，让用户重新清一次。
  const current = await window.api.library.readChapter(bookId, chapterId)
  if (lastCleanOriginal.value && (!current.chapter || current.chapter.body !== lastCleanOriginal.value)) {
    message.error('正文在清理后已发生变化，已拒绝覆盖。请重新生成清理预览。')
    return
  }
  await window.api.library.updateChapterBody(bookId, chapterId, aiResult.value)
  chapterPrefetch.invalidate(bookId, chapterId)
  // 等待期间已换书/换章：落盘照常，但别把清理结果盖到当前页正文上。
  if (book.value?.id === bookId && currentChapter.value?.id === chapterId) {
    chapterBody.value = aiResult.value
    // 正文换了坐标系：本章划线按摘录重定位，找不到的标丢失而不是画错位置。
    resolveCurrentAnnotations()
    hasBodyRaw.value = true
  }
  showAiAssistant.value = false
  message.success('已应用到正文')
}

async function restoreCleanedBody() {
  if (!book.value || !currentChapter.value) return
  const bookId = book.value.id
  const chapterId = currentChapter.value.id
  const res = await window.api.library.updateChapterBody(bookId, chapterId, '', true)
  chapterPrefetch.invalidate(bookId, chapterId)
  if (res && 'ok' in res && res.ok === false) {
    message.error((res as { message?: string }).message || '撤销失败')
    return
  }
  const ch = await window.api.library.readChapter(bookId, chapterId)
  if (ch.chapter && book.value?.id === bookId && currentChapter.value?.id === chapterId) {
    chapterBody.value = ch.chapter.body
    // 撤销清理同样换回原坐标系：划线按摘录重新定位回来。
    resolveCurrentAnnotations()
    hasBodyRaw.value = false
  }
}

/**
 * 侧栏宽度是纯界面偏好（不写 settings.json，不动主进程），拖宽后下次打开还是这个宽度。
 * 历史脏数据/隐私模式下 localStorage 读不出来一律回退默认值：宽度错了只是难看，不该拦住侧栏。
 */
const AI_DRAWER_WIDTH_DEFAULT = 420
const AI_DRAWER_WIDTH_MIN = 360
const AI_DRAWER_WIDTH_MAX = 720
function clampAiDrawerWidth(width: number): number {
  return Math.min(AI_DRAWER_WIDTH_MAX, Math.max(AI_DRAWER_WIDTH_MIN, Math.round(width)))
}
function readStoredAiDrawerWidth(): number {
  try {
    const raw = localStorage.getItem(AI_DRAWER_WIDTH_KEY)
    const parsed = raw === null ? Number.NaN : Number.parseFloat(raw)
    return Number.isFinite(parsed) ? clampAiDrawerWidth(parsed) : AI_DRAWER_WIDTH_DEFAULT
  } catch {
    return AI_DRAWER_WIDTH_DEFAULT
  }
}
const aiDrawerWidth = ref(readStoredAiDrawerWidth())
function setAiDrawerWidth(width: number): void {
  // 拖动时 naive-ui 每帧都会回报一次宽度：先夹住再落库，避免把越界值写进下一次启动。
  const clamped = clampAiDrawerWidth(width)
  aiDrawerWidth.value = clamped
  try {
    localStorage.setItem(AI_DRAWER_WIDTH_KEY, String(clamped))
  } catch {
    /* 忽略存储失败：只影响下次的默认宽度 */
  }
}

/**
 * 从引用角标跳回原文后闪一下目标段落：同章内跳转页码可能没变，不闪读者不知道自己落在哪。
 * 真实书籍 WebGL 模式没有 [data-p] 段落元素，找不到就静默返回（允许不闪）。
 */
let paraFlashEl: HTMLElement | null = null
let paraFlashTimer: ReturnType<typeof setTimeout> | null = null
function flashParagraph(paragraphIndex: number): void {
  // 连续点两个角标时，上一个定时器要撤掉，否则它会把新段落的 class 一起抹掉。
  if (paraFlashTimer !== null) {
    clearTimeout(paraFlashTimer)
    paraFlashTimer = null
  }
  if (paraFlashEl) {
    paraFlashEl.classList.remove('para-flash')
    paraFlashEl = null
  }
  // 换章后的 DOM 要等这一轮渲染落地；下一帧仍找不到就是窗口外/无段落坐标，直接放弃。
  void nextTick(() => {
    const el = contentRef.value?.querySelector<HTMLElement>(`[data-p="${paragraphIndex}"]`)
    if (!el) return
    el.classList.add('para-flash')
    paraFlashEl = el
    paraFlashTimer = setTimeout(() => {
      el.classList.remove('para-flash')
      if (paraFlashEl === el) paraFlashEl = null
      paraFlashTimer = null
    }, 1200)
  })
}

// AI 助手面板：整块（状态 + 行为）在 readerAssistant.ts，这里只接线（名字保持原样，模板不用改）。
// 必须放在所有依赖声明之后（paras/chapters/contentRef/fontSize/readingMode/loadBook/openChapter…），
// 否则 setup 里会 TDZ；onMounted 里的回调是懒执行，放在它前面即可。
const assistant = useReaderAssistant({
  book,
  currentChapter,
  chapterBody,
  paras,
  chapters,
  contentRef,
  fontSize,
  readingMode,
  message,
  loadBook,
  openChapter,
  pendingScrollPara: { get: () => pendingScrollPara, set: (value) => { pendingScrollPara = value } },
  resumeCardView,
  resumeCardLoading,
  resumeCardWarning,
  showSelPopup,
  selectedExcerpt,
  selectedRange,
  selectionOffsets,
  restoringChat,
  aiResult,
  aiResultTitle,
  closeSelectionTools,
  flashParagraph,
  readingContext: () => {
    const chapter = currentChapter.value
    if (!chapter) return null
    if (pagedView.value) {
      const anchor = realBookAnchor.value
      const sameChapter = anchor && (!anchor.chapterId || anchor.chapterId === chapter.id)
      return {
        chapterId: chapter.id,
        ...(sameChapter && anchor.paragraph >= 0
          ? { paragraphIndex: anchor.paragraph, characterOffset: Math.max(0, anchor.offset) }
          : {}),
      }
    }
    if (!chapterReady.value) return { chapterId: chapter.id }
    const anchor = paragraphAnchor()
    if (anchor && anchor.paragraphIndex !== undefined) {
      return {
        chapterId: chapter.id,
        paragraphIndex: anchor.paragraphIndex,
        characterOffset: Math.max(0, anchor.paragraphOffset ?? 0),
      }
    }
    return { chapterId: chapter.id }
  },
})
const {
  showAiAssistant,
  aiAssistantTab,
  aiServiceOrigin,
  aiAssistantTaskLabel,
  assistantBudgets,
  currentAssistantBudget,
  recapText,
  recapJobId,
  recapJobKind,
  recapStopping,
  recapStarting,
  recapLength,
  memoryData,
  timelineData,
  memorySourceJumping,
  memoryJobId,
  memoryJobKind,
  memoryStarting,
  memoryStopping,
  memoryLoading,
  assistantStages,
  lastAssistantUsage,
  assistantCompleted,
  lastAssistantTruncated,
  assistantSaveState,
  assistantSaveRetrying,
  chapterSummaryBudget,
  chapterSummaryBudgetMessage,
  showChapterSummaryBudgetConfirm,
  memoryBudget,
  memoryBudgetMessage,
  showMemoryBudgetConfirm,
  memoryBudgetRequest,
  recapBudgetConfirmKind,
  chapterNotes,
  currentChapterNote,
  chapterNoteJobId,
  chapterNoteText,
  chapterNoteDraft,
  chapterNoteStarting,
  chapterNoteStopping,
  chapterNoteStopped,
  chapterNoteSaving,
  chapterNoteLoading,
  notesBudget,
  notesBudgetMessage,
  showNotesBudgetConfirm,
  noteOverwritePrompt,
  chapterNoteView,
  otherChapterNotes,
  recapLoading,
  translateJobId,
  translateLoading,
  chatMessages,
  chatMode,
  chatRecallScope,
  setChatRecallScope,
  qaContextChips,
  qaContextActive,
  toggleQaContextChip,
  agentToolActivity,
  setAgentToolActivity,
  chatInput,
  chatLoading,
  chatStarting,
  chatJobId,
  chatAssistantIndex,
  selectionNoteTarget,
  selectionNoteSaving,
  // 会话栏：一本书的多条问答会话（问人物线 / 问这卷剧情 / 问伏笔各一条）。
  chatThreadId,
  chatThreads,
  chatThreadSaving,
  chatThreadOptionLabel,
  chatThreadOptions,
  listChatThreads,
  switchChatThread,
  newChatThread,
  removeChatThread,
  follow,
  readingAiMode,
  materialCoverage,
  bookUsage,
  autoBudget,
  semanticState,
  sceneQuestion,
  sceneHits,
  sceneMessage,
  sceneSearching,
  aliasDrafts,
  summaryDrafts,
  memoryQuery,
  correctingAliasId,
  correctingSummaryId,
  pendingFollowMode,
  followBudget,
  followBudgetMessage,
  showFollowBudgetConfirm,
  autoFollowEnabled,
  FOLLOW_POLL_MS,
  FOLLOW_POLL_IDLE_MS,
  assistantBusyByKind,
  assistantSaveBusy,
  assistantJobIds,
  currentAssistantStage,
  assistantStageText,
  backgroundAiLabel,
  loadStoredRecap,
  isStructuredMemory,
  loadStoredMemory,
  loadTimeline,
  loadAssistantMaterial,
  loadResumeCard,
  generateResumeCard,
  refreshSemanticStatus,
  toggleSemanticIndex,
  searchScenes,
  askFromScene,
  reportFinishedChapter,
  applyFollow,
  startFollowPolling,
  stopFollowPolling,
  pollFollow,
  setReadingAiMode,
  confirmFollowBudget,
  cancelFollowBudget,
  runFollowNow,
  stopFollowAuto,
  showAiOutput,
  openAiAssistant,
  startMemoryJob,
  stopMemoryJob,
  jumpToMemorySource,
  earliestMemorySource,
  rebuildMemoryFromSource,
  confirmMemoryBudget,
  saveCharacterAliases,
  saveMemorySummary,
  markMemoryItem,
  retryAssistantSave,
  setRecapLength,
  startRecap,
  confirmOverBudgetChapterSummary,
  cancelOverBudgetChapterSummary,
  stopRecap,
  loadChapterNotes,
  startChapterNote,
  confirmNotesBudget,
  cancelNotesBudget,
  stopChapterNote,
  saveChapterNoteEdit,
  openChapterFromNote,
  getSelectedText,
  translateSelectedText,
  explainSelection,
  askSelectionInAgent,
  openInlineAsk,
  inlineAsk,
  stopTranslate,
  QUICK_READING_QUESTIONS,
  prepareQuickQuestion,
  sendChat,
  stopChat,
  clearChat,
  // 问答历史的就地修改（复制 / 重问 / 编辑 / 删一轮）：状态在 readerAssistant.ts，这里只接按钮。
  chatActionsDisabled,
  copyChatAnswer,
  reAskChatAnswer,
  editChatQuestion,
  deleteChatRound,
} = assistant

// AI 侧栏设置：整块逻辑搬到了 readerAiSettings.ts，这里只接线（名字保持原样，模板与调用点都不用改）
const { aiSettingsOpen, aiRuntimeOpen, aiVerifyEvidence, aiApiKeyConfigured, aiTesting, setAiVerifyEvidence,
  testAiConnection, craftTesting, craftMessage, craftMessageType, craftTools, craftConfigured, craftEndpoint,
  imaClientId, imaApiKey, imaTesting, imaMessage, imaMessageType, imaConfigured, imaUnreadable, imaKnowledgeBases,
  imaKnowledgeBaseId, saveIma, pickImaKnowledgeBase, removeIma, testCraft, disconnectCraftSession, readUptoTitle,
  followChatIfAtBottom } = useReaderAiSettings({
  message, book, loadAiModelOptions, aiAssistantTab, showAiAssistant})
watch(() => assistantStages.value[cleanJobId.value], (stage) => {
  if (cleanJobId.value && stage?.detail) cleanProgress.value = stage.detail
})

// 末章读完也要即时上报，不依赖切到下一章。
const finishedReported = new Set<string>()
watch(positionRatio, async (ratio) => {
  const target = book.value
  const chapter = currentChapter.value
  if (!target || !chapter || !chapterReady.value || ratio < 0.999 || finishedReported.has(chapter.id)) return
  finishedReported.add(chapter.id)
  const outcome = await readerProgress.writeNow().catch(() => 'failed')
  if (outcome === 'failed') {
    finishedReported.delete(chapter.id)
    return
  }
  if (book.value?.id === target.id && currentChapter.value?.id === chapter.id) {
    void reportFinishedChapter({ bookId: target.id, chapterId: chapter.id, ratio })
  }
  // 读完顺手攒回顾素材：只写章级导图缓存，不在阅读流里弹任何东西。
  void maybeAutoGenerateMindmap(target.id, chapter.id)
})
watch(() => book.value?.id, () => finishedReported.clear())

// 跟随的触发点：消息条数变化（新的一轮）与流式过程中 content 增长都拉一次，
// 但都只在本就靠近底部时才真正滚动。
watch(() => chatMessages.value.length, () => { if (showAiAssistant.value && aiAssistantTab.value === 'qa') void followChatIfAtBottom() })
watch(
  () => chatMessages.value.map((m) => m.content.length).join(','),
  () => { if (showAiAssistant.value && aiAssistantTab.value === 'qa') void followChatIfAtBottom() },
)

watch(
  [fontSize, lineHeight, theme, fontFamily, bookFontFamily, realBookFontSize, realBookTextOrientation, realBookLineHeight, contentWidth, paragraphSpacing, paragraphIndent, focusMode, lineGuide, gutterBar, textOrientation, readingMode, bookView, sheetColumns, handwritingFont, showInlineNotes, autoScrollSpeed, autoNextChapter, dim, hideSiteTail, hideReaderChrome, highlightColor, highlightOpacity, pageMargin, letterSpacing, customBackground, customFontName, () => `${nightSchedule.value.enabled}|${nightSchedule.value.start}|${nightSchedule.value.end}`, restReminderMinutes],
  () => {
    if (!prefsReady.value) return
    scheduleReaderPrefsSave()
    avgParaHeight.value = 0
    invalidateMeasuredWindow()
    void nextTick(() => {
      refreshAvgParaHeight()
      snapToVisualPage()
    })
  },
)
// 打开「工具一直显示」立刻留住顶栏；关掉只记偏好，默认收起留给下一次进入与 Esc，
// 避免把用户此刻正开着的字体面板抢走。下载 running 的露出优先，不受这条影响。
watch(hideReaderChrome, (next, prev) => {
  if (prev === true && next === false) revealToolsForPreference()
})

watch([ttsRate, ttsAutoNext, ttsSource, ttsVoiceURI], () => {
  if (!prefsReady.value) return
  void window.api.settings.set({
    tts: { rate: clampTtsRate(ttsRate.value), autoNextChapter: ttsAutoNext.value,
      source: ttsSource.value, systemVoiceURI: ttsVoiceURI.value },
  })
})
watch(ttsRate, () => updateTtsRate())
watch(ttsSource, () => { if (ttsSpeaking.value) stopTts() })

watch(() => props.bookId, (id) => { if (id) void loadBook(id) })
// 选区坐标只在当前章的规范化正文里有意义，换章后必须作废。
watch(() => currentChapter.value?.id, () => {
  selectionNoteTarget.value = null
  inlineNoteEditor.value = null
  // 换章（含换书、续读）就把关系图拉回新章的进度：
  // 否则上一本/上一章拖到的位置会带到新章，那正好会造成它本想避免的剧透。
  memoryGraphUpto.value = memoryGraphCurrentIndex.value
})
watch([aiAssistantTab, currentChapter], ([tab]) => {
  if (tab === 'notes') void loadChapterNotes()
  if (tab === 'memory') void loadTimeline()
})
watch([renderedParas, chapterBody], () => {
  void nextTick(() => {
    updateViewportFocusAnchor()
    refreshAvgParaHeight()
  })
})
watch(renderedCount, (count) => {
  if (count === paras.value.length && contentRef.value) {
    scrollRatioView.value = currentChapterRatio(contentRef.value)
  }
})
watch(showDrawer, (open) => {
  if (!open) return
  void nextTick(syncCatalogViewport)
  if (drawerTab.value === 'catalog') void scrollCatalogToCurrent()
})
watch(drawerTab, (tab) => {
  if (tab !== 'catalog' || !showDrawer.value) return
  void nextTick(syncCatalogViewport)
  void scrollCatalogToCurrent()
})
watch(catalogQuery, () => {
  catalogScrollTop.value = 0
  if (catalogScrollRef.value) catalogScrollRef.value.scrollTop = 0
})
watch([showDrawer, showMap, showAiAssistant, showSearch, showMarks], (open) => {
  if (!isRealBook.value || !open.some(Boolean)) return
  activeBottomPanel.value = null
  activeToolPanel.value = null
})
watch(showAiAssistant, (open) => { if (open) void loadResumeCard() })
watch(
  [showDrawer, showMap, showAiAssistant, showSearch, showMarks, showSelPopup, inlineNoteEditor, activeToolPanel, activeBottomPanel],
  () => {
    if (anyDrawerOpen() || selectionOpen()) toolsVisible.value = true
    lastToolActivityAt = Date.now()
    scheduleToolHide()
  },
)

// 定时夜间与久坐提醒：整块逻辑搬到了 readerSchedule.ts，这里只接线（名字保持原样，调用点不用改）
const { startReaderTicker, stopReaderTicker } = useReaderSchedule({
  readerActive, message, theme, isDarkReadingTheme, nightSchedule, manualTheme, restReminderMinutes,
  nightAutoApplied, nightAutoSuppressed, nightStartDraft, nightEndDraft})
onMounted(async () => {
  refreshTtsVoices()
  ttsBridge.register(ttsCommands)
  unsubTtsMediaKeys = window.api.tts?.onMediaKey?.((action) => {
    // 没有书在播时媒体键不做事：别让一次误按凭空开始朗读。
    if (!isTtsMediaKeyAction(action) || !ttsSpeaking.value) return
    if (action === 'playPause') ttsCommands.toggle()
    else if (action === 'next') ttsCommands.next()
    else ttsCommands.previous()
  }) ?? null
  startReaderVisibilityWatch()
  startReaderTicker()
  if ('speechSynthesis' in window) window.speechSynthesis.addEventListener?.('voiceschanged', refreshTtsVoices)
  window.addEventListener('keydown', onReaderKeydown)
  window.addEventListener('keydown', onOverlayEscapeCapture, true)
  window.addEventListener('resize', onReaderResize)
  window.addEventListener('beforeunload', flushPendingReaderWrites)
  document.addEventListener('visibilitychange', onReaderVisibilityChange)
  document.addEventListener('fullscreenchange', syncFullscreenState)
  unsubAiChunk = window.api.ai.onChunk(({ jobId, delta }) => {
    if (jobId === recapJobId.value) recapText.value += delta
    if (jobId === chapterNoteJobId.value) chapterNoteText.value += delta
    if (jobId === translateJobId.value) aiResult.value += delta
    if (jobId === chatJobId.value && chatAssistantIndex.value >= 0) {
      const assistant = chatMessages.value[chatAssistantIndex.value]
      if (assistant) assistant.content += delta
    }
    // 划词行内卡片自己那一轮：只有它开着且 jobId 对得上时才追加。
    if (inlineAsk.open.value) inlineAsk.appendDelta(jobId, delta)
  })
  unsubAiStage = window.api.ai.onStage((event) => {
    const detail = event.detail?.trim()
    assistantStages.value = {
      ...assistantStages.value,
      [event.jobId]: { stage: event.stage, ...(detail ? { detail } : {}) },
    }
    if (event.jobId === chatJobId.value && event.citations?.length && chatAssistantIndex.value >= 0) {
      const assistant = chatMessages.value[chatAssistantIndex.value]
      if (assistant) {
        assistant.citations = event.citations
        if (event.uptoChapterId) assistant.uptoChapterId = event.uptoChapterId
      }
    }
    // 对话模式下 events.detail 是模型正在调的工具名（查目录/读原文/检索…）。
    if (event.jobId === chatJobId.value && chatMode.value === 'agent') {
      setAgentToolActivity(detail ?? '')
    }
  })
  unsubAiExternalSources = window.api.ai.onExternalSources(({ jobId, externalSources }) => {
    if (jobId !== chatJobId.value || chatAssistantIndex.value < 0) return
    const assistant = chatMessages.value[chatAssistantIndex.value]
    if (!assistant) return
    // 一轮里可能多次调工具：按 id 合并去重，不能把上一批直接盖掉。
    const merged = [...(assistant.externalSources ?? [])]
    for (const source of externalSources) {
      if (!merged.some((item) => item.id === source.id)) merged.push(source)
    }
    assistant.externalSources = merged
  })
  unsubAiBudget = window.api.ai.onBudget(({ task, budget }) => {
    assistantBudgets.value = { ...assistantBudgets.value, [task]: budget }
  })
  unsubAiSpoilerRequest = window.api.ai.onSpoilerRequest?.((event) => {
    // 只响应界面自己正在跑的那一轮：别的窗口 / 外部桥接的作业不该弹卡。
    if (event.jobId === chatJobId.value || event.jobId === inlineAsk.jobId.value) spoilerRequest.value = event
  }) ?? null
  unsubAiSpoilerResolved = window.api.ai.onSpoilerResolved?.((event) => {
    if (spoilerRequest.value?.requestId === event.requestId) spoilerRequest.value = null
  }) ?? null
  unsubAiDone = window.api.ai.onDone((event) => {
    // 行内卡片先接手自己的终态：它和侧栏的 jobId 不同源，不该落进下面那些分支。
    if (inlineAsk.open.value && event.jobId === inlineAsk.jobId.value) {
      inlineAsk.finish(event)
    }
    if (event.ok && event.usage) void loadAssistantMaterial()
    const assistantKind = assistantKindForJob(event.jobId, assistantJobIds.value)
    if (assistantKind) {
      assistantCompleted.value = true
      lastAssistantUsage.value = event.ok ? event.usage ?? null : null
      lastAssistantTruncated.value = event.ok ? event.truncated === true : false
      assistantSaveState.value = updateAssistantSaveToken(assistantSaveState.value, assistantKind, event)
    }
    assistantStages.value = removeAssistantStage(assistantStages.value, event.jobId)
    if (event.jobId === translateJobId.value) {
      translateJobId.value = ''
      aiResult.value = event.ok ? event.text : `错误：${event.message}`
      return
    }
    if (event.jobId === chapterNoteJobId.value) {
      chapterNoteJobId.value = ''
      const stopped = chapterNoteStopping.value || (event.ok && event.stopped === true)
      chapterNoteStopping.value = false
      if (!event.ok) {
        chapterNoteStopped.value = false
        chapterNoteText.value = ''
        message.error(event.message)
        return
      }
      chapterNoteStopped.value = stopped && Boolean(event.text)
      if (stopped || event.saveToken) {
        chapterNoteText.value = event.text
        return
      }
      chapterNoteText.value = ''
      void loadChapterNotes()
      message.success('本章笔记已保存')
      return
    }
    if (event.jobId === chatJobId.value) {
      const assistantIndex = chatAssistantIndex.value
      const assistant = chatMessages.value[assistantIndex]
      if (event.ok) {
        if (assistant) {
          assistant.content = event.text
          assistant.citations = event.citations
          if (event.scope) assistant.scope = event.scope
          assistant.claims = event.claims
          // 可信度三件套一起落地：少了它们，界面会把一轮「删过结论」的回答当成普通回答展示。
          assistant.verification = event.verification
          assistant.droppedClaims = event.droppedClaims
          assistant.uptoChapterId = event.uptoChapterId
          assistant.stopped = event.stopped === true
        }
        if (!event.text && assistantIndex >= 0) chatMessages.value.splice(assistantIndex, 1)
      } else if (assistant) {
        assistant.content = `错误：${event.message}`
      }
      // 空 label 只收尾不加步：成功的收尾把还在跑的那步标成 done，失败必须传 error，
      // 否则一次没跑通的调用会在思考链里停在「进行中」，看起来像还在等。
      // 必须在清 chatAssistantIndex 之前调：它是靠下标找那条消息的，清完就找不到还在跑的那一步。
      setAgentToolActivity('', event.ok ? 'done' : 'error')
      chatJobId.value = ''
      chatAssistantIndex.value = -1
      chatLoading.value = false
      setAgentToolActivity('')
      return
    }
    if (event.jobId === memoryJobId.value) {
      const kind = memoryJobKind.value
      const stopped = event.ok ? event.stopped === true : event.message === '已停止生成'
      memoryJobId.value = ''
      memoryJobKind.value = ''
      memoryStopping.value = false
      if (stopped) {
        message.info('更新已停止，原有记忆未改变。')
      } else if (event.ok && event.memoryUpdate) {
        memoryData.value = event.memoryUpdate.memory
        void loadTimeline()
        for (const character of memoryData.value.characters) aliasDrafts.value[character.id] = character.aliases.join('、')
        for (const item of [
          ...memoryData.value.characters, ...memoryData.value.relations,
          ...memoryData.value.foreshadows, ...memoryData.value.events,
        ]) summaryDrafts.value[item.id] = item.summary
        message.success(kind === 'rebuild'
          ? '小说记忆已重建'
          : kind === 'fromSource' ? '来源章节以后的记忆已重新分析'
          : `本次处理 ${event.memoryUpdate.processedChapters} 章，新增或更新 ${event.memoryUpdate.changedItems} 条记忆。`
            + (event.memoryUpdate.remainingChapters > 0
              ? `剩余 ${event.memoryUpdate.remainingChapters} 章未处理。`
              : '')
            + (event.memoryUpdate.rejectedItems > 0
              ? `另有 ${event.memoryUpdate.rejectedItems} 条因缺证据或字段不全被丢弃。`
              : ''))
      } else if (!event.ok) {
        message.error(event.message)
      }
      return
    }
    if (event.jobId !== recapJobId.value) return
    const kind = recapJobKind.value
    const stopped = recapStopping.value
    recapJobId.value = ''
    recapJobKind.value = ''
    recapStopping.value = false
    if (stopped) {
      void loadStoredRecap()
      return
    }
    if (event.ok) {
      if (kind === 'chapter') {
        message.success('本章摘要已保存')
        void loadStoredRecap()
      } else {
        recapText.value = event.text
      }
    } else {
      recapText.value = `错误：${event.message}`
    }
  })
  await loadPrefs()
  prefsReady.value = true
  lastToolActivityAt = Date.now()
  scheduleToolHide()
  if (props.bookId) await loadBook(props.bookId)
  unsubDownload = window.api.download.onProgress((p) => {
    // 本页常驻挂载：书还没选中时也要记住 running，等点开这本书就能立刻露出顶栏。
    const previous = currentDownloadSignal()
    downloadProgress.value = p
    applyDownloadToolsPolicy(previous, currentDownloadSignal())
    if (!book.value || p.bookId !== book.value.id) return
    if (p.status === 'done' || p.status === 'error' || p.status === 'cancelled') {
      void loadBook(book.value.id)
    }
  })
})

onUnmounted(() => {
  if ('speechSynthesis' in window) window.speechSynthesis.removeEventListener?.('voiceschanged', refreshTtsVoices)
  window.removeEventListener('keydown', onReaderKeydown)
  window.removeEventListener('keydown', onOverlayEscapeCapture, true)
  window.removeEventListener('resize', onReaderResize)
  window.removeEventListener('beforeunload', flushPendingReaderWrites)
  document.removeEventListener('visibilitychange', onReaderVisibilityChange)
  document.removeEventListener('fullscreenchange', syncFullscreenState)
  chapterPrefetch.dispose()
  stopReaderVisibilityWatch()
  stopFollowPolling()
  stopReaderTicker()
  stopAutoScroll()
  stopTts()
  unsubTtsMediaKeys?.()
  unsubTtsMediaKeys = null
  releaseTtsMediaKeys()
  ttsBridge.unregister(ttsCommands)
  ttsBridge.reset()
  disposeRenderWindow()
  disposeScrollProgress()
  clearToolHideTimer()
  void flushReaderPrefsSave()
  unsubDownload?.()
  unsubAiChunk?.()
  unsubAiStage?.()
  unsubAiExternalSources?.()
  unsubAiBudget?.()
  unsubAiDone?.()
  unsubAiSpoilerRequest?.()
  unsubAiSpoilerResolved?.()
  void readerProgress.writeNow()
})
</script>

<template>
  <div ref="readerRootRef" :class="['reader-wrap', { 'immersive-locked': immersiveMode === 'locked', 'drawer-open': showDrawer, 'is-classic': isClassic, 'is-classic-paged': isClassic && pagedView, 'is-night': isDarkReadingTheme, 'is-weread': isWeread }]" :style="readerThemeStyle" @focusin="onReaderFocusIn">
    <!-- No book selected -->
    <div v-if="!book" class="page placeholder">
      <h2>阅读</h2>
      <p>从书库打开一本书后在这里阅读。</p>
      <n-button @click="emit('back')">返回书库</n-button>
    </div>

    <!-- Reader -->
    <template v-else>
      <div
        class="reader-toolbar"
        :class="{ 'reader-tools-hidden': !toolsVisible, 'reader-toolbar-realbook': isRealBook, 'is-classic': isClassic }"
        :aria-hidden="!toolsVisible"
        :inert="!toolsVisible"
        @mouseenter="onToolbarEnter"
        @mouseleave="onToolbarLeave"
      >
        <!-- 真实书籍走参考站的沉浸式 chrome：不摆应用顶栏，工具都收进底栏与书页。
             页码只留一条隐藏文本：视觉上不占位，E2E 与测试仍能读到当前位置。
             经典 / 书页的顶栏只留语境（书名、章节）与系统项（后台任务、沉浸、书架），
             阅读工具全部住在底栏 / 竖栏与「更多」面板里。 -->
        <span v-if="isRealBook" class="real-book-page-label" aria-hidden="true">{{ realBookPageLabel }}</span>
        <template v-if="!isRealBook">
        <div class="reader-book-title" :title="book.title">{{ book.title }}</div>
        <span v-if="isClassic && currentChapter?.title" class="classic-chapter-subtitle" :title="currentChapter.title">{{ currentChapter.title }}</span>
        <button
          v-if="backgroundAiLabel"
          class="tool-button tool-text"
          type="button"
          role="status"
          :title="`${backgroundAiLabel}：点开看后台 AI 任务`"
          @click="openAiAssistant('recap')"
        >{{ backgroundAiLabel }}</button>
        <span class="toolbar-gap" aria-hidden="true"></span>
        <template v-if="isCurrentBookDownloading(downloadProgress, book.id)">
          <span class="tool-button tool-text" role="status" data-reader-dl="progress">已下 {{ downloadProgress!.done }} / {{ downloadProgress!.total }} 章</span>
          <button class="tool-button tool-text" type="button" data-reader-dl="cancel" @click="cancelReaderDownload">取消</button>
        </template>
        <button class="tool-button" :title="immersiveMode === 'locked' ? '退出沉浸模式' : '沉浸模式'" :aria-label="immersiveMode === 'locked' ? '退出沉浸模式' : '沉浸模式'" @click="toggleImmersiveLock"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg></button>
        <button class="tool-button tool-text" type="button" title="书架" aria-label="书架" @click="emit('back')">书架</button>

        </template>
        <Teleport :key="isRealBook ? 'realbook-tools' : 'classic-tools'" defer to="#real-book-panel-host" :disabled="!isRealBook">
        <div v-if="activeToolPanel" class="tool-panel" :class="{ 'real-book-tool-panel': isRealBook }" role="region" :aria-label="activeToolPanel === 'tts' ? '听书控制' : '快捷键说明'" @click.stop>
          <button v-if="isRealBook" class="rb-panel-close" type="button" aria-label="关闭面板" @click="closeRealBookPanel">×</button>
          <template v-if="activeToolPanel === 'tts'">
            <strong>听书</strong>
            <n-space vertical :size="6" v-if="ttsSupported">
              <n-space :size="6" v-if="!ttsSpeaking">
                <n-button v-if="ttsSavedPosition" size="tiny" type="primary" @click="ttsContinueSaved">继续上次听书</n-button>
                <n-button size="tiny" :disabled="!chapterReady" @click="ttsStartCurrent">从当前位置播放</n-button>
                <n-button size="tiny" :disabled="!chapterReady" @click="ttsStartBeginning">从本章开头播放</n-button>
              </n-space>
              <n-space :size="6" v-else>
                <n-button size="tiny" @click="ttsPrevious">上一段</n-button>
                <n-button v-if="ttsPaused && ttsError" size="tiny" type="primary" @click="ttsRetry">重试</n-button>
                <n-button v-else-if="ttsPaused" size="tiny" type="primary" @click="ttsResume">继续</n-button>
                <n-button v-else size="tiny" @click="ttsPause">暂停</n-button>
                <n-button size="tiny" @click="ttsNext">下一段</n-button>
                <n-button size="tiny" @click="stopTts()">停止</n-button>
              </n-space>
              <div v-if="ttsError" class="control-label" role="alert">{{ ttsError }}。{{ ttsSource === 'online' ? '可重试或切换系统语音。' : '可重试或更换系统音色。' }}</div>
              <div v-if="ttsSpeaking && spokenPara >= 0" class="control-label" role="status">本章第 {{ spokenPara + 1 }} / {{ paras.length }} 段</div>
              <progress v-if="ttsSpeaking && spokenPara >= 0" :value="spokenPara + 1" :max="paras.length" :aria-label="`本章听书进度 ${spokenPara + 1} / ${paras.length} 段`" style="width:100%"></progress>
              <div class="control-label">语音来源</div>
              <select v-model="ttsSource" aria-label="语音来源"><option value="system">系统语音</option><option value="online">在线语音</option></select>
              <template v-if="ttsSource === 'system'">
                <div class="control-label">系统音色</div>
                <select v-model="ttsVoiceURI" aria-label="系统音色"><option value="">系统默认</option><option v-for="voice in ttsVoices" :key="voice.voiceURI" :value="voice.voiceURI">{{ voice.name }}（{{ voice.lang }}）</option></select>
              </template>
              <div v-else class="control-label">在线模型、音色和密钥在设置页配置。<n-button size="tiny" text @click="emit('go-settings')">去设置</n-button></div>
              <div class="control-label">语速 {{ ttsRate.toFixed(1) }}x</div><n-slider v-model:value="ttsRate" :min="0.5" :max="2" :step="0.1" />
              <div class="control-label">{{ ttsSource === 'system' ? '系统语速从下一语音片段生效' : '在线音频立即调整播放速度' }}</div>
              <div class="control-label"><n-switch v-model:value="ttsAutoNext" /> 自动下一章</div>
              <label class="control-label">定时停止
                <select :value="ttsSleepMinutes" aria-label="定时停止" @change="setTtsSleepMinutes(Number(($event.target as HTMLSelectElement).value))">
                  <option :value="0">关闭</option><option :value="10">10 分钟</option><option :value="20">20 分钟</option><option :value="30">30 分钟</option><option :value="60">60 分钟</option>
                </select>
              </label>
            </n-space>
            <div v-else class="control-label">当前环境不支持朗读</div>
          </template>
          <template v-else-if="activeToolPanel === 'shortcuts'">
            <strong>快捷键</strong>
            <dl class="shortcut-list">
              <div><dt>← / →</dt><dd>上一章 / 下一章（书页与真实书籍模式翻页）</dd></div>
              <div><dt>Space / Shift+Space，J / K</dt><dd>下一屏 / 上一屏</dd></div>
              <div v-if="isClassic"><dt>Tab 后 ↑ / ↓</dt><dd>在段落朗读按钮间逐段移动（整章只占一个 Tab 停靠点）</dd></div>
              <div v-if="isRealBook && realBookRenderer === 'webgl'"><dt>T / 0</dt><dd>切换书籍视角 / 适应屏幕</dd></div>
              <div><dt>{{ isRealBook && realBookRenderer === 'webgl' ? 'A / R' : 'T / A / R' }}</dt><dd>{{ isRealBook && realBookRenderer === 'webgl' ? '外观 / 朗读（目录请点底栏）' : '目录 / 外观 / 朗读' }}</dd></div>
              <div><dt>I / N</dt><dd>AI 助手 / 本章笔记</dd></div>
              <div><dt>M / Alt / Esc</dt><dd>沉浸模式 / 临时唤回 / 关闭面板</dd></div>
              <div><dt>Ctrl+F，+ / -</dt><dd>本书搜索 / 调整字号</dd></div>
              <div v-if="!isRealBook"><dt>Enter / Shift+Enter</dt><dd>搜索命中：下一处 / 上一处（输入框内为重新搜索）</dd></div>
              <div><dt>?</dt><dd>本清单</dd></div>
            </dl>
          </template>
        </div>
        </Teleport>
      </div>

      <div class="reader-stage">
        <!-- 工具条收起时（沉浸 / 未唤回）整个 chrome 都不可见，
             新用户找不到回书库的出口：补一个不抢戏的浮动返回。工具条出现即隐藏。 -->
        <button
          v-if="!isRealBook && !toolsVisible"
          class="reader-float-back"
          type="button"
          title="返回书库"
          aria-label="返回书库"
          @click="emit('back')"
        ><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg><span>书库</span></button>
        <!-- 左侧那片背景不该空着：给一张极淡的书名 / 章节牌，读到哪一眼可见。 -->
        <aside
          v-if="!isRealBook && !toolsVisible && book"
          class="reader-plate"
          aria-hidden="true"
        >
          <p class="reader-plate-title">{{ book.title }}</p>
          <p class="reader-plate-meta">
            <span v-if="currentChapterIndex >= 0">第 {{ currentChapterIndex + 1 }} / {{ chapters.length }} 章</span>
          </p>
        </aside>
        <div class="reader-body" :class="{ 'reader-body-paged': pagedView, 'reader-body-realbook': isRealBook }">
        <div v-if="!pagedView" class="reader-content reader-pane" :class="['classic-mark-' + classicMarkStyle, { 'reader-vertical': verticalText, 'large-chapter': isLargeChapter, 'chapter-fade-in': chapterFadeIn, 'is-classic-double': effectiveClassicDouble }]" :style="contentStyle" ref="contentRef" @scroll="onScroll" @mouseup="onContentZoneMouseup" @wheel="onContentWheel">
          <ReadingLineAid v-if="!verticalText && chapterReady && !chapterLoading && (lineGuide !== 'off' || focusMode === 'line')" :mode="lineGuide" :focus="focusMode === 'line'" :active="readerActive" :double="effectiveClassicDouble" :layout="contentStyle" />
          <div v-if="chapterLoading" class="loading-hint">正在打开章节…</div>
          <template v-else>
            <h3 class="ch-title">{{ currentChapter?.title }}</h3>
            <div v-if="resumeCardView?.available" class="ai-budget-status">
              {{ resumeCardView.card ? '续读卡已准备好' : resumeCardView.reason }}
              <n-button size="tiny" @click="openAiAssistant('recap')">查看续读卡</n-button>
            </div>
            <p v-if="chapterError" class="chapter-error">{{ chapterError }}</p>
            <p v-if="chapterFailHint" class="chapter-hint">{{ chapterFailHint }}</p>
            <n-space v-if="canRetryChapter || chapterError" justify="center" style="margin-bottom:16px">
              <n-button v-if="canRetryChapter" size="small" type="warning" :loading="retryingChapter" @click="retryThisChapter">
                重试失败章
              </n-button>
              <n-button v-if="currentChapter?.url || book.sourceUrl" size="small" @click="goBrowseForChapter">
                去浏览页
              </n-button>
            </n-space>
            <!-- 窗口化：窗口已离开章首时，被跳过的开头段用占位撑住标题与正文之间的距离 -->
            <div v-if="topGapHeight > 0" class="reader-gap top" :style="topGapStyle" aria-hidden="true"></div>
            <template v-for="{ index: i, segs, image } in visibleParas" :key="i">
              <p
                :data-p="i"
                :class="['para', gutterBar && !verticalText && !image ? 'reading-aid-gutter reading-aid-gutter-' + i % 3 : '', { 'para-image': !!image, 'para-speaking': i === spokenPara, 'para-unfocused': focusMode !== 'off' && focusMode !== 'line' && resolveFocusAnchor({ spokenPara: spokenPara, viewportCenterPara }) >= 0 && !isParagraphInFocus({ mode: focusMode, anchorIndex: resolveFocusAnchor({ spokenPara: spokenPara, viewportCenterPara }), paragraphIndex: i, paragraphCount: paras.length }) }]"
              ><!-- 图片段：标记渲染成真图（正文仍纯文本插值）；data-p 锚点与批注/TTS 件照旧 --><ClassicChapterImage v-if="image" :src="image.src" :width="image.width" :height="image.height" :caption="image.caption" /><template v-else v-for="(s, j) in segs" :key="j"><span v-if="s.noteId" class="classic-note-anchor" :data-note-anchor-id="s.noteId" role="button" tabindex="-1" aria-label="查看这条批注" @click.stop="openInlineNoteEditor(s.noteId)" @mouseup.stop @keydown.enter.stop.prevent="openInlineNoteEditor(s.noteId)" @keydown.space.stop.prevent="openInlineNoteEditor(s.noteId)"></span><mark v-else-if="s.hit" class="search-hit">{{ s.text }}</mark><mark v-else-if="s.hl" :class="['hl-mark', 'hl-' + (s.color ?? 'yellow')]">{{ s.text }}</mark><template v-else>{{ s.text }}</template></template><button v-if="isClassic && (classicInlineNotes.get(i)?.length ?? 0) > 0" type="button" tabindex="-1" class="classic-para-note-badge" :aria-label="`查看本段 ${classicInlineNotes.get(i)!.length} 条想法`" :title="`本段有 ${classicInlineNotes.get(i)!.length} 条想法`" @mouseup.stop @click.stop="openInlineNoteEditor(classicInlineNotes.get(i)![0].id)">{{ classicInlineNotes.get(i)!.length }}</button><span v-if="ttsSupported && chapterReady" class="para-tts-zone" aria-hidden="true"></span><button v-if="ttsSupported && chapterReady" type="button" class="para-tts-start" :tabindex="i === classicTtsTabPara ? 0 : -1" :aria-label="`从第 ${i + 1} 段开始朗读`" title="从此段开始朗读（↑↓ 切换段落）" @mouseup.stop @click.stop="startTtsFromParagraph(i)" @focus="classicTtsRovingPara = i" @keydown="onParaTtsKeydown"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3l4-3.2v11.4l-4-3.2H4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18 6a8.5 8.5 0 0 1 0 12"/></svg><span class="para-tts-label">从此段朗读</span></button></p>
              <aside
                v-for="note in classicInlineNotes.get(i) ?? []"
                :key="note.id"
                :class="['classic-inline-note', 'real-book-note', handwritingNoteClass, { 'is-ai': note.source === 'ai' }]"
                :data-note-id="note.id"
                role="button"
                tabindex="0"
                :aria-label="`编辑批注：${note.text}`"
                @click.stop="openInlineNoteEditor(note.id)"
                @mouseup.stop
                @keydown.enter.stop.prevent="openInlineNoteEditor(note.id)"
                @keydown.space.stop.prevent="openInlineNoteEditor(note.id)"
              >
                <span class="real-book-note-label">笔记<span v-if="note.source === 'ai'" class="real-book-note-source">AI</span></span>
                <span class="real-book-note-text">{{ note.text }}</span>
                <span v-if="note.tags?.length" class="real-book-note-tags">
                  <span v-for="tag in note.tags" :key="tag" class="real-book-note-tag">#{{ tag }}</span>
                </span>
              </aside>
            </template>
            <!-- 窗口化：跳到后段时，跳过的段用等高的占位撑住，滚动条始终按整章长度显示 -->
            <div v-if="bottomGapHeight > 0" class="reader-gap" :style="bottomGapStyle" aria-hidden="true"></div>
            <div v-if="chapterReady && renderedCount >= paras.length && (previousChapter || followingChapter)" class="classic-chapter-footer">
              <button v-if="isClassic && previousChapter" type="button" class="classic-chapter-prev" :title="`上一章：${previousChapter.title}`" @click="prevChapter">
                上一章：{{ previousChapter.title }}
              </button>
              <button v-if="followingChapter" type="button" class="chapter-end-card" @click="nextChapter">下一章：{{ followingChapter.title }}</button>
            </div>
            <div v-else-if="chapterReady && currentChapterIndex === chapters.length - 1 && renderedCount >= paras.length" class="chapter-end-card finished">
              <strong>已读完《{{ book.title }}》</strong>
              <n-button size="small" @click="emit('back')">返回书库</n-button>
            </div>
          </template>
        </div>
        <!-- 书脚留白不随底栏显隐变化：收起时多出来的那一截只是空桌面，
             展开时书不会往上跳一截（否则每次显隐都要重排页表，阅读位置会晃）。 -->
        <div v-else ref="realBookHostRef" class="real-book-host" @mouseup="onPagedZoneMouseup">
          <p v-if="chapterFailHint" class="chapter-hint">{{ chapterFailHint }}</p>
          <n-space v-if="canRetryChapter || chapterError" justify="center" style="margin-bottom:16px">
            <n-button v-if="canRetryChapter" size="small" type="warning" :loading="retryingChapter" @click="retryThisChapter">
              重试失败章
            </n-button>
            <n-button v-if="currentChapter?.url || book.sourceUrl" size="small" @click="goBrowseForChapter">
              去浏览页
            </n-button>
          </n-space>
          <RealBookStage
            :theme="theme"
            :show-toolbar="bookView !== 'realbook'"
            :back-visible="!toolsVisible"
            :variant="isRealBook ? 'book' : 'sheet'"
            :text-orientation="isRealBook ? realBookTextOrientation : 'horizontal'"
            :renderer="bookView === 'realbook' ? realBookRenderer : 'css'"
            :webgl-available="webglSupported"
            :desk="realBookLook.desk"
            :endpaper="realBookLook.endpaper"
            :show-through="realBookLook.showThrough"
            :book-title="book?.title ?? ''"
            :book-author="book?.author ?? ''"
            :book-id="book?.id ?? ''"
            :total-chars="bookTotalChars"
            :book-progress-ratio="bookProgressRatio"
            :book-progress-step="bookTotalChars > 0 && realBookPageCount > 1 ? currentChapterChars / bookTotalChars / Math.max(1, realBookPageCount - 1) : 0"
            :columns="effectiveSheetColumns"
            :line-guide="isClassic ? lineGuide : undefined"
            :focus-mode="isClassic ? focusMode : undefined"
            :gutter-bar="isClassic && gutterBar"
            :pitch="realBookPitch"
            ref="realBookStageRef"
            :active="readerActive"
            :paragraphs="effectiveRealBookParagraphs"
            :paragraph-indexes="effectiveRealBookParagraphIndexes"
            :continuous="realBookContinuousActive"
            :window-chapters="effectiveRealBookWindowChapters"
            :current-chapter-id="currentChapter?.id ?? ''"
            :chapter-title="currentChapter?.title ?? ''"
            :highlights="realBookHighlightSpans"
            :search-query="showSearch ? searchQuery : ''"
            :font-size="isRealBook ? realBookFontSize : fontSize"
            :line-height="isRealBook ? realBookLineHeight : lineHeight"
            :font-family="isRealBook ? realBookFontFamilyStack : sheetFontFamilyStack"
            :letter-spacing="isRealBook ? 0 : letterSpacing"
            :page-margin="isRealBook ? undefined : pageMargin"
            :custom-font-name="isRealBook ? undefined : customFontName"
            :custom-font-ready="isRealBook ? 0 : customFontReady"
            :paragraph-gap="spacingEmValues[paragraphSpacing]"
            :paragraph-indent="paragraphIndent"
            :notes="realBookStageNotes"
            :vertical-notes="realBookVerticalAnnotations?.notes"
            :vertical-highlights="realBookVerticalAnnotations?.highlights"
            :show-notes="showInlineNotes"
            :handwriting-font="handwritingFont"
            :start-anchor="realBookRestoreAnchor"
            :start-ratio="scrollRatioView"
            :restore-token="realBookRestoreToken"
            :batch-head="realBookBatchHead"
            :batch-tail="realBookBatchTail"
            :chapter-heading="!realBookBatch || realBookBatch.start === 0"
            :reveal-note-id="inlineNoteRevealId"
            :reveal-note-token="inlineNoteRevealToken"
            @update:anchor="onRealBookAnchorUpdate($event)"
            @update:page="onRealBookPage"
            @update:page-count="realBookPageCount = $event"
            @update:pitch="realBookPitch = $event"
            @update:zoom="realBookZoom = $event"
            @update:open="realBookOpen = $event"
            @update:webgl-failed="realBookWebglFailed = $event"
            @update:show-notes="showInlineNotes = $event"
            @edit-note="openInlineNoteEditor"
            @select-range="onRealBookSelectRange"
            @select="onRealBookMouseup"
            @clear-selection="closeSelectionTools"
            @next-chapter="nextChapter"
            @prev-chapter="prevChapter"
            @batch-forward="onRealBookBatchForward"
            @batch-backward="onRealBookBatchBackward"
            @back="emit('back')"
          />
        </div>
        <div v-if="dim > 0" class="reader-dim" :style="{ opacity: dim / 100 }" aria-hidden="true" />
        </div>
      </div>

      <!-- 命中导航浮层：全书命中的「第 n / N 处」计数与逐处步进，浏览器 Ctrl+F 同款 -->
      <div
        v-if="searchNavVisible && searchNavLabel"
        class="search-nav-bar"
        role="status"
        :aria-label="searchNavLabel"
      >
        <span class="search-nav-label">{{ searchNavLabel }}</span>
        <button type="button" class="search-nav-btn" aria-label="上一处命中" title="上一处（Shift+Enter）" @click="stepSearchMatch(-1)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg></button>
        <button type="button" class="search-nav-btn" aria-label="下一处命中" title="下一处（Enter）" @click="stepSearchMatch(1)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
      </div>

      <!-- 底部细进度线复用既有 reader-progress-track（全书/章双行，微信读书式拖动跳章），不另加元素 -->

      <div
        class="reader-bottombar"
        :class="{ 'reader-tools-hidden': !toolsVisible, 'is-realbook': isRealBook, 'is-classic': isClassic, 'is-classic-double': isClassic && classicDoubleColumn }"
        :aria-hidden="isRealBook ? realBookBarCollapsed : !toolsVisible"
        :inert="isRealBook ? realBookBarCollapsed : !toolsVisible"
        @mouseenter="onToolbarEnter"
        @mouseleave="onToolbarLeave"
      >
        <template v-if="!isRealBook">
          <!-- 底栏骨架（经典竖栏 / 书页横条同序）：导航五个 ‖ 查找两个 ‖ AI 三个 ‖ 模式专属组。
               快捷开关只是快捷方式，设置的真源在对应面板里。 -->
          <button class="bottom-button" type="button" aria-label="目录" title="目录" data-tip="目录" :class="{ active: activeBottomPanel === 'catalog' || showDrawer }" @click="toggleBottomPanel('catalog')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg><span class="bottom-button-text">目录</span></button>
          <button class="bottom-button" type="button" aria-label="进度" title="进度" data-tip="进度" :class="{ active: activeBottomPanel === 'progress' }" @click="toggleBottomPanel('progress')"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg><span class="bottom-button-text">进度</span></button>
          <button class="bottom-button" type="button" aria-label="背景" title="背景" data-tip="背景" :class="{ active: activeBottomPanel === 'background' }" @click="toggleBottomPanel('background')"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor" stroke="none"/></svg><span class="bottom-button-text">背景</span></button>
          <button class="bottom-button" type="button" aria-label="排版" title="排版" data-tip="排版" :class="{ active: activeBottomPanel === 'font' }" @click="toggleBottomPanel('font')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7V5h14v2M12 5v14M9 19h6"/></svg><span class="bottom-button-text">排版</span></button>
          <button class="bottom-button real-book-note-toggle" type="button" :aria-label="showInlineNotes ? '关闭批注模式' : '开启批注模式'" :title="showInlineNotes ? '关闭批注模式' : '开启批注模式'" data-tip="批注" :aria-pressed="showInlineNotes" :class="{ active: showInlineNotes }" @click="showInlineNotes = !showInlineNotes"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1.2-4.2L15.5 5.5l3 3L8.2 18.8 4 20z"/><path d="m13.5 7.5 3 3"/></svg><span class="bottom-button-text">批注</span></button>
          <span class="bottom-sep" aria-hidden="true"></span>
          <button class="bottom-button" type="button" aria-label="搜索" title="搜索" data-tip="搜索" @click="openSearch"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></svg><span class="bottom-button-text">搜索</span></button>
          <button class="bottom-button" type="button" aria-label="标记" title="标记" data-tip="标记" @click="showMarks = true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16l-6-4-6 4z"/></svg><span class="bottom-button-text">标记</span></button>
          <span class="bottom-sep" aria-hidden="true"></span>
          <button class="bottom-button" type="button" aria-label="AI" title="AI 助手" data-tip="AI" :class="{ active: showAiAssistant }" @click="toggleAiAssistant"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 9.8 8.8 4 11l5.8 2.2L12 19l2.2-5.8L20 11l-5.8-2.2z"/></svg><span class="bottom-button-text">AI</span></button>
          <button class="bottom-button" type="button" aria-label="朗读" title="朗读" data-tip="朗读" @click="toggleToolPanel('tts')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10v4h4l5 4V6L9 10zM18 9a5 5 0 0 1 0 6"/></svg><span class="bottom-button-text">朗读</span></button>
          <button class="bottom-button" type="button" aria-label="更多" title="更多" data-tip="更多" :class="{ active: activeBottomPanel === 'more' }" @click="toggleBottomPanel('more')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h.01M12 12h.01M18 12h.01"/></svg><span class="bottom-button-text">更多</span></button>
          <template v-if="isClassic">
            <span class="bottom-sep" aria-hidden="true"></span>
            <button class="bottom-button classic-rail-theme" type="button" :aria-label="isDarkReadingTheme ? '切换为浅色模式' : '切换为夜间模式'" :title="isDarkReadingTheme ? '切换为浅色模式' : '切换为夜间模式'" :data-tip="isDarkReadingTheme ? '浅色' : '夜间'" :aria-pressed="isDarkReadingTheme" :class="{ active: isDarkReadingTheme }" @click="toggleClassicNightTheme"><svg v-if="!isDarkReadingTheme" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg><svg v-else viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg><span class="bottom-button-text">{{ isDarkReadingTheme ? '浅色' : '夜间' }}</span></button>
          </template>
        </template>
        <RealBookToolbar
          v-else
          :chapter-title="currentChapter?.title ?? ''"
          :page="realBookPage"
          :page-count="realBookPageCount"
          :page-label="realBookPageLabel"
          :percent="bookPercent"
          :active="realBookActiveTool"
          :listening="ttsSpeaking"
          :paused="ttsPaused"
          @action="onRealBookToolbarAction"
        />
        <div v-if="activeBottomPanel && activeBottomPanel !== 'catalog'" class="bottom-panel" :class="{ 'rb-appearance-panel': isRealBook && activeBottomPanel === 'font' }" role="region" :aria-label="isRealBook ? ({ font: '外观', view: '视角', more: '更多', progress: '进度', background: '背景' }[activeBottomPanel]) : undefined" @click.stop>
            <button v-if="isRealBook" class="rb-panel-close" type="button" aria-label="关闭面板" @click="closeRealBookPanel">×</button>
            <template v-if="activeBottomPanel === 'progress'">
              <strong>进度</strong>
              <div class="control-label">{{ bookProgressDetail }}</div>
              <div class="control-label">全书约 {{ bookPercent }}%（{{ bookPercentBasis }}）</div>
              <div class="reader-progress-row panel" aria-hidden="true"><div class="reader-progress-fill book" :style="{ width: `${bookPercent}%` }"></div></div>
              <div class="control-label">本章 {{ chapterPercent }}%</div>
              <div v-if="chapterRemainingLabel" class="control-label" data-reader-remaining>{{ chapterRemainingLabel }}</div>
              <div class="reader-progress-row panel" aria-hidden="true"><div class="reader-progress-fill chapter" :style="{ width: `${chapterPercent}%` }"></div></div>
              <template v-if="chapters.length > 1">
                <div class="control-label">快速跳章（第 {{ Math.max(1, currentChapterIndex + 1) }} / {{ chapters.length }} 章）</div>
                <div v-if="isRealBook" ref="rbProgressRef" class="rb-progress" role="slider" tabindex="0" aria-label="快速跳章（按章节顺序）" :aria-valuemin="0" :aria-valuemax="chapters.length - 1" :aria-valuenow="Math.max(0, currentChapterIndex)" :aria-valuetext="rbScrub === null ? bookProgressDetail : rbScrubLabel" @pointerdown="startRbScrub" @pointermove="moveRbScrub" @pointerup="endRbScrub" @pointercancel="endRbScrub" @lostpointercapture="rbScrub = null" @keydown="onProgressTrackKeydown">
                  <div class="rb-progress-track" aria-hidden="true"><div class="rb-progress-fill" :style="{ width: `${rbPercent}%` }"></div><div class="rb-progress-dot" :style="{ left: `${rbPercent}%` }"></div></div>
                  <span class="rb-progress-label">{{ rbScrub === null ? '拖动预览，松开跳章；也可用方向键' : rbScrubLabel }}</span>
                </div>
                <n-slider
                  v-else
                  :value="Math.max(0, currentChapterIndex)"
                  :min="0"
                  :max="chapters.length - 1"
                  :step="1"
                  :format-tooltip="(v: number) => chapters[v]?.title || `第 ${v + 1} 章`"
                  @update:value="(v: number) => { if (chapters[v] && v !== currentChapterIndex) openChapter(chapters[v], 0) }"
                />
                <div class="option-grid two" style="margin-top:8px">
                  <button type="button" :disabled="!previousChapter" @click="prevChapter">上一章</button>
                  <button type="button" :disabled="!followingChapter" @click="nextChapter">下一章</button>
                </div>
              </template>
            </template>
            <template v-else-if="activeBottomPanel === 'view'">
              <strong>视角</strong>
              <div class="control-label">缩放与构图</div>
              <div class="option-grid three" role="group" aria-label="缩放">
                <button type="button" aria-label="缩小" @click="realBookStageRef?.zoomOut()">− 缩小</button>
                <button class="rb-zoom" type="button" aria-label="复原缩放" title="点击复原缩放" @click="realBookStageRef?.resetZoom()">{{ Math.round(realBookZoom * 100) }}%</button>
                <button type="button" aria-label="放大" @click="realBookStageRef?.zoomIn()">＋ 放大</button>
              </div>
              <div class="option-grid">
                <button type="button" aria-label="适应屏幕" @click="realBookStageRef?.fitBook?.()">适应屏幕（0）</button>
                <button type="button" @click="realBookStageRef?.resetPitch()">平放</button>
              </div>
              <template v-if="realBookRenderer === 'webgl'">
                <div class="control-label">书籍视角 {{ Math.round(realBookPitch) }}°</div>
                <div class="option-grid" role="group" aria-label="书籍视角">
                  <button v-for="item in realBookPitchPresets" :key="item.value" type="button" :class="{ active: Math.abs(realBookPitch - item.value) < 0.5 }" :aria-pressed="Math.abs(realBookPitch - item.value) < 0.5" @click="realBookPitch = item.value">{{ item.label }}</button>
                </div>
                <div class="control-label">右键拖动书桌，或按住 Alt 拖动，可连续调整视角；T 切换预设。</div>
                <button class="rb-panel-wide" type="button" :aria-label="realBookOpen ? '合上书籍' : '打开书籍'" @click="realBookStageRef?.toggleOpen?.()">{{ realBookOpen ? '合上书籍' : '打开书籍' }}</button>
              </template>
              <div class="option-grid">
                <button type="button" :aria-label="isFullscreen ? '退出全屏' : '全屏'" @click="toggleReaderFullscreen">{{ isFullscreen ? '退出全屏' : '全屏阅读' }}</button>
              </div>
            </template>
            <template v-else-if="activeBottomPanel === 'background'">
              <strong>背景</strong>
              <div class="option-grid four theme-swatches"><button v-for="item in [{v:'paper',l:'纸白'},{v:'sepia',l:'暖黄'},{v:'gray',l:'柔灰'},{v:'night',l:'夜间'},{v:'weread-light',l:'微信白'},{v:'weread-night',l:'微信夜'}]" :key="item.v" :class="[{ active: theme === item.v }, `swatch-${item.v}`]" @click="theme = item.v as ReaderTheme">{{ item.l }}</button></div>
              <div class="control-label">屏幕压暗 {{ dim > 0 ? `${dim}%` : '关' }}</div>
              <n-slider v-model:value="dim" :min="0" :max="70" :step="5" :format-tooltip="(v: number) => (v > 0 ? `压暗 ${v}%` : '不压暗')" />
              <div class="control-label">夜间想更暗时拉高；只压暗正文区，导航箭头与页码不受影响</div>
              <template v-if="bookView === 'classic'">
                <div class="panel-section-title">自定义背景</div>
                <div class="option-grid" role="group" aria-label="自定义背景">
                  <button type="button" :class="{ active: !customBackground }" :aria-pressed="!customBackground" @click="customBackground = undefined">跟随主题</button>
                  <button type="button" :class="{ active: customBackground?.kind === 'image' }" :aria-pressed="customBackground?.kind === 'image'" @click="pickCustomBackgroundImage">选图片…</button>
                </div>
                <div class="option-grid" style="align-items:center;gap:8px">
                  <n-color-picker v-model:value="customBackgroundColor" format="hex" :show-alpha="false" aria-label="自定义背景颜色" />
                  <button type="button" :class="{ active: customBackground?.kind === 'color' }" :aria-pressed="customBackground?.kind === 'color'" @click="customBackground = { kind: 'color', color: customBackgroundColor }">用此颜色</button>
                </div>
                <div class="control-label">覆盖主题纸色，文字颜色仍跟随主题；换浅色背景配浅色主题更协调</div>
              </template>
              <div class="panel-section-title">定时夜间</div>
              <div class="control-label"><n-switch v-model:value="nightSchedule.enabled" /> 到点自动切夜间</div>
              <div v-if="nightSchedule.enabled" class="option-grid two" role="group" aria-label="定时夜间时段">
                <label class="control-label" style="display:flex;align-items:center;gap:6px">开始
                  <n-input v-model:value="nightStartDraft" size="small" placeholder="22:00" aria-label="夜间开始时间" style="width:84px" @blur="commitNightClock('start')" @keyup.enter="commitNightClock('start')" />
                </label>
                <label class="control-label" style="display:flex;align-items:center;gap:6px">结束
                  <n-input v-model:value="nightEndDraft" size="small" placeholder="07:00" aria-label="夜间结束时间" style="width:84px" @blur="commitNightClock('end')" @keyup.enter="commitNightClock('end')" />
                </label>
              </div>
              <div class="control-label">时间写 24 小时制 HH:mm，可跨零点（22:00 → 07:00）；时段内手动切回浅色，本时段不再自动切</div>
              <div class="panel-section-title">久坐提醒</div>
              <div class="control-label">提醒间隔 {{ restReminderMinutes > 0 ? `${restReminderMinutes} 分钟` : '关' }}</div>
              <n-slider v-model:value="restReminderMinutes" :min="0" :max="120" :step="5" :format-tooltip="(v: number) => (v > 0 ? `${v} 分钟` : '不提醒')" />
              <div class="control-label">只在阅读窗口前台计时；到点弹一条轻提示，不打断阅读。</div>
            </template>
            <template v-else-if="activeBottomPanel === 'more'">
              <strong>更多</strong>
              <div class="control-label">{{ book.title }}</div>
              <div class="rb-section-title">阅读方式</div>
              <div class="control-label">阅读界面</div>
              <div class="option-grid" role="group" aria-label="阅读界面">
                <button v-for="item in [{ v: 'classic', l: '经典阅读' }, { v: 'realbook', l: '真实书籍' }]" :key="item.v" type="button" :class="{ active: bookView === item.v }" :aria-pressed="bookView === item.v" @click="setBookView(item.v as ReaderBookView); closeBottomPanel()">{{ item.l }}</button>
              </div>
              <template v-if="realBookRenderer === 'webgl'">
                <div class="control-label">整本连排</div>
                <div class="option-grid" role="group" aria-label="整本连排">
                  <button type="button" :class="{ active: realBookContinuous }" :aria-pressed="realBookContinuous" @click="setRealBookContinuous(true)">连排</button>
                  <button type="button" :class="{ active: !realBookContinuous }" :aria-pressed="!realBookContinuous" @click="setRealBookContinuous(false)">单章</button>
                </div>
                <div class="control-label">连排把已下载的相邻章拼成一本物理书，翻页跨章不停顿。</div>
              </template>
              <div class="control-label"><n-switch v-model:value="hideSiteTail" /> 净化</div>
              <div class="control-label"><n-switch v-model:value="showRawThisChapter" :disabled="!hideSiteTail" /> 本章显示原文</div>
              <div class="control-label">原文只影响当前章，换章或重开书恢复净化。</div>
              <div class="control-label"><n-switch v-model:value="alwaysShowTools" /> 工具一直显示</div>
              <div class="option-grid"><button type="button" @click="closeBottomPanel(); toggleImmersiveLock()">{{ immersiveMode === 'locked' ? '退出沉浸模式' : '沉浸模式' }}</button></div>
              <div class="rb-section-title">工具与帮助</div>
              <div class="option-grid">
                <button type="button" @click="closeBottomPanel(); openSearch()">搜索</button>
                <button type="button" @click="closeBottomPanel(); showMarks = true">标记</button>
                <button type="button" @click="closeBottomPanel(); showMap = true">书中地图</button>
                <button type="button" @click="toggleToolPanel('tts')">朗读</button>
                <button type="button" @click="toggleAiAssistant">AI</button>
                <button type="button" @click="toggleBottomPanel('font')">排版</button>
                <button v-if="isRealBook" type="button" @click="realBookStageRef?.resetPitch?.()">平放</button>
                <button type="button" @click="toggleToolPanel('shortcuts')">快捷键</button>
              </div>
              <div class="rb-section-title">应用</div>
              <div class="option-grid">
                <button type="button" @click="closeBottomPanel(); emit('go-settings')">设置</button>
                <button type="button" @click="closeBottomPanel(); emit('go-browse')">浏览</button>
                <button type="button" @click="emit('back')">书架</button>
              </div>
              <details class="rb-advanced">
                <summary>高级设置</summary>
                <div class="control-label">书籍渲染</div>
                <div class="option-grid" role="group" aria-label="书籍渲染">
                  <button type="button" :class="{ active: realBookRenderer === 'webgl' }" :aria-pressed="realBookRenderer === 'webgl'" :disabled="!webglSupported" @click="realBookRenderer = 'webgl'">WebGL 3D</button>
                  <button type="button" :class="{ active: realBookRenderer === 'css' }" :aria-pressed="realBookRenderer === 'css'" @click="realBookRenderer = 'css'">CSS 3D 回退</button>
                </div>
                <div class="control-label">{{ webglSupported ? '通常无需修改；兼容性异常时再选择回退。' : '当前环境不支持 WebGL，已使用 CSS 3D。' }}</div>
              </details>
            </template>
            <template v-else-if="isRealBook && activeBottomPanel === 'font'">
              <strong>外观</strong>
              <div class="rb-appearance-tabs" role="tablist" aria-label="外观分类" @keydown="onRealBookAppearanceKeydown">
                <button v-for="tab in realBookAppearanceTabs" :id="`rb-appearance-${tab.id}`" :key="tab.id" type="button" role="tab" :data-appearance-tab="tab.id" :aria-selected="realBookAppearanceTab === tab.id" :tabindex="realBookAppearanceTab === tab.id ? 0 : -1" aria-controls="rb-appearance-content" @click="realBookAppearanceTab = tab.id">{{ tab.label }}</button>
              </div>
              <div id="rb-appearance-content" role="tabpanel" :aria-labelledby="`rb-appearance-${realBookAppearanceTab}`">
                <template v-if="realBookAppearanceTab === 'layout'">
                  <div class="control-label">排版方向</div>
                  <div class="option-grid" role="group" aria-label="书籍排版方向">
                    <button type="button" :class="{ active: realBookTextOrientation === 'horizontal' }" :aria-pressed="realBookTextOrientation === 'horizontal'" @click="realBookTextOrientation = 'horizontal'">横排</button>
                    <button type="button" :class="{ active: realBookTextOrientation === 'vertical' }" :aria-pressed="realBookTextOrientation === 'vertical'" @click="realBookTextOrientation = 'vertical'">竖排</button>
                  </div>
                  <div class="control-label">书籍字体</div>
                  <div class="option-grid four" role="group" aria-label="书籍字体">
                    <button v-for="item in [{ v: 'wenkai', l: '霞鹜文楷' }, { v: 'serif', l: '宋体' }, { v: 'system', l: '黑体' }, { v: 'mono', l: '等宽' }]" :key="item.v" type="button" :class="{ active: bookFontFamily === item.v }" :aria-pressed="bookFontFamily === item.v" @click="bookFontFamily = item.v as ReaderFontFamily">{{ item.l }}</button>
                  </div>
                  <div class="control-label">字号 {{ realBookFontSize }}</div><n-slider v-model:value="realBookFontSize" :min="12" :max="40" :step="1" aria-label="书籍字号" />
                  <div class="control-label">行距 {{ realBookLineHeight.toFixed(1) }}</div><n-slider v-model:value="realBookLineHeight" :min="1.2" :max="2.5" :step="0.1" aria-label="书籍行距" />
                  <div class="control-label">段间距</div>
                  <div class="option-grid" role="group" aria-label="段间距"><button v-for="item in [{v:'compact',l:'紧凑'},{v:'normal',l:'标准'},{v:'relaxed',l:'宽松'}]" :key="item.v" type="button" :class="{ active: paragraphSpacing === item.v }" :aria-pressed="paragraphSpacing === item.v" @click="paragraphSpacing = item.v as ReaderParagraphSpacing">{{ item.l }}</button></div>
                </template>
                <template v-else-if="realBookAppearanceTab === 'paper'">
                  <div class="control-label">纸面主题</div>
                  <div class="option-grid four theme-swatches" role="group" aria-label="纸面主题"><button v-for="item in [{v:'paper',l:'纸白'},{v:'sepia',l:'暖黄'},{v:'gray',l:'柔灰'},{v:'night',l:'夜间'},{v:'weread-light',l:'微信白'},{v:'weread-night',l:'微信夜'}]" :key="item.v" type="button" :class="[{ active: theme === item.v }, `swatch-${item.v}`]" :aria-pressed="theme === item.v" @click="theme = item.v as ReaderTheme">{{ item.l }}</button></div>
                  <div class="control-label">屏幕压暗 {{ dim > 0 ? `${dim}%` : '关' }}</div><n-slider v-model:value="dim" :min="0" :max="70" :step="5" aria-label="屏幕压暗" />
                  <template v-if="realBookRenderer === 'webgl'">
                    <div class="control-label">书桌</div>
                    <div class="option-grid" role="group" aria-label="书桌材质"><button v-for="item in realBookDeskOptions" :key="item.id" type="button" :class="{ active: realBookLook.desk === item.id }" :aria-pressed="realBookLook.desk === item.id" @click="realBookLook.desk = item.id"><i class="real-book-swatch" :style="{ background: item.swatch }"></i>{{ item.label }}</button></div>
                    <div class="control-label">透墨</div>
                    <div class="option-grid" role="group" aria-label="透墨强度">
                      <button v-for="item in REALBOOK_SHOW_THROUGH_OPTIONS" :key="item.value" type="button" :class="{ active: showThroughActive(item.value) }" :aria-pressed="showThroughActive(item.value)" @click="realBookLook.showThrough = item.value">{{ item.label }}</button>
                    </div>
                    <div class="control-label">透墨模拟纸张透印：「关」完全关闭，「强」接近旧版效果。</div>
                    <div class="control-label">衬纸</div>
                    <div class="option-grid" role="group" aria-label="衬纸颜色"><button v-for="item in realBookEndpaperOptions" :key="item.id" type="button" :class="{ active: realBookLook.endpaper === item.id }" :aria-pressed="realBookLook.endpaper === item.id" @click="realBookLook.endpaper = item.id"><i class="real-book-swatch" :style="{ background: item.swatch }"></i>{{ item.label }}</button></div>
                  </template>
                </template>
                <template v-else>
                  <div class="control-label"><n-switch v-model:value="showInlineNotes" aria-label="显示页内批注" /> 显示页内批注</div>
                  <div class="control-label">隐藏只收起页内批注，不会删除笔记；选中文字可添加批注。</div>
                  <div class="control-label">批注手写体</div>
                  <div class="option-grid" role="group" aria-label="批注手写体"><button v-for="item in [{ v: 'none', l: '跟随正文字体' }, { v: 'kai', l: '楷体' }, { v: 'xingshu', l: '行书' }]" :key="item.v" type="button" :class="{ active: handwritingFont === item.v }" :aria-pressed="handwritingFont === item.v" @click="handwritingFont = item.v as ReaderHandwritingFont">{{ item.l }}</button></div>
                  <div class="control-label">高亮色带颜色</div><n-color-picker v-model:value="highlightColor" format="hex" />
                  <div class="control-label">高亮透明度 {{ highlightOpacity }}%</div><n-slider v-model:value="highlightOpacity" :min="0" :max="100" :step="1" aria-label="高亮透明度" />
                </template>
              </div>
              <details class="rb-advanced">
                <summary>恢复默认偏好</summary>
                <div class="control-label">会重置全部阅读偏好（含阅读界面、字体、主题与批注样式），不仅是当前分类。</div>
                <n-button size="small" @click="restoreDefaultReaderPrefs">恢复默认</n-button>
              </details>
            </template>
            <template v-else>
              <!-- 排版面板：分组呈现，不再是 20 项平铺。组序按「多久改一次」排：
                   界面（换模式）→ 文字（排印）→ 滚屏 → 显示 → 划线 → 恢复默认。 -->
              <strong>排版</strong>
              <div class="panel-section-title">界面</div>
              <div class="control-label">阅读界面</div>
              <div class="option-grid" role="group" aria-label="阅读界面">
                <button
                  v-for="item in [{ v: 'classic', l: '经典阅读' }, { v: 'realbook', l: '真实书籍' }]"
                  :key="item.v"
                  type="button"
                  :class="{ active: bookView === item.v }"
                  :aria-pressed="bookView === item.v"
                  @click="setBookView(item.v as ReaderBookView)"
                >{{ item.l }}</button>
              </div>
              <template v-if="isClassic && readingMode === 'screen'">
                <div class="control-label">排版</div>
                <div class="option-grid" role="group" aria-label="排版">
                  <button
                    v-for="item in [{ v: 'single', l: '单栏' }, { v: 'double', l: '双栏' }]"
                    :key="item.v"
                    type="button"
                    :class="{ active: sheetColumns === item.v }"
                    :aria-pressed="sheetColumns === item.v"
                    @click="sheetColumns = item.v as ReaderSheetColumns"
                  >{{ item.l }}</button>
                </div>
                <div class="control-label">左右两栏依次阅读，整页切换；窄窗口自动使用单栏。</div>
              </template>
              <template v-if="bookView === 'classic'">
                <div class="control-label">阅读方式</div>
                <div class="option-grid" role="group" aria-label="阅读方式">
                  <button v-for="item in [{v:'scroll',l:'连续滚动'},{v:'screen',l:'屏幕翻页'}]" :key="item.v" :class="{ active: readingMode === item.v }" :aria-pressed="readingMode === item.v" @click="setReadingMode(item.v as ReaderReadingMode)">{{ item.l }}</button>
                </div>
                <div class="control-label">单双栏</div>
                <div class="option-grid" role="group" aria-label="单双栏">
                  <button type="button" :class="{ active: !classicDoubleColumn }" :aria-pressed="!classicDoubleColumn" :disabled="verticalText" @click="classicDoubleColumn && toggleClassicColumns()">单栏</button>
                  <button type="button" :class="{ active: classicDoubleColumn }" :aria-pressed="classicDoubleColumn" :disabled="verticalText" @click="!classicDoubleColumn && toggleClassicColumns()">双栏</button>
                </div>
                <div v-if="verticalText" class="control-label">竖排只有单列流：双栏会把从右往左的排布撕成两半。</div>
              </template>
              <div class="panel-section-title">文字</div>
              <div class="control-label">批注手写体</div>
              <div class="option-grid" role="group" aria-label="批注手写体">
                <button
                  v-for="item in [{ v: 'none', l: '跟随正文字体' }, { v: 'kai', l: '楷体' }, { v: 'xingshu', l: '行书' }]"
                  :key="item.v"
                  type="button"
                  :class="{ active: handwritingFont === item.v }"
                  :aria-pressed="handwritingFont === item.v"
                  @click="handwritingFont = item.v as ReaderHandwritingFont"
                >{{ item.l }}</button>
              </div>
              <div class="control-label">此设置用于页内批注与标记抽屉中的批注预览。</div>
              <div class="control-label">字体</div>
              <div class="option-grid"><button v-for="item in [{v:'serif',l:'宋体阅读'},{v:'system',l:'系统黑体'},{v:'mono',l:'等宽'}]" :key="item.v" :class="{ active: !customFontName && fontFamily === item.v }" :aria-pressed="!customFontName && fontFamily === item.v" @click="fontFamily = item.v as ReaderFontFamily; customFontName = undefined">{{ item.l }}</button></div>
              <div class="option-grid" style="align-items:center;gap:8px">
                <button type="button" :class="{ active: Boolean(customFontName) }" :aria-pressed="Boolean(customFontName)" @click="pickCustomFont">自定义字体…</button>
                <button v-if="customFontName" type="button" @click="customFontName = undefined">取消自定义</button>
                <span v-if="customFontName" style="font-size:12px;color:var(--text-muted)">{{ customFontName }}</span>
              </div>
              <div class="control-label">页边距</div>
              <div class="option-grid" role="group" aria-label="页边距"><button v-for="item in [{v:'narrow',l:'窄'},{v:'normal',l:'标准'},{v:'wide',l:'宽'}]" :key="item.v" type="button" :class="{ active: pageMargin === item.v }" :aria-pressed="pageMargin === item.v" @click="pageMargin = item.v as NonNullable<ReaderPrefs['pageMargin']>">{{ item.l }}</button></div>
              <div class="control-label">文字间距 {{ letterSpacing }}px</div>
              <n-slider v-model:value="letterSpacing" :min="0" :max="6" :step="0.5" aria-label="文字间距" />
              <div class="control-label">字号 {{ fontSize }}</div><n-slider v-model:value="fontSize" :min="12" :max="36" :step="1" />
              <div class="control-label">{{ verticalText ? '列距' : '行距' }} {{ lineHeight.toFixed(1) }}</div><n-slider v-model:value="lineHeight" :min="1.2" :max="3" :step="0.1" />
              <div class="control-label">{{ verticalText ? '列高' : '列宽' }}</div>
              <div class="option-grid"><button v-for="item in [{v:'narrow',l:'窄'},{v:'medium',l:'中'},{v:'wide',l:'宽'}]" :key="item.v" :class="{ active: contentWidth === item.v }" :aria-pressed="contentWidth === item.v" @click="contentWidth = item.v as ReaderContentWidth">{{ item.l }}</button></div>
              <div class="control-label">段间距</div>
              <div class="option-grid"><button v-for="item in [{v:'compact',l:'紧凑'},{v:'normal',l:'标准'},{v:'relaxed',l:'宽松'}]" :key="item.v" :class="{ active: paragraphSpacing === item.v }" :aria-pressed="paragraphSpacing === item.v" @click="paragraphSpacing = item.v as ReaderParagraphSpacing">{{ item.l }}</button></div>
              <div class="control-label"><n-switch v-model:value="paragraphIndent" /> 首行缩进</div>
              <template v-if="bookView === 'classic'">
                <div class="panel-section-title">滚屏</div>
                <div class="control-label" v-if="isClassic && !pagedView">
                  <n-button size="tiny" :type="autoScrolling ? 'warning' : 'default'" @click="toggleAutoScroll">{{ autoScrolling ? '暂停自动滚屏' : '开始自动滚屏' }}</n-button>
                </div>
                <div class="control-label">滚屏速度 {{ autoScrollSpeed }}</div>
                <n-slider v-model:value="autoScrollSpeed" :min="1" :max="5" :step="1" />
                <div class="control-label"><n-switch v-model:value="autoNextChapter" /> 滚到章末自动接下一章</div>
              </template>
              <div class="panel-section-title">显示</div>
              <template v-if="isClassic">
                <div class="control-label">排版方向</div>
                <div class="option-grid" role="group" aria-label="排版方向">
                  <button v-for="item in [{v:'horizontal',l:'横排'},{v:'vertical',l:'竖排'}]" :key="item.v" type="button" :class="{ active: textOrientation === item.v }" :aria-pressed="textOrientation === item.v" @click="setTextOrientation(item.v as ReaderTextOrientation)">{{ item.l }}</button>
                </div>
                <div class="control-label">{{ readingMode === 'screen' ? '竖排要在连续滚动里排版：选竖排会自动切到连续滚动。' : '竖排自上而下、从右往左读；翻屏与书页保持横排。' }}</div>
                <div v-if="verticalText" class="control-label">行引导、段落色条与单行专注仅在横排时生效。</div>
                <div class="control-label">当前行引导</div>
                <div class="option-grid" role="group" aria-label="当前行引导">
                  <button v-for="item in [{v:'off',l:'关'},{v:'pointer',l:'跟随鼠标'},{v:'center',l:'视口中部'}]" :key="item.v" type="button" :class="{ active: lineGuide === item.v }" :aria-pressed="lineGuide === item.v" :disabled="verticalText" @click="lineGuide = item.v as ReaderLineGuide">{{ item.l }}</button>
                </div>
                <div class="control-label"><n-switch v-model:value="gutterBar" :disabled="verticalText" aria-label="段落边缘色条" /> 段落边缘色条</div>
                <div class="control-label">专注模式</div>
                <div class="option-grid" role="group" aria-label="专注模式">
                  <button v-for="item in [{v:'off',l:'关'},{v:'line',l:'单行'},{v:'one',l:'1 段'},{v:'three',l:'3 段'},{v:'five',l:'5 段'}]" :key="item.v" type="button" :class="{ active: focusMode === item.v }" :aria-pressed="focusMode === item.v" :disabled="verticalText && item.v === 'line'" @click="focusMode = item.v as ReaderFocusMode">{{ item.l }}</button>
                </div>
                <div v-if="!verticalText" class="control-label">单行专注会淡化上下文；行引导关闭时跟随视口中部。</div>
              </template>
              <div class="control-label"><n-switch v-model:value="hideSiteTail" /> 净化</div>
              <div class="control-label">
                <n-switch v-model:value="showRawThisChapter" :disabled="!hideSiteTail" /> 本章显示原文
              </div>
              <div class="control-label">只影响当前章，换章或重开书恢复净化</div>
              <div class="control-label"><n-switch v-model:value="alwaysShowTools" /> 工具一直显示</div>
              <div class="panel-section-title">划线</div>
              <div class="control-label">高亮色带颜色</div>
              <div class="option-grid" style="align-items:center;gap:8px">
                <n-color-picker v-model:value="highlightColor" format="hex" />
                <span style="font-size:12px;color:var(--text-muted)">{{ highlightColor }}</span>
              </div>
              <div class="control-label">高亮透明度 {{ highlightOpacity }}%</div>
              <n-slider v-model:value="highlightOpacity" :min="0" :max="100" :step="1" />
              <template v-if="bookView === 'classic'">
                <div class="control-label">划线样式</div>
                <div class="option-grid" role="group" aria-label="划线样式">
                  <button v-for="item in [{ v: 'wavy', l: '波浪线' }, { v: 'line', l: '直线' }, { v: 'bg', l: '荧光' }]" :key="item.v" type="button" :class="{ active: classicMarkStyle === item.v }" :aria-pressed="classicMarkStyle === item.v" @click="setClassicMarkStyle(item.v as ClassicMarkStyle)">{{ item.l }}</button>
                </div>
              </template>
              <n-button size="small" class="panel-reset-button" @click="restoreDefaultReaderPrefs">恢复默认</n-button>
            </template>
          </div>
      </div>

      <!-- 真实书籍底栏收起后的「底边横条」：iPhone 的 Home 指示条读法。
           它不是装饰——点它把整条图标带唤回来；键盘也能 Tab 到（工具栏收起时
           唯一的底栏入口，不能只留给鼠标）。 -->
      <button
        v-if="realBookBarCollapsed"
        class="real-book-dock"
        type="button"
        aria-label="显示工具栏"
        @click.stop="revealReaderToolsFromDock"
      >
        <span>阅读工具</span><span aria-hidden="true">⌃</span>
      </button>

      <div
        ref="progressTrackRef"
        class="reader-progress-track"
        :class="{ scrubbing }"
        role="slider"
        tabindex="0"
        aria-roledescription="阅读进度，拖动按章跳转"
        :aria-label="bookProgressDetail"
        :aria-valuemin="0"
        :aria-valuemax="Math.max(0, chapters.length - 1)"
        :aria-valuenow="currentChapterIndex >= 0 ? currentChapterIndex : 0"
        :aria-valuetext="scrubbing ? scrubLabel : bookProgressDetail"
        :title="bookProgressDetail"
        @pointerdown="startProgressScrub"
        @pointermove="moveProgressScrub"
        @pointerup="endProgressScrub"
        @pointercancel="endProgressScrub"
        @lostpointercapture="cancelProgressScrub"
        @keydown="onProgressTrackKeydown"
      >
        <div class="reader-progress-row" aria-hidden="true">
          <div class="reader-progress-fill book" :style="{ width: `${bookPercent}%` }"></div>
          <div v-if="scrubbing" class="reader-progress-fill scrub-preview" :style="{ width: `${scrubPercent}%` }"></div>
        </div>
        <div class="reader-progress-row" aria-hidden="true">
          <div class="reader-progress-fill chapter" :style="{ width: `${chapterPercent}%` }"></div>
        </div>
        <div v-if="scrubbing && scrubLabel" class="reader-progress-scrub-hint" aria-live="polite">
          <span class="reader-progress-scrub-ordinal">{{ scrubOrdinal }}</span>
          <span v-if="scrubTitle" class="reader-progress-scrub-title">{{ scrubTitle }}</span>
        </div>
      </div>

      <!-- Chapter drawer -->
      <!-- trap-focus 只在目录页签上开：导图页签里焦点要能进画布（全屏时导图 teleport 到 body，
           抽屉的焦点陷阱会把它拽回去）。旧写法是 `!mindmapFullscreen`，但那个 prop 一变，Naive UI 的
           VFocusTrap 会重建整个抽屉内容，ReaderMindmap 被卸载重挂，组件内的全屏状态当场复位成 false。 -->
      <n-drawer
        v-model:show="showDrawer"
        placement="left"
        :width="drawerTab === 'mindmap' ? 560 : 320"
        :theme="realBookDrawerComponentTheme"
        :theme-overrides="realBookDrawerThemeOverrides"
        :trap-focus="drawerTab !== 'mindmap'"
      >
        <n-config-provider abstract :theme="realBookDrawerTheme" :theme-overrides="realBookDrawerThemeOverrides">
        <n-drawer-content :class="{ 'reader-drawer-realbook': isRealBook }" :title="drawerTab === 'mindmap' ? '章节导图' : '目录'">
          <div class="drawer-tabs" role="tablist" aria-label="章节抽屉视图">
            <button
              type="button"
              role="tab"
              class="drawer-tab"
              data-drawer-tab="catalog"
              :aria-selected="drawerTab === 'catalog'"
              :class="{ active: drawerTab === 'catalog' }"
              @click="drawerTab = 'catalog'"
            >目录</button>
            <button
              type="button"
              role="tab"
              class="drawer-tab"
              data-drawer-tab="mindmap"
              :aria-selected="drawerTab === 'mindmap'"
              :class="{ active: drawerTab === 'mindmap' }"
              @click="drawerTab = 'mindmap'"
            >导图</button>
          </div>
          <template v-if="drawerTab === 'catalog'">
            <n-input v-model:value="catalogQuery" clearable placeholder="过滤目录" style="margin-bottom:12px" />
            <!-- 只渲染视口内的章节行：几千章的书一次性挂满 DOM 会让点开目录卡好几秒 -->
            <div ref="catalogScrollRef" class="catalog-scroll" data-catalog-scroll @scroll.passive="onCatalogScroll">
              <div class="catalog-spacer" :style="{ height: `${filteredCatalog.length * CATALOG_ROW_HEIGHT}px` }">
                <div class="catalog-rows" :style="{ transform: `translateY(${catalogWindowStart * CATALOG_ROW_HEIGHT}px)` }">
                  <div
                    v-for="ch in catalogWindow"
                    :key="ch.id"
                    class="catalog-row"
                    @click="goToChapterId(ch.id)"
                  >
                    <div :ref="(element) => setCatalogItemRef(ch.id, element)" :class="['ch-item', { active: ch.id === currentChapter?.id }]">
                      <span class="catalog-title">{{ ch.title }}</span>
                      <n-tag v-if="catalogBadge(ch) === 'failed'" size="tiny" type="error">{{ ch.failCode ? FAIL_CODE_ZH[ch.failCode] : '失败' }}</n-tag>
                      <n-tag v-else-if="catalogBadge(ch) === 'pending'" size="tiny">未下</n-tag>
                      <n-tag v-else-if="catalogBadge(ch) === 'empty'" size="tiny" type="warning">空</n-tag>
                      <n-tag v-else-if="catalogBadge(ch) === 'unlocked'" size="tiny" type="success">恢复</n-tag>
                      <n-tag v-else-if="catalogBadge(ch) === 'current'" size="tiny" type="info">当前</n-tag>
                      <n-tag v-else-if="catalogBadge(ch) === 'read'" size="tiny">已读</n-tag>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </template>
          <div v-else class="mindmap-view-switch" role="tablist" aria-label="导图视图">
            <button
              type="button"
              role="tab"
              class="drawer-tab"
              data-mindmap-view="chapter"
              :aria-selected="mindmapView === 'chapter'"
              :class="{ active: mindmapView === 'chapter' }"
              @click="mindmapView = 'chapter'"
            >本章</button>
            <button
              type="button"
              role="tab"
              class="drawer-tab"
              data-mindmap-view="recap"
              :aria-selected="mindmapView === 'recap'"
              :class="{ active: mindmapView === 'recap' }"
              @click="mindmapView = 'recap'"
            >前情回顾</button>
            <label class="mindmap-auto-generate" title="读完一章自动在后台为该章生成 AI 导图，花你自己的 API 额度">
              <n-switch
                size="small"
                data-mindmap-auto-generate
                :value="autoMindmapEnabled"
                @update:value="(on: boolean) => (autoMindmapEnabled = on)"
              ></n-switch>
              <span>章末自动生成</span>
            </label>
          </div>
          <ReaderMindmap
            v-if="drawerTab === 'mindmap'"
            :root="mindmapView === 'recap' ? recapTree : chapterMindmap"
            :mode="mindmapView === 'recap' || aiMindmapResult ? 'ai' : 'local'"
            :loading="mindmapView === 'recap' ? recapListLoading : aiMindmapLoading"
            :error="mindmapView === 'recap' ? '' : aiMindmapError"
            :can-generate="canGenerateAiMindmap && mindmapView === 'chapter'"
            :recap="mindmapView === 'recap'"
            @fullscreen="(on: boolean) => (mindmapFullscreen = on)"
            @select="onMindmapSelect"
            @generate="generateChapterAiMindmap"
          />
        </n-drawer-content>
        </n-config-provider>
      </n-drawer>

      <ai-budget-confirm
        :show="showCleanBudgetConfirm"
        :budget="cleanBudget"
        :message="cleanBudgetMessage"
        :loading="cleanRunning"
        @confirm="confirmOverBudgetClean"
        @cancel="cancelOverBudgetClean"
      />
      <ai-budget-confirm
        :show="showChapterSummaryBudgetConfirm"
        :budget="chapterSummaryBudget"
        :message="chapterSummaryBudgetMessage"
        @confirm="confirmOverBudgetChapterSummary"
        @cancel="cancelOverBudgetChapterSummary"
      />
      <ai-budget-confirm
        :show="showMemoryBudgetConfirm"
        :budget="memoryBudget"
        :message="memoryBudgetMessage"
        @confirm="confirmMemoryBudget"
        @cancel="showMemoryBudgetConfirm = false; memoryBudgetRequest = null"
      />

      <ai-budget-confirm
        :show="showNotesBudgetConfirm"
        :budget="notesBudget"
        :message="notesBudgetMessage"
        @confirm="confirmNotesBudget"
        @cancel="cancelNotesBudget"
      />

      <ai-budget-confirm
        :show="showFollowBudgetConfirm"
        :budget="followBudget"
        :message="followBudgetMessage"
        @confirm="confirmFollowBudget"
        @cancel="cancelFollowBudget"
      />

      <!-- 侧栏宽度可拖：长回答与引用列表在 420 下要反复横向看，拖宽比缩放正文更省事。-->
      <n-drawer
        v-model:show="showAiAssistant"
        placement="right"
        resizable
        :default-width="aiDrawerWidth"
        :min-width="360"
        :max-width="720"
        :theme="realBookDrawerComponentTheme"
        :theme-overrides="aiDrawerThemeOverrides"
        @update:width="setAiDrawerWidth"
      >
        <n-config-provider abstract :theme="realBookDrawerTheme" :theme-overrides="aiDrawerThemeOverrides">
        <n-drawer-content class="ai-assistant-drawer" title="AI 助手" closable
          :header-style="{ background: '#181612', borderBottom: '1px solid rgba(242, 216, 135, 0.11)', padding: '12px 16px 10px', color: '#f4ebd3' }"
          :body-style="{ background: '#181612', overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: '0' }"
          :body-content-style="{ padding: '0', overflow: 'hidden', height: '100%', flex: '1 1 0%', minHeight: '0', display: 'flex', flexDirection: 'column' }"
        >
          <div class="sider-shell">
          <div class="sider-main">
          <div v-if="legacyReadProposal" class="ai-budget-status">
            <strong>旧书已读范围待确认</strong>
            <div>旧版只记录到当前章节的进度。确认后，将它之前的章节与本章已到位置纳入 AI 已读范围；不确认时只使用新版实际记录的位置。</div>
            <n-button size="small" @click="confirmLegacyFrontier">确认旧进度为已读</n-button>
          </div>
          <div v-show="aiRuntimeOpen" class="ai-runtime-panel">
            <div class="ai-model-row">
              <span class="ai-runtime-label">模型</span>
              <n-select size="tiny" filterable :value="aiModelValue" :options="aiModelOptions" @update:value="applyAiModel" />
            </div>
            <div class="ai-recall-row">
              <span class="ai-runtime-label">问答范围</span>
              <n-switch :value="chatRecallScope === 'book'" size="small" @update:value="setChatRecallScope" />
              <span class="ai-recall-hint">{{ chatRecallScope === 'book' ? '允许聊全书（追问后续会直接回答，可能剧透）' : '仅限已读进度（防剧透，默认）' }}</span>
            </div>
            <div class="ai-clean-actions">
              <span class="ai-runtime-label">工具</span>
              <n-button size="tiny" quaternary :disabled="!chapterReady" :loading="cleanRunning" @click="aiCleanBody">清正文</n-button>
              <n-button v-if="cleanRunning" size="tiny" type="warning" @click="stopCleanBody">停止清正文</n-button>
              <n-button v-if="hasBodyRaw" size="tiny" quaternary @click="restoreCleanedBody">撤销清正文</n-button>
              <n-popconfirm positive-text="确定" negative-text="取消" @positive-click="clearChat">
                确定清空这本书的全部 AI 问答记录吗？此操作无法撤销。
                <template #trigger>
                  <n-button size="tiny" quaternary :disabled="chatLoading || assistantSaveRetrying || chatMessages.length === 0">清空问答</n-button>
                </template>
              </n-popconfirm>
            </div>
            <div class="ai-budget-status ai-follow-box">
              <div class="ai-follow-head">
                <strong>读完一章后整理</strong>
                <n-radio-group :value="readingAiMode" size="small" @update:value="setReadingAiMode">
                  <n-radio-button value="manual">手动</n-radio-button>
                  <n-radio-button value="ask">提醒我</n-radio-button>
                  <n-radio-button value="auto">自动</n-radio-button>
                </n-radio-group>
              </div>
              <div v-if="follow" class="subtle">
                <span v-if="follow.queuedChapters">待整理 {{ follow.queuedChapters }} 章。</span>
                <span v-if="follow.organizedChapters">已整理 {{ follow.organizedChapters }} 章<span v-if="follow.uptoChapterTitle">，到「{{ follow.uptoChapterTitle }}」</span>。</span>
                <span v-if="follow.running">正在整理，跑完当前章节才让路。</span>
                <span v-else-if="follow.paused">已暂停：{{ follow.pauseReason || '达到单次章数上限' }}。</span>
                <span v-if="follow.failed">上次失败：{{ follow.failed.message }}。</span>
              </div>
              <n-space v-if="follow && (follow.queuedChapters || follow.mode !== 'manual')">
                <n-button size="tiny" :disabled="!follow?.queuedChapters" @click="runFollowNow">{{ follow?.paused ? '继续整理' : '现在整理' }}</n-button>
                <n-button v-if="follow && follow.mode !== 'manual'" size="tiny" @click="stopFollowAuto">停止自动</n-button>
              </n-space>
            </div>
            <div class="ai-assistant-heading">
              <strong>{{ book?.title }}</strong>
              <span v-if="aiServiceOrigin">模型服务：{{ aiServiceOrigin }}</span>
              <span v-else class="ai-heading-missing">
                模型服务：未配置
                <n-button size="tiny" text type="primary" @click="aiSettingsOpen = true">打开 AI 设置</n-button>
              </span>
              <span>当前任务：{{ aiAssistantTaskLabel }}</span>
              <span>{{ book?.progress?.chapterId ? `已读截止：${book.chapters.find((chapter) => chapter.id === book?.progress?.chapterId)?.title || '未知章节'}` : '还没有阅读进度，先阅读一章再使用已读内容分析。' }}</span>
              <span>仅包含当前阅读进度以内的内容，不发送未读章节。</span>
              <span v-if="materialCoverage">材料覆盖到{{ materialCoverage.uptoChapterTitle }}（{{ materialCoverage.summarizedChapters }}/{{ materialCoverage.readyChapters }} 章有摘要）<span v-if="materialCoverage.missing.length">，缺摘要 {{ materialCoverage.missing.length }} 章</span>。</span>
            </div>
            <div v-if="assistantCompleted" class="ai-assistant-status">
              <template v-if="lastAssistantUsage && (lastAssistantUsage.inputTokens !== undefined || lastAssistantUsage.outputTokens !== undefined)">
                最近一次：输入 {{ lastAssistantUsage.inputTokens ?? 0 }} / 输出 {{ lastAssistantUsage.outputTokens ?? 0 }} tokens
                <span v-if="lastAssistantUsage.cacheHitTokens !== undefined"> · 缓存命中 {{ lastAssistantUsage.cacheHitTokens }} tokens</span>
              </template>
              <template v-else>服务未返回 token 用量。</template>
            </div>
            <div v-if="bookUsage" class="subtle">本书累计 {{ bookUsage.calls }} 次模型调用，服务已报告输入 {{ bookUsage.inputTokens }} / 输出 {{ bookUsage.outputTokens }} tokens。</div>
            <div v-if="currentAssistantBudget" class="subtle"><strong>本次发送范围</strong>：{{ currentAssistantBudget.range }} · {{ currentAssistantBudget.sentCharacters }} 字 / {{ currentAssistantBudget.estimatedTokens }} tokens（估算）</div>
            <div v-if="currentAssistantBudget && currentAssistantBudget.sentCharacters > 20000" class="subtle">本次预计 {{ currentAssistantBudget.sentCharacters }} 字，接近 30000 字单次预算。</div>
            <div v-if="autoBudget" class="subtle">
              本书 {{ autoBudget.month }} 自动任务：已用约 {{ autoBudget.usedTokens }} / {{ autoBudget.limitTokens }} tokens，剩余约 {{ autoBudget.remainingTokens }} tokens。
            </div>
          </div>

          <!-- 只在真需要告知时浮出来：生成中、被截断、保存失败。 -->
          <div v-if="assistantStageText" class="ai-assistant-status">{{ assistantStageText }}</div>
          <n-tag v-if="lastAssistantTruncated" type="warning">回答可能因输出上限而截断。</n-tag>
          <div v-if="assistantSaveState.token" class="ai-save-warning">
            结果已生成，但未能保存到书库。
            <n-button size="small" :loading="assistantSaveRetrying" :disabled="assistantSaveBusy" @click="retryAssistantSave">重试保存</n-button>
          </div>
          <div v-show="aiAssistantTab === 'recap'" data-ai-pane="recap">
              <div class="ai-pane-toolbar is-recap-bar">
                <n-button size="small" :disabled="!book?.progress?.chapterId || assistantBusyByKind.recap || assistantSaveRetrying" type="primary" @click="startRecap('story')">刷新前情</n-button>
                <n-button size="small" :disabled="!chapterReady || assistantBusyByKind.recap || assistantSaveRetrying" @click="startRecap('chapter')">生成本章摘要</n-button>
                <n-button v-if="recapLoading && aiAssistantTab === 'recap'" size="small" type="warning" @click="stopRecap">停止生成</n-button>
              </div>
              <section v-if="resumeCardView?.available" class="ai-budget-status resume-card-panel">
                <div class="resume-card-head">
                  <strong>断点续读卡</strong>
                  <n-button size="tiny" :loading="resumeCardLoading" @click="generateResumeCard(false)">{{ resumeCardView.card ? '重新生成续读卡' : '生成续读卡' }}</n-button>
                </div>
                <div v-if="resumeCardView.reason" class="subtle">{{ resumeCardView.reason }}</div>
                <template v-if="resumeCardView.card">
                  <div v-for="(group, gi) in ([['关键变化', resumeCardView.card.changes], ['当前冲突', resumeCardView.card.conflicts], ['待解疑问', resumeCardView.card.questions]] as const)" :key="group[0]" :class="['resume-group', `is-group-${gi}`]">
                    <strong class="resume-group-title">{{ group[0] }}</strong>
                    <div v-for="(item, index) in group[1]" :key="index" class="memory-item">
                      <p>{{ item.text }}</p>
                      <button v-for="source in item.sources" :key="source.id" class="memory-source" type="button" @click="jumpToMemorySource(source)">{{ source.chapterTitle }} · 第 {{ source.paragraphIndex + 1 }} 段：{{ source.excerpt }}</button>
                    </div>
                  </div>
                </template>
                <div v-if="resumeCardWarning">{{ resumeCardWarning }} <n-button size="tiny" @click="generateResumeCard(true)">确认生成</n-button></div>
              </section>
              <div class="ai-result recap-story-card">{{ recapText || '还没有前情提要。' }}</div>
          </div>
          <div v-show="aiAssistantTab === 'memory'" data-ai-pane="memory">
              <n-space vertical>
                <!--
                  关系图默认收起：记忆页一进来先看到的是「更新记忆」和搜索框，
                  图放在这里只是第二个入口，不该让每次进记忆页都要滚过一张画。
                  只有真的有 relations 才渲染，空记忆不该占一个折叠标题。
                -->
                <details
                  v-if="memoryData?.characters?.length || memoryData?.relations?.length"
                  ref="memoryGraphPanel"
                  class="memory-graph-panel"
                  :open="memoryGraphOpen"
                  @toggle="memoryGraphOpen = ($event.target as HTMLDetailsElement).open"
                >
                  <summary class="memory-graph-panel-summary">人物关系图 · {{ memoryGraphCounts.people }} 人 / {{ memoryGraphCounts.edges }} 条关系</summary>
                  <!--
                    进度控制：默认停在当前章，图里只有读者已经读到的关系。
                    滑块上界就是当前章，读者也不能把自己往前拨（那就又是剧透）。
                    右侧小字是当前章标题，告诉读者这个上界到底是哪一章。
                  -->
                  <div class="memory-graph-progress">
                    <label class="memory-graph-progress-label" for="memory-graph-upto">只看读到第 {{ memoryGraphUpto }} 章为止</label>
                    <input
                      id="memory-graph-upto"
                      v-model.number="memoryGraphUpto"
                      class="memory-graph-range"
                      type="range"
                      :min="1"
                      :max="memoryGraphCurrentIndex"
                      aria-label="关系图显示到第几章"
                    />
                    <span class="memory-graph-progress-title" :title="currentChapter?.title">{{ currentChapter?.title }}</span>
                  </div>
                  <MemoryGraph
                    :memory="memoryData"
                    :chapters="book?.chapters"
                    :upto-chapter-index="memoryGraphUpto"
                    :focus="memoryGraphFocus"
                    @jump="jumpToMemorySource"
                  />
                </details>
                <div class="ai-pane-toolbar is-memory-bar">
                  <n-input
                    v-if="memoryData"
                    v-model:value="memoryQuery"
                    size="small"
                    clearable
                    placeholder="搜索人物、别名、关系、伏笔或事件"
                    aria-label="搜索小说记忆"
                  />
                  <n-button type="primary" size="small" :disabled="!book?.progress?.chapterId || assistantBusyByKind.memory || assistantSaveRetrying" @click="startMemoryJob('update')">更新记忆</n-button>
                  <n-popconfirm
                    positive-text="继续重建"
                    negative-text="取消"
                    @positive-click="startMemoryJob('rebuild')"
                  >
                    全部重建会删除现有 AI 记忆，并重新分析第一章到当前已读章节。旧记忆会在新结果完整保存后替换。确定继续吗？
                    <template #trigger><n-button size="small" :disabled="!book?.progress?.chapterId || assistantBusyByKind.memory || assistantSaveRetrying">全部重建</n-button></template>
                  </n-popconfirm>
                  <n-button v-if="memoryJobId" size="small" type="warning" :disabled="memoryStopping" @click="stopMemoryJob">{{ memoryStopping ? '正在停止…' : '停止生成' }}</n-button>
                </div>
                <details class="ai-budget-status memory-timeline">
                  <summary><strong>人物与伏笔时间线</strong><span class="subtle"> · 按已读章节显示变化</span></summary>
                  <div v-if="timelineData?.message" class="subtle">{{ timelineData.message }}</div>
                  <div v-for="entry in timelineData?.entries || []" :key="entry.id" class="memory-item">
                    <strong>{{ entry.source.chapterTitle }} · {{ entry.name }} · {{ entry.phase }}</strong>
                    <n-tag v-if="entry.uncertain" size="small" type="warning">存疑</n-tag>
                    <n-tag v-if="entry.userEdited" size="small">读者已修正</n-tag>
                    <p>{{ entry.text }}</p>
                    <button class="memory-source" type="button" @click="jumpToMemorySource(entry.source)">{{ entry.source.excerpt }} · 查看原文</button>
                  </div>
                </details>
                <n-empty
                  v-if="!memoryData || !(memoryData.characters.length + memoryData.relations.length + memoryData.foreshadows.length + memoryData.events.length)"
                  description="还没有人物与剧情记忆。"
                >
                  <template #extra>更新记忆后，可按人物、关系、伏笔和关键事件查看已读剧情。</template>
                </n-empty>
                <template v-else>
                  <section v-if="visibleMemoryCharacters.length" class="memory-section is-characters">
                    <h3>人物</h3>
                    <details v-for="item in visibleMemoryCharacters" :key="item.id" class="memory-item">
                      <summary><strong>{{ memoryCharacterLabel(item) }}</strong><span v-if="memoryRevealNames.has(item.name)" class="memory-reveal-tag">真名未揭晓</span><span v-if="item.accuracy !== 'normal'" class="memory-accuracy-tag">{{ item.accuracy === 'review' ? '待复核' : '存疑' }}</span></summary>
                      <p>{{ item.role }} · {{ item.status }}</p><p v-if="item.aliases.length">别名：{{ item.aliases.join('、') }}<span v-if="item.userEditedAliases">（用户修正）</span></p><p>{{ item.summary }}<span v-if="item.userEditedSummary">（用户修正）</span></p>
                      <button v-for="source in item.sources" :key="source.id" class="memory-source" type="button" :disabled="memorySourceJumping" @click="jumpToMemorySource(source)">{{ source.chapterTitle }} · 第 {{ source.paragraphIndex + 1 }} 段：{{ source.excerpt }} · 查看原文</button>
                      <div class="memory-item-actions">
                        <button class="chat-chip" type="button" @click="editingMemoryId = editingMemoryId === item.id ? '' : item.id">{{ editingMemoryId === item.id ? '收起修正' : '修正' }}</button>
                        <n-button v-if="item.accuracy === 'normal'" text type="warning" :disabled="assistantSaveRetrying" @click="markMemoryItem('character', item)">标记不准确</n-button>
                        <button class="chat-chip" type="button" @click="openMemoryGraphAt(item.name)">在图中查看</button>
                      </div>
                      <div v-if="editingMemoryId === item.id" class="memory-edit-form">
                      <n-input :value="aliasDrafts[item.id] ?? item.aliases.join('、')" size="small" placeholder="纠正别名，用顿号分隔" @update:value="(value: string) => { aliasDrafts[item.id] = value }" />
                      <n-button size="tiny" :loading="correctingAliasId === item.id" :disabled="assistantBusyByKind.memory" @click="saveCharacterAliases(item)">保存别名</n-button>
                      <n-input v-model:value="summaryDrafts[item.id]" type="textarea" :rows="2" placeholder="修正这条记忆的说明" />
                        <div class="memory-edit-buttons">
                        <n-button size="tiny" :loading="correctingSummaryId === item.id" :disabled="assistantBusyByKind.memory" @click="saveMemorySummary('character', item)">保存说明</n-button>
                        <n-button size="tiny" :disabled="assistantBusyByKind.memory" @click="rebuildMemoryFromSource(item)">从来源章重建</n-button>
                        </div>
                      </div>
                    </details>
                  </section>
                  <section v-if="visibleMemoryRelations.length" class="memory-section is-relations">
                    <h3>关系</h3>
                    <details v-for="item in visibleMemoryRelations" :key="item.id" class="memory-item">
                      <summary><strong>{{ memoryName(item.from) }} — {{ memoryName(item.to) }}：{{ item.relation }}</strong><span v-if="item.accuracy !== 'normal'" class="memory-accuracy-tag">{{ item.accuracy === 'review' ? '待复核' : '存疑' }}</span></summary>
                      <p>{{ item.status }} · {{ item.summary }}<span v-if="item.userEditedSummary">（用户修正）</span></p>
                      <button v-for="source in item.sources" :key="source.id" class="memory-source" type="button" :disabled="memorySourceJumping" @click="jumpToMemorySource(source)">{{ source.chapterTitle }} · 第 {{ source.paragraphIndex + 1 }} 段：{{ source.excerpt }} · 查看原文</button>
                      <div class="memory-item-actions">
                        <button class="chat-chip" type="button" @click="editingMemoryId = editingMemoryId === item.id ? '' : item.id">{{ editingMemoryId === item.id ? '收起修正' : '修正' }}</button>
                        <n-button v-if="item.accuracy === 'normal'" text type="warning" :disabled="assistantSaveRetrying" @click="markMemoryItem('relation', item)">标记不准确</n-button>
                        <button class="chat-chip" type="button" @click="openMemoryGraphAt(item.from)">在图中查看</button>
                      </div>
                      <div v-if="editingMemoryId === item.id" class="memory-edit-form">
                      <n-input v-model:value="summaryDrafts[item.id]" type="textarea" :rows="2" placeholder="修正这条记忆的说明" />
                        <div class="memory-edit-buttons">
                        <n-button size="tiny" :loading="correctingSummaryId === item.id" :disabled="assistantBusyByKind.memory" @click="saveMemorySummary('relation', item)">保存说明</n-button>
                        <n-button size="tiny" :disabled="assistantBusyByKind.memory" @click="rebuildMemoryFromSource(item)">从来源章重建</n-button>
                        </div>
                      </div>
                    </details>
                  </section>
                  <section v-if="visibleMemoryForeshadows.length" class="memory-section is-foreshadows">
                    <h3>伏笔</h3>
                    <details v-for="item in visibleMemoryForeshadows" :key="item.id" class="memory-item">
                      <summary><strong>{{ item.desc }}</strong><span v-if="item.accuracy !== 'normal'" class="memory-accuracy-tag">{{ item.accuracy === 'review' ? '待复核' : '存疑' }}</span></summary>
                      <p>{{ item.status }} · {{ item.summary }}<span v-if="item.userEditedSummary">（用户修正）</span></p>
                      <button v-for="source in item.sources" :key="source.id" class="memory-source" type="button" :disabled="memorySourceJumping" @click="jumpToMemorySource(source)">{{ source.chapterTitle }} · 第 {{ source.paragraphIndex + 1 }} 段：{{ source.excerpt }} · 查看原文</button>
                      <div class="memory-item-actions">
                        <button class="chat-chip" type="button" @click="editingMemoryId = editingMemoryId === item.id ? '' : item.id">{{ editingMemoryId === item.id ? '收起修正' : '修正' }}</button>
                        <n-button v-if="item.accuracy === 'normal'" text type="warning" :disabled="assistantSaveRetrying" @click="markMemoryItem('foreshadow', item)">标记不准确</n-button>
                      </div>
                      <div v-if="editingMemoryId === item.id" class="memory-edit-form">
                      <n-input v-model:value="summaryDrafts[item.id]" type="textarea" :rows="2" placeholder="修正这条记忆的说明" />
                        <div class="memory-edit-buttons">
                        <n-button size="tiny" :loading="correctingSummaryId === item.id" :disabled="assistantBusyByKind.memory" @click="saveMemorySummary('foreshadow', item)">保存说明</n-button>
                        <n-button size="tiny" :disabled="assistantBusyByKind.memory" @click="rebuildMemoryFromSource(item)">从来源章重建</n-button>
                        </div>
                      </div>
                    </details>
                  </section>
                  <section v-if="visibleMemoryEvents.length" class="memory-section is-events">
                    <h3>关键事件</h3>
                    <details v-for="item in visibleMemoryEvents" :key="item.id" class="memory-item">
                      <summary><strong>{{ item.title }}</strong><span v-if="item.accuracy !== 'normal'" class="memory-accuracy-tag">{{ item.accuracy === 'review' ? '待复核' : '存疑' }}</span></summary>
                      <p v-if="item.participants.length">参与者：{{ item.participants.join('、') }}</p><p>{{ item.result }} · {{ item.summary }}<span v-if="item.userEditedSummary">（用户修正）</span></p>
                      <button v-for="source in item.sources" :key="source.id" class="memory-source" type="button" :disabled="memorySourceJumping" @click="jumpToMemorySource(source)">{{ source.chapterTitle }} · 第 {{ source.paragraphIndex + 1 }} 段：{{ source.excerpt }} · 查看原文</button>
                      <div class="memory-item-actions">
                        <button class="chat-chip" type="button" @click="editingMemoryId = editingMemoryId === item.id ? '' : item.id">{{ editingMemoryId === item.id ? '收起修正' : '修正' }}</button>
                        <n-button v-if="item.accuracy === 'normal'" text type="warning" :disabled="assistantSaveRetrying" @click="markMemoryItem('event', item)">标记不准确</n-button>
                      </div>
                      <div v-if="editingMemoryId === item.id" class="memory-edit-form">
                      <n-input v-model:value="summaryDrafts[item.id]" type="textarea" :rows="2" placeholder="修正这条记忆的说明" />
                        <div class="memory-edit-buttons">
                        <n-button size="tiny" :loading="correctingSummaryId === item.id" :disabled="assistantBusyByKind.memory" @click="saveMemorySummary('event', item)">保存说明</n-button>
                        <n-button size="tiny" :disabled="assistantBusyByKind.memory" @click="rebuildMemoryFromSource(item)">从来源章重建</n-button>
                        </div>
                      </div>
                    </details>
                  </section>
                  <n-empty v-if="memoryQuery && visibleMemoryCount === 0" description="本地记忆里没有匹配内容" />
                </template>
              </n-space>
          </div>
          <div v-show="aiAssistantTab === 'qa'" data-ai-pane="qa" class="sider-qa-pane">
              <div class="chat-messages">
                <!-- 欢迎态：阅读手记式标题、紧凑笔记本图标与双列快捷问题 -->
                <div v-if="chatMessages.length === 0 && !chatLoading" class="sider-welcome">
                  <div class="sider-welcome-logo" aria-hidden="true">
                    <svg viewBox="0 0 32 32" fill="none">
                      <path d="M8 5.5h11l5 5v16H8z" />
                      <path d="M19 5.5v5h5M12 16h8M12 20h5" />
                      <path d="m24 3 .7 2.1 2.1.7-2.1.7L24 8.6l-.7-2.1-2.1-.7 2.1-.7z" />
                    </svg>
                  </div>
                  <h3>提问任何剧情，或直接交办阅读任务</h3>
                  <p>在一个地方完成剧情问答、人物考据、前情梳理与笔记 · 已读到「{{ currentChapter?.title || '当前章' }}」</p>
                  <div class="sider-welcome-grid">
                    <button
                      v-for="(item, qi) in ([
                        { label: '主线进展', question: QUICK_READING_QUESTIONS[0] },
                        { label: '人物关系', question: QUICK_READING_QUESTIONS[1] },
                        { label: '未解伏笔', question: QUICK_READING_QUESTIONS[2] },
                        { label: '核心冲突', question: QUICK_READING_QUESTIONS[3] },
                        { label: '本章脉络', question: '梳理本章的叙事脉络、关键转折与场面调度。' },
                        { label: '人物考据', question: '盘点目前已出场主要人物的身份背景、性格特征与关键行动。' },
                        { label: '设定梳理', question: '整理目前已经揭示的世界观设定、势力分布与核心规则。' },
                        { label: '细节呼应', question: '找出近期章节里容易被忽略的细节暗示与前后呼应。' },
                      ] as const)"
                      :key="item.label"
                      type="button"
                      class="sider-welcome-card"
                      :title="item.question"
                      @click="prepareQuickQuestion(item.question)"
                    >
                      <svg v-if="qi === 0" class="sider-pill-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M8 10h4m-4 4h8" /></svg>
                      <svg v-else-if="qi === 1" class="sider-pill-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8.5" r="3" /><circle cx="16.5" cy="9.5" r="2.3" /><path d="M3.8 18.5c0-2.6 2.3-4.5 5.2-4.5s5.2 1.9 5.2 4.5M14.5 18.5c.3-1.8 1.7-3.2 3.7-3.2 1.2 0 2.2.5 2.8 1.3" /></svg>
                      <svg v-else-if="qi === 2" class="sider-pill-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 17h5M10 20h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3Z" /></svg>
                      <svg v-else-if="qi === 3" class="sider-pill-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4" /><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3" /></svg>
                      <svg v-else-if="qi === 4" class="sider-pill-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M4 9.5h16M9.5 9.5V20" /></svg>
                      <svg v-else-if="qi === 5" class="sider-pill-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 3H19a1 1 0 0 1 1 1v16H6.5A2.5 2.5 0 0 1 4 17.5v-12A2.5 2.5 0 0 1 6.5 3Z" /><path d="M9 8h6M9 12h4" /></svg>
                      <svg v-else-if="qi === 6" class="sider-pill-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M3.6 12h16.8M12 3.5c2.3 2.3 3.6 5.3 3.6 8.5s-1.3 6.2-3.6 8.5c-2.3-2.3-3.6-5.3-3.6-8.5s1.3-6.2 3.6-8.5Z" /></svg>
                      <svg v-else class="sider-pill-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3.5H7A2.5 2.5 0 0 0 4.5 6v12A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5V9L14 3.5Z" /><path d="M13.5 3.5V9H19M8.5 13h7M8.5 16.5h4.5" /></svg>
                      <span>{{ item.label }}</span>
                    </button>
                  </div>
                </div>
                <div v-if="chatLoading && agentToolActivity" class="chat-tool-activity">{{ agentToolActivity }}…</div>
                <div v-for="(msg, i) in chatMessages" :key="i" :class="['chat-msg', msg.role]">
                  <!-- 思考链在气泡上方：只有想知道「它去查了什么」时才展开，默认只露步数。 -->
                  <details
                    v-if="msg.steps?.length"
                    class="chat-steps"
                    :open="chatLoading && i === chatMessages.length - 1"
                  >
                    <summary>思考过程 · {{ msg.steps.length }} 步</summary>
                    <ol>
                      <li v-for="(step, si) in msg.steps" :key="si" :class="'is-' + step.state">{{ step.label }}</li>
                    </ol>
                  </details>
                  <!-- 有 claims 的回答按句渲染，句尾挂该句自己的角标；没有 claims 的旧回答保持整段原文。 -->
                  <div class="chat-bubble">
                    <template v-if="msg.claims?.length">
                      <p v-for="(line, li) in claimCitationLines(msg)" :key="li" class="chat-claim">{{ line.text }}<button v-for="badge in line.badges" :key="badge.label" class="chat-cite" type="button" :disabled="memorySourceJumping" :title="`跳到依据 ${badge.label} 的原文`" @click="jumpToMemorySource(badge.citation)">[{{ badge.label }}]</button></p>
                    </template>
                    <ReaderMarkdown v-else :source="msg.content" />
                  </div>
                  <template v-if="msg.role === 'assistant'">
                    <n-tag v-if="msg.stopped" size="small" type="warning">已停止，以下为停止前生成的部分回答。</n-tag>
                    <!-- 一行操作：复制只拿正文；重问/编辑/删除都以「一问一答」为单位，没有上一句提问时不露。 -->
                    <div class="chat-actions">
                      <button class="chat-chip" type="button" :disabled="chatActionsDisabled" @click="copyChatAnswer(i)">复制</button>
                      <template v-if="chatMessages[i - 1]?.role === 'user'">
                        <button class="chat-chip" type="button" :disabled="chatActionsDisabled" @click="reAskChatAnswer(i)">重问</button>
                        <button class="chat-chip" type="button" :disabled="chatActionsDisabled" @click="editChatQuestion(i)">编辑</button>
                        <n-popconfirm positive-text="确定" negative-text="取消" @positive-click="deleteChatRound(i)">
                          删除这一轮问答，不会调用模型。
                          <template #trigger>
                            <button class="chat-chip" type="button" :disabled="chatActionsDisabled">删除</button>
                          </template>
                        </n-popconfirm>
                      </template>
                    </div>
                    <!-- 可信度徽标：结论到底核过没有，一行说清；旧记录没有这个字段就不显示，不默认说它被核过。 -->
                    <div v-if="msg.claims?.length && evidenceVerificationLabel(msg)" :class="['chat-verify', `is-${msg.verification}`]">{{ evidenceVerificationLabel(msg) }}</div>
                    <!-- 通用/字词百科徽标：告诉读者这条回答来自通用知识库，未动用本书内容。 -->
                    <div v-else-if="msg.scope === 'general'" class="chat-scope-tag">字词 / 百科</div>
                    <!-- 依据默认收起：角标回答按结论分组，旧回答保留「未逐条对应」的平铺列表。 -->
                    <details v-if="msg.claims?.length || msg.citations?.length || msg.externalSources?.length" class="chat-evidence">
                      <summary>依据 · {{ (msg.citations ?? []).length + (msg.externalSources ?? []).length }} 条</summary>
                      <template v-if="msg.claims?.length">
                        <section v-for="(claim, claimIndex) in msg.claims" :key="claimIndex">
                          <strong>结论 {{ claimIndex + 1 }}：{{ claim.text }}</strong>
                          <button v-for="citation in msg.citations?.filter((item) => claim.citationIds.includes(item.id)) || []" :key="citation.id" class="memory-source" type="button" :disabled="memorySourceJumping" @click="jumpToMemorySource(citation)">{{ citation.chapterTitle }} · 第 {{ citation.paragraphIndex + 1 }} 段：{{ citation.excerpt }} · 查看原文</button>
                        </section>
                        <!-- 这里只说「引文来自已读正文」，不说「已校验」：真正的核验结论在上面的徽标里。 -->
                        <small>引文取自已读正文，可点开原文核对。</small>
                      </template>
                      <template v-else-if="msg.citations?.length">
                        <strong>依据（旧版回答，未逐条对应）</strong>
                        <button v-for="citation in msg.citations" :key="citation.id" class="memory-source" type="button" :disabled="memorySourceJumping" @click="jumpToMemorySource(citation)">{{ citation.chapterTitle }} · 第 {{ citation.paragraphIndex + 1 }} 段：{{ citation.excerpt }} · 查看原文</button>
                      </template>
                      <!-- 外部笔记库（Craft）来源：没有章节坐标，只给标题与片段，不接 jumpToMemorySource。 -->
                      <section v-if="msg.externalSources?.length" class="chat-external">
                        <strong>笔记库来源</strong>
                        <div v-for="source in msg.externalSources" :key="source.id" class="chat-external-item">
                          <span class="chat-external-provider">{{ source.providerName }}</span>
                          <a v-if="source.url" :href="source.url" target="_blank" rel="noreferrer noopener">{{ source.title }}</a>
                          <span v-else>{{ source.title }}</span>
                          <small>{{ source.excerpt }}</small>
                        </div>
                      </section>
                    </details>
                    <div v-else-if="msg.citations === undefined && !msg.externalSources?.length && !msg.content.startsWith('错误：')" class="chat-legacy">旧版回答，无来源</div>
                    <n-button
                      v-if="canSaveSelectionNote(msg, i)"
                      size="tiny"
                      :loading="selectionNoteSaving"
                      @click="saveAnswerAsSelectionNote(msg)"
                    >存为这段的批注</n-button>
                  </template>
                </div>
              </div>
              <!-- 底部固定输入区：暖色上下文状态、会话选择与轻量输入盒 -->
              <div class="sider-bottom-dock">
                <button
                  class="ai-status-bar"
                  type="button"
                  :aria-expanded="aiSettingsOpen"
                  aria-label="运行信息"
                  @click="aiSettingsOpen = true"
                >
                  <span class="ai-status-dot" :class="{ 'is-off': !aiServiceOrigin }" aria-hidden="true" />
                  <span class="ai-status-model">{{ aiServiceOrigin ? aiModelLabel : '未配置模型服务' }}</span>
                  <span class="ai-status-sep" aria-hidden="true">·</span>
                  <span class="ai-status-read">已读至 {{ readUptoTitle }}</span>
                  <span class="ai-status-toggle">AI 设置 ▾</span>
                </button>
                <div class="chat-threads">
                  <div class="sider-fusion-pill">
                    <span class="sider-fusion-badge" aria-hidden="true" />
                    <n-select
                      class="chat-threads-select"
                      size="tiny"
                      :value="chatThreadId"
                      :options="chatThreadOptions"
                      :disabled="chatLoading || assistantSaveRetrying || chatThreadSaving || chatThreads.length === 0"
                      placeholder="新会话"
                      aria-label="切换问答会话"
                      @update:value="switchChatThread"
                    />
                  </div>
                  <button
                    class="chat-topbar-btn is-new-thread"
                    type="button"
                    :disabled="chatLoading || assistantSaveRetrying || chatThreadSaving"
                    title="新建一条空的问答会话；上限由主进程判定并给出可读原因"
                    @click="newChatThread"
                  >新会话</button>
                  <n-popconfirm
                    v-if="chatThreads.length > 1"
                    positive-text="确定"
                    negative-text="取消"
                    @positive-click="removeChatThread(chatThreadId)"
                  >
                    删除这个会话的全部消息，不会删除书籍，也无法撤销。
                    <template #trigger>
                      <button
                        class="chat-topbar-btn is-del-thread"
                        type="button"
                        :disabled="chatLoading || assistantSaveRetrying || chatThreadSaving || !chatThreadId"
                      >删除会话</button>
                    </template>
                  </n-popconfirm>
                </div>
                <div
                  v-if="spoilerRequest && spoilerRequest.jobId === chatJobId"
                  class="ai-spoiler-card"
                  role="alertdialog"
                  aria-label="越界阅读授权"
                >
                  <div class="ai-spoiler-title">AI 想查看已读范围外的内容</div>
                  <div class="ai-spoiler-reason">
                    <span v-if="spoilerRequest.chapterTitle">想读《{{ spoilerRequest.chapterTitle }}》：</span>{{ spoilerRequest.reason }}
                  </div>
                  <div v-if="spoilerRequest.boundaryChapterTitle" class="ai-spoiler-hint">已读边界：读到《{{ spoilerRequest.boundaryChapterTitle }}》为止</div>
                  <div class="ai-spoiler-hint">仅本次回答生效，不会修改这本书的「问答可聊全书」设置。</div>
                  <div class="ai-spoiler-actions">
                    <n-button size="tiny" type="primary" @click="respondSpoilerAccess(true)">允许本次</n-button>
                    <n-button size="tiny" @click="respondSpoilerAccess(false)">拒绝</n-button>
                  </div>
                </div>
                <div class="chat-input-row">
                  <div class="sider-composer">
                    <n-input v-model:value="chatInput" type="textarea" :rows="3" :autosize="{ minRows: 3, maxRows: 6 }" :placeholder="chatMode === 'general' ? '输入字词、成语或通用百科问题（不关联当前书籍，Ctrl+Enter 发送）…' : '提问任何问题，或描述一项阅读任务…（Ctrl+Enter 发送）'" :disabled="assistantBusyByKind.qa || assistantSaveRetrying" @keydown.stop @keyup.ctrl.enter="sendChat" />
                    <div class="sider-composer-bar">
                      <div class="sider-composer-chips">
                        <button class="chat-chip" type="button" :class="{ 'chat-chip-on': chatMode === 'agent' }" title="结合本书已读内容：模型自己决定查目录、读原文、检索、看记忆（问通用字词也会自动直答）" @click="chatMode = 'agent'">对话</button>
                        <button class="chat-chip" type="button" :class="{ 'chat-chip-on': chatMode === 'general' }" title="纯字词释义与通识百科：脱离当前书籍、不校验阅读进度、极速直答" @click="chatMode = 'general'">字词 / 百科</button>
                        <button class="chat-chip" type="button" :class="{ 'chat-chip-on': chatMode === 'evidence' }" title="单轮严格引用，每条结论绑定已读段落" @click="chatMode = 'evidence'">证据</button>
                      </div>
                      <div class="sider-composer-send">
                        <n-button v-if="chatLoading" type="warning" size="small" @click="stopChat">停止生成</n-button>
                        <n-button v-else type="primary" size="small" :disabled="!chatInput.trim() || assistantBusyByKind.qa || assistantSaveRetrying" @click="sendChat">发送问题</n-button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
          </div>
          <div v-show="aiAssistantTab === 'notes'" data-ai-pane="notes">
              <n-space vertical>
                <n-tag v-if="currentChapterNote?.stale" size="small" type="warning">正文已变，建议重新生成</n-tag>
                <n-tag v-if="chapterNoteStopped" size="small" type="warning">已停止，以下为停止前生成的部分笔记。</n-tag>
                <ReaderMarkdown v-if="chapterNoteView" class="ai-result md-body notes-result-card" :source="chapterNoteView" />
                <div v-else class="ai-result notes-result-card">还没有本章笔记。</div>
                <n-input
                  v-model:value="chapterNoteDraft"
                  type="textarea"
                  :rows="4"
                  placeholder="也可以自己写：这一章想记住什么就记什么。"
                  :disabled="chapterNoteLoading"
                  @keydown.stop
                />
                <n-space>
                  <n-button
                    type="primary"
                    :loading="chapterNoteStarting"
                    :disabled="!chapterReady || chapterNoteLoading || assistantSaveRetrying"
                    @click="startChapterNote()"
                  >{{ currentChapterNote ? '重新生成' : '生成本章笔记' }}</n-button>
                  <n-button v-if="chapterNoteJobId" type="warning" :disabled="chapterNoteStopping" @click="stopChapterNote">
                    {{ chapterNoteStopping ? '正在停止…' : '停止生成' }}
                  </n-button>
                  <n-button :loading="chapterNoteSaving" :disabled="chapterNoteLoading || assistantSaveRetrying" @click="saveChapterNoteEdit">保存笔记</n-button>
                </n-space>
                <div v-if="noteOverwritePrompt" class="ai-budget-status">
                  {{ noteOverwritePrompt }}
                  <n-space>
                    <n-button size="small" type="warning" :disabled="chapterNoteLoading" @click="startChapterNote(false, true)">覆盖重新生成</n-button>
                    <n-button size="small" @click="noteOverwritePrompt = ''">保留我的笔记</n-button>
                  </n-space>
                </div>
                <div v-if="otherChapterNotes.length" class="notes-archive">
                  <strong>已写笔记的章节</strong>
                  <details v-for="note in otherChapterNotes" :key="note.chapterId" class="notes-archive-item">
                    <summary>{{ book?.chapters.find((chapter) => chapter.id === note.chapterId)?.title || note.chapterId }}</summary>
                    <ReaderMarkdown class="md-body" :source="note.text" />
                    <n-button size="tiny" @click="openChapterFromNote(note.chapterId)">跳到这一章</n-button>
                  </details>
                </div>
                <div class="wordbook">
                  <strong>划线与释义</strong>
                  <details v-if="wordbookTerms.length" class="notes-archive-item is-wordbook-card" open>
                    <summary>划线 {{ wordbookTerms.length }} 处{{ wordbookTrimmed ? '（只显示最近 60 处）' : '' }}</summary>
                    <ul class="wordbook-list">
                      <li v-for="term in wordbookTerms" :key="term.id">
                        <button type="button" class="wordbook-term" @click="jumpToAnnotation(term)">{{ term.excerpt }}</button>
                        <span class="subtle">{{ book?.chapters.find((chapter) => chapter.id === term.chapterId)?.title || term.chapterId }}</span>
                        <p v-if="term.note">{{ term.note }}<n-tag v-if="term.noteSource === 'ai'" size="tiny">AI 解释</n-tag></p>
                      </li>
                    </ul>
                  </details>
                  <p v-if="!wordbookTerms.length" class="subtle">
                    在正文里划词解释或加批注后，这里会按顺序列出。
                  </p>
                </div>
              </n-space>
          </div>
          <div v-show="aiAssistantTab === 'output'" data-ai-pane="output">
              <n-space vertical>
                <div class="ai-budget-status is-output-head">
                  <strong>{{ aiResultTitle || '输出' }}</strong>
                  <div v-if="aiResultTitle === '清正文' && lastCleanBudget">
                    预计发送：{{ lastCleanBudget.chapterCount }} 章 / {{ lastCleanBudget.paragraphCount }} 段，约 {{ lastCleanBudget.sentCharacters }} 字 / {{ lastCleanBudget.estimatedTokens }} tokens（估算）
                  </div>
                  <div v-if="aiResultTitle === '清正文' && cleanProgress" class="subtle">{{ cleanProgress }}</div>
                  <div v-else-if="!aiResult" class="subtle">清正文、翻译这类一次性结果会显示在这里。</div>
                </div>
                <div v-if="aiResult && aiResultTitle === '清正文'" class="ai-result output-result-card">{{ aiResult }}</div>
                <ReaderMarkdown v-else-if="aiResult" class="ai-result md-body output-result-card" :source="aiResult" />
                <n-space v-if="aiResultTitle === '清正文'">
                  <n-button type="primary" size="small" :disabled="!aiResult" @click="applyCleanedBody">应用到正文</n-button>
                  <n-button v-if="aiResult" size="small" @click="copyAiResult">复制结果</n-button>
                  <n-button size="small" @click="showAiAssistant = false">关闭</n-button>
                </n-space>
                <n-space v-else>
                  <n-button v-if="aiResultTitle === '翻译' && translateLoading" size="small" type="warning" @click="stopTranslate">停止</n-button>
                  <n-button v-if="aiResult" size="small" :disabled="translateLoading" @click="copyAiResult">复制结果</n-button>
                </n-space>
              </n-space>
          </div>
          </div>
          <!-- 右侧竖向窄导航轨：线性图标、文字与暖色快捷工具 -->
          <aside class="ai-top-bar sider-rail">
            <div class="ai-top-switch" role="tablist" aria-label="AI 助手模式">
              <button role="tab" :aria-selected="aiAssistantTab === 'qa'" :class="['ai-tab-btn', 'is-qa', { 'is-on': aiAssistantTab === 'qa' }]" type="button" @click="aiAssistantTab = 'qa'"><span class="sider-rail-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5c-1.3 0-2.5-.3-3.6-.9L4.5 19.5l1.3-3.9A7.4 7.4 0 0 1 4.5 11.5 7.5 7.5 0 0 1 12 4a7.5 7.5 0 0 1 8 7.5Z" /><path d="M9 10.5h6M9 13.5h4" /></svg></span>问答</button>
              <button role="tab" :aria-selected="aiAssistantTab === 'recap'" :class="['ai-tab-btn', 'is-recap', { 'is-on': aiAssistantTab === 'recap' }]" type="button" @click="aiAssistantTab = 'recap'"><span class="sider-rail-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="4.5" width="16" height="15" rx="3" /><path d="M8 9.5h8M8 13h8M8 16.5h5" /></svg></span>前情</button>
              <button role="tab" :aria-selected="aiAssistantTab === 'memory'" :class="['ai-tab-btn', 'is-memory', { 'is-on': aiAssistantTab === 'memory' }]" type="button" @click="aiAssistantTab = 'memory'"><span class="sider-rail-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="3.2" /><path d="m9.5 9.5-2.5 2.5 2.5 2.5m5-5 2.5 2.5-2.5 2.5" /></svg></span>记忆</button>
              <button role="tab" :aria-selected="aiAssistantTab === 'notes'" :class="['ai-tab-btn', 'is-notes', { 'is-on': aiAssistantTab === 'notes' }]" type="button" @click="aiAssistantTab = 'notes'"><span class="sider-rail-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14.5 3.5H7A2.5 2.5 0 0 0 4.5 6v12A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5V8.5L14.5 3.5Z" /><path d="M14 3.5V9h5.5M8.5 13h7M8.5 16.5h4.5" /></svg></span>笔记</button>
              <button v-if="aiResult" role="tab" :aria-selected="aiAssistantTab === 'output'" :class="['ai-tab-btn', 'is-output', { 'is-on': aiAssistantTab === 'output' }]" type="button" @click="aiAssistantTab = 'output'"><span class="sider-rail-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Z" /></svg></span>结果</button>
            </div>
            <div class="sider-rail-divider" aria-hidden="true" />
            <div class="sider-rail-tools">
              <div
                class="sider-rail-tool"
                role="button"
                tabindex="0"
                title="AI 清正文"
                @click="chapterReady && !cleanRunning && aiCleanBody()"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m9 16 3-8 3 8m-5-2.5h4" /></svg>
              </div>
              <div
                class="sider-rail-tool"
                role="button"
                tabindex="0"
                title="切换对话 / 字词百科 / 证据模式"
                @click="chatMode = chatMode === 'agent' ? 'general' : chatMode === 'general' ? 'evidence' : 'agent'"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h14l-3.2-3.2M19 15H5l3.2 3.2" /></svg>
              </div>
            </div>
            <div class="sider-rail-bottom">
              <div
                class="sider-rail-tool"
                :class="{ 'is-active': aiSettingsOpen }"
                role="button"
                tabindex="0"
                title="AI 助手设置"
                @click="aiSettingsOpen = true"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 19.5 7.8v8.4L12 20.5 4.5 16.2V7.8L12 3.5Z" /><circle cx="12" cy="12" r="2.8" /></svg>
              </div>
              <div
                class="sider-rail-orb"
                role="button"
                tabindex="0"
                title="AI 服务状态与已读范围"
                @click="aiRuntimeOpen = !aiRuntimeOpen"
              />
            </div>
          </aside>
          </div>
        </n-drawer-content>
        </n-config-provider>
      </n-drawer>

      <!-- AI 助手自己的设置弹窗：只装侧栏相关选项，不跳去全局设置页。 -->
      <n-config-provider abstract :theme="realBookDrawerTheme" :theme-overrides="aiDrawerThemeOverrides">
      <n-modal v-model:show="aiSettingsOpen" preset="card" class="ai-settings-modal" title="AI 助手设置">
        <div class="ai-settings-body">
          <section class="ai-settings-section">
            <div class="ai-settings-label">模型</div>
            <n-select size="small" :value="aiModelValue" :options="aiModelOptions" @update:value="applyAiModel" />
            <div class="ai-settings-hint">
              服务：{{ aiServiceOrigin || '未配置' }} · {{ aiApiKeyConfigured ? 'API Key 已配置' : 'API Key 未配置' }}
              <n-button size="tiny" text type="primary" :loading="aiTesting" @click="testAiConnection">测试连接</n-button>
            </div>
            <div class="ai-settings-hint">服务地址与密钥保存在本机总设置里；这里只调整侧栏自己的行为。</div>
          </section>

          <section class="ai-settings-section">
            <div class="ai-settings-row">
              <div>
                <div class="ai-settings-label">问答可聊全书</div>
                <div class="ai-settings-hint">默认关闭，只使用当前已读进度（防剧透）；打开后追问后续剧情会直接回答，可能透出未读内容。</div>
              </div>
              <n-switch :value="chatRecallScope === 'book'" size="small" @update:value="setChatRecallScope" />
            </div>
            <div class="ai-settings-row">
              <div>
                <div class="ai-settings-label">回答后核对原文</div>
                <div class="ai-settings-hint">多一次小请求，用来判断原文是否支持结论；关掉会在回答上标「未运行校验」。</div>
              </div>
              <n-switch :value="aiVerifyEvidence" size="small" @update:value="setAiVerifyEvidence" />
            </div>
          </section>

          <section class="ai-settings-section">
            <div class="ai-settings-label">读完一章后整理</div>
            <n-radio-group :value="readingAiMode" size="small" @update:value="setReadingAiMode">
              <n-radio-button value="manual">手动</n-radio-button>
              <n-radio-button value="ask">提醒我</n-radio-button>
              <n-radio-button value="auto">自动</n-radio-button>
            </n-radio-group>
            <div v-if="follow" class="ai-settings-hint">
              <span v-if="follow.queuedChapters">待整理 {{ follow.queuedChapters }} 章。</span>
              <span v-if="follow.organizedChapters">已整理 {{ follow.organizedChapters }} 章。</span>
              <span v-if="follow.running">正在整理。</span>
              <span v-else-if="follow.paused">已暂停：{{ follow.pauseReason || '达到单次章数上限' }}。</span>
            </div>
          </section>

          <section class="ai-settings-section">
            <div class="ai-settings-label">本书用量</div>
            <div class="ai-settings-hint">
              <span v-if="bookUsage">已调用 {{ bookUsage.calls }} 次 · 输入 {{ bookUsage.inputTokens }} / 输出 {{ bookUsage.outputTokens }} tokens</span>
              <span v-else>还没有模型调用记录。</span>
            </div>
            <div v-if="autoBudget" class="ai-settings-hint">
              {{ autoBudget.month }} 自动任务：{{ autoBudget.usedTokens }} / {{ autoBudget.limitTokens }} tokens，剩余 {{ autoBudget.remainingTokens }}。
            </div>
          </section>

          <!-- 检索与推送共用 Crafty 联动凭据。 -->
          <section class="ai-settings-section">
            <div class="ai-settings-label">笔记库（Crafty）</div>
            <div class="ai-settings-hint">
              <span v-if="craftConfigured">已连接 {{ craftEndpoint }}，对话里可以检索你的 Crafty 文档；推送与检索共用这一份凭据。</span>
              <span v-else>还没配置。到 设置 →「Crafty 联动」填地址与写入令牌，检索会跟着一起可用。</span>
            </div>
            <div class="ai-settings-row">
              <n-button size="tiny" type="primary" :loading="craftTesting" :disabled="!craftConfigured" @click="testCraft">测试检索</n-button>
              <n-button v-if="craftTools.length" size="tiny" :disabled="craftTesting" @click="disconnectCraftSession">断开本轮连接</n-button>
            </div>
            <div v-if="craftMessage" class="ai-settings-hint" :class="{ 'is-error': craftMessageType === 'error' }">{{ craftMessage }}</div>
            <div v-if="craftTools.length" class="ai-settings-hint">
              可用工具：{{ craftTools.map((tool) => tool.title || tool.toolName).join('、') }}
            </div>
          </section>

          <!-- ima（腾讯 ima.copilot）：走官方 OpenAPI，凭据只加密存本机。 -->
          <section class="ai-settings-section">
            <div class="ai-settings-label">ima（知识库 / 笔记）</div>
            <div class="ai-settings-hint">
              <span v-if="imaConfigured">
                已连接。凭据在 <a href="https://ima.qq.com/agent-interface" target="_blank" rel="noreferrer noopener">ima 开放接口</a> 获取，可随时更换。
              </span>
              <span v-else-if="imaUnreadable">已保存的凭据在本机无法解密，请重新填写。</span>
              <span v-else>
                填 <a href="https://ima.qq.com/agent-interface" target="_blank" rel="noreferrer noopener">ima 开放接口</a> 的 Client ID 与 API Key，对话时 AI 可检索你的笔记与知识库。
              </span>
            </div>
            <n-input
              v-model:value="imaClientId"
              size="small"
              :placeholder="imaConfigured ? '已配置，留空不修改' : 'Client ID'"
              :disabled="imaTesting"
            />
            <n-input
              v-model:value="imaApiKey"
              type="password"
              size="small"
              show-password-on="click"
              :placeholder="imaConfigured ? '已配置，留空不修改' : 'API Key'"
              :disabled="imaTesting"
            />
            <div class="ai-settings-row">
              <n-button size="tiny" type="primary" :loading="imaTesting" @click="saveIma">保存并测试</n-button>
              <n-button v-if="imaConfigured" size="tiny" :disabled="imaTesting" @click="removeIma">断开</n-button>
            </div>
            <div v-if="imaMessage" class="ai-settings-hint" :class="{ 'is-error': imaMessageType === 'error' }">{{ imaMessage }}</div>
            <template v-if="imaConfigured">
              <div class="ai-settings-label">知识库</div>
              <n-select
                size="small"
                :value="imaKnowledgeBaseId"
                :options="[{ label: '只用笔记检索', value: '' }, ...imaKnowledgeBases.map((kb) => ({ label: kb.name, value: kb.id }))]"
                @update:value="pickImaKnowledgeBase"
              />
              <div class="ai-settings-hint">
                选定后模型还能在「{{ imaKnowledgeBases.find((kb) => kb.id === imaKnowledgeBaseId)?.name || '该知识库' }}」里搜内容。
              </div>
            </template>
          </section>
        </div>
      </n-modal>
      </n-config-provider>

      <!-- 划词行内问答卡：
           - 「询问 AI」：结合本书已读内容提问，支持「在侧边栏中继续」；
           - 「解释字词」：单纯解释字词本身的读音与意思，不与书籍或文章内容挂钩。 -->
      <Transition name="popup-scale">
        <div
          v-if="inlineAsk.open.value"
          class="inline-ask"
          role="dialog"
          :aria-label="inlineAsk.mode.value === 'word' ? '解释字词' : '询问 AI'"
          :style="inlineAskStyle"
          @mousedown.stop
          @mouseup.stop
        >
          <div class="inline-ask-head">
            <strong class="inline-ask-title">{{ inlineAsk.mode.value === 'word' ? '解释字词' : '询问 AI' }}</strong>
            <span class="inline-ask-subject">{{ inlineAsk.subject.value }}</span>
            <button class="inline-ask-icon" type="button" title="关闭" aria-label="关闭询问" @click="inlineAsk.close()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg>
            </button>
          </div>

          <div class="inline-ask-input">
            <n-input
              v-model:value="inlineAsk.question.value"
              type="textarea"
              :rows="1"
              :autosize="{ minRows: 1, maxRows: 4 }"
              :placeholder="inlineAsk.mode.value === 'word' ? '继续追问该字词的读音、释义或用法（不关联书籍）…' : '结合本书已读内容，向 AI 询问上述内容…'"
              :disabled="inlineAsk.busy.value"
              @keydown.stop
              @keyup.ctrl.enter="inlineAsk.submit()"
            />
            <button
              class="inline-ask-send"
              type="button"
              title="发送（Ctrl+Enter）"
              aria-label="发送"
              :disabled="!inlineAsk.canSubmit.value"
              @click="inlineAsk.submit()"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 12 16-8-5.5 16-3-6.5-7.5-1.5Z" /></svg>
            </button>
          </div>

          <div
            v-if="spoilerRequest && spoilerRequest.jobId === inlineAsk.jobId.value"
            class="ai-spoiler-card is-inline"
            role="alertdialog"
            aria-label="越界阅读授权"
          >
            <div class="ai-spoiler-title">AI 想查看已读范围外的内容</div>
            <div class="ai-spoiler-reason">
              <span v-if="spoilerRequest.chapterTitle">想读《{{ spoilerRequest.chapterTitle }}》：</span>{{ spoilerRequest.reason }}
            </div>
            <div class="ai-spoiler-hint">仅本次回答生效。</div>
            <div class="ai-spoiler-actions">
              <button class="inline-ask-continue" type="button" @click="respondSpoilerAccess(true)">允许本次</button>
              <button class="inline-ask-icon" type="button" title="拒绝" aria-label="拒绝" @click="respondSpoilerAccess(false)">拒绝</button>
            </div>
          </div>

          <div v-if="inlineAsk.errorText.value" class="inline-ask-error">{{ inlineAsk.errorText.value }}</div>

          <div v-if="inlineAsk.answer.value || inlineAsk.busy.value" class="inline-ask-body">
            <MarkdownBlock class="inline-ask-answer" :source="inlineAsk.answer.value" /><span v-if="inlineAsk.busy.value" class="inline-ask-caret">▍</span>
          </div>

          <div v-if="inlineAsk.status.value === 'ready' || inlineAsk.busy.value" class="inline-ask-foot">
            <button class="inline-ask-continue" type="button" :disabled="!inlineAsk.turns.value.length" @click="inlineAsk.continueInSidebar()">
              <span class="inline-ask-dot" aria-hidden="true">✦</span>在侧边栏中继续
            </button>
            <div class="inline-ask-tools">
              <button class="inline-ask-icon" type="button" title="复制回答" aria-label="复制回答" @click="copyInlineAnswer">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="10" height="10" rx="2.2" /><path d="M15 6.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h.5" /></svg>
              </button>
              <button v-if="inlineAsk.busy.value" class="inline-ask-icon" type="button" title="停止生成" aria-label="停止生成" @click="stopInlineAsk">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2" /></svg>
              </button>
              <button v-else class="inline-ask-icon" type="button" title="重新问一次" aria-label="重新问一次" @click="inlineAsk.submit()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.6-5.9" /><path d="M4 4.5V10h5.5" /></svg>
              </button>
            </div>
          </div>
        </div>
      </Transition>

      <Transition name="popup-scale">
        <div
          v-if="showSelPopup"
          class="sel-bar sel-popup"
          role="toolbar"
          aria-label="划词操作"
          :style="{ left: selPopupX + 'px', top: selPopupY + 'px' }"
          @mousedown.prevent
        >
          <button
            v-for="action in pinnedBarActions"
            :key="action.id"
            class="sel-bar-btn"
            :class="{ 'sel-bar-btn-ai': SEL_AI_ACTIONS.has(action.id) }"
            type="button"
            :title="action.label"
            :aria-label="action.aria"
            :data-action="action.id"
            @click="runSelectionAction(action.id)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" class="sel-bar-glyph"><path :d="SEL_ACTION_ICON[action.id]" /></svg>
            <svg v-if="action.id === 'translate'" viewBox="0 0 24 24" aria-hidden="true" class="sel-bar-caret"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <button
            class="sel-bar-btn"
            type="button"
            title="更多操作"
            aria-label="更多操作"
            :aria-expanded="showSelMenu"
            @click="showSelMenu = !showSelMenu"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" class="sel-bar-glyph">
              <circle cx="12" cy="6" r="1.6" fill="currentColor" stroke="none" />
              <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
              <circle cx="12" cy="18" r="1.6" fill="currentColor" stroke="none" />
            </svg>
          </button>
          <button
            v-if="isClassic"
            class="sel-bar-btn sel-bar-mark-style"
            type="button"
            :title="`划线样式：${CLASSIC_MARK_STYLE_LABELS[classicMarkStyle]}（点击切换）`"
            :aria-label="`切换划线样式，当前为${CLASSIC_MARK_STYLE_LABELS[classicMarkStyle]}`"
            @click="cycleClassicMarkStyle"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" class="sel-bar-glyph">
              <path v-if="classicMarkStyle === 'wavy'" d="M3 16c2-3 4 3 6 0s4 3 6 0 4 3 6 0" />
              <path v-else-if="classicMarkStyle === 'line'" d="M4 16h16" />
              <path v-else d="M4 10h16v6H4z" />
            </svg>
          </button>
          <span class="sel-bar-sep" />
          <button class="sel-bar-btn" type="button" title="关闭" aria-label="关闭" @click="closeSelectionTools()">
            <svg viewBox="0 0 24 24" aria-hidden="true" class="sel-bar-glyph"><path d="M7 7l10 10M17 7 7 17" /></svg>
          </button>
        </div>
      </Transition>

      <!--「⋯」展开的完整菜单：每项右侧图钉可钉住/取消，底部一条模型选择行。-->
      <Transition name="popup-scale">
        <div
          v-if="showSelPopup && showSelMenu"
          class="sel-menu"
          role="menu"
          aria-label="划词更多操作"
          :style="selMenuStyle"
          @mousedown.prevent
        >
          <button
            v-for="(action, index) in SELECTION_ACTIONS"
            :key="action.id"
            class="sel-menu-item"
            :class="{
              'sel-menu-item-pinned': isPinned(action.id),
              'sel-menu-item-first-ai': index === SEL_MENU_DIVIDER_AT,
              'sel-menu-item-dragging': pinnedIndexOf(action.id) === pinDragFrom,
              'sel-menu-item-drop': pinDragOver !== pinDragFrom && pinnedIndexOf(action.id) === pinDragOver,
            }"
            type="button"
            role="menuitem"
            :data-action="action.id"
            @click="runSelectionAction(action.id)"
            @dragover="onPinDragOver(action.id, $event)"
            @dragleave="onPinDragLeave(action.id)"
            @drop="onPinDrop(action.id, $event)"
          >
            <svg class="sel-menu-icon" viewBox="0 0 24 24" aria-hidden="true"><path :d="SEL_ACTION_ICON[action.id]" /></svg>
            <span class="sel-menu-label">{{ action.label }}</span>
            <span
              v-if="isPinned(action.id)"
              class="sel-menu-grip"
              draggable="true"
              role="button"
              tabindex="0"
              title="拖动调整工具栏顺序"
              aria-label="拖动调整工具栏顺序"
              @mousedown.stop
              @click.stop.prevent
              @keydown.up.prevent.stop="movePinnedByOne(action.id, -1)"
              @keydown.down.prevent.stop="movePinnedByOne(action.id, 1)"
              @dragstart.stop="onPinDragStart(action.id, $event)"
              @dragend="onPinDragEnd"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="9" cy="8" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="15" cy="8" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="9" cy="12" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="9" cy="16" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="15" cy="16" r="1.4" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span
              class="sel-menu-pin"
              :class="{ 'sel-menu-pin-on': isPinned(action.id) }"
              role="button"
              tabindex="0"
              :title="isPinned(action.id) ? '取消钉住' : '钉住到工具栏'"
              :aria-label="isPinned(action.id) ? `从工具栏移除${action.label}` : `钉住${action.label}`"
              :aria-pressed="isPinned(action.id)"
              @click.stop="onTogglePin(action.id)"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 5 3.5 3.5-4.5 1.5-3 3V21h-1v-5l-3-3L13 9 9 3Z" /></svg>
            </span>
          </button>

          <div class="sel-menu-footer">
            <div class="sel-model-picker" role="button" tabindex="0" :aria-expanded="showModelMenu" @click.stop="toggleModelMenu">
              <span class="sel-model-dot" aria-hidden="true">✦</span>
              <span class="sel-model-name">{{ aiModelLabel }}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true" class="sel-model-caret"><path d="m6 9 6 6 6-6" /></svg>
            </div>
            <button class="sel-menu-gear" type="button" title="模型与提示词设置" aria-label="模型设置" @click.stop="emit('go-settings')">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" /></svg>
            </button>
          </div>

          <div v-if="showModelMenu" class="sel-model-menu" role="menu" aria-label="选择模型">
            <n-input
              v-model:value="modelMenuQuery"
              size="tiny"
              clearable
              placeholder="搜索模型"
              class="sel-model-search"
              @click.stop
            />
            <div class="sel-model-list">
              <button
                v-for="option in modelMenuOptions"
                :key="option.value"
                class="sel-model-option"
                :class="{ 'sel-model-option-on': option.value === aiModelValue }"
                type="button"
                role="menuitem"
                @click.stop="applyAiModel(option.value)"
              >{{ option.label }}</button>
              <div v-if="modelMenuOptions.length === 0" class="sel-model-hint">没有匹配的模型</div>
            </div>
            <div class="sel-model-hint">候选来自当前端点；模型与提示词仍在设置里改。</div>
          </div>
        </div>
      </Transition>

      <div v-if="showDirectNote" class="direct-note-editor" :style="{ left: selPopupX + 'px', top: selPopupY + 'px' }">
        <strong>添加批注</strong>
        <div class="direct-note-excerpt">{{ selectedExcerpt }}</div>
        <n-input v-model:value="directNoteDraft" type="textarea" :rows="3" placeholder="写下对这段文字的批注…" autofocus />
        <n-space justify="end">
          <n-button size="small" @click="closeSelectionTools()">取消</n-button>
          <n-button size="small" type="primary" :disabled="!directNoteDraft.trim()" @click="saveDirectNote">保存批注</n-button>
        </n-space>
      </div>

      <!-- 页内批注编辑浮层：固定定位在 3D 舞台外，避免输入框随书页透视变形。 -->
      <div
        v-if="inlineNoteEditor"
        class="inline-note-editor"
        :style="{ left: inlineNoteEditor.left + 'px', top: inlineNoteEditor.top + 'px' }"
        role="dialog"
        aria-label="编辑批注"
        @click.stop
        @mouseup.stop
        @keydown.stop
      >
        <strong>批注</strong>
        <div class="direct-note-excerpt">{{ inlineNoteExcerpt }}</div>
        <n-input
          v-model:value="inlineNoteDraft"
          type="textarea"
          :rows="4"
          placeholder="写下对这段文字的批注…"
          autofocus
          @keydown.ctrl.enter.prevent="saveInlineNote"
          @keydown.meta.enter.prevent="saveInlineNote"
        />
        <n-input v-model:value="inlineNoteTagsDraft" size="small" placeholder="标签，用空格分隔（如 quote）" />
        <p v-if="inlineNoteError" class="inline-note-error">{{ inlineNoteError }}</p>
        <n-space justify="end">
          <n-button size="small" :type="inlineNoteDeleteArmed ? 'error' : 'default'" :disabled="inlineNoteSaving" @click="deleteInlineNote">
            {{ inlineNoteDeleteArmed ? '确认删除' : '删除' }}
          </n-button>
          <n-button size="small" :disabled="inlineNoteSaving" @click="closeInlineNoteEditor">取消</n-button>
          <n-button size="small" type="primary" :disabled="!inlineNoteDraft.trim() || inlineNoteSaving" :loading="inlineNoteSaving" @click="saveInlineNote">保存</n-button>
        </n-space>
      </div>

      <!-- Marks drawer -->
      <n-drawer
        v-model:show="showMarks"
        placement="left"
        :width="340"
        :theme="realBookDrawerComponentTheme"
        :theme-overrides="realBookDrawerThemeOverrides"
      >
        <n-config-provider abstract :theme="realBookDrawerTheme" :theme-overrides="realBookDrawerThemeOverrides">
        <n-drawer-content :class="{ 'reader-drawer-realbook': isRealBook }" title="标记" closable>
          <n-button block secondary style="margin-bottom:12px" @click="showMap = true">书中地图</n-button>
          <n-button block secondary style="margin-bottom:12px" :disabled="!sortedMarks.length" @click="exportMarksMarkdown">导出标注（Markdown）</n-button>
          <n-popconfirm v-if="chapterBookmark" positive-text="删除" negative-text="取消" @positive-click="toggleBookmark">
            删除这条书签？删除后无法恢复。
            <template #trigger><n-button block type="warning" style="margin-bottom:12px">移除本章书签</n-button></template>
          </n-popconfirm>
          <n-button v-else block type="primary" :disabled="!currentChapter" style="margin-bottom:12px" @click="toggleBookmark">给本章加书签</n-button>
          <div v-if="!sortedMarks.length" class="control-label" style="text-align:center;padding:24px 0">
            还没有标记。选中正文可添加划线或批注。
          </div>
          <div v-else class="mark-list">
            <section v-for="group in markGroups" :key="group.key" class="mark-group">
              <div v-if="markGroups.length > 1 || group.tag" class="mark-group-title">
                {{ group.tag ? '#' + group.tag : '未分类' }}
                <span class="mark-group-count">{{ group.items.length }}</span>
              </div>
              <div v-for="a in group.items" :key="a.id" class="mark-row">
                <div class="mark-main" @click="jumpToAnnotation(a)">
                  <span class="mark-icon">{{ a.kind === 'bookmark' ? '🔖' : '🖍' }}</span>
                  <span class="mark-chapter">{{ chapters.find((c) => c.id === a.chapterId)?.title || a.chapterId }}</span>
                  <span v-if="lostHighlightIds.has(a.id)" class="mark-lost">（原文已变化）</span>
                </div>
                <div v-if="a.kind === 'highlight' && a.excerpt && !lostHighlightIds.has(a.id)" class="mark-excerpt" @click="jumpToAnnotation(a)">
                  {{ a.excerpt }}
                </div>
                <div v-if="a.note && editingNoteId !== a.id" :class="['mark-note', handwritingNoteClass]" @click="jumpToAnnotation(a)">
                  <span v-if="a.noteSource === 'ai'" class="mark-note-source">AI</span>批注：{{ a.note }}
                </div>
                <div v-if="a.kind === 'highlight'" class="mark-colors" role="group" :aria-label="`划线颜色：${a.excerpt || '本段'}`">
                  <button
                    v-for="option in markColors"
                    :key="option.value"
                    type="button"
                    class="mark-color-option"
                    :class="[{ active: (a.color ?? 'yellow') === option.value }, 'swatch-' + option.value]"
                    :data-color="option.value"
                    :title="option.label"
                    :aria-label="`划线颜色：${option.label}`"
                    :aria-pressed="(a.color ?? 'yellow') === option.value"
                    @click.stop="setColor(a, option.value)"
                  ></button>
                </div>
                <div class="mark-actions">
                  <n-button size="tiny" quaternary @click.stop="editingNoteId = a.id; noteDraft = a.note ?? ''">批注</n-button>
                  <n-popconfirm positive-text="删除" negative-text="取消" @positive-click="deleteAnnotation(a)">
                    {{ deleteConfirmText(a) }}
                    <template #trigger><n-button size="tiny" quaternary type="error" @click.stop>删除</n-button></template>
                  </n-popconfirm>
                </div>
                <div v-if="editingNoteId === a.id" class="mark-note-edit">
                  <n-input v-model:value="noteDraft" type="textarea" :rows="2" placeholder="写点批注…" />
                  <n-space justify="end" style="margin-top:4px">
                    <n-button size="tiny" @click="editingNoteId = ''">取消</n-button>
                    <n-button size="tiny" type="primary" @click="saveNote(a)">保存</n-button>
                  </n-space>
                </div>
              </div>
            </section>
          </div>
        </n-drawer-content>
        </n-config-provider>
      </n-drawer>

      <!-- 阅读器左下角的地图胶囊：有已识别图片地图或已定位文字地点时出现 -->
      <AtlasDock
        v-if="book?.id && !showMap"
        :key="book.id"
        :book-id="book.id"
        @open-map-page="showMap = true"
      />

      <!-- Book map drawer -->
      <n-drawer v-model:show="showMap" placement="right" :width="760">
        <n-drawer-content title="书中地图" closable>
          <BookMapPage
            v-if="showMap"
            :book-id="book?.id ?? ''"
            :book-title="book?.title ?? ''"
            @go-settings="showMap = false; emit('go-settings')"
            @select-place="jumpToTextAnchor"
          />
        </n-drawer-content>
      </n-drawer>

      <!-- Search drawer -->
      <n-drawer v-model:show="showSearch" placement="right" :width="420">
        <n-drawer-content title="本书内搜索" closable>
          <div class="chat-input-row" style="margin-bottom:12px">
            <n-input
              v-model:value="searchQuery"
              placeholder="输入要找的文字…"
              clearable
              @keyup.enter="onSearchEnter"
            />
            <n-button type="primary" :loading="searching" :disabled="!searchQuery.trim()" @click="runSearch">
              搜索
            </n-button>
          </div>
          <div v-if="!searchHits.length" class="control-label" style="text-align:center;padding:24px 0">
            还没有结果。搜索范围是本书已下载的章节。
          </div>
          <n-list v-else hoverable clickable>
            <n-list-item v-for="hit in searchHits" :key="hit.chapterId" @click="jumpToHit(hit)">
              <div class="hit-row">
                <span class="hit-title">{{ hit.chapterTitle }}</span>
                <n-tag size="tiny">{{ hit.count }} 处</n-tag>
              </div>
              <div class="hit-excerpt">{{ hit.excerpt }}</div>
            </n-list-item>
          </n-list>
        </n-drawer-content>
      </n-drawer>
    </template>
  </div>
</template>

<style scoped src="./reader.css"></style>
