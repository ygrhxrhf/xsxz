<script setup lang="ts">
import { onActivated, onDeactivated, onMounted, onUnmounted, ref, watch, nextTick, computed } from 'vue'
import { NButton, NColorPicker, NConfigProvider, NDrawer, NDrawerContent, NEmpty, NInput, NList, NListItem, NModal, NPopconfirm, NRadioButton, NRadioGroup, NSelect, NSlider, NSpace, NSwitch, NTabPane, NTabs, NTag, darkTheme, useMessage } from 'naive-ui'
import { DEFAULT_READER_PREFS, FAIL_CODE_ZH } from '@shared/types'
import { READER_THEME_COLORS } from '@shared/readerTheme'
import { ReaderMarkdown } from './readerMarkdown'
import type {
  AiBookUsage,
  AiBudgetEstimate,
  AiBudgetEvent,
  AiChapterNote,
  AiCitation,
  AiEvidenceChatMessage,
  AiFollowCoverage,
  AiFollowMode,
  AiMaterialCoverage,
  AiMemoryBase,
  AiMemoryCharacter,
  AiMemoryFile,
  AiResumeCardView,
  AiTimelineView,
  AiUsage,
  Book,
  ChapterMeta,
  DownloadProgress,
  ReaderBookView,
  ReaderContentWidth,
  ReaderFocusMode,
  ReaderFontFamily,
  ReaderHandwritingFont,
  ReaderReadingMode,
  ReaderParagraphSpacing,
  ReaderPrefs,
  ReaderSheetColumns,
  ReadingProgress,
  TtsPosition,
  ReaderTheme,
} from '@shared/types'
import {
  approximateBookRatio,
  catalogWindowRange,
  chapterScrollRatio,
  clampRatio,
  failAdvice,
  filterCatalogChapters,
  progressScrubLabel,
  progressScrubTarget,
  readerProgressLabel,
  readerScrollBehavior,
  remainingChapterCount,
  isParagraphInFocus,
  paragraphIndexAtViewportCenter,
  resolveFocusAnchor,
  resolveImmersiveKey,
  resolveReaderKey,
  scrollTopFromRatio,
  readerContentZone,
  readerTapCanPage,
  selectionPopupPosition,
  catalogChapterBadge,
  shouldResetReaderToolsOnEntry,
  isCurrentBookDownloading,
  shouldForceToolsForDownload,
  shouldRevealToolsForPreference,
  resolveDownloadToolsPolicy,
  progressAnchorBodyMatches,
} from './readerHelpers'
import type { ReaderDownloadSignal as DownloadSignal, ReaderImmersiveMode, ReaderDownloadToolsIntent } from './readerHelpers'
import { DEFAULT_PITCH_DEG, DEFAULT_TILT_DEG } from './realBookPitch'
import {
  adjacentVisualPage,
  estimateParagraphHeight,
  paragraphIndexForRatio,
  placeholderHeight,
  scrollTopForParagraphPage,
  scrollTopForVisualPage,
  snapScrollTopToParagraph,
  visualPageCount,
  visualPageIndex,
  windowBoundsFor,
} from './readerPager'
import type { ReaderParagraphSpan } from './readerPager'
import { clampTtsRate, splitIntoParagraphs, useTts } from './useTts'
import { ttsBodyHash, validTtsPosition } from './ttsPosition'
import { decorateText } from '@shared/paragraphSearch'
import { isSiteTailParagraph } from './readerTail'
import {
  buildRealBookWindow,
  mergedWindowParagraphs,
  type RealBookWindow,
  type RealBookWindowChapter,
} from './realBookWindow'
import RealBookStage from './RealBookStage.vue'
import type { RealBookAnchor } from './realBookPager'
import {
  detectWebGL,
  readRealBookRenderer,
  writeRealBookRenderer,
  type RealBookRenderer,
} from './realBookRenderer'
import {
  DEFAULT_REALBOOK_LOOK,
  REALBOOK_SHOW_THROUGH_OPTIONS,
  readRealBookLook,
  writeRealBookLook,
  type RealBookLook,
} from './realBookLook'
import { DEFAULT_ZOOM, DESK_PALETTES, ENDPAPER_PALETTES, type RealBookDesk, type RealBookEndpaper } from './realBookWebGLModel'
import {
  decorateTextWithNotes,
  deriveRealBookNotes,
  type NoteTextMark,
  type NoteTextPart,
  type RealBookNote,
} from './realBookNotes'

/** 真实书籍舞台对外暴露的操作（由 defineExpose 决定）。 */
type RealBookStageHandle = {
  nextPage: () => void
  prevPage: () => void
  /** 纸面元素：分区（左右翻页 / 中区显隐工具）按它的横向位置算。 */
  paperEl?: HTMLElement | null
  goToAnchor: (anchor: RealBookAnchor | null) => void
  zoomIn: () => void
  zoomOut: () => void
  resetZoom: () => void
  /** 适应屏幕：整本书收进视口（参考站底栏的 fit-book / 0 键）。 */
  fitBook?: () => void
  resetPitch: () => void
  toggleOpen?: () => void
  currentPage: number
  pageCount: number
  readEnd: () => { paragraphIndex: number; characterOffset: number } | null
}
import { useReaderMarks } from './readerMarks'
import { SEL_ACTION_ICON, useReaderSelection } from './readerSelection'
import { useReaderAssistant, fetchCachedChapterMindmap, requestChapterAiMindmap } from './readerAssistant'
import { selectionRangeOffsets } from './selectionOffsets'
import type { Annotation, BookSearchHit } from '@shared/types'
import AiBudgetConfirm from '../components/AiBudgetConfirm.vue'
import RealBookToolbar from '../components/RealBookToolbar.vue'
import ReaderMindmap from '../components/ReaderMindmap.vue'
import MemoryGraph from '../components/MemoryGraph.vue'
import MarkdownBlock from '../components/MarkdownBlock.vue'
import { buildMemoryGraph, sliceMemoryGraph } from './memoryGraph'
import BookMapPage from './BookMapPage.vue'
import AtlasDock from './atlas/AtlasDock.vue'
import { aiSaveRecoveryActive, runAiSaveRecovery } from '../aiSaveRecoveryLock'
import { locateMemorySourceParagraph } from './memorySourceLocator'
import { normalizeEvidenceChatHistory } from './aiEvidenceUi'
import { claimCitationLines, evidenceVerificationLabel } from './readerChatMessage'
import { displayAiServiceOrigin } from './aiAssistantTransparency'
import {
  assistantKindForJob,
  type AssistantJobKind,
  type AssistantPanelTab,
  type AssistantSaveTokenState,
  type AssistantStageState,
  clearRetriedAssistantSaveToken,
  currentAssistantStage as resolveAssistantStage,
  describeAssistantStage,
  removeAssistantStage,
  updateAssistantSaveToken,
} from './aiAssistantStatus'
import { createChapterPrefetch } from './readerPrefetch'
import { createReaderProgressWriter } from './readerProgressWriter'
import type { CapturedProgressWrite } from './readerProgressWriter'
import { autoScrollSpeedPx, createAutoScroll } from './readingAutoScroll'

import { buildMindmapTree, convertAiMindmapTree, type MindmapAnchor } from './readerMindmap'
import type { AiMindmapResult } from '@shared/mindmap'

const props = defineProps<{ bookId?: string; appSkin?: string; active?: boolean }>()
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
const chapterPrefetch = createChapterPrefetch()
const chapterBody = ref('')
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
})
const fontFamily = ref<ReaderFontFamily>(DEFAULT_READER_PREFS.fontFamily)
/** 真实书籍的书页字体；参考站默认霞鹜文楷，与经典模式的正文字体分开存。 */
const bookFontFamily = ref<ReaderFontFamily>(DEFAULT_READER_PREFS.bookFontFamily ?? 'wenkai')
/** 真实书籍模式的字号/行距：与经典模式的 fontSize/lineHeight 独立存，切模式不互相覆盖。 */
const realBookFontSize = ref(DEFAULT_READER_PREFS.realBookFontSize ?? 22)
const realBookLineHeight = ref(DEFAULT_READER_PREFS.realBookLineHeight ?? 1.5)
const contentWidth = ref<ReaderContentWidth>(DEFAULT_READER_PREFS.contentWidth)
const paragraphSpacing = ref<ReaderParagraphSpacing>(DEFAULT_READER_PREFS.paragraphSpacing)
const paragraphIndent = ref(DEFAULT_READER_PREFS.paragraphIndent)
const focusMode = ref<ReaderFocusMode>(DEFAULT_READER_PREFS.focusMode)
const readingMode = ref<ReaderReadingMode>(DEFAULT_READER_PREFS.readingMode)
// 阅读界面与批注手写体偏好已持久化；真实书籍渲染层是 M2 的独立组件，数据层与经典模式共用。
// sheet 仅用于兼容旧设置；界面统一为 classic / realbook。
const bookView = ref<ReaderBookView>('classic')
/** 经典阅读模式：采用微信读书式顶部简洁栏 + 右侧垂直圆形悬浮工具栏 + 清爽纸面排版。 */
const isClassic = computed(() => bookView.value === 'classic')
/** 记录上次浅色主题，供右侧悬浮栏一键日/夜切换时恢复。 */
const lastLightTheme = ref<ReaderTheme>('paper')
function toggleClassicNightTheme() {
  if (theme.value === 'night') {
    theme.value = lastLightTheme.value
  } else {
    lastLightTheme.value = theme.value
    theme.value = 'night'
  }
}
function toggleClassicReadingMode() {
  readingMode.value = readingMode.value === 'scroll' ? 'screen' : 'scroll'
}
/** 经典模式双栏排布开关（微信读书式双栏阅读，与单栏共用正文 DOM 与锚点）。 */
const classicDoubleColumn = ref<boolean>((() => {
  try { return localStorage.getItem('xsxz.classic.columns') === 'double' } catch { return false }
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
  try { localStorage.setItem('xsxz.classic.columns', classicDoubleColumn.value ? 'double' : 'single') } catch {}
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
    const saved = localStorage.getItem('xsxz.classic.markStyle')
    if (saved === 'wavy' || saved === 'line' || saved === 'bg') return saved
  } catch {}
  return 'wavy'
})())
/** 面板与划词条共用一个真源：改了就落盘，重启不丢。 */
function setClassicMarkStyle(style: ClassicMarkStyle) {
  classicMarkStyle.value = style
  try { localStorage.setItem('xsxz.classic.markStyle', style) } catch {}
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

// TTS 朗读
const ttsRate = ref(1)
const ttsAutoNext = ref(true)
const ttsSource = ref<'system' | 'online'>('system')
const ttsVoiceURI = ref('')
const ttsVoices = ref<SpeechSynthesisVoice[]>([])
const ttsSavedPosition = ref<TtsPosition | null>(null)
let ttsPositionWrite: Promise<unknown> = Promise.resolve()
function refreshTtsVoices() { ttsVoices.value = window.speechSynthesis?.getVoices?.() ?? [] }
function saveTtsParagraph(index: number) {
  if (!book.value || !currentChapter.value || index < 0) return
  const bookId = book.value.id
  const previous = ttsSavedPosition.value
  const position: TtsPosition = { chapterId: currentChapter.value.id, paragraphIndex: index,
    bodyHash: ttsBodyHash(chapterBody.value), updatedAt: new Date().toISOString() }
  ttsSavedPosition.value = position
  ttsPositionWrite = ttsPositionWrite.then(() => window.api.tts?.setPosition?.(bookId, position)).catch(() => {
    // 落盘失败就把乐观更新退回去，否则面板会一直显示一个其实没保存的续播位置。
    if (ttsSavedPosition.value === position) ttsSavedPosition.value = previous
    message.warning('听书位置保存失败')
  })
}
const paras = computed(() => splitIntoParagraphs(chapterBody.value))
/**
 * 本章是否正在显示原文：只有「本章显示原文」打开、且总开关开着时才算。
 * 这是内存态，换章 / 重开书都不会带过去。
 */
const tailPurgeOffForChapter = computed(() => !hideSiteTail.value || showRawThisChapter.value)
/** 净化判断只跟正文与两个开关有关，按段缓存，滚动时不重复跑规则。 */
const tailHiddenFlags = computed(() => {
  const list = paras.value
  if (tailPurgeOffForChapter.value) return list.map(() => false)
  return list.map((text) => isSiteTailParagraph(text))
})
/** 要渲染的段落「原始下标」：过滤只减元素，下标仍是原文下标。 */
const visibleParaIndexes = computed(() => {
  const flags = tailHiddenFlags.value
  const out: number[] = []
  for (let i = 0; i < flags.length; i += 1) if (!flags[i]) out.push(i)
  return out
})
const renderedCount = ref(120)
/** 窗口化渲染的下界（含）。小章节恒为 0，行为与窗口化之前完全一致。 */
const renderWindowStart = ref(0)
/** 大章节判定：超过这个段数就不再一次性全量排版，改用窗口 + 首尾占位。 */
const LARGE_CHAPTER_PARAS = 2000
const isLargeChapter = computed(() => paras.value.length > LARGE_CHAPTER_PARAS)
/** 一次渲染的窗口段数：约 30 屏，够正常阅读期间不抖动，又不会一次塞进上千节点。 */
const WINDOW_SIZE = 240
/** 视口中心离窗口边缘不足这么多段就先迁移窗口：余量约 3 屏，光标爬行追不上。 */
const WINDOW_MARGIN = 30
/** 已渲染段的平均段高（px）；0 表示还没测到，占位先用字号估算。 */
const avgParaHeight = ref(0)
/** 没测到实测段高时的估算：字号 × 行高 × 2.5 行（中文正文常见 2~3 行）。 */
const fallbackParaHeight = computed(() => {
  const size = Number(fontSize.value) || 18
  const height = Number(lineHeight.value) || 1.8
  return Math.max(24, size * height * 2.5)
})
const effectiveParaHeight = computed(() =>
  avgParaHeight.value > 0 ? avgParaHeight.value : fallbackParaHeight.value,
)
let renderGeneration = 0
let renderTimer: ReturnType<typeof setTimeout> | null = null
/** 上一次量段高时的窗口签名，避免同一窗口重复强制布局。 */
let measuredWindowKey = ''

/** visibleParaIndexes 里严格小于 index 的条数（列表升序，二分）。 */
function visibleCountBefore(index: number): number {
  const list = visibleParaIndexes.value
  let low = 0
  let high = list.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (list[middle]! < index) low = middle + 1
    else high = middle
  }
  return low
}

/** 章标题与首段之间的占位：窗口已离开章首时撑出被跳过的段高。 */
const topGapHeight = computed(() => {
  if (!isLargeChapter.value || renderWindowStart.value <= 0) return 0
  return placeholderHeight(visibleCountBefore(renderWindowStart.value), effectiveParaHeight.value)
})

/** 末尾占位：窗口还没到章末时撑出剩余段高，滚动条长度始终按整章算。 */
const bottomGapHeight = computed(() => {
  if (!isLargeChapter.value) return 0
  const total = paras.value.length
  if (total <= 0 || renderedCount.value >= total) return 0
  const shown = visibleParaIndexes.value.length - visibleCountBefore(renderedCount.value)
  return placeholderHeight(shown, effectiveParaHeight.value)
})

function scheduleParagraphChunks(generation: number) {
  if (renderTimer) clearTimeout(renderTimer)
  // 大章节走窗口化：整章节点永不落地，后台爬升只会白烧一次全量重排。
  if (isLargeChapter.value) return
  if (renderedCount.value >= paras.value.length) return
  renderTimer = setTimeout(() => {
    if (generation !== renderGeneration) return
    renderedCount.value = Math.min(paras.value.length, renderedCount.value + 120)
    scheduleParagraphChunks(generation)
  }, 16)
}

watch(chapterBody, () => {
  renderGeneration++
  renderWindowStart.value = 0
  avgParaHeight.value = 0
  measuredWindowKey = ''
  renderedCount.value = Math.min(120, paras.value.length)
  scheduleParagraphChunks(renderGeneration)
}, { flush: 'sync' })

/** 从已渲染段量出平均段高，给首尾占位一个贴合当前字号的估计。 */
function refreshAvgParaHeight() {
  const el = contentRef.value
  if (!isLargeChapter.value || !el) return
  const key = `${renderWindowStart.value}:${renderedCount.value}`
  if (key === measuredWindowKey) return
  const spans = collectParagraphSpans(el)
  measuredWindowKey = key
  if (spans.length < 8) return
  const avg = estimateParagraphHeight(spans, fallbackParaHeight.value)
  if (avg > 0 && Math.abs(avg - avgParaHeight.value) >= 0.5) avgParaHeight.value = avg
}

/** 视口中心落在哪一段、段内偏移多少；中心落在占位间隙里返回 null。 */
function paragraphSpotAtViewportCenter(el: HTMLElement): { index: number; offset: number } | null {
  const centerY = el.getBoundingClientRect().top + el.clientHeight / 2
  const nodes = el.querySelectorAll<HTMLElement>('.para[data-p]')
  for (const node of nodes) {
    const rect = node.getBoundingClientRect()
    if (rect.top <= centerY && rect.bottom >= centerY) {
      const index = Number(node.dataset.p)
      if (!Number.isSafeInteger(index) || index < 0) return null
      return { index, offset: centerY - rect.top }
    }
  }
  return null
}

/**
 * 把渲染窗口挪到 target 附近，并把原来视口中心那一段钉回视口中心。
 * 占位高度是估算值，不做这一步的话每次迁窗都会让正文向上/向下漂一截。
 *
 * 落进占位间隙（spot=null）时同样不能放弃：迁窗后目标段真实 DOM 已就位，
 * 必须按它的真实几何补偿，否则视口中心会停在两段之间的空白里（滚动后段空白）。
 */
function recenterWindowTo(target: number) {
  const pane = contentRef.value
  const total = paras.value.length
  if (!pane || !isLargeChapter.value || total <= 0) return
  const bounds = windowBoundsFor(target, total, WINDOW_SIZE)
  if (bounds.start === renderWindowStart.value && bounds.end === renderedCount.value) return
  // 迁窗前先记下「视口中心段」与「目标段」：前者钉回中心，后者用于 spot=null 时兜底补偿。
  const spot = paragraphSpotAtViewportCenter(pane)
  const anchorIndex = spot ? spot.index : target
  renderWindowStart.value = bounds.start
  renderedCount.value = bounds.end
  void nextTick(() => {
    const el = contentRef.value
    if (!el) return
    const centerY = el.getBoundingClientRect().top + el.clientHeight / 2
    const anchor = el.querySelector<HTMLElement>(`.para[data-p="${anchorIndex}"]`)
    if (!anchor) return
    const anchorTop = anchor.getBoundingClientRect().top
    // 视口中心原来在那段内的段内偏移；中心落进占位间隙时把它视为段中点（对齐到真实段）。
    const anchorOffset = spot ? spot.offset : anchor.offsetHeight / 2
    const shift = anchorTop + anchorOffset - centerY
    // 迁窗本身就是一次大位移（target 到 bounds 中心的差通常 <= WINDOW_SIZE/2 段），
    // 但极端情况下（比例估算偏差大）补偿量可能到几千 px：超过 1800px（约一整窗）说明
    // 估算与真实几何严重脱节，再补偿只会触发「迁窗→scroll→再迁窗」的风暴，直接放弃。
    if (!Number.isFinite(shift) || Math.abs(shift) >= 1800) return
    el.scrollTop += shift
    syncVisualPage()
    refreshAvgParaHeight()
  })
}

/** 滚动跟窗：视口中心快撞到窗口边缘（或落进占位间隙）时迁窗。 */
function followRenderWindow() {
  if (!isLargeChapter.value) return
  const el = contentRef.value
  if (!el) return
  const total = paras.value.length
  if (total <= 0) return
  if (renderedCount.value - renderWindowStart.value >= total) return
  const spot = paragraphSpotAtViewportCenter(el)
  // 落进占位间隙（拖滚动条跳到未渲染区）：按滚动比例估算目标段，一次跳到位。
  const center = spot
    ? spot.index
    : paragraphIndexForRatio(chapterScrollRatio(el.scrollTop, el.scrollHeight, el.clientHeight), total)
  if (spot && center >= renderWindowStart.value + WINDOW_MARGIN && center < renderedCount.value - WINDOW_MARGIN) return
  recenterWindowTo(center)
}

/**
 * 等到第 index 段真的进了 DOM。
 * 大章节直接把窗口迁到这段再 flush（毫秒级），小章节照旧等后台分批爬到这里。
 */
async function waitForParagraph(index: number, generation = renderGeneration): Promise<boolean> {
  if (generation !== renderGeneration) return false
  const total = paras.value.length
  if (index < 0 || index >= total) return true
  if (isLargeChapter.value) {
    const start = renderWindowStart.value
    const end = renderedCount.value
    if (index < start || index >= end) {
      const bounds = windowBoundsFor(index, total, WINDOW_SIZE)
      renderWindowStart.value = bounds.start
      renderedCount.value = bounds.end
    }
    await nextTick()
    return generation === renderGeneration
  }
  while (generation === renderGeneration && renderedCount.value <= index && index < total) {
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
  }
  await nextTick()
  return generation === renderGeneration
}
const {
  supported: ttsSupported,
  speaking: ttsSpeaking,
  paused: ttsPaused,
  spokenPara,
  error: ttsError,
  sleepMinutes: ttsSleepMinutes,
  start: ttsStart,
  pause: ttsPause,
  resume: ttsResume,
  stop: ttsStop,
  retry: ttsRetry,
  next: ttsNext,
  previous: ttsPrevious,
  setSleepMinutes: setTtsSleepMinutes,
  updateRate: updateTtsRate,
} = useTts({
  paragraphs: () => paras.value,
  rate: () => ttsRate.value,
  autoNext: () => ttsAutoNext.value,
  onChapterEnd: () => continueTtsChapter(),
  source: () => ttsSource.value,
  voiceURI: () => ttsVoiceURI.value,
  synthesize: (requestId, text) => window.api.tts.synthesize(requestId, text),
  cancelSynthesis: (requestId) => { void window.api.tts.cancel(requestId) },
  onParagraphStart: saveTtsParagraph,
})

async function continueTtsChapter() {
  const next = followingChapter.value
  if (!next) { message.info('已听完本书'); ttsStop(); return }
  try {
    await openChapter(next, 0, undefined, true)
    if (!chapterReady.value) { message.warning('下一章尚不可读，已停止听书'); ttsStop(); return }
    ttsStart(0, true)
  } catch {
    message.error('下一章加载失败，已停止听书')
    ttsStop()
  }
}

function ttsStartCurrent() { if (chapterReady.value) ttsStart(Math.max(0, viewportCenterPara.value)) }
function ttsStartBeginning() { if (chapterReady.value) ttsStart(0) }
async function ttsContinueSaved() {
  const position = ttsSavedPosition.value
  if (!book.value || !position) { ttsStartCurrent(); return }
  const chapter = chapters.value.find((item) => item.id === position.chapterId)
  if (!chapter || chapter.status !== 'ready') { message.warning('上次听书章节不可用，已从当前位置播放'); ttsStartCurrent(); return }
  if (currentChapter.value?.id !== chapter.id) {
    const savedChapter = await window.api.library.readChapter(book.value.id, chapter.id).catch(() => null)
    if (!savedChapter?.chapter || savedChapter.chapter.status !== 'ready' || !validTtsPosition(position, chapter.id, savedChapter.chapter.body)) {
      message.warning('上次听书位置已失效，已从当前位置播放')
      ttsStartCurrent()
      return
    }
    await openChapter(chapter)
  }
  if (!chapterReady.value || !validTtsPosition(position, chapter.id, chapterBody.value)) {
    message.warning('上次听书位置已失效，已从当前位置播放')
    ttsStartCurrent()
    return
  }
  ttsStart(position.paragraphIndex)
}

/** 本机是否要求减少动效：翻页/跳转的滚动行为统一走这里。 */
function hereScrollBehavior(): ScrollBehavior {
  return readerScrollBehavior(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true)
}

watch(spokenPara, (i) => {
  if (i < 0 || !contentRef.value) return
  void waitForParagraph(i).then((ready) => {
    if (!ready) return
    contentRef.value?.querySelector(`[data-p="${i}"]`)?.scrollIntoView({
      block: 'center',
      behavior: readerScrollBehavior(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true),
    })
  })
})

// 本书内全文搜索
const showSearch = ref(false)
const searchQuery = ref('')
const searchHighlightCenter = ref(0)
const searching = ref(false)
const searchHits = ref<BookSearchHit[]>([])
let pendingScrollPara = -1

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

/** 规范化正文（段落用 \n\n 连接）——笔记坐标的空间 */
const normalizedBody = computed(() => paras.value.join('\n\n'))
const paraNormStarts = computed(() => {
  const starts: number[] = []
  let offset = 0
  for (const p of paras.value) {
    starts.push(offset)
    offset += p.length + 2
  }
  return starts
})

/** 当前章的段落批注：只取有 note、未丢失、锚在本章的划线。 */
const realBookInlineNotes = computed(() => deriveRealBookNotes(
  annotations.value,
  currentChapter.value?.id ?? '',
  lostHighlightIds.value,
  paraNormStarts.value,
))
/** 经典模式按段落下标分组：卡片插在该段下面，不参与正文分段与选区坐标。 */
const classicInlineNotes = computed(() => {
  if (bookView.value !== 'classic' || !showInlineNotes.value) return new Map<number, RealBookNote[]>()
  const groups = new Map<number, RealBookNote[]>()
  for (const note of realBookInlineNotes.value) {
    const list = groups.get(note.paragraph)
    if (list) list.push(note)
    else groups.set(note.paragraph, [note])
  }
  return groups
})
/** 段内「注」标记：与卡片共用同一个开关；关闭后正文回到纯划线。 */
const inlineNoteMarks = computed(() => {
  const groups = new Map<number, NoteTextMark[]>()
  if (!showInlineNotes.value) return groups
  for (const note of realBookInlineNotes.value) {
    const list = groups.get(note.paragraph)
    if (list) list.push({ id: note.id, offset: note.offset })
    else groups.set(note.paragraph, [{ id: note.id, offset: note.offset }])
  }
  return groups
})

/** 新写/编辑批注后让舞台跳到卡片所在页；token 递增用于强制重查。 */
const inlineNoteRevealId = ref('')
const inlineNoteRevealToken = ref(0)
function revealRealBookNote(id: string) {
  if (!id) return
  showInlineNotes.value = true
  inlineNoteRevealId.value = id
  inlineNoteRevealToken.value += 1
}

/**
 * 页内批注编辑浮层：固定定位在 3D 舞台外。
 * 浮层不能放进书页：俯仰/翻页把输入框和点击区域一起做透视变形，编辑几乎无法命中。
 */
interface InlineNoteEditorState {
  id: string
  left: number
  top: number
}
const inlineNoteEditor = ref<InlineNoteEditorState | null>(null)
const inlineNoteDraft = ref('')
const inlineNoteTagsDraft = ref('')
const inlineNoteSaving = ref(false)
const inlineNoteDeleteArmed = ref(false)
const inlineNoteError = ref('')
const inlineNoteExcerpt = computed(() => {
  const id = inlineNoteEditor.value?.id
  return id ? annotations.value.find((item) => item.id === id)?.excerpt ?? '' : ''
})

function openInlineNoteEditor(id: string) {
  const annotation = annotations.value.find((item) => item.id === id)
  if (!annotation?.note) return
  // 卡片可能同时出现在左右页或翻动页；取第一个可见实例的几何作为浮层落点。
  const card = document.querySelector<HTMLElement>(`.real-book-note[data-note-id="${id}"]`)
  const width = Math.min(360, Math.max(240, window.innerWidth - 24))
  let left = Math.max(12, (window.innerWidth - width) / 2)
  let top = Math.max(12, (window.innerHeight - 260) / 2)
  if (card) {
    const rect = card.getBoundingClientRect()
    left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12))
    top = rect.bottom + 8
    if (top > window.innerHeight - 260) top = Math.max(12, rect.top - 250)
  }
  inlineNoteDraft.value = annotation.note
  inlineNoteTagsDraft.value = annotation.tags?.join(' ') ?? ''
  inlineNoteError.value = ''
  inlineNoteDeleteArmed.value = false
  inlineNoteEditor.value = { id, left, top }
}

function closeInlineNoteEditor() {
  if (inlineNoteSaving.value) return
  inlineNoteEditor.value = null
  inlineNoteDraft.value = ''
  inlineNoteTagsDraft.value = ''
  inlineNoteDeleteArmed.value = false
  inlineNoteError.value = ''
}

async function saveInlineNote() {
  const editor = inlineNoteEditor.value
  if (!editor || inlineNoteSaving.value) return
  const annotation = annotations.value.find((item) => item.id === editor.id)
  if (!annotation) {
    closeInlineNoteEditor()
    return
  }
  const text = inlineNoteDraft.value.trim()
  // 空内容不能保存：删除必须是读者显式动作，避免误清空后批注无声消失。
  if (!text) {
    inlineNoteError.value = '批注不能为空；要移除请点「删除」。'
    return
  }
  inlineNoteSaving.value = true
  try {
    const tags = inlineNoteTagsDraft.value.split(/[\s,，]+/).map((tag) => tag.replace(/^#+/, '')).filter(Boolean)
    const saved = await saveNoteText(annotation, text, tags)
    if (!saved) {
      inlineNoteError.value = '批注保存失败，请重试。'
      return
    }
    inlineNoteEditor.value = null
    inlineNoteDraft.value = ''
    inlineNoteTagsDraft.value = ''
    inlineNoteDeleteArmed.value = false
    inlineNoteError.value = ''
    revealRealBookNote(annotation.id)
  } finally {
    inlineNoteSaving.value = false
  }
}

async function deleteInlineNote() {
  const editor = inlineNoteEditor.value
  if (!editor || inlineNoteSaving.value) return
  if (!inlineNoteDeleteArmed.value) {
    inlineNoteDeleteArmed.value = true
    return
  }
  const annotation = annotations.value.find((item) => item.id === editor.id)
  if (!annotation) {
    closeInlineNoteEditor()
    return
  }
  inlineNoteSaving.value = true
  try {
    await deleteAnnotation(annotation)
    if (annotations.value.some((item) => item.id === editor.id)) {
      inlineNoteDeleteArmed.value = false
      inlineNoteError.value = '删除失败，请重试。'
      return
    }
    inlineNoteEditor.value = null
    inlineNoteDraft.value = ''
    inlineNoteTagsDraft.value = ''
    inlineNoteDeleteArmed.value = false
    inlineNoteError.value = ''
  } finally {
    inlineNoteSaving.value = false
  }
}

// 选区工具条：状态与动作在 readerSelection.ts，这里只接线（名字保持原样，模板不用改）。
// 落点有讲究：必须在 paragraphStarts/normalizedBody 之后（实参不能 TDZ），
// 又在引用选区状态的那些 watch 之前（watch 源是立即求值的）。
const selection = useReaderSelection({
  paragraphStarts: () => paraNormStarts.value,
  normalizedBody: () => normalizedBody.value,
  // 真实书籍模式下正文不在滚动容器里，但选区照样有效：判据是「有没有正文可读」。
  hasContent: () => Boolean(contentRef.value) || pagedView.value,
  // 俯仰后选区矩形会随透视偏移，几何不可信 → 工具条改贴视口底部居中。
  fixedAnchor: () => realBookPitch.value > 0,
  message,
  marks,
})
const {
  selPopupX,
  selPopupY,
  lastSelRect,
  applySelPopupPosition,
  showSelPopup,
  selectedExcerpt,
  selectedRange,
  showDirectNote,
  directNoteDraft,
  selectionOffsets,
  onContentMouseup,
  presentSelectionRange,
  closeSelectionTools,
  copySelectedText,
  openDirectNote,
  saveDirectNote,
  addHighlight,
  SELECTION_ACTIONS,
  pinnedActions,
  isPinned,
  togglePinned,
  reorderPinned,
} = selection

/** 需要品牌色标记的 AI 动作；文档类动作保持单色。 */
const SEL_AI_ACTIONS = new Set<import('./readerSelection').SelectionActionId>([
  'ask', 'explainWord', 'explain-text', 'translate', 'who', 'backstory', 'chat',
])

/** 工具栏只渲染钉住的动作，顺序按钉住顺序（就是用户点图钉的先后）。 */
const pinnedBarActions = computed(() => {
  const byId = new Map(SELECTION_ACTIONS.map((action) => [action.id, action]))
  return pinnedActions.value.map((id) => byId.get(id)).filter((action): action is (typeof SELECTION_ACTIONS)[number] => Boolean(action))
})

/** 菜单里从第几项开始插分隔线：文稿类在前，AI 类在后。 */
const SEL_MENU_DIVIDER_AT = 5

/**
 * 划词菜单底部的模型选择器。
 * 真源是 Settings.model（与设置页同一个字段），这里只做快捷切换，
 * 提示词、端点、Key 仍由设置页负责。
 *
 * 候选来源（优先级从高到低）：当前模型 → 端点 `/models` 拉回来的全部模型 → 内置兜底候选。
 * 端点拉不到（离线、非兼容接口）时只丢候选，不打断面板。
 */
const showModelMenu = ref(false)
const modelMenuQuery = ref('')
const aiModelValue = ref('')
const aiModelOptions = ref<Array<{ label: string; value: string }>>([])
const aiModelLabel = computed(() => aiModelValue.value || '未配置模型')
/** 内置兜底：端点不可用，或者用户用的是官方 DeepSeek 且没开 /models 时也能选到东西。 */
const BUILTIN_AI_MODELS = ['deepseek-v4-flash', 'deepseek-chat', 'deepseek-reasoner']
const modelMenuOptions = computed(() => {
  const keyword = modelMenuQuery.value.trim().toLowerCase()
  if (!keyword) return aiModelOptions.value
  return aiModelOptions.value.filter((option) => option.value.toLowerCase().includes(keyword))
})
function toggleModelMenu() {
  showModelMenu.value = !showModelMenu.value
  if (showModelMenu.value) modelMenuQuery.value = ''
}

async function loadAiModelOptions() {
  let currentModel = ''
  try {
    const current = await window.api.settings.get()
    currentModel = current.model || ''
    aiModelValue.value = currentModel
  } catch {
    aiModelValue.value = currentModel
  }
  let remoteModels: string[] = []
  try {
    const remote = await window.api.ai.listModels()
    if (remote.ok) remoteModels = remote.models
  } catch {
    remoteModels = []
  }
  const values = [...new Set([currentModel, ...remoteModels, ...BUILTIN_AI_MODELS].filter((value) => Boolean(value)))]
  aiModelOptions.value = values.map((value) => ({ value, label: value }))
}

async function applyAiModel(value: string) {
  showModelMenu.value = false
  if (value === aiModelValue.value) return
  const previous = aiModelValue.value
  aiModelValue.value = value
  try {
    const saved = await window.api.settings.set({ model: value })
    aiModelValue.value = saved.model || value
    message.success(`已切换到 ${aiModelValue.value}`)
  } catch {
    aiModelValue.value = previous
    message.error('切换模型失败，已恢复原模型')
  }
}

function onTogglePin(id: import('./readerSelection').SelectionActionId) {
  if (!togglePinned(id)) {
    message.warning('至少保留一个工具栏按钮；可以先把别的项钉上再取消这一项')
  }
}

/**
 * 菜单里拖动已钉住的项调整工具栏顺序。菜单按 SELECTION_ACTIONS（固定动作表）排列，
 * 拖拽下标必须映射回 pinnedActions，才能调 reorderPinned；未钉住的项（-1）既不拖也不收。
 */
const pinDragFrom = ref<number | null>(null)
const pinDragOver = ref<number | null>(null)

function pinnedIndexOf(id: import('./readerSelection').SelectionActionId): number {
  return pinnedActions.value.indexOf(id)
}

function onPinDragStart(id: import('./readerSelection').SelectionActionId, event: DragEvent) {
  const from = pinnedIndexOf(id)
  if (from < 0) { event.preventDefault(); return }
  pinDragFrom.value = from
  pinDragOver.value = from
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    // Firefox 只有 setData 之后才真正开始拖拽，内容本身用不到。
    event.dataTransfer.setData('text/plain', id)
  }
}

function onPinDragOver(id: import('./readerSelection').SelectionActionId, event: DragEvent) {
  const over = pinnedIndexOf(id)
  if (pinDragFrom.value === null || over < 0) return
  // 只有钉住项才接受放置：不 preventDefault 时浏览器显示禁止光标，也不会派发 drop。
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  pinDragOver.value = over
}

function onPinDragLeave(id: import('./readerSelection').SelectionActionId) {
  const over = pinnedIndexOf(id)
  if (over >= 0 && pinDragOver.value === over) pinDragOver.value = pinDragFrom.value
}

function onPinDragEnd() {
  pinDragFrom.value = null
  pinDragOver.value = null
}

function onPinDrop(id: import('./readerSelection').SelectionActionId, event: DragEvent) {
  event.preventDefault()
  const from = pinDragFrom.value
  const to = pinnedIndexOf(id)
  onPinDragEnd()
  if (from === null || to < 0) return
  reorderPinned(from, to)
}

/** 手柄的键盘等价操作：上下箭头在工具栏里挪一格，越界由 reorderPinned 拒绝。 */
function movePinnedByOne(id: import('./readerSelection').SelectionActionId, delta: number) {
  const index = pinnedIndexOf(id)
  if (index >= 0) reorderPinned(index, index + delta)
}

/** 菜单与工具栏共用同一个入口：点图钉只切钉住，点项体才执行动作。 */
function runSelectionAction(id: import('./readerSelection').SelectionActionId) {
  showSelMenu.value = false
  switch (id) {
    case 'ask': openInlineAsk(); return
    case 'copy': copySelectedText(); return
    case 'highlight': void addHighlight(); return
    case 'note': openDirectNote(); return
    case 'read': readSelectionAloud(); return
    case 'explainWord': void explainSelection('word'); return
    case 'explain-text': void askSelectedText('explain'); return
    case 'translate': void translateSelectedText(); return
    case 'who': void askSelectedText('person'); return
    case 'backstory': void askSelectedText('backstory'); return
    case 'relations': openMemoryGraphAt(selectedExcerpt.value); return
    case 'chat': void askSelectionInAgent(); return
  }
}

/**
 * 划词工具栏默认是紧凑图标条（复制/翻译/朗读/更多/关闭），点「⋯」才展开竖向菜单。
 * 菜单向下挂在工具条下沿，容器底边不够时翻到上方，避免被窗口裁掉。
 */
const showSelMenu = ref(false)
const SEL_MENU_HEIGHT = 372
const SEL_MENU_WIDTH = 268

/**
 * 划词行内问答卡的尺寸与位置：挂在所选文字下方，下方放不下就翻到上方。
 * 卡片比工具条宽，所以要按自己的尺寸单独算，不能复用它那套 191×30。
 */
const INLINE_ASK_SIZE = { width: 380, height: 420 }

const inlineAskStyle = computed(() => {
  const { width, height } = INLINE_ASK_SIZE
  const gap = 8
  const margin = 8
  const rect = selection.lastSelRect?.value ?? { top: 0, bottom: 0, left: 0, width: 0 }
  const below = rect.bottom + gap + height + margin <= window.innerHeight
  let top = below ? rect.bottom + gap : Math.max(margin, rect.top - gap - height)
  // 卡片会随回答长高（CSS 上限 60vh）：再夹一次底边，别让「在侧边栏中继续」掉出屏幕。
  const maxHeight = Math.min(window.innerHeight * 0.6, 520)
  top = Math.min(top, Math.max(margin, window.innerHeight - margin - maxHeight))
  const centered = rect.left + rect.width / 2 - width / 2
  const left = Math.min(Math.max(margin, centered), Math.max(margin, window.innerWidth - width - margin))
  return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${width}px` }
})

async function copyInlineAnswer() {
  const text = inlineAsk.answer.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    message.success('已复制回答')
  } catch {
    message.error('复制失败，请重试')
  }
}

function stopInlineAsk() {
  if (inlineAsk.jobId.value) void window.api.ai.cancel(inlineAsk.jobId.value)
}

const selMenuStyle = computed(() => {
  const gap = 6
  // 翻到上方时以「选区顶边」为锚，不是以工具条顶边：工具条只有 30px 高，
  // 用它当锚会让整张菜单盖住刚选中的那段话。
  const rect = selection.lastSelRect?.value
  const anchorTop = rect?.top ?? selPopupY.value
  const anchorBottom = Math.max(selPopupY.value, rect?.bottom ?? 0)
  const below = anchorBottom + gap
  const roomBelow = window.innerHeight - below
  const top = roomBelow >= SEL_MENU_HEIGHT ? below : Math.max(8, anchorTop - SEL_MENU_HEIGHT - gap)
  const left = Math.min(selPopupX.value, Math.max(8, window.innerWidth - SEL_MENU_WIDTH - 8))
  return { left: `${left}px`, top: `${top}px` }
})

watch(showSelPopup, (open) => {
  if (!open) {
    showSelMenu.value = false
    showModelMenu.value = false
    return
  }
  // 只在工具条真正出现时读一次设置，不在每次渲染时读盘。
  void loadAiModelOptions()
})

// 菜单展开时它可能盖住工具条，所以把模型选择器也一并刷新。
watch(showSelMenu, (open) => { if (open) void loadAiModelOptions() })


/** 当前章各段的渲染切片：叠加搜索命中与划线 */
const plainDecoratedParas = computed(() => paras.value.map((text) => decorateText(text, '', [])))
// 只算「已渲染」的那一段窗口：分批渲染下可见段最多 renderedCount 段，
// 对整章（可能上万段）做 map 会在每次滚动/标记变更时白算大半个章节。
// 净化只从这一段原始下标前缀里挑出要显示的段，下标本身保持原文坐标。
const renderedParas = computed(() => {
  const count = Math.min(renderedCount.value, paras.value.length)
  const start = renderWindowStart.value
  const q = searchQuery.value.trim()
  const searchingNow = showSearch.value && !!q
  const highlights = currentHighlightRanges.value
  const noteMarks = inlineNoteMarks.value
  const indexes = visibleParaIndexes.value.filter((index) => index >= start && index < count)
  if (!searchingNow && highlights.length === 0 && noteMarks.size === 0) {
    return indexes.map((index) => ({ index, segs: plainDecoratedParas.value[index]! }))
  }
  const starts = paraNormStarts.value
  const large = paras.value.length > 2000
  const out: Array<{ index: number; segs: NoteTextPart[] }> = []
  for (const i of indexes) {
    const text = paras.value[i]!
    if (searchingNow && large && Math.abs(i - searchHighlightCenter.value) > 80) {
      out.push({ index: i, segs: plainDecoratedParas.value[i]! })
      continue
    }
    const base = starts[i] ?? 0
    const localHl =
      searchingNow && q
        ? []
        : highlights.map((a) => ({ start: a.start - base, end: a.end - base, color: a.color }))
    out.push({
      index: i,
      segs: decorateTextWithNotes(text, searchingNow ? q : '', localHl, noteMarks.get(i) ?? []),
    })
  }
  return out
})
const visibleParas = computed(() => renderedParas.value)

// 真实书籍渲染层（bookView === 'realbook'）：与经典模式共用数据，渲染层完全分开。
const realBookStageRef = ref<RealBookStageHandle | null>(null)
/** 书页 / 真实书籍的宿主容器：舞台还没挂上时，纸面分区退回按它算。 */
const realBookHostRef = ref<HTMLElement | null>(null)
/** 真实书籍的当前位置：段落锚点，与经典模式同一套坐标。 */
const realBookAnchor = ref<RealBookAnchor | null>(null)
/**
 * 待落位的锚点（恢复请求）。
 *
 * 与 realBookAnchor 分开是必须的：舞台翻页后会把当前锚点回报上来，若把它当恢复请求
 * 回传给舞台，就会形成「回报 → 落位 → 回报」的递归更新。恢复请求只在换章/切换模式时产生。
 */
const realBookRestoreAnchor = ref<RealBookAnchor | null>(null)
/** 真实书籍的当前页码（0-based）；换算成比例用于旧进度回退。 */
const realBookPage = ref(0)
const realBookPageCount = ref(1)
/**
 * M3.3 俯仰角：会话内视觉状态，不进入 ReaderPrefs、不写进度。
 * 初值是默认俯仰角而不是平放：书台一进来就要看得出纸垛厚度和落地投影。
 */
// WebGL 复刻使用参考站的默认 25°；CSS 3D 回退保持原来的 18°。
const realBookPitch = ref(realBookRenderer.value === 'webgl' ? DEFAULT_TILT_DEG : DEFAULT_PITCH_DEG)
/** 换章/重进递增：页表重排后据此重新落位。 */
const realBookRestoreToken = ref(0)
/** 经典 → 真实书籍切换时待恢复的位置（段落锚点）。 */
const classicAnchorSnapshot = ref<RealBookAnchor | null>(null)
/** 从标记抽屉跳转到某条划线时，真实书籍要落的锚点。 */
const pendingRealBookAnchor = ref<RealBookAnchor | null>(null)

const realBookVisibleParas = computed(() => visibleParaIndexes.value)
const realBookParagraphTexts = computed(() => realBookVisibleParas.value.map((index) => paras.value[index] ?? ''))

// —— 真实书籍「整本连排」：把包含当前章的一段连续已下载章合成一本物理书，翻页跨章不停顿 ——
const REALBOOK_CONT_KEY = 'spore:reader-realbook-continuous:v1'
const realBookContinuous = ref(localStorage.getItem(REALBOOK_CONT_KEY) !== '0')
function setRealBookContinuous(on: boolean): void {
  realBookContinuous.value = on
  try {
    localStorage.setItem(REALBOOK_CONT_KEY, on ? '1' : '0')
  } catch {
    /* 忽略存储失败 */
  }
}

/** 窗口内各章的段落输入：正文 + 过滤站点尾巴后的可见段落（段落号相对该章自身正文）。 */
interface ChapterParaInput {
  body: string
  paragraphs: string[]
  paragraphIndexes: number[]
}
const realBookWindowInputs = ref<Map<string, ChapterParaInput>>(new Map())
/** 连排窗口：含当前章的最大连续 ready 段（页数封顶、前向优先）。组成不变则不换引用，避免书页重排。 */
const realBookWindow = ref<RealBookWindow | null>(null)
let realBookWindowKey = ''
let realBookWindowBookId = ''

/** 与单章路径同源：切段 + 过滤尾巴，段落号相对该章正文。 */
function paraInputForBody(body: string): ChapterParaInput {
  const list = splitIntoParagraphs(body)
  const visible: number[] = []
  for (let i = 0; i < list.length; i += 1) {
    if (!isSiteTailParagraph(list[i])) visible.push(i)
  }
  return { body, paragraphs: visible.map((i) => list[i] ?? ''), paragraphIndexes: visible }
}

const isWebGLRealBook = computed(
() => isRealBook.value && realBookRenderer.value === 'webgl',
)
/** 连排生效：WebGL 真实书籍 + 开关开 + 窗口 ≥2 章（单章窗口等价旧路径，不动）。 */
const realBookContinuousActive = computed(
  () =>
    isWebGLRealBook.value &&
    realBookContinuous.value &&
    !!realBookWindow.value &&
    realBookWindow.value.length > 1,
)
const mergedRealBook = computed(() =>
  realBookContinuousActive.value && realBookWindow.value ? mergedWindowParagraphs(realBookWindow.value) : null,
)
const effectiveRealBookParagraphs = computed<string[]>(() =>
  mergedRealBook.value ? mergedRealBook.value.paragraphs : realBookParagraphTexts.value,
)
const effectiveRealBookParagraphIndexes = computed<number[]>(() =>
  mergedRealBook.value ? mergedRealBook.value.paragraphIndexes : realBookVisibleParas.value,
)
const effectiveRealBookWindowChapters = computed<RealBookWindowChapter[]>(() =>
  realBookContinuousActive.value && realBookWindow.value ? realBookWindow.value.chapters : [],
)

/** 取齐窗口候选章正文（已下载，readChapter 快）并装配连排窗口。 */
async function loadRealBookWindow(): Promise<void> {
  if (!isWebGLRealBook.value || !book.value || !currentChapter.value) {
    if (!isWebGLRealBook.value) {
      realBookWindow.value = null
      realBookWindowKey = ''
    }
    return
  }
  const bookId = book.value.id
  if (bookId !== realBookWindowBookId) {
    realBookWindowBookId = bookId
    realBookWindowInputs.value = new Map()
    realBookWindow.value = null
    realBookWindowKey = ''
  }
  const catalog = chapters.value
  const current = currentChapter.value
  // 当前章正文已在 chapterBody 里，先播种。
  realBookWindowInputs.value.set(current.id, paraInputForBody(chapterBody.value))
  // 候选：当前章前后各 30 章里的 ready 章；buildRealBookWindow 再按连续 ready 收住边界。
  const idx = catalog.findIndex((c) => c.id === current.id)
  const candidates = catalog.slice(Math.max(0, idx - 30), Math.min(catalog.length, idx + 31)).filter((c) => c.status === 'ready')
  await Promise.all(
    candidates
      .filter((c) => c.status === 'ready' && !realBookWindowInputs.value.has(c.id))
      .map(async (c) => {
        const { chapter } = await window.api.library.readChapter(bookId, c.id)
        if (chapter && chapter.status === 'ready' && chapter.body) {
          realBookWindowInputs.value.set(c.id, paraInputForBody(chapter.body))
        }
      }),
  )
  const window_ = buildRealBookWindow(catalog, current, (meta) => {
    const input = realBookWindowInputs.value.get(meta.id)
    return input
      ? { paragraphs: input.paragraphs, paragraphIndexes: input.paragraphIndexes }
      : { paragraphs: [], paragraphIndexes: [] }
  }, {
    maxParagraphs: 2600,
    bodyAvailable: (meta) => meta.id === current.id || realBookWindowInputs.value.has(meta.id),
  })
  const key = bookId + '|' + (window_ ? window_.chapters.map((c) => c.meta.id).join(',') : '')
  if (key !== realBookWindowKey) {
    realBookWindow.value = window_
    realBookWindowKey = key
  }
}

/** 连排：当前摊开页所属章变了就路由 currentChapter/chapterBody（进度/TTS/划线/批注都跟它走）。 */
function onRealBookAnchorUpdate(anchor: RealBookAnchor | null): void {
  realBookAnchor.value = anchor
  if (!anchor || !realBookContinuousActive.value) return
  const targetId = anchor.chapterId
  if (!targetId || targetId === currentChapter.value?.id) return
  const target = chapters.value.find((c) => c.id === targetId)
  if (!target) return
  currentChapter.value = target
  const input = realBookWindowInputs.value.get(target.id)
  if (input) chapterBody.value = input.body
}

watch(
  () => [isWebGLRealBook.value, book.value?.id, currentChapter.value?.id, chapters.value],
  () => {
    void loadRealBookWindow()
  },
)
watch(realBookContinuous, (on) => {
  if (on) void loadRealBookWindow()
  else {
    realBookWindow.value = null
    realBookWindowKey = ''
  }
})
/** 划线在真实书籍里的落位：段落下标 + 段内局部偏移（与经典模式同一坐标系换算而来）。 */
const realBookHighlightSpans = computed(() => {
  const starts = paraNormStarts.value
  return currentHighlightRanges.value.map((a) => {
    const index = paragraphIndexOf(a.start)
    const base = starts[index] ?? 0
    return {
      index,
      start: Math.max(0, a.start - base),
      end: Math.max(0, a.end - base),
      color: a.color,
    }
  })
})

/** 规范化正文偏移 → 段落下标。 */
function paragraphIndexOf(offset: number): number {
  const starts = paraNormStarts.value
  for (let i = starts.length - 1; i >= 0; i -= 1) {
    if (starts[i]! <= offset) return i
  }
  return 0
}

/** 经典模式当前视口顶的锚点（切到真实书籍时用作落位）。 */
function classicViewportAnchor(): RealBookAnchor | null {
  const anchor = paragraphAnchor()
  if (!anchor) return null
  return { paragraph: anchor.paragraphIndex, offset: anchor.paragraphOffset }
}

/**
 * 真实书籍当前页在全书比例里的位置（0..1）。
 *
 * 不能拿「当前页 / 已排出的页数」：页表是惰性排的，刚打开一本书时只排到当前位置
 * 附近，读到第 4 页就报 4/6 = 67%，书厚会整摞翻到左边、进度条也一上来就过半。
 * 按当前锚点在正文里的段落下标折算，比例与已排出多少页无关，翻页时才连续推进。
 */
function realBookRatio(): number {
  const lists = realBookVisibleParas.value
  const total = lists.length
  if (total <= 1) return realBookPage.value > 0 ? 1 : 0
  const paragraph = realBookAnchor.value?.paragraph ?? 0
  const index = lists.indexOf(paragraph)
  if (index < 0) return 0
  return Math.min(1, Math.max(0, index / (total - 1)))
}

/**
 * 分页渲染层没有滚动事件，进度面板与百分比只能跟着页码走。
 *
 * 用 computed 而不在翻页事件里回写 scrollRatioView：翻页途中改这个响应式值会让舞台
 * 提前重渲染，把锚点的上报打断，进度就会写成一个没有段落的空位置。
 */
const positionRatio = computed(() => (pagedView.value ? realBookRatio() : scrollRatioView.value))

watch([bookView, pagedView], ([, paged], [, wasPaged]) => {
  if (paged) {
    // 在旧正文卸载前记住段落位置；平面分页与真实书籍之间沿用舞台锚点。
    realBookRestoreAnchor.value = wasPaged ? realBookAnchor.value : classicViewportAnchor()
    classicAnchorSnapshot.value = realBookRestoreAnchor.value
    realBookRestoreToken.value += 1
    stopAutoScroll()
    return
  }
  if (!wasPaged) return
  const anchor = realBookAnchor.value
  const ratio = realBookRatio()
  void nextTick(() => {
    if (!contentRef.value) return
    if (anchor && currentChapter.value && scrollToParagraphAnchor({
      chapterId: currentChapter.value.id,
      scrollRatio: ratio,
      paragraphIndex: anchor.paragraph,
      paragraphOffset: anchor.offset,
    })) return
    scrollToRatio(ratio)
  })
})

watch(realBookRenderer, (value) => {
  writeRealBookRenderer(value)
  realBookOpen.value = true
  realBookZoom.value = value === 'webgl' ? DEFAULT_ZOOM : 1
  if (value === 'webgl' && Math.abs(realBookPitch.value - DEFAULT_PITCH_DEG) < 0.5) {
    realBookPitch.value = DEFAULT_TILT_DEG
  }
})

watch(realBookLook, (value) => {
  writeRealBookLook(value)
}, { deep: true })

/** 把渲染层选区换算成规范化正文里的字符区间 */

async function askSelectedText(kind: 'explain' | 'person' | 'backstory' = 'explain') {
  const excerpt = selectedExcerpt.value || getSelectedText()
  showSelPopup.value = false
  if (!excerpt) {
    message.warning('请先在正文中选中要提问的文字')
    return
  }
  if (excerpt.length > 2000) {
    message.warning('选中过长，请缩短后再问')
    return
  }
  if (chatLoading.value) {
    message.warning('请先停止当前生成')
    return
  }
  if (!book.value) return
  restoringChat.value = true
  aiAssistantTab.value = 'qa'
  showAiAssistant.value = true
  try {
    const history = await window.api.ai.getChat(book.value.id)
    if (history.ok) chatMessages.value = normalizeEvidenceChatHistory(history.messages)
    else message.warning(history.message)
  } catch {
    message.warning('读取本地问答记录失败，将继续发送当前问题')
  } finally {
    restoringChat.value = false
  }
  const question = kind === 'person'
    ? '这段话提到的人物是谁？只根据已读内容说明其身份、别名和与当前情节的关系。'
    : kind === 'backstory'
      ? '这件事之前发生了什么？按已读时间线简要追溯相关事件。'
      : '这段话是什么意思？结合已读剧情解释一下。'
  chatInput.value = `${question}\n\n「${excerpt}」`
  // closeSelectionTools() 会清空 selectedRange，必须先取好区间，回答才能存回原文。
  const target = selectedRange.value ?? selectionOffsets()
  closeSelectionTools()
  await sendChat()
  selectionNoteTarget.value = target && chatJobId.value && chatAssistantIndex.value >= 0
    ? { messageIndex: chatAssistantIndex.value, start: target.start, end: target.end, text: target.text }
    : null
}

/** 把「解释这段」的回答存回读者选中的那个区间，出处标 ai，读者随后可以改写或删掉。 */
async function saveAnswerAsSelectionNote(reply: AiEvidenceChatMessage) {
  const target = selectionNoteTarget.value
  const note = reply.content.trim()
  if (!target || !book.value || !currentChapter.value) return
  if (!note || note.startsWith('错误：')) {
    message.warning('这条回答还不能保存为批注')
    return
  }
  selectionNoteSaving.value = true
  try {
    const saved = await marks.addNote(target, note, {
      source: 'ai',
      successText: '解释已存为这段的批注',
      failureText: '保存批注失败',
    })
    if (saved) selectionNoteTarget.value = null
  } finally {
    selectionNoteSaving.value = false
  }
}

/** 只有「这次提问来自选区」的那条回答才给存回出口，且必须已经生成结束。 */
function canSaveSelectionNote(reply: AiEvidenceChatMessage, index: number): boolean {
  if (chatLoading.value || selectionNoteTarget.value?.messageIndex !== index) return false
  const note = reply.content.trim()
  return note.length > 0 && !note.startsWith('错误：')
}

/**
 * 生词本是纯视图：读者划过的词句（含他自己的批注）加上记忆里已核实的人物，
 * 全部来自已有数据，不另建存储、不加 IPC，删不掉也改不坏原始标记。
 */
const normalizedMemoryQuery = computed(() => memoryQuery.value.trim().toLocaleLowerCase())
function memoryMatches(parts: Array<string | undefined>): boolean {
  const query = normalizedMemoryQuery.value
  return !query || parts.some((part) => part?.toLocaleLowerCase().includes(query))
}
const visibleMemoryCharacters = computed(() => (memoryData.value?.characters ?? []).filter((item) => memoryMatches([
  item.name, item.aliases.join(' '), item.role, item.status, item.summary,
])))
const visibleMemoryRelations = computed(() => (memoryData.value?.relations ?? []).filter((item) => memoryMatches([
  item.from, item.to, item.relation, item.status, item.summary,
])))
const visibleMemoryForeshadows = computed(() => (memoryData.value?.foreshadows ?? []).filter((item) => memoryMatches([
  item.desc, item.status, item.summary,
])))
const visibleMemoryEvents = computed(() => (memoryData.value?.events ?? []).filter((item) => memoryMatches([
  item.title, item.participants.join(' '), item.result, item.summary,
])))
const visibleMemoryCount = computed(() => visibleMemoryCharacters.value.length
  + visibleMemoryRelations.value.length
  + visibleMemoryForeshadows.value.length
  + visibleMemoryEvents.value.length)
/**
 * 关系图切片上限：默认停在「当前读到的章」。
 *
 * 不默认全量的理由：全量图里有一半关系是读者还没读到的地方才成立的，
 * 对小说读者来说那就是剧透。滑块只在当前章以内取值，读者也不能往前拉。
 */
const memoryGraphUpto = ref(1)
/**
 * 当前章在 book.chapters 里的 index（滑块上界与默认值）。
 *
 * 用 find 找而不是拿 chapters 的下标：章节表不保证按 index 排序（补章、重导都会打乱），
 * 下标当章节号会在那些书上直接错位，连带把切片切错。
 */
const memoryGraphCurrentIndex = computed(() => {
  const current = currentChapter.value
  if (!current) return 1
  const found = book.value?.chapters?.find((chapter) => chapter.id === current.id)
  return found?.index ?? current.index
})
/**
 * 关系图折叠标题上的数字和图里真正画出来的规模保持一致（都经过 24 人 / 80 条上限截断，
 * 以及当前的进度切片），否则读者会以为图漏了人；没有关系时返回 0/0，由 v-if 决定整块不渲染。
 */
const memoryGraphCounts = computed(() => {
  if (!memoryData.value?.relations?.length) return { people: 0, edges: 0 }
  const graph = buildMemoryGraph(memoryData.value)
  // 标题跟着画面走：别出现「20 人」的标题配 3 个点的图。
  const shown = sliceMemoryGraph(graph, book.value?.chapters, memoryGraphUpto.value)
  return { people: shown.nodes.length, edges: shown.edges.length }
})

/**
 * 关系图的展开状态与「看谁」。
 *
 * 入口有三个（人物条目、关系行、正文划词），最后都要落到同一个人身上，
 * 所以只留一份 focus：谁最近点了谁，图就以谁为中心。
 */
const memoryGraphOpen = ref(true)
const memoryGraphFocus = ref<string | null>(null)
const memoryGraphPanel = ref<HTMLDetailsElement | null>(null)

/** 选区里出现的最长人名/别名；一个都没命中就取前 12 个字，图会退回默认中心。 */
function graphNameFromText(text: string): string {
  const hay = text.trim()
  if (!hay) return ''
  let best = ''
  for (const item of memoryData.value?.characters ?? []) {
    for (const candidate of [item.name, ...item.aliases]) {
      const name = candidate.trim()
      if (name && name.length > best.length && hay.includes(name)) best = name
    }
  }
  return best || Array.from(hay).slice(0, 12).join('')
}

/** 打开记忆页，并让关系图以某人为中心。 */
function openMemoryGraphAt(name: string): void {
  aiAssistantTab.value = 'memory'
  showAiAssistant.value = true
  memoryGraphFocus.value = graphNameFromText(name) || null
  memoryGraphOpen.value = true
  void nextTick(() => memoryGraphPanel.value?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
}


/**
 * 记忆列表里的显示名：真名揭晓门在列表上同样生效。
 *
 * 图在「读到第 N 章」处用代称，列表却写真名的话，同一页会出现两个名字，
 * 而且列表是最容易被顺手截图外传的地方——它必须和图用同一个口径。
 */
const memoryRevealNames = computed(() => {
  const names = new Map<string, string>()
  for (const item of memoryData.value?.characters ?? []) {
    if (!item.reveal) continue
    const revealIndex = book.value?.chapters?.find((chapter) => chapter.id === item.reveal!.source.chapterId)?.index
    // 认不出揭晓章 = 证明不了可以显示真名，和图上口径一致。
    if (revealIndex === undefined || revealIndex > memoryGraphUpto.value) names.set(item.name, item.reveal.alias)
  }
  return names
})

function memoryName(name: string): string {
  return memoryRevealNames.value.get(name) ?? name
}

function memoryCharacterLabel(item: AiMemoryCharacter): string {
  return memoryName(item.name)
}

async function jumpToAnnotation(a: Annotation) {
  if (!book.value) return
  const ch = chapters.value.find((c) => c.id === a.chapterId)
  if (!ch) return
  if (a.kind === 'highlight') {
    const i = paraNormStarts.value.findIndex((s, idx) => s <= a.start && a.start < s + (paras.value[idx]?.length ?? 0) + 2)
    pendingScrollPara = i >= 0 ? i : 0
    if (pagedView.value) {
      // 分页渲染层按锚点落位：段落下标 + 段内偏移，与经典模式同一坐标系。
      const base = paraNormStarts.value[pendingScrollPara] ?? 0
      pendingRealBookAnchor.value = { paragraph: pendingScrollPara, offset: Math.max(0, a.start - base) }
    }
  } else {
    pendingScrollPara = -1
    pendingRealBookAnchor.value = null
  }
  await openChapter(ch, a.kind === 'highlight' ? 0 : 0)
  if (pendingScrollPara === -1) scrollToRatio(0)
}

function openSearch() {
  searchHighlightCenter.value = Math.max(0, viewportCenterPara.value)
  showSearch.value = true
}

async function runSearch() {
  if (!book.value || !searchQuery.value.trim()) return
  searching.value = true
  try {
    const res = await window.api.library.searchInBook(book.value.id, searchQuery.value)
    if (res.ok) {
      searchHits.value = res.hits
      if (!res.hits.length) message.info('本书内没有找到这段文字')
    } else {
      message.error(res.message || '搜索失败')
    }
  } finally {
    searching.value = false
  }
}

async function jumpToHit(hit: BookSearchHit) {
  if (!book.value) return
  const ch = chapters.value.find((c) => c.id === hit.chapterId)
  if (!ch) return
  pendingScrollPara = hit.paraIndex
  searchHighlightCenter.value = hit.paraIndex
  await openChapter(ch, 0)
}

function scrollToPendingPara() {
  if (pendingScrollPara < 0 || !contentRef.value) return
  const i = pendingScrollPara
  pendingScrollPara = -1
  const generation = renderGeneration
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
  if (active) return
  stopAutoScroll()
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
  if (!readerTapCanPage({
    zone,
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  })) return
  pageByScreen(zone === 'left' ? -1 : 1)
}

/**
 * 书页 / 真实书籍：纸面也分三区——左右区翻页，中区显隐工具条。
 * 纸面宽度与经典模式不同（书台是整个舞台，书页是那张纸），所以按舞台给的纸面元素分区。
 * 点按钮或用于选字的那一下不算，否则选完词工具条会自己闪出来。
 */
function onPagedZoneMouseup(e: MouseEvent) {
  if (!book.value || e.button !== 0) return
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
  pageByScreen(zone === 'left' ? -1 : 1)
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
  restoreRealBookToolFocus()
}

/**
 * 浮层打开时的 Esc 兜底：焦点落在抽屉里的按钮/输入框时，Naive UI 的焦点陷阱会在容器层
 * 吃掉气泡阶段的事件，`onReaderKeydown` 里的 `close-drawer` 就轮不到执行。
 * 捕获阶段先关一次，并阻止冒泡，避免同一次 Esc 被处理两遍。
 * 输入法组合期间（isComposing）不接管，否则会抢走取消候选词的 Esc。
 */
function onOverlayEscapeCapture(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
  // 导图全屏时 Esc 归导图自己处理（退出全屏），抽屉不能跟着一起关
  if (mindmapFullscreen.value) return
  if (!anyDrawerOpen()) return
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

function startTtsFromParagraph(index: number) {
  if (!chapterReady.value || !ttsSupported || !paras.value[index]) return
  closeSelectionTools()
  ttsStart(index)
  revealTools(immersiveMode.value === 'locked')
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
  if (!el) {
    visualPageIndexView.value = 0
    visualPageCountView.value = 1
    return
  }
  visualPageCountView.value = visualPageCount(el.scrollHeight, el.clientHeight)
  visualPageIndexView.value = visualPageIndex(el.scrollTop, el.scrollHeight, el.clientHeight)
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
  suppressSnapUntil = Date.now() + (reduceMotion ? 200 : 520)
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

/** 量出每个段落相对正文内容顶的纵向范围，供段落对齐翻页使用。 */
function collectParagraphSpans(el: HTMLElement): ReaderParagraphSpan[] {
  const paneTop = el.getBoundingClientRect().top
  const nodes = el.querySelectorAll<HTMLElement>('.para[data-p]')
  const spans: ReaderParagraphSpan[] = []
  nodes.forEach((node) => {
    const rect = node.getBoundingClientRect()
    if (rect.height <= 0) return
    const top = rect.top - paneTop + el.scrollTop
    spans.push({ top, bottom: top + rect.height })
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
      suppressSnapUntil = Date.now() + (behavior === 'auto' ? 200 : 520)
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
    suppressSnapUntil = Date.now() + (behavior === 'auto' ? 200 : 520)
    el.scrollTo({ top: scrollTopForVisualPage(next, el.scrollHeight, el.clientHeight), behavior })
    return
  }
  // 连续滚动：不吸附、不拦截滚轮，只按一屏净高度的一小截前进，留出行间重叠。
  // 已经贴底（差 2px 容差内）时「下一页」就是下一章，别在原地空转。
  if (direction > 0 && el.scrollHeight - el.clientHeight - el.scrollTop <= 2 && continueToNextChapter()) return
  el.scrollBy({
    top: direction * el.clientHeight * 0.9,
    behavior,
  })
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
    scrollTop: () => contentRef.value?.scrollTop ?? 0,
    scrollHeight: () => contentRef.value?.scrollHeight ?? 0,
    viewportHeight: () => contentRef.value?.clientHeight ?? 0,
    setScrollTop: (value) => {
      const el = contentRef.value
      if (el) el.scrollTop = value
    },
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
  if (!book.value) return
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
      contentRef.value?.scrollTo({ top: 0, behavior: hereScrollBehavior() })
      break
    case 'scroll-bottom':
      e.preventDefault()
      contentRef.value?.scrollTo({ top: contentRef.value.scrollHeight, behavior: hereScrollBehavior() })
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

// Debounced scroll save：只经读者进度状态机排期和落盘
const readerProgress = createReaderProgressWriter(captureProgressWrite)
let unsubDownload: (() => void) | null = null

function cancelReaderDownload() {
  void window.api.download.cancel()
}
let unsubAiChunk: (() => void) | null = null
let unsubAiStage: (() => void) | null = null
let unsubAiExternalSources: (() => void) | null = null
let unsubAiBudget: (() => void) | null = null
let unsubAiDone: (() => void) | null = null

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
const widthValues: Record<ReaderContentWidth, string> = { narrow: '32em', medium: '38em', wide: '46em' }
const spacingValues: Record<ReaderParagraphSpacing, string> = { compact: '0.2em', normal: '0.45em', relaxed: '0.8em' }
/** 段间距的数值形式（em）：真实书籍分页要按像素算段间距，不能用 CSS 字符串。 */
const spacingEmValues: Record<ReaderParagraphSpacing, number> = { compact: 0.2, normal: 0.45, relaxed: 0.8 }
const readerThemeStyle = computed(() => ({
  '--reader-paper': READER_THEME_COLORS[theme.value].paper,
  '--reader-paper-text': READER_THEME_COLORS[theme.value].text,
  '--reader-outer': READER_THEME_COLORS[theme.value].outer,
  '--hl-color': highlightColor.value,
  '--hl-opacity': `${highlightOpacity.value}%`,
}))
const contentStyle = computed(() => {
  const isClassicDouble = bookView.value === 'classic' && classicDoubleColumn.value
  const singleWidth = widthValues[contentWidth.value]
  return {
    fontSize: fontSize.value + 'px',
    lineHeight: lineHeight.value,
    fontFamily: fontStacks[fontFamily.value],
    width: isClassicDouble ? 'min(calc(100vw - 140px), 1320px)' : `min(100%, ${singleWidth})`,
    maxWidth: isClassicDouble ? '1320px' : singleWidth,
    flexBasis: isClassicDouble ? 'min(calc(100vw - 140px), 1320px)' : singleWidth,
    '--paragraph-spacing': spacingValues[paragraphSpacing.value],
    '--paragraph-indent': paragraphIndent.value ? '2em' : '0',
  }
})
const chapterReady = computed(() => Boolean(currentChapter.value && currentChapter.value.status === 'ready' && chapterBody.value))
/**
 * 章节导图的数据源：与正文同一套原始段落下标，节点跳转不需要任何坐标换算。
 *
 * 超长章只展开到段落层——句组层会让 SVG 一次落下上万节点；经典模式的窗口化
 * 早就按同一个阈值退让，导图沿用同一判据。
 */
const aiMindmapResult = ref<AiMindmapResult | null>(null)
const aiMindmapLoading = ref(false)
const aiMindmapError = ref('')
const canGenerateAiMindmap = computed(() => Boolean(window.api?.ai?.generateMindmap))

async function loadCachedChapterMindmap(): Promise<void> {
  const bookId = book.value?.id
  const chapterId = currentChapter.value?.id
  aiMindmapResult.value = null
  aiMindmapError.value = ''
  if (!bookId || !chapterId || !window.api?.ai?.getMindmap) return
  try {
    const res = await fetchCachedChapterMindmap(bookId, chapterId)
    if (book.value?.id !== bookId || currentChapter.value?.id !== chapterId) return
    if (res?.ok && res.result) aiMindmapResult.value = res.result
  } catch {
    // 读取缓存失败时静默退回本地切分导图。
  }
}

async function generateChapterAiMindmap(force: boolean): Promise<void> {
  const bookId = book.value?.id
  const chapterId = currentChapter.value?.id
  if (!bookId || !chapterId || !window.api?.ai?.generateMindmap || aiMindmapLoading.value) return
  aiMindmapLoading.value = true
  aiMindmapError.value = ''
  try {
    const res = await requestChapterAiMindmap(bookId, chapterId, force)
    if (book.value?.id !== bookId || currentChapter.value?.id !== chapterId) return
    if (res?.ok) {
      aiMindmapResult.value = res.result
    } else {
      aiMindmapError.value = res?.message || 'AI 导图生成失败，已显示本地结构。'
    }
  } catch (e: unknown) {
    if (book.value?.id === bookId && currentChapter.value?.id === chapterId) {
      aiMindmapError.value = e instanceof Error ? e.message : 'AI 导图生成失败，已显示本地结构。'
    }
  } finally {
    if (book.value?.id === bookId && currentChapter.value?.id === chapterId) {
      aiMindmapLoading.value = false
    }
  }
}

watch(showDrawer, (open) => { if (!open) mindmapFullscreen.value = false })

watch(
  [() => drawerTab.value, () => book.value?.id, () => currentChapter.value?.id],
  ([tab]) => {
    if (tab === 'mindmap') void loadCachedChapterMindmap()
  },
)

const chapterMindmap = computed(() => {
  if (!chapterReady.value) return null
  if (aiMindmapResult.value) {
    return convertAiMindmapTree(aiMindmapResult.value.tree)
  }
  const indexes = visibleParaIndexes.value
  return buildMindmapTree(
    currentChapter.value?.title ?? '',
    indexes.map((index) => paras.value[index] ?? ''),
    indexes,
    { expandedThroughLevel: isLargeChapter.value ? 1 : 2 },
  )
})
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
const currentChapterIndex = computed(() => chapters.value.findIndex((chapter) => chapter.id === currentChapter.value?.id))
const previousChapter = computed(() => currentChapterIndex.value > 0 ? chapters.value[currentChapterIndex.value - 1] : null)
const followingChapter = computed(() => currentChapterIndex.value >= 0 && currentChapterIndex.value < chapters.value.length - 1 ? chapters.value[currentChapterIndex.value + 1] : null)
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
const bookProgressDetail = computed(() => `全书约 ${bookPercent.value}% · 本章 ${chapterPercent.value}% · 还剩 ${remainingChapters.value} 章`)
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

async function loadBook(bookId: string) {
  assistantBudgets.value = {}
  // 换书也是一次「进入阅读页」：新书不能沿用上一本展开着的工具层。
  if (book.value?.id !== bookId) collapseToolsForEntry()
  // 重开书不继承「本章显示原文」：只看净化开关。
  showRawThisChapter.value = false
  const epoch = ++navEpoch
  ttsStop()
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
        const resumeRatio = res.book.progress.scrollRatio ?? 0
        const resumeIndex = chapters.value.findIndex((c) => c.id === ch.id)
        await openChapter(ch, resumeRatio, res.book.progress)
        // openChapter 内部会自增 navEpoch，不能用外层 epoch 判断（那样永远早退）；
        // 改判「是否仍落在续读这一章」：被别的导航顶掉时 currentChapter 已不是 ch，就不提示。
        if (currentChapter.value?.id !== ch.id) return
        // 续读不再是静默跳转：只有确实跳到了上次的非起点位置才提示，刚开书从头读不打扰。
        if (resumeIndex > 0 || resumeRatio > 0.02) {
          message.info(`已回到上次读到：第 ${resumeIndex + 1} 章 · ${ch.title}`)
        }
        return
      }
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
  ttsStop(continueListening)
  // 「本章显示原文」只活在当前章内存里：任何一次 openChapter（换章、续章、重开书）都回到净化状态。
  showRawThisChapter.value = false
  const progressSave = currentChapter.value && currentChapter.value.id !== ch.id
    ? readerProgress.writeNow().then((outcome) => {
      if (outcome !== 'failed') return true
      message.warning('阅读进度保存失败，已跳过本章自动整理')
      return false
    })
    : Promise.resolve(true)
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
        // 分页渲染层的恢复走页表：先把锚点交给舞台，页表重排后自行落位。
        realBookRestoreAnchor.value = pendingRealBookAnchor.value
          ?? (progress && progress.paragraphIndex !== undefined
? { paragraph: progress.paragraphIndex, offset: progress.paragraphOffset ?? 0, chapterId: progress.chapterId }
            : classicAnchorSnapshot.value)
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
      chapterBody.value = ''
      hasBodyRaw.value = false
      chapterError.value = res.message || '无法打开这一章'
    }
  } finally {
    // 只有最新一次导航才能关掉加载态；被取代的旧调用不能把新章的 loading 提前关掉。
    if (epoch === navEpoch) chapterLoading.value = false
  }
}

function paragraphTextNodes(paragraph: Element): Text[] {
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest('button')) nodes.push(node as Text)
  }
  return nodes
}

function textPoint(nodes: Text[], offset: number): { node: Text; offset: number } | null {
  let left = offset
  for (const node of nodes) {
    // 空文本节点（元素间空白 / 按钮前后缩进）没有可视字符：不能当锚点，
    // 否则建出空 range，getBoundingClientRect() 返回全零矩形，恢复会把 scrollTop 钳回章首。
    if (node.length === 0) continue
    if (left <= node.length) return { node, offset: left }
    left -= node.length
  }
  const last = nodes.filter((n) => n.length > 0).at(-1)
  return last ? { node: last, offset: last.length } : null
}

function paragraphAnchor(): Pick<ReadingProgress, 'paragraphIndex' | 'paragraphOffset'> | null {
  const pane = contentRef.value
  if (!pane) return null
  const top = pane.getBoundingClientRect().top + 4
  const paragraphs = pane.querySelectorAll<HTMLElement>('[data-p]')
  let low = 0
  let high = paragraphs.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (paragraphs[middle]!.getBoundingClientRect().bottom > top) high = middle
    else low = middle + 1
  }
  const visible = paragraphs[low]
  if (!visible) return null
  const index = Number(visible.dataset.p)
  if (!Number.isInteger(index)) return null
  const nodes = paragraphTextNodes(visible)
  const total = nodes.reduce((sum, node) => sum + node.length, 0)
  if (!total || visible.getBoundingClientRect().top >= top) return { paragraphIndex: index, paragraphOffset: 0 }
  low = 0
  high = total - 1
  const range = document.createRange()
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    const point = textPoint(nodes, middle)
    if (!point) break
    range.setStart(point.node, Math.min(point.offset, point.node.length - 1))
    range.setEnd(point.node, Math.min(point.offset + 1, point.node.length))
    if (range.getBoundingClientRect().bottom > top) high = middle
    else low = middle + 1
  }
  return { paragraphIndex: index, paragraphOffset: low }
}

/** 已读上界取视窗底部；排期时固定坐标，不能在换章后重读 DOM。 */
function visibleReadEnd(): { paragraphIndex: number; characterOffset: number } | null {
  const pane = contentRef.value
  if (!pane || !chapterReady.value) return null
  const paragraphs = pane.querySelectorAll<HTMLElement>('[data-p]')
  if (!paragraphs.length) return null
  if (renderedCount.value === paras.value.length && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2) {
    const finalIndex = paras.value.length - 1
    if (finalIndex >= 0) return { paragraphIndex: finalIndex, characterOffset: paras.value[finalIndex]!.length }
  }
  const bottom = pane.getBoundingClientRect().bottom - 4
  let visible: HTMLElement | null = null
  for (const paragraph of paragraphs) {
    if (paragraph.getBoundingClientRect().top < bottom) visible = paragraph
    else break
  }
  if (!visible) return null
  const index = Number(visible.dataset.p)
  if (!Number.isSafeInteger(index) || index < 0 || index >= paras.value.length) return null
  const nodes = paragraphTextNodes(visible)
  const total = nodes.reduce((sum, node) => sum + node.length, 0)
  if (!total) return null
  if (visible.getBoundingClientRect().bottom <= bottom) return { paragraphIndex: index, characterOffset: Math.min(total, paras.value[index]!.length) }
  let low = 0
  let high = total
  const range = document.createRange()
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    const point = textPoint(nodes, middle - 1)
    if (!point) break
    range.setStart(point.node, point.offset)
    range.setEnd(point.node, Math.min(point.offset + 1, point.node.length))
    if (range.getBoundingClientRect().bottom <= bottom) low = middle
    else high = middle - 1
  }
  return { paragraphIndex: index, characterOffset: Math.min(low, paras.value[index]!.length) }
}

/**
 * 把「段落下标 + 段内偏移」对准视口顶部。
 *
 * 导图跳转与进度恢复共用这一条落点路径：先等目标段进 DOM（大章节会先迁渲染窗口），
 * 再用 Range 找到段内字符的精确位置；目标段落不到时退回比例落点。
 */
function scrollToParagraphOffset(index: number, offset: number, fallbackRatio: number): void {
  const pane = contentRef.value
  if (!pane) return
  const generation = renderGeneration
  void waitForParagraph(index, generation).then((ready) => {
    if (!ready) return
    requestAnimationFrame(() => {
      const paragraph = pane.querySelector<HTMLElement>(`[data-p="${index}"]`)
      if (!paragraph) { scrollToRatio(fallbackRatio); return }
      const nodes = paragraphTextNodes(paragraph)
      const point = textPoint(nodes, offset)
      if (!point) { scrollToRatio(fallbackRatio); return }
      const range = document.createRange()
      range.setStart(point.node, point.offset)
      range.setEnd(point.node, Math.min(point.offset + 1, point.node.length))
      const targetTop = range.getBoundingClientRect().top
      pane.scrollTop += targetTop - pane.getBoundingClientRect().top - 4
      syncVisualPage()
    })
  })
}

function scrollToParagraphAnchor(progress: ReadingProgress): boolean {
  const pane = contentRef.value
  const index = progress.paragraphIndex
  const offset = progress.paragraphOffset
  if (!pane || !Number.isInteger(index) || !Number.isInteger(offset) || index! < 0 || offset! < 0) return false
  if (index! >= paras.value.length || offset! > (paras.value[index!]?.length ?? 0)) return false
  // 正文指纹校验：这一章正文被清理 / 重新下载过，旧锚点段是另一段内容，不能按它恢复。
  // 旧书没有 bodyHash 字段（null）跳过校验，保持锚点恢复兼容（回退 scrollRatio 会丢段内精度）。
  if (!progressAnchorBodyMatches(progress.bodyHash, chapterBody.value)) return false
  scrollToParagraphOffset(index!, offset!, progress.scrollRatio)
  return true
}

/**
 * 文本锚点跳转：经典模式滚到节点锚点，真实书籍落到同一锚点所在的真实页。
 * 导图节点与 AI 抽取的地名共用这条路径——两者都只带原始段落下标与段内偏移。
 */
function jumpToTextAnchor(anchor: MindmapAnchor): void {
  showDrawer.value = false
  showMap.value = false
  if (pagedView.value) {
    const paragraph = realBookContinuousActive.value
      ? realBookVisibleParas.value.indexOf(anchor.paragraphIndex)
      : anchor.paragraphIndex
    if (paragraph < 0) return
    const target: RealBookAnchor = {
      paragraph,
      offset: anchor.paragraphOffset,
      chapterId: currentChapter.value?.id,
    }
    // 书台已挂载就翻到那一页；切模式途中还没挂载时登记恢复请求，页表就绪后再落位。
    if (realBookStageRef.value) realBookStageRef.value.goToAnchor(target)
    else realBookRestoreAnchor.value = target
    return
  }
  scrollToParagraphOffset(anchor.paragraphIndex, anchor.paragraphOffset, 0)
}

function scrollToRatio(ratio: number) {
  const el = contentRef.value
  if (!el) return
  const generation = renderGeneration
  // 大章节：占位让 scrollHeight ≈ 整章高，比例直接映射到目标段，迁窗后真实落点。
  if (isLargeChapter.value) {
    const total = paras.value.length
    if (total <= 0) return
    const target = paragraphIndexForRatio(ratio, total)
    void waitForParagraph(target, generation).then((ready) => {
      if (!ready) return
      const pane = contentRef.value
      if (!pane) return
      const node = pane.querySelector<HTMLElement>(`.para[data-p="${target}"]`)
      if (node) {
        // 精确落点：目标段贴近视口顶部（留一点上留白），滚动条在两端自然钳制。
        pane.scrollTop = Math.max(0, node.offsetTop - 8)
        syncVisualPage()
        refreshAvgParaHeight()
        return
      }
      const top = scrollTopFromRatio(ratio, pane.scrollHeight, pane.clientHeight)
      pane.scrollTop = top
      syncVisualPage()
    })
    return
  }
  void waitForParagraph(paras.value.length - 1, generation).then((ready) => {
    if (!ready) return
    requestAnimationFrame(() => {
    let top = scrollTopFromRatio(ratio, el.scrollHeight, el.clientHeight)
    if (readingMode.value === 'screen') {
      top = scrollTopForVisualPage(
        visualPageIndex(top, el.scrollHeight, el.clientHeight),
        el.scrollHeight,
        el.clientHeight,
      )
    }
    el.scrollTop = top
    syncVisualPage()
    })
  })
}

/** 真实书籍下的选区：书台不是滚动容器，但段落仍带 data-p，选区坐标照旧能算。 */
function onRealBookMouseup(e: MouseEvent) {
  onContentMouseup(e)
}

/**
 * WebGL 跨页选择：翻页后原生选区已经不在了，书台给的是
 * 「段落原始下标 + 段内偏移」，这里换算成规范化正文坐标再抬工具条。
 */
function onRealBookSelectRange(range: {
  startParagraph: number
  startOffset: number
  endParagraph: number
  endOffset: number
  x: number
  y: number
}): void {
  const starts = paraNormStarts.value
  const start = (starts[range.startParagraph] ?? 0) + range.startOffset
  const end = (starts[range.endParagraph] ?? 0) + range.endOffset
  if (end <= start) return
  presentSelectionRange({ start, end }, { x: range.x, y: range.y })
}

/** 真实书籍翻页落定：更新页码并排期写进度（滚动进度在经典模式由 onScroll 排期）。 */
function onRealBookPage(page: number) {
  realBookPage.value = page
  readerProgress.schedule()
}

/** 排期那一刻就把书、章、位置锁死，写盘排队到什么时候都不会串到别的章。 */
function captureProgressWrite(): CapturedProgressWrite | null {
  const target = book.value
  const chapter = currentChapter.value
  if (!target || !chapter) return null
  // 两种渲染层给位置的方式不同，但落盘只有这一条路径。
  const snapshot = pagedView.value
    ? realBookProgressSnapshot()
    : classicProgressSnapshot()
  if (!snapshot) return null
  const { progress, readEnd } = snapshot
  return async () => {
    target.progress = progress
    const res = await window.api.library.setProgress(target.id, progress)
    if (res && res.ok === false) throw new Error(res.message || '阅读进度写入失败')
    if (readEnd) {
      const marked = await window.api.library.markReadFrontier?.(target.id, chapter.id, readEnd.paragraphIndex, readEnd.characterOffset)
      if (marked && !marked.ok) throw new Error(marked.message)
    }
  }
}

interface ProgressSnapshot {
  progress: ReadingProgress
  readEnd: { paragraphIndex: number; characterOffset: number } | null
}

/** 经典模式的位置：滚动比例 + 视口顶锚点。 */
function classicProgressSnapshot(): ProgressSnapshot | null {
  const el = contentRef.value
  const chapter = currentChapter.value
  if (!el || !chapter) return null
  const scrollRatio = currentChapterRatio(el)
  const anchor = paragraphAnchor()
  const readEnd = visibleReadEnd()
  return {
    progress: {
      chapterId: chapter.id,
      scrollRatio,
      ...(anchor && scrollRatio < 0.999 ? anchor : {}),
      // 正文指纹：恢复端靠它判断这一章正文有没有被清理 / 重新下载过（与 TTS 位置同源）。
      bodyHash: ttsBodyHash(chapterBody.value),
      updatedAt: new Date().toISOString(),
    },
    readEnd,
  }
}

/**
 * 真实书籍的位置：位置真源仍是段落锚点，只是坐标来自页表而不是滚动容器。
 * 页码只换算成比例（给旧进度/全书百分比用），锚点才是恢复精度的依据。
 */
function realBookProgressSnapshot(): ProgressSnapshot | null {
  const chapter = currentChapter.value
  if (!chapter) return null
  const stage = realBookStageRef.value
  // 页表还没落位（首次渲染、窗口还没量出尺寸）时舞台不会报锚点：此时首屏就是章首，
  // 写 (0,0) 比让进度退化成只剩比例更可靠；非首屏则不猜，宁可只写比例。
  const anchor = realBookAnchor.value ?? (realBookPage.value <= 0 ? { paragraph: 0, offset: 0 } : null)
  const readEnd = stage?.readEnd() ?? null
  const scrollRatio = realBookRatio()
  return {
    progress: {
      chapterId: chapter.id,
      scrollRatio,
      ...(anchor && scrollRatio < 0.999 ? { paragraphIndex: anchor.paragraph, paragraphOffset: anchor.offset } : {}),
      bodyHash: ttsBodyHash(chapterBody.value),
      updatedAt: new Date().toISOString(),
    },
    readEnd,
  }
}

async function confirmLegacyFrontier() {
  if (!book.value) return
  const result = await window.api.library.confirmLegacyReadRange(book.value.id)
  if (result.ok) { legacyReadProposal.value = null; message.success('旧进度已纳入已读范围') }
  else message.error(result.message)
}

function currentChapterRatio(el: HTMLElement): number {
  const visibleRatio = chapterScrollRatio(el.scrollTop, el.scrollHeight, el.clientHeight)
  // 大章节占位把 scrollHeight 撑成整章高，直接按可视比例；小章节照旧换算。
  if (isLargeChapter.value) return visibleRatio
  return renderedCount.value < paras.value.length && paras.value.length > 0
    ? visibleRatio * renderedCount.value / paras.value.length
    : visibleRatio
}

function updateViewportFocusAnchor() {
  const el = contentRef.value
  if (!el) {
    viewportCenterPara.value = -1
    return
  }
  const nodes = el.querySelectorAll<HTMLElement>('[data-p]')
  const viewportCenter = el.scrollTop + el.clientHeight / 2
  let low = 0
  let high = nodes.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    const node = nodes[middle]!
    if (node.offsetTop + node.offsetHeight / 2 < viewportCenter) low = middle + 1
    else high = middle
  }
  // 净化后 DOM 序号不等于段落下标：一律回读 data-p，保持「原始段落坐标」。
  const node = nodes[Math.min(low, nodes.length - 1)]
  const index = node ? Number(node.dataset.p) : Number.NaN
  viewportCenterPara.value = Number.isSafeInteger(index) && index >= 0 ? index : -1
}

function onScroll() {
  if (selectionOpen()) closeSelectionTools()
  const el = contentRef.value
  // 轻活：每次 scroll 都跟，成本低（只读 scrollTop/Height）。
  if (el) scrollRatioView.value = currentChapterRatio(el)
  readerProgress.schedule()
  syncVisualPage()
  schedulePageSnap()
  maybeContinueToNextChapter(el)
  // 重活（querySelectorAll + 强制布局二分）合并到每帧一次，别在每个 scroll 事件里同步跑。
  scheduleScrollHeavyWork()
}

let scrollHeavyRaf: number | null = null
function scheduleScrollHeavyWork() {
  if (scrollHeavyRaf != null) return
  scrollHeavyRaf = requestAnimationFrame(() => {
    scrollHeavyRaf = null
    updateViewportFocusAnchor()
    // 大章节：视口快出窗（或落进占位间隙）就迁窗，保证滚动到任何位置都有内容。
    followRenderWindow()
    if (showSearch.value && paras.value.length > 2000 &&
        Math.abs(viewportCenterPara.value - searchHighlightCenter.value) > 100) {
      searchHighlightCenter.value = viewportCenterPara.value
    }
  })
}

// 屏幕翻页模式：拖动滚动条 / 触控板惯性会让正文停在半页。滚动停下后回吸到最近整页。
// 用 rAF 检测"滚动是否已停"（帧对齐，比定时器更准），并用程序化滚动抑制避免互相打架。
let pageSnapRaf: number | null = null
let pageSnapLastScrollAt = 0
let suppressSnapUntil = 0
function schedulePageSnap() {
  if (readingMode.value !== 'screen') return
  if (Date.now() < suppressSnapUntil) return
  pageSnapLastScrollAt = performance.now()
  if (pageSnapRaf != null) return
  const settle = () => {
    pageSnapRaf = null
    if (readingMode.value !== 'screen' || Date.now() < suppressSnapUntil) return
    // 距最后一次滚动不足 ~140ms 说明还在滑，下一帧再看
    if (performance.now() - pageSnapLastScrollAt < 140) {
      pageSnapRaf = requestAnimationFrame(settle)
      return
    }
    snapToVisualPage()
  }
  pageSnapRaf = requestAnimationFrame(settle)
}

// 「滚到章末自动接下一章」：只在连续滚动模式下、开关打开、本章已排完、且确实贴底时触发。
// 屏幕翻页模式有自己的翻页与章末卡片，不在这里自动跳，避免和翻页手势打架。
// 用 continueGuard 防止加载期间滚动事件反复触发；用 epoch 判断这一章是否已被换掉。
let continueGuard = false
function maybeContinueToNextChapter(el: HTMLElement | null) {
  if (!el || readingMode.value !== 'scroll') return
  if (!autoNextChapter.value || autoScrolling.value || continueGuard) return
  if (!followingChapter.value) return
  if (renderedCount.value < paras.value.length) return
  // 贴底判定留 2px 容差（缩放/取整会让 scrollTop 差一点点到不了 max）
  if (el.scrollHeight - el.clientHeight - el.scrollTop > 2) return
  continueGuard = true
  const epoch = navEpoch
  void nextTick().then(() => {
    if (epoch !== navEpoch || !followingChapter.value) return
    return openChapter(followingChapter.value, 0, undefined, false, true)
  }).finally(() => { continueGuard = false })
}

function goBrowseForChapter() {
  const url = currentChapter.value?.url || book.value?.sourceUrl
  emit('go-browse', url)
}

async function retryThisChapter() {
  if (!book.value) return
  retryingChapter.value = true
  try {
    const res = await window.api.download.retryFailed(book.value.id)
    if (!res.ok) {
      message.error(res.message || '重试失败')
      return
    }
    message.info('已开始重试失败章')
  } finally {
    retryingChapter.value = false
  }
}

function prevChapter() {
  if (!currentChapter.value) return
  const i = chapters.value.findIndex((c) => c.id === currentChapter.value!.id)
  if (i > 0) openChapter(chapters.value[i - 1], 1)
}

function nextChapter() {
  if (!currentChapter.value) return
  const i = chapters.value.findIndex((c) => c.id === currentChapter.value!.id)
  if (i < chapters.value.length - 1) openChapter(chapters.value[i + 1], 0)
}

function goToChapterId(chId: string) {
  const ch = chapters.value.find((c) => c.id === chId)
  if (ch) openChapter(ch, 0)
}

/**
 * 底部进度条按章拖动。
 *
 * 拖动（pointerdown → pointermove）只更新浮标上的目标章名，不打开章节——中途每动一下就 openChapter
 * 会把正文刷成幻灯片，也把写盘状态机打乱。松手才 openChapter(ch, 0) 落在章首。
 */
const scrubRatio = ref<number | null>(null)
const scrubTarget = computed(() => {
  if (scrubRatio.value === null) return null
  return progressScrubTarget(chapters.value, scrubRatio.value)
})
const scrubLabel = computed(() => {
  const target = scrubTarget.value
  return target ? progressScrubLabel(target.chapter, target.index) : ''
})
const scrubOrdinal = computed(() => scrubTarget.value ? progressScrubLabel({ ...scrubTarget.value.chapter, title: '' }, scrubTarget.value.index) : '')
const scrubTitle = computed(() => scrubTarget.value?.chapter.title?.trim() || '')
const scrubbing = computed(() => scrubRatio.value !== null)
const scrubPercent = computed(() => Math.round((scrubRatio.value ?? 0) * 100))
const progressTrackRef = ref<HTMLElement | null>(null)
let scrubPointerId: number | null = null

function ratioFromPointer(clientX: number): number {
  const el = progressTrackRef.value
  if (!el) return 0
  const rect = el.getBoundingClientRect()
  if (!(rect.width > 0)) return 0
  return clampRatio((clientX - rect.left) / rect.width)
}

/** 只有按在进度条本身上才算拖；点在浮标文字上也按进度条算。 */
function startProgressScrub(e: PointerEvent) {
  if (e.button !== 0) return
  if (!chapters.value.length) return
  revealTools(immersiveMode.value === 'locked')
  scrubPointerId = e.pointerId
  scrubRatio.value = ratioFromPointer(e.clientX)
  // 捕获指针：拖出进度条（甚至拖到窗口边缘）也要收到 pointermove / pointerup，
  // 不然松手事件落在正文上，会变成一次静默取消。
  try { (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId) } catch { /* 合成事件没有捕获 */ }
  e.preventDefault()
}

function moveProgressScrub(e: PointerEvent) {
  if (scrubRatio.value === null) return
  scrubRatio.value = ratioFromPointer(e.clientX)
  e.preventDefault()
}

function endProgressScrub(e: PointerEvent) {
  if (scrubRatio.value === null) return
  const target = scrubTarget.value
  scrubRatio.value = null
  const pointerId = scrubPointerId
  scrubPointerId = null
  if (pointerId !== null) {
    try { (e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(pointerId) } catch { /* 已释放 */ }
  }
  if (e.type === 'pointercancel') {
    e.preventDefault()
    return
  }
  // 松手才真正换章：落点是章首（scrollRatio = 0），不是拖到的那个比例。
  // 失败/空/未下章照样打开，正文区的失败说明、重试、去浏览页入口由既有分支渲染。
  if (target) void openChapter(target.chapter, 0)
  e.preventDefault()
}

function cancelProgressScrub() {
  scrubRatio.value = null
  scrubPointerId = null
}

/**
 * 真实书籍底栏的进度滑条：与经典模式共用「按章跳转」的落点算法，
 * 但滑条更窄、只在真实书籍底栏里出现。拖动时只更新浮标百分比，
 * 松手才换章——中途每动一下就 openChapter 会把书台刷成幻灯片。
 */
const rbProgressRef = ref<HTMLElement | null>(null)
const rbScrub = ref<number | null>(null)
const rbPercent = computed(() => Math.round((rbScrub.value ?? bookProgressRatio.value) * 100))
const rbScrubLabel = computed(() => {
  const target = rbScrub.value === null ? null : progressScrubTarget(chapters.value, rbScrub.value)
  return target ? progressScrubLabel(target.chapter, target.index) : bookProgressDetail.value
})
let rbPointerId: number | null = null

function rbRatioFrom(clientX: number): number {
  const el = rbProgressRef.value
  if (!el) return 0
  const rect = el.getBoundingClientRect()
  if (!(rect.width > 0)) return 0
  return clampRatio((clientX - rect.left) / rect.width)
}

function startRbScrub(e: PointerEvent) {
  if (e.button !== 0) return
  if (!chapters.value.length) return
  rbPointerId = e.pointerId
  rbScrub.value = rbRatioFrom(e.clientX)
  try { (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId) } catch { /* 合成事件没有捕获 */ }
  e.preventDefault()
}

function moveRbScrub(e: PointerEvent) {
  if (rbScrub.value === null) return
  rbScrub.value = rbRatioFrom(e.clientX)
  e.preventDefault()
}

function endRbScrub(e: PointerEvent) {
  if (rbScrub.value === null) return
  const ratio = rbScrub.value
  rbScrub.value = null
  const pointerId = rbPointerId
  rbPointerId = null
  if (pointerId !== null) {
    try { (e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(pointerId) } catch { /* 已释放 */ }
  }
  if (e.type === 'pointercancel') {
    e.preventDefault()
    return
  }
  const target = progressScrubTarget(chapters.value, ratio)
  if (target) void openChapter(target.chapter, 0)
  e.preventDefault()
}

/** 键盘把焦点放在进度条上也能跳章：左右箭头按章移，Home/End 到首末章。 */
function onProgressTrackKeydown(e: KeyboardEvent) {
  if (!chapters.value.length) return
  const total = chapters.value.length
  const currentIndex = currentChapterIndex.value
  const base = currentIndex >= 0 ? currentIndex : 0
  let next = -1
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(total - 1, base + 1)
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(0, base - 1)
  else if (e.key === 'Home') next = 0
  else if (e.key === 'End') next = total - 1
  if (next < 0) return
  const ch = chapters.value[next]
  if (!ch) return
  e.preventDefault()
  e.stopPropagation()
  revealTools(immersiveMode.value === 'locked')
  void openChapter(ch, 0)
}

function setCatalogItemRef(chapterId: string, element: unknown) {
  if (element instanceof HTMLElement) catalogItemRefs.set(chapterId, element)
  else catalogItemRefs.delete(chapterId)
}

async function scrollCatalogToCurrent() {
  await nextTick()
  const rows = filteredCatalog.value
  const index = currentChapter.value ? rows.findIndex((chapter) => chapter.id === currentChapter.value!.id) : -1
  const scroller = catalogScrollRef.value
  // 虚拟滚动下当前章那一行可能还没渲染，scrollIntoView 找不到元素：直接按行高定位。
  if (index >= 0 && scroller) {
    syncCatalogViewport()
    scroller.scrollTop = Math.max(0, index * CATALOG_ROW_HEIGHT - scroller.clientHeight / 2 + CATALOG_ROW_HEIGHT / 2)
    catalogScrollTop.value = scroller.scrollTop
    await nextTick()
  }
  const id = currentChapter.value?.id
  if (id) catalogItemRefs.get(id)?.scrollIntoView({ block: 'center' })
}

function currentReaderPrefs(): ReaderPrefs {
  return {
    fontSize: fontSize.value,
    lineHeight: lineHeight.value,
    theme: theme.value,
    fontFamily: fontFamily.value,
    bookFontFamily: bookFontFamily.value,
    realBookFontSize: realBookFontSize.value,
    realBookLineHeight: realBookLineHeight.value,
    contentWidth: contentWidth.value,
    paragraphSpacing: paragraphSpacing.value,
    paragraphIndent: paragraphIndent.value,
    focusMode: focusMode.value,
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

/** 关窗口不会走 Vue 卸载：退出前把还在节流里的进度和阅读偏好立刻写出去。 */
function flushPendingReaderWrites() {
  void flushReaderPrefsSave()
  void readerProgress.writeNow()
}

function restoreDefaultReaderPrefs() {
  fontSize.value = DEFAULT_READER_PREFS.fontSize
  lineHeight.value = DEFAULT_READER_PREFS.lineHeight
  theme.value = DEFAULT_READER_PREFS.theme
  fontFamily.value = DEFAULT_READER_PREFS.fontFamily
  bookFontFamily.value = DEFAULT_READER_PREFS.bookFontFamily ?? 'wenkai'
  realBookFontSize.value = DEFAULT_READER_PREFS.realBookFontSize ?? 22
  realBookLineHeight.value = DEFAULT_READER_PREFS.realBookLineHeight ?? 1.5
  contentWidth.value = DEFAULT_READER_PREFS.contentWidth
  paragraphSpacing.value = DEFAULT_READER_PREFS.paragraphSpacing
  paragraphIndent.value = DEFAULT_READER_PREFS.paragraphIndent
  focusMode.value = DEFAULT_READER_PREFS.focusMode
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
  realBookLineHeight.value = s.reader.realBookLineHeight ?? 1.5
  contentWidth.value = s.reader.contentWidth
  paragraphSpacing.value = s.reader.paragraphSpacing
  paragraphIndent.value = s.reader.paragraphIndent
  focusMode.value = s.reader.focusMode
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
  ttsRate.value = clampTtsRate(s.tts?.rate ?? 1)
  ttsAutoNext.value = s.tts?.autoNextChapter ?? true
  ttsSource.value = s.tts?.source === 'online' ? 'online' : 'system'
  ttsVoiceURI.value = s.tts?.systemVoiceURI ?? ''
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
    if (res.stopped) {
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
  // 清理结果基于当时那份正文：中途换源、重下或手修过就拒绝覆盖，让用户重新清一次。
  const current = await window.api.library.readChapter(book.value.id, currentChapter.value.id)
  if (lastCleanOriginal.value && (!current.chapter || current.chapter.body !== lastCleanOriginal.value)) {
    message.error('正文在清理后已发生变化，已拒绝覆盖。请重新生成清理预览。')
    return
  }
  await window.api.library.updateChapterBody(book.value.id, currentChapter.value.id, aiResult.value)
  chapterPrefetch.invalidate(book.value.id, currentChapter.value.id)
  chapterBody.value = aiResult.value
  hasBodyRaw.value = true
  showAiAssistant.value = false
  message.success('已应用到正文')
}

async function restoreCleanedBody() {
  if (!book.value || !currentChapter.value) return
  const res = await window.api.library.updateChapterBody(book.value.id, currentChapter.value.id, '', true)
  chapterPrefetch.invalidate(book.value.id, currentChapter.value.id)
  if (res && 'ok' in res && res.ok === false) {
    message.error((res as { message?: string }).message || '撤销失败')
    return
  }
  const ch = await window.api.library.readChapter(book.value.id, currentChapter.value.id)
  if (ch.chapter) {
    chapterBody.value = ch.chapter.body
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
const AI_DRAWER_WIDTH_KEY = 'spbf.aiDrawerWidth'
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

/** 侧栏独立设置弹窗：只包含 AI 助手自己的选项，不再跳去全局设置页。 */
const aiSettingsOpen = ref(false)

/**
 * 侧栏一打开就读一次模型配置：状态条上的模型名不能等到用户先划过词才出现。
 * 顺带收掉顶栏那个「清正文 / AI 助手 / 聊书」的小面板——抽屉关了它还挂在正文上挡字。
 */
watch(showAiAssistant, (open) => {
  if (open) {
    void loadAiModelOptions()
    void refreshCraftState()
    void refreshImaState()
  }
  // 抽屉关掉时顺手收起独立设置弹窗，避免它孤零零留在正文上。
  else aiSettingsOpen.value = false
})

/** 运行信息面板默认收起：模型与已读边界已经在状态条上，其余按需展开。 */
const aiRuntimeOpen = ref(false)

const aiVerifyEvidence = ref(true)
const aiApiKeyConfigured = ref(false)
const aiTesting = ref(false)
async function setAiVerifyEvidence(value: boolean) {
  const previous = aiVerifyEvidence.value
  aiVerifyEvidence.value = value
  try {
    await window.api.settings.set({ ai: { verifyEvidenceAnswers: value } })
    message.success(value ? '已开启：回答后核对原文（会多一次请求）' : '已关闭：回答不再核对原文')
  } catch {
    aiVerifyEvidence.value = previous
    message.error('保存 AI 设置失败，已恢复原值')
  }
}
async function testAiConnection() {
  if (aiTesting.value) return
  aiTesting.value = true
  try {
    const res = await window.api.ai.test()
    if (res.ok) message.success('模型服务连接正常')
    else message.error(res.message || '连接失败')
  } catch (error) {
    message.error(`连接失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    aiTesting.value = false
  }
}

/**
 * 笔记库（Craft）：端点含私有 linkid，视同凭据。
 * 渲染层只拿「已配置」布尔值，明文永远不回显；填写后立即测试连接。
 */
const craftTesting = ref(false)
const craftMessage = ref('')
const craftMessageType = ref<'success' | 'error'>('success')
const craftTools = ref<Array<{ toolName: string; title: string; description: string; readOnly: boolean }>>([])
const craftConfigured = ref(false)
const craftEndpoint = ref('')

/**
 * ima（腾讯 ima.copilot）：两个凭据字段 + 可选知识库。
 * 凭据只加密存本机、界面永不回显；知识库 ID 不是凭据，可回显。
 */
const imaClientId = ref('')
const imaApiKey = ref('')
const imaTesting = ref(false)
const imaMessage = ref('')
const imaMessageType = ref<'success' | 'error'>('success')
const imaConfigured = ref(false)
const imaUnreadable = ref(false)
const imaKnowledgeBases = ref<Array<{ id: string; name: string }>>([])
const imaKnowledgeBaseId = ref('')

async function refreshImaState() {
  try {
    const settings = await window.api.settings.get()
    imaConfigured.value = settings.imaConfigured === true
    imaUnreadable.value = settings.imaUnreadable === true
    imaKnowledgeBaseId.value = settings.imaKnowledgeBaseId ?? ''
    // 重开阅读器时选择器要有选项：只恢复了 configured 与选中 id 的话，下拉框里
    // 只剩「只用笔记检索」，读者没法换库，也没法把清掉的选项恢复回来。
    if (imaConfigured.value) {
      const bases = await window.api.ima.listKnowledgeBases()
      if (bases.ok) imaKnowledgeBases.value = bases.knowledgeBases
    }
  } catch {
    // 读设置失败不打断侧栏。
  }
}

async function saveIma() {
  if (imaTesting.value) return
  const clientId = imaClientId.value.trim()
  const apiKey = imaApiKey.value.trim()
  if (!clientId || !apiKey) {
    imaMessage.value = 'Client ID 与 API Key 都要填'
    imaMessageType.value = 'error'
    return
  }
  imaTesting.value = true
  imaMessage.value = ''
  try {
    await window.api.settings.set({ imaClientId: clientId, imaApiKey: apiKey })
    const tested = await window.api.ima.testConnection()
    if (!tested.ok) {
      imaMessage.value = tested.message
      imaMessageType.value = 'error'
      return
    }
    imaKnowledgeBases.value = tested.knowledgeBases
    imaConfigured.value = true
    imaUnreadable.value = false
    imaClientId.value = ''
    imaApiKey.value = ''
    imaMessage.value = `已连接，可检索 ima 笔记${tested.knowledgeBases.length ? `，发现 ${tested.knowledgeBases.length} 个知识库` : ''}`
    imaMessageType.value = 'success'
  } catch (error) {
    imaMessage.value = error instanceof Error ? error.message : '保存失败'
    imaMessageType.value = 'error'
  } finally {
    imaTesting.value = false
  }
}

async function pickImaKnowledgeBase(value: string) {
  imaKnowledgeBaseId.value = value
  try {
    await window.api.settings.set({ imaKnowledgeBaseId: value })
    imaMessage.value = value ? '已选定知识库' : '已改为只用笔记检索'
    imaMessageType.value = 'success'
  } catch {
    imaMessage.value = '保存知识库选择失败'
    imaMessageType.value = 'error'
  }
}

async function removeIma() {
  imaTesting.value = true
  try {
    await window.api.settings.set({ imaClientId: '', imaApiKey: '', imaKnowledgeBaseId: '' })
    imaConfigured.value = false
    imaUnreadable.value = false
    imaKnowledgeBases.value = []
    imaKnowledgeBaseId.value = ''
    imaMessage.value = '已断开 ima'
    imaMessageType.value = 'success'
  } finally {
    imaTesting.value = false
  }
}

async function refreshCraftState() {
  try {
    const res = await window.api.craft.status()
    craftConfigured.value = res.state.configured
    craftEndpoint.value = res.state.endpoint
  } catch {
    // 读状态失败不打断侧栏使用，按未配置显示。
  }
}

/** 读侧不另配端点：连的就是「Crafty 联动」里的地址与写入令牌，这里只测试与断开。 */
async function testCraft() {
  if (craftTesting.value) return
  craftTesting.value = true
  craftMessage.value = ''
  try {
    const tested = await window.api.mcp.testConnection()
    if (!tested.ok) {
      craftMessage.value = tested.message
      craftMessageType.value = 'error'
      return
    }
    const listed = await window.api.mcp.listTools()
    if (listed.ok) craftTools.value = listed.tools
    craftMessage.value = `已连接，${tested.tools} 个只读工具可用`
    craftMessageType.value = 'success'
  } catch (error) {
    craftMessage.value = error instanceof Error ? error.message : '测试失败'
    craftMessageType.value = 'error'
  } finally {
    craftTesting.value = false
  }
}

/** 只断开会话，不清 Crafty 连接配置：推送还在用它。 */
async function disconnectCraftSession() {
  craftTesting.value = true
  try {
    await window.api.mcp.disconnect()
    craftTools.value = []
    craftMessage.value = '已断开本轮连接'
    craftMessageType.value = 'success'
  } finally {
    craftTesting.value = false
  }
}


/** 状态条上的「已读至」：没有进度就直说，别显示一个空章节名。 */
const readUptoTitle = computed(() => {
  const chapterId = book.value?.progress?.chapterId
  if (!chapterId) return '还没有阅读进度'
  return book.value?.chapters.find((chapter) => chapter.id === chapterId)?.title || '未知章节'
})

/**
 * 打开「聊书」后把抽屉滚到最底：抽屉内容比窗口高，输入框在对话末尾，
 * 不滚就得先往下翻半屏才找得到在哪里提问。
 */
/** 问答列表里真正能滚的容器：body 自己 overflow:hidden，得往上找第一个真会滚的祖先。 */
function chatScrollContainer(): HTMLElement | null {
  // 真正滚动的是消息列表：输入行在 .sider-bottom-dock 里，和消息区是兄弟，
  // 从输入行往上找永远找不到滚动容器。
  const list = document.querySelector<HTMLElement>('.chat-messages')
  if (list) return list
  let el = document.querySelector('.chat-input-row')?.parentElement ?? null
  while (el && el !== document.body) {
    if (el.scrollHeight > el.clientHeight + 4 && getComputedStyle(el).overflowY !== 'visible') break
    el = el.parentElement
  }
  return el && el !== document.body ? el : null
}

/** 用户是不是停在底部附近：判断新消息/流式增量要不要跟着往下拉。 */
function chatNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 80
}

/** 强制到底：打开抽屉、切页签时用，无条件拉回。 */
async function pinChatToBottom() {
  await nextTick()
  const el = chatScrollContainer()
  if (el) el.scrollTop = el.scrollHeight
}

/**
 * 消息级跟随：新消息或流式增量时，只有用户本来停在底部附近才跟着到底。
 * 用户主动上滚翻历史就不打断他，免得回答一出来就被拽回底部。
 */
async function followChatIfAtBottom() {
  const el = chatScrollContainer()
  // 更新前记录是否停在底部，内容增长后保持跟随。
  const stick = el ? chatNearBottom(el) : false
  await nextTick()
  if (el && stick) el.scrollTop = el.scrollHeight
}
watch(showAiAssistant, (open) => { if (open) void pinChatToBottom() })
watch(aiAssistantTab, (tab) => { if (tab === 'qa' && showAiAssistant.value) void pinChatToBottom() })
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
  [fontSize, lineHeight, theme, fontFamily, bookFontFamily, realBookFontSize, realBookLineHeight, contentWidth, paragraphSpacing, paragraphIndent, focusMode, readingMode, bookView, sheetColumns, handwritingFont, showInlineNotes, autoScrollSpeed, autoNextChapter, dim, hideSiteTail, hideReaderChrome, highlightColor, highlightOpacity],
  () => {
    if (!prefsReady.value) return
    scheduleReaderPrefsSave()
    avgParaHeight.value = 0
    measuredWindowKey = ''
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
watch(ttsSource, () => { if (ttsSpeaking.value) ttsStop() })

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

onMounted(async () => {
  refreshTtsVoices()
  startReaderVisibilityWatch()
  if ('speechSynthesis' in window) window.speechSynthesis.addEventListener?.('voiceschanged', refreshTtsVoices)
  window.addEventListener('keydown', onReaderKeydown)
  window.addEventListener('keydown', onOverlayEscapeCapture, true)
  window.addEventListener('resize', onReaderResize)
  window.addEventListener('beforeunload', flushPendingReaderWrites)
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
      const stopped = chapterNoteStopping.value || event.stopped === true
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
  document.removeEventListener('fullscreenchange', syncFullscreenState)
  chapterPrefetch.dispose()
  stopReaderVisibilityWatch()
  stopFollowPolling()
  stopAutoScroll()
  ttsStop()
  if (renderTimer) clearTimeout(renderTimer)
  if (pageSnapRaf != null) { cancelAnimationFrame(pageSnapRaf); pageSnapRaf = null }
  if (scrollHeavyRaf != null) { cancelAnimationFrame(scrollHeavyRaf); scrollHeavyRaf = null }
  renderGeneration++
  clearToolHideTimer()
  void flushReaderPrefsSave()
  unsubDownload?.()
  unsubAiChunk?.()
  unsubAiStage?.()
  unsubAiExternalSources?.()
  unsubAiBudget?.()
  unsubAiDone?.()
  void readerProgress.writeNow()
})
</script>

<template>
  <div ref="readerRootRef" :class="['reader-wrap', { 'immersive-locked': immersiveMode === 'locked', 'drawer-open': showDrawer, 'is-classic': isClassic, 'is-classic-paged': isClassic && pagedView, 'is-night': theme === 'night' }]" :style="readerThemeStyle" @focusin="onReaderFocusIn">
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
        <span v-if="isRealBook" class="real-book-page-label" aria-hidden="true">第 {{ realBookPage + 1 }} / {{ Math.max(1, realBookPageCount) }} 页</span>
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
                <n-button size="tiny" @click="ttsStop()">停止</n-button>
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
              <div v-if="isRealBook && realBookRenderer === 'webgl'"><dt>T / 0</dt><dd>切换书籍视角 / 适应屏幕</dd></div>
              <div><dt>{{ isRealBook && realBookRenderer === 'webgl' ? 'A / R' : 'T / A / R' }}</dt><dd>{{ isRealBook && realBookRenderer === 'webgl' ? '外观 / 朗读（目录请点底栏）' : '目录 / 外观 / 朗读' }}</dd></div>
              <div><dt>I / N</dt><dd>AI 助手 / 本章笔记</dd></div>
              <div><dt>M / Alt / Esc</dt><dd>沉浸模式 / 临时唤回 / 关闭面板</dd></div>
              <div><dt>Ctrl+F，+ / -</dt><dd>本书搜索 / 调整字号</dd></div>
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
        <div v-if="!pagedView" class="reader-content reader-pane" :class="['classic-mark-' + classicMarkStyle, { 'large-chapter': paras.length > 2000, 'chapter-fade-in': chapterFadeIn, 'is-classic-double': classicDoubleColumn }]" :style="contentStyle" ref="contentRef" @scroll="onScroll" @mouseup="onContentZoneMouseup">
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
            <div v-if="topGapHeight > 0" class="reader-gap top" :style="{ height: `${topGapHeight}px` }" aria-hidden="true"></div>
            <template v-for="{ index: i, segs } in visibleParas" :key="i">
              <p
                :data-p="i"
                :class="['para', { 'para-speaking': i === spokenPara, 'para-unfocused': focusMode !== 'off' && resolveFocusAnchor({ spokenPara: spokenPara, viewportCenterPara }) >= 0 && !isParagraphInFocus({ mode: focusMode, anchorIndex: resolveFocusAnchor({ spokenPara: spokenPara, viewportCenterPara }), paragraphIndex: i, paragraphCount: paras.length }) }]"
              ><template v-for="(s, j) in segs" :key="j"><span v-if="s.noteId" class="classic-note-anchor" :data-note-anchor-id="s.noteId" role="button" tabindex="0" aria-label="查看这条批注" @click.stop="openInlineNoteEditor(s.noteId)" @mouseup.stop @keydown.enter.stop.prevent="openInlineNoteEditor(s.noteId)" @keydown.space.stop.prevent="openInlineNoteEditor(s.noteId)"></span><mark v-else-if="s.hit" class="search-hit">{{ s.text }}</mark><mark v-else-if="s.hl" :class="['hl-mark', 'hl-' + (s.color ?? 'yellow')]">{{ s.text }}</mark><template v-else>{{ s.text }}</template></template><button v-if="isClassic && (classicInlineNotes.get(i)?.length ?? 0) > 0" type="button" class="classic-para-note-badge" :aria-label="`查看本段 ${classicInlineNotes.get(i)!.length} 条想法`" :title="`本段有 ${classicInlineNotes.get(i)!.length} 条想法`" @mouseup.stop @click.stop="openInlineNoteEditor(classicInlineNotes.get(i)![0].id)">{{ classicInlineNotes.get(i)!.length }}</button><span v-if="ttsSupported && chapterReady" class="para-tts-zone" aria-hidden="true"></span><button v-if="ttsSupported && chapterReady" type="button" class="para-tts-start" :aria-label="`从第 ${i + 1} 段开始朗读`" title="从此段开始朗读" @mouseup.stop @click.stop="startTtsFromParagraph(i)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3l4-3.2v11.4l-4-3.2H4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18 6a8.5 8.5 0 0 1 0 12"/></svg><span class="para-tts-label">从此段朗读</span></button></p>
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
            <div v-if="bottomGapHeight > 0" class="reader-gap" :style="{ height: `${bottomGapHeight}px` }" aria-hidden="true"></div>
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
            :renderer="bookView === 'realbook' ? realBookRenderer : 'css'"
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
            :font-family="isRealBook ? realBookFontFamilyStack : fontStacks[fontFamily]"
            :paragraph-gap="spacingEmValues[paragraphSpacing]"
            :notes="realBookInlineNotes"
            :show-notes="showInlineNotes"
            :handwriting-font="handwritingFont"
            :start-anchor="realBookRestoreAnchor"
            :start-ratio="scrollRatioView"
            :restore-token="realBookRestoreToken"
            :reveal-note-id="inlineNoteRevealId"
            :reveal-note-token="inlineNoteRevealToken"
            @update:anchor="onRealBookAnchorUpdate($event)"
            @update:page="onRealBookPage"
            @update:page-count="realBookPageCount = $event"
            @update:pitch="realBookPitch = $event"
            @update:zoom="realBookZoom = $event"
            @update:open="realBookOpen = $event"
            @update:show-notes="showInlineNotes = $event"
            @edit-note="openInlineNoteEditor"
            @select-range="onRealBookSelectRange"
            @select="onRealBookMouseup"
            @clear-selection="closeSelectionTools"
            @next-chapter="nextChapter"
            @prev-chapter="prevChapter"
            @back="emit('back')"
          />
        </div>
        <div v-if="dim > 0" class="reader-dim" :style="{ opacity: dim / 100 }" aria-hidden="true" />
        </div>
      </div>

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
            <button class="bottom-button classic-rail-theme" type="button" :aria-label="theme === 'night' ? '切换为浅色模式' : '切换为夜间模式'" :title="theme === 'night' ? '切换为浅色模式' : '切换为夜间模式'" :data-tip="theme === 'night' ? '浅色' : '夜间'" :aria-pressed="theme === 'night'" :class="{ active: theme === 'night' }" @click="toggleClassicNightTheme"><svg v-if="theme !== 'night'" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg><svg v-else viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg><span class="bottom-button-text">{{ theme === 'night' ? '浅色' : '夜间' }}</span></button>
          </template>
        </template>
        <RealBookToolbar
          v-else
          :chapter-title="currentChapter?.title ?? ''"
          :page="realBookPage"
          :page-count="realBookPageCount"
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
              <div class="control-label">全书约 {{ bookPercent }}%（按章节估算）</div>
              <div class="reader-progress-row panel" aria-hidden="true"><div class="reader-progress-fill book" :style="{ width: `${bookPercent}%` }"></div></div>
              <div class="control-label">本章 {{ chapterPercent }}%</div>
              <div class="reader-progress-row panel" aria-hidden="true"><div class="reader-progress-fill chapter" :style="{ width: `${chapterPercent}%` }"></div></div>
              <template v-if="chapters.length > 1">
                <div class="control-label">快速跳章（第 {{ Math.max(1, currentChapterIndex + 1) }} / {{ chapters.length }} 章）</div>
                <div v-if="isRealBook" ref="rbProgressRef" class="rb-progress" role="slider" tabindex="0" aria-label="快速跳章，按章节估算" :aria-valuemin="0" :aria-valuemax="chapters.length - 1" :aria-valuenow="Math.max(0, currentChapterIndex)" :aria-valuetext="rbScrub === null ? bookProgressDetail : rbScrubLabel" @pointerdown="startRbScrub" @pointermove="moveRbScrub" @pointerup="endRbScrub" @pointercancel="endRbScrub" @lostpointercapture="rbScrub = null" @keydown="onProgressTrackKeydown">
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
              <div class="option-grid four theme-swatches"><button v-for="item in [{v:'paper',l:'纸白'},{v:'sepia',l:'暖黄'},{v:'gray',l:'柔灰'},{v:'night',l:'夜间'}]" :key="item.v" :class="[{ active: theme === item.v }, `swatch-${item.v}`]" @click="theme = item.v as ReaderTheme">{{ item.l }}</button></div>
              <div class="control-label">屏幕压暗 {{ dim > 0 ? `${dim}%` : '关' }}</div>
              <n-slider v-model:value="dim" :min="0" :max="70" :step="5" :format-tooltip="(v: number) => (v > 0 ? `压暗 ${v}%` : '不压暗')" />
              <div class="control-label">夜间想更暗时拉高；只压暗正文区，导航箭头与页码不受影响</div>
            </template>
            <template v-else-if="activeBottomPanel === 'more'">
              <strong>更多</strong>
              <div class="control-label">{{ book.title }}</div>
              <div class="rb-section-title">阅读方式</div>
              <div class="control-label">阅读界面</div>
              <div class="option-grid" role="group" aria-label="阅读界面">
                <button v-for="item in [{ v: 'classic', l: '经典阅读' }, { v: 'realbook', l: '真实书籍' }]" :key="item.v" type="button" :class="{ active: bookView === item.v }" :aria-pressed="bookView === item.v" @click="bookView = item.v as ReaderBookView; closeBottomPanel()">{{ item.l }}</button>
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
                  <div class="option-grid four theme-swatches" role="group" aria-label="纸面主题"><button v-for="item in [{v:'paper',l:'纸白'},{v:'sepia',l:'暖黄'},{v:'gray',l:'柔灰'},{v:'night',l:'夜间'}]" :key="item.v" type="button" :class="[{ active: theme === item.v }, `swatch-${item.v}`]" :aria-pressed="theme === item.v" @click="theme = item.v as ReaderTheme">{{ item.l }}</button></div>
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
                  @click="bookView = item.v as ReaderBookView"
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
                  <button v-for="item in [{v:'scroll',l:'连续滚动'},{v:'screen',l:'屏幕翻页'}]" :key="item.v" :class="{ active: readingMode === item.v }" :aria-pressed="readingMode === item.v" @click="readingMode = item.v as ReaderReadingMode">{{ item.l }}</button>
                </div>
                <div class="control-label">单双栏</div>
                <div class="option-grid" role="group" aria-label="单双栏">
                  <button type="button" :class="{ active: !classicDoubleColumn }" :aria-pressed="!classicDoubleColumn" @click="classicDoubleColumn && toggleClassicColumns()">单栏</button>
                  <button type="button" :class="{ active: classicDoubleColumn }" :aria-pressed="classicDoubleColumn" @click="!classicDoubleColumn && toggleClassicColumns()">双栏</button>
                </div>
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
              <div class="option-grid"><button v-for="item in [{v:'serif',l:'宋体阅读'},{v:'system',l:'系统黑体'},{v:'mono',l:'等宽'}]" :key="item.v" :class="{ active: fontFamily === item.v }" :aria-pressed="fontFamily === item.v" @click="fontFamily = item.v as ReaderFontFamily">{{ item.l }}</button></div>
              <div class="control-label">字号 {{ fontSize }}</div><n-slider v-model:value="fontSize" :min="12" :max="36" :step="1" />
              <div class="control-label">行距 {{ lineHeight.toFixed(1) }}</div><n-slider v-model:value="lineHeight" :min="1.2" :max="3" :step="0.1" />
              <div class="control-label">列宽</div>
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
              <div class="control-label">行焦点</div>
              <div class="option-grid four">
                <button v-for="item in [{v:'off',l:'关'},{v:'one',l:'1 段'},{v:'three',l:'3 段'},{v:'five',l:'5 段'}]" :key="item.v" :class="{ active: focusMode === item.v }" :aria-pressed="focusMode === item.v" @click="focusMode = item.v as ReaderFocusMode">{{ item.l }}</button>
              </div>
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
      <n-drawer
        v-model:show="showDrawer"
        placement="left"
        :width="drawerTab === 'mindmap' ? 560 : 320"
        :theme="realBookDrawerTheme"
        :theme-overrides="realBookDrawerThemeOverrides"
        :trap-focus="!mindmapFullscreen"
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
          <ReaderMindmap
            v-else
            :root="chapterMindmap"
            :mode="aiMindmapResult ? 'ai' : 'local'"
            :loading="aiMindmapLoading"
            :error="aiMindmapError"
            :can-generate="canGenerateAiMindmap"
            @fullscreen="(on: boolean) => (mindmapFullscreen = on)"
            @select="jumpToTextAnchor"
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
        :theme="realBookDrawerTheme"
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
              <span class="ai-recall-hint">{{ chatRecallScope === 'book' ? '允许聊全书（追问后续会直接回答）' : '仅限已读进度（怕剧透就保持关）' }}</span>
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
                <div class="ai-settings-hint">打开：追问后续剧情会直接回答；关闭：只使用当前已读进度。</div>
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
        :theme="realBookDrawerTheme"
        :theme-overrides="realBookDrawerThemeOverrides"
      >
        <n-config-provider abstract :theme="realBookDrawerTheme" :theme-overrides="realBookDrawerThemeOverrides">
        <n-drawer-content :class="{ 'reader-drawer-realbook': isRealBook }" title="标记" closable>
          <n-button block secondary style="margin-bottom:12px" @click="showMap = true">书中地图</n-button>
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
              @keyup.enter="runSearch"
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

<style scoped>
.reader-wrap {
  /* 工具区跟随应用外观，正文纸色由阅读偏好独立控制。 */
  --r-bar-bg: var(--bar-bg);
  --r-line: var(--line);
  --r-muted: var(--muted);
  --r-surface: var(--surface-2);
  --r-hover: var(--hover);
  --r-focus: var(--focus);
  --r-panel-bg: var(--surface-2);
  /* 划线颜色：使用自定义高亮色与透明度；未自定义时回退到主题内置色。 */
  --hl-custom-bg: color-mix(in srgb, var(--hl-color) var(--hl-opacity), transparent);
  --hl-yellow-bg: var(--hl-custom-bg);
  --hl-green-bg: var(--hl-custom-bg);
  --hl-blue-bg: var(--hl-custom-bg);
  --hl-red-bg: var(--hl-custom-bg);
  --hl-purple-bg: var(--hl-custom-bg);
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: transparent;
  color: var(--text);
  transition: background var(--motion-duration) var(--motion-easing), color var(--motion-duration) var(--motion-easing);
}

.reader-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  height: 44px;
  border-bottom: 1px solid var(--r-line);
  background: var(--r-bar-bg);
  flex-shrink: 0;
}

.reader-book-title {
  font-size: 14px;
  color: var(--r-muted);
  flex: 1;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 12px;
}

.reader-progress-label {
  font-size: 12px;
  color: var(--r-muted);
  margin-right: 8px;
  white-space: nowrap;
}

.chapter-hint {
  text-align: center;
  color: var(--warning-text);
  padding: 0 8px 12px;
  font-size: 13px;
}

.reader-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.reader-controls {
  width: 160px;
  padding: 16px;
  border-right: 1px solid var(--r-line);
  background: var(--r-bar-bg);
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.control-label {
  font-size: 12px;
  color: var(--r-muted);
}

.key-hint {
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--r-line);
  line-height: 1.6;
}

.reader-content {
  flex: 1;
  overflow-y: auto;
  padding: 24px 32px;
  max-width: 800px;
  margin: 0 auto;
  background: var(--reader-paper);
  color: var(--reader-paper-text);
}

.reader-content::-webkit-scrollbar { width: 0; height: 0; }

.ch-title {
  /* 书页版式的章名：小一号、靠左、弱色，不抢正文 */
  font-size: 0.82em;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: color-mix(in srgb, var(--reader-paper-text) 52%, transparent);
  margin-bottom: 1.4em;
  text-align: left;
}

/* 真实书籍的书台容器：占满正文区，页面的排版与边距都由书台自己管。 */
.real-book-host {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* 书页样式下不再用装饰花符：章名只是一行弱色眉题。 */
.ch-title::after { content: none; }

.para {
  text-indent: 2em;
  margin: 0 0 0.5em;
}

.para-speaking {
  background: var(--speaking-bg);
  border-radius: 4px;
}

.para-unfocused { opacity: 0.4; }

/* 从引用角标跳回原文时闪一下目标段落：只动背景色，不碰高度/内边距/边框，
   否则正文会在闪烁的那 1.2 秒里跳动；不透明度收到透明就结束，不残留底色。 */
.para-flash {
  animation: para-flash 1.2s ease-out both;
  border-radius: 4px;
}
@keyframes para-flash {
  0% { background-color: color-mix(in srgb, var(--hit-bg) 55%, transparent); }
  70% { background-color: color-mix(in srgb, var(--hit-bg) 22%, transparent); }
  100% { background-color: transparent; }
}

:deep(mark.search-hit) {
  background: var(--hit-bg);
  color: var(--hit-text);
  border-radius: 3px;
  padding: 0 1px;
}

:deep(mark.hl-mark) {
  background: var(--hl-yellow-bg);
  color: inherit;
  border-radius: 3px;
  padding: 0 1px;
}

:deep(mark.hl-mark.hl-green) { background: var(--hl-green-bg); }
:deep(mark.hl-mark.hl-blue) { background: var(--hl-blue-bg); }
:deep(mark.hl-mark.hl-red) { background: var(--hl-red-bg); }
:deep(mark.hl-mark.hl-purple) { background: var(--hl-purple-bg); }

/*
 * 划词工具条：按 Sider 扩展注入的真实 DOM 规格复刻。
 * 实测取自 sider.ai 页面内 `[aria-label="询问AI"]` 所在的工具条：
 *   外层：absolute rounded-xl（圆角 12px），实测 191×30，text-sm
 *   内层：flex-center gap-1 p-[2px] overflow-hidden rounded-lg shadow-black-middle
 *         → gap 4px、padding 2px、圆角 8px
 *   按钮：p-0 rounded-lg，26×26；图标 viewBox 0 0 14 14，渲染 14×14px
 * 因此图标比截图目测的小，这是 Sider 的真实尺寸，不再按图片估。
 */
.sel-bar {
  position: fixed;
  z-index: 1000;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
  background: var(--popover-bg);
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(13, 15, 12, 0.12), 0 1px 2px rgba(13, 15, 12, 0.08);
}

.sel-bar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #2f3330;
  cursor: pointer;
}

.sel-bar-btn:hover { background: rgba(13, 15, 12, 0.06); }

.sel-bar-glyph {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* 翻译项的下拉箭头：与 Sider 一样贴着图标右侧，比主图标小一号。 */
.sel-bar-caret {
  width: 8px;
  height: 8px;
  margin-left: -1px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.7;
}

/* AI 项用品牌色，与其余单色图标区分开。 */
.sel-bar-btn-ai { color: #f2d887; }

.sel-bar-sep {
  width: 1px;
  height: 14px;
  margin: 0 1px;
  background: rgba(13, 15, 12, 0.1);
}

/* 点「⋯」后展开的竖向菜单：分组列表 + 底部说明。 */
.sel-menu {
  position: fixed;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  width: 268px;
  background: var(--popover-bg);
  border: 1px solid rgba(13, 15, 12, 0.08);
  border-radius: 14px;
  padding: 6px;
  box-shadow: 0 8px 28px rgba(13, 15, 12, 0.14), 0 2px 6px rgba(13, 15, 12, 0.06);
}

.sel-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--r-text);
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}

.sel-menu-item:hover { background: var(--popover-hover, rgba(127, 127, 127, 0.12)); }
.sel-menu-item:disabled { opacity: 0.45; cursor: default; }
/* 文稿类与 AI 类之间用上边框分段，不额外插一条元素。 */
.sel-menu-item-first-ai { margin-top: 5px; border-top: 1px solid rgba(13, 15, 12, 0.08); border-radius: 0 0 9px 9px; padding-top: 10px; }
.sel-menu-item-pinned .sel-menu-label { font-weight: 500; }
.sel-menu-icon { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; opacity: 0.72; }
.sel-menu-icon-fill { fill: #f2d887; stroke: none; opacity: 1; }
.sel-menu-label { flex: 1; }
.sel-menu-hint { color: var(--r-text-dim, rgba(127, 127, 127, 0.9)); font-size: 12px; }
/* 图钉：未钉住灰色描边，钉住填品牌紫，一眼能分辨。 */
.sel-menu-pin {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: none;
  margin-left: 4px;
  border-radius: 6px;
  color: rgba(13, 15, 12, 0.35);
  cursor: pointer;
}
.sel-menu-pin:hover { background: rgba(13, 15, 12, 0.06); color: rgba(13, 15, 12, 0.6); }
.sel-menu-pin svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.sel-menu-pin-on { color: #f2d887; }
.sel-menu-pin-on svg { fill: currentColor; stroke: none; }
/* 拖拽手柄：只出现在已钉住的项上，虚线点阵提示可拖。 */
.sel-menu-grip {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 20px;
  flex: none;
  color: rgba(13, 15, 12, 0.22);
  cursor: grab;
  /* 抓手上不做文字选择、不让触控手势抢走拖拽，拖拽期间光标才稳定在抓手上。 */
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
}
.sel-menu-grip:active { cursor: grabbing; }
.sel-menu-grip svg { width: 14px; height: 14px; }
.sel-menu-item-dragging { opacity: 0.4; }
/* 放置提示：用背景色而不是边框，避免与文稿/AI 分段线叠在一起。 */
.sel-menu-item-drop { background: rgba(242, 216, 135, 0.12); }
.sel-menu-divider { height: 1px; margin: 4px 6px; background: var(--r-line); }

/* 底部模型行：左侧模型选择器（可展开），右侧设置入口。 */
.sel-menu-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px solid rgba(13, 15, 12, 0.08);
}

.sel-model-picker {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--surface-3, rgba(127, 127, 127, 0.1));
  color: var(--r-text);
  font-size: 12.5px;
  cursor: pointer;
}
.sel-model-picker:hover { background: var(--surface-2, rgba(127, 127, 127, 0.14)); }
.sel-model-dot { color: #f2d887; font-size: 13px; line-height: 1; }
.sel-model-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 130px; }
.sel-model-caret { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; opacity: 0.6; }

.sel-menu-gear {
  display: inline-grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--r-muted);
  cursor: pointer;
}
.sel-menu-gear:hover { background: rgba(13, 15, 12, 0.06); color: var(--r-text); }
.sel-menu-gear svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }

/* 模型下拉：向上展开，避免被屏幕底边裁掉。 */
.sel-model-menu {
  position: absolute;
  left: 6px;
  right: 6px;
  bottom: 44px;
  padding: 5px;
  border: 1px solid rgba(13, 15, 12, 0.08);
  border-radius: 10px;
  background: var(--popover-bg);
  box-shadow: 0 8px 24px rgba(13, 15, 12, 0.16);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
/* 模型可能上百个：搜索框固定在上，列表自己滚。 */
.sel-model-search { flex: 0 0 auto; }
.sel-model-list {
  flex: 1 1 auto;
  min-height: 0;
  max-height: 240px;
  overflow-y: auto;
}
.sel-model-option {
  display: block;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--r-text);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.sel-model-option:hover { background: rgba(13, 15, 12, 0.06); }
.sel-model-option-on { color: #f2d887; font-weight: 600; }
.sel-model-hint { padding: 6px 9px 2px; color: var(--r-muted); font-size: 11px; line-height: 1.5; }
.sel-menu-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  padding: 6px 8px;
  border-top: 1px solid var(--r-line);
  color: var(--r-text-dim, rgba(127, 127, 127, 0.9));
  font-size: 12px;
}

/* 运行信息：默认折叠的一行，展开才是模型端点/已读截止/用量这类核对信息。 */
/* 状态条：一行就够。模型 + 已读边界常驻，其余收进面板。 */
.ai-status-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  margin-bottom: 8px;
  border: 1px solid var(--sider-pill-border);
  border-radius: 8px;
  background: var(--sider-status-bg);
  color: var(--r-text);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background 0.18s ease, border-color 0.18s ease;
}
.ai-status-bar:hover {
  border-color: rgba(242, 216, 135, 0.28);
  background: rgba(242, 216, 135, 0.1);
}
.ai-status-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #9fc88f;
  box-shadow: 0 0 0 2px rgba(159, 200, 143, 0.14);
}
.ai-status-dot.is-off {
  background: #e2c26b;
  box-shadow: 0 0 0 2px rgba(226, 194, 107, 0.14);
}
.ai-status-model {
  max-width: 42%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: var(--r-text);
}
.ai-status-sep { opacity: 0.35; }
.ai-status-read {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--r-muted);
}
.ai-status-toggle {
  flex: 0 0 auto;
  margin-left: auto;
  color: var(--sider-accent);
  font-size: 11px;
  font-weight: 600;
}

.ai-runtime-panel {
  margin: 0 0 10px;
  padding: 10px 12px;
  border: 1px solid var(--sider-pill-border);
  border-radius: 9px;
  background: var(--sider-pill-bg);
}
.ai-runtime-label {
  flex: 0 0 auto;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(242, 216, 135, 0.09);
  color: var(--sider-accent);
  font-size: 11px;
  font-weight: 600;
}
.ai-follow-box {
  margin: 8px 0;
  border: 1px solid var(--sider-pill-border);
  background: rgba(244, 235, 211, 0.025);
}
.ai-follow-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.ai-runtime-panel { flex: 0 0 auto; max-height: 45%; overflow-y: auto; }
.ai-runtime-panel .ai-assistant-heading { padding: 6px 0 4px; font-size: 12px; }
.ai-runtime-panel .ai-budget-status,
.ai-runtime-panel .ai-assistant-status,
.ai-runtime-panel .subtle { margin: 0 0 6px; }

.sider-shell {
  --r-text: #f4ebd3;
  --r-muted: rgba(244, 235, 211, 0.58);
  --r-text-dim: rgba(244, 235, 211, 0.72);
  --r-surface: #211d17;
  --r-line: rgba(242, 216, 135, 0.13);
  --r-focus: #f2d887;
  --sider-bg: #181612;
  --sider-card-bg: #181612;
  --sider-card-border: rgba(242, 216, 135, 0.12);
  --sider-pill-bg: rgba(244, 235, 211, 0.045);
  --sider-pill-border: rgba(242, 216, 135, 0.1);
  --sider-status-bg: rgba(242, 216, 135, 0.06);
  --sider-input-border: rgba(242, 216, 135, 0.18);
  --sider-accent: #f2d887;
  --sider-accent-hover: #f6e3a8;
  --sider-accent-soft: rgba(242, 216, 135, 0.12);
  display: flex;
  align-items: stretch;
  flex: 1 1 0%;
  height: 100%;
  min-height: 0;
  margin: 0;
  padding: 0 0 8px;
  border-left: 1px solid rgba(242, 216, 135, 0.08);
  background: var(--sider-bg);
  color: var(--r-text);
  overflow: hidden;
  box-sizing: border-box;
}
.sider-main {
  flex: 1 1 0%;
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 6px 14px 10px;
  background: transparent;
  overflow: hidden;
  box-sizing: border-box;
}
.sider-qa-pane {
  flex: 1 1 0%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
[data-ai-pane="recap"],
[data-ai-pane="memory"],
[data-ai-pane="notes"],
[data-ai-pane="output"] {
  flex: 1 1 0%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 4px;
}
.sider-bottom-dock {
  flex: 0 0 auto;
  margin-top: 0;
  padding-top: 8px;
}

.sider-rail {
  flex: 0 0 56px;
  width: 56px;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 6px 4px 10px;
  border-left: 1px solid var(--sider-card-border);
  background: rgba(244, 235, 211, 0.018);
  user-select: none;
  overflow: hidden;
  box-sizing: border-box;
}
.ai-top-switch {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}
.ai-top-switch button {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 46px;
  padding: 5px 2px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--r-muted);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  transition: color 0.16s ease, background 0.16s ease;
}
.sider-rail-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 28px;
  border-radius: 7px;
  color: inherit;
  transition: background 0.16s ease, color 0.16s ease;
}
.sider-rail-icon svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-top-switch button:hover:not(.is-on) {
  color: var(--r-text);
}
.ai-top-switch button:hover:not(.is-on) .sider-rail-icon {
  background: rgba(244, 235, 211, 0.06);
}
.ai-top-switch button.is-on {
  color: var(--sider-accent);
  font-weight: 600;
}
.ai-top-switch button.is-on .sider-rail-icon {
  background: var(--sider-accent-soft);
  color: var(--sider-accent);
}

.sider-rail-divider {
  width: 22px;
  height: 1px;
  margin: 10px 0;
  background: var(--sider-card-border);
}
.sider-rail-tools {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.sider-rail-bottom {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding-top: 10px;
}
.sider-rail-tool {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  color: var(--r-muted);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.sider-rail-tool svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.sider-rail-tool:hover,
.sider-rail-tool.is-active {
  background: var(--sider-accent-soft);
  color: var(--sider-accent);
}
.sider-rail-orb {
  width: 18px;
  height: 18px;
  border: 4px solid rgba(242, 216, 135, 0.16);
  border-radius: 50%;
  background: var(--sider-accent);
  box-sizing: border-box;
  cursor: pointer;
  transition: border-color 0.15s ease, transform 0.15s ease;
}
.sider-rail-orb:hover {
  border-color: rgba(242, 216, 135, 0.28);
  transform: scale(1.08);
}

/* 各页签顶部工具栏：极简浅灰底 */
.ai-pane-toolbar {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  margin-bottom: 9px;
  border-radius: 8px;
  border: 1px solid var(--sider-pill-border);
  background: var(--sider-pill-bg);
}
.ai-pane-toolbar.is-memory-bar :deep(.n-input) {
  flex: 1 1 160px;
}
/* 划词行内问答卡：挂在选区下方的小窗，比侧栏轻，一问一答不占屏幕。 */
.inline-ask {
  position: fixed;
  z-index: 1002;
  display: flex;
  flex-direction: column;
  max-height: min(60vh, 520px);
  border: 1px solid rgba(13, 15, 12, 0.1);
  border-radius: 14px;
  background: var(--popover-bg);
  box-shadow: 0 12px 32px rgba(13, 15, 12, 0.18), 0 2px 8px rgba(13, 15, 12, 0.08);
  overflow: hidden;
}

.inline-ask-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px 6px;
}

.inline-ask-title { font-size: 13px; font-weight: 600; }
.inline-ask-subject {
  flex: 1;
  min-width: 0;
  color: var(--r-muted);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.inline-ask-icon {
  display: inline-grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--r-muted);
  cursor: pointer;
}
.inline-ask-icon:hover { background: rgba(13, 15, 12, 0.06); color: var(--r-text); }
.inline-ask-icon svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }

.inline-ask-input {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  margin: 0 8px;
  padding: 4px 4px 4px 8px;
  border: 1px solid var(--r-line);
  border-radius: 10px;
  background: var(--card);
}
.inline-ask-input :deep(.n-input),
.inline-ask-input :deep(.n-input .n-input__border),
.inline-ask-input :deep(.n-input .n-input__state-border) { border: 0 !important; box-shadow: none !important; background: transparent !important; }

.inline-ask-send {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #f2d887;
  cursor: pointer;
}
.inline-ask-send:hover:not(:disabled) { background: rgba(242, 216, 135, 0.1); }
.inline-ask-send:disabled { opacity: 0.4; cursor: default; }
.inline-ask-send svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

.inline-ask-error { margin: 6px 10px 0; color: var(--danger); font-size: 12px; }

.inline-ask-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  margin: 8px 10px 0;
}
.inline-ask-answer { color: var(--r-text); font-size: 13px; line-height: 1.65; white-space: pre-wrap; }
.inline-ask-caret { color: #f2d887; }

/* ── 回答的 Markdown 排版：模型常返回 `**用法**`、有序列表、代码块，要真正显示成格式。 */
.md-body { font-size: 13px; line-height: 1.75; white-space: normal; }
.md-body > :first-child { margin-top: 0; }
.md-body > :last-child { margin-bottom: 0; }
.md-body p { margin: 0 0 8px; }
.md-body h1, .md-body h2, .md-body h3, .md-body h4, .md-body h5, .md-body h6 {
  margin: 12px 0 6px;
  font-weight: 600;
  line-height: 1.4;
}
.md-body h1 { font-size: 16px; }
.md-body h2 { font-size: 14.5px; }
.md-body h3 { font-size: 13.5px; }
.md-body h4, .md-body h5, .md-body h6 { font-size: 13px; }
.md-body ul, .md-body ol { margin: 0 0 8px; padding-left: 1.4em; }
.md-body li { margin: 2px 0; }
.md-body li > p { margin: 4px 0 0; }
.md-body li > ul, .md-body li > ol { margin: 2px 0 0; }
.md-body strong { font-weight: 600; }
.md-body em { font-style: italic; }
.md-body del { text-decoration: line-through; opacity: 0.7; }
.md-body a { color: #f2d887; text-decoration: none; }
.md-body a:hover { text-decoration: underline; }
.md-body code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--surface-3, rgba(127, 127, 127, 0.12));
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
}
.md-body .md-pre {
  position: relative;
  margin: 0 0 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--surface-3, rgba(127, 127, 127, 0.1));
  overflow-x: auto;
  white-space: pre;
}
.md-body .md-pre[data-lang]::before {
  content: attr(data-lang);
  float: right;
  margin-left: 8px;
  color: var(--r-muted);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 10px;
  line-height: 1.2;
  text-transform: uppercase;
  user-select: none;
}
.md-body .md-pre code { padding: 0; background: none; font-size: 12px; line-height: 1.6; }
.md-body blockquote {
  margin: 0 0 8px;
  padding: 2px 0 2px 10px;
  border-left: 2px solid var(--r-line);
  color: var(--r-muted);
}
.md-body hr { margin: 10px 0; border: 0; border-top: 1px solid var(--r-line); }
.md-body .md-table-wrap { margin: 0 0 8px; overflow-x: auto; }
.md-body table { border-collapse: collapse; font-size: 12.5px; }
.md-body th, .md-body td { padding: 4px 8px; border: 1px solid var(--r-line); text-align: left; }
.md-body th { background: var(--surface-3, rgba(127, 127, 127, 0.08)); font-weight: 600; }
.md-body .md-check { margin-right: 4px; }
.md-body .md-image-alt { color: var(--r-muted); font-size: 12px; }
.md-body .md-footnote-ref { margin: 0 1px; color: #f2d887; font-size: 11px; line-height: 1; }
.md-body .md-footnote-def {
  display: flex;
  gap: 6px;
  margin: 4px 0;
  color: var(--r-muted);
  font-size: 12px;
  line-height: 1.6;
}
.md-body .md-footnote-label { flex: none; font-weight: 600; }

.inline-ask-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
  padding: 6px 10px 8px;
  border-top: 1px solid rgba(13, 15, 12, 0.06);
}

/* 「在侧边栏中继续」：品牌色胶囊，与 Sider 那个入口同位置同分量。 */
.inline-ask-continue {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 0;
  border-radius: 999px;
  background: rgba(242, 216, 135, 0.12);
  color: #f2d887;
  font-size: 12.5px;
  cursor: pointer;
}
.inline-ask-continue:hover:not(:disabled) { background: rgba(242, 216, 135, 0.18); }
.inline-ask-continue:disabled { opacity: 0.5; cursor: default; }
.inline-ask-dot { font-size: 12px; }
.inline-ask-tools { display: flex; align-items: center; gap: 2px; }

.chat-tool-activity {
  align-self: flex-start;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.12);
  color: var(--r-text-dim, rgba(127, 127, 127, 0.9));
  font-size: 12px;
}

.popup-scale-enter-active,
.popup-scale-leave-active {
  transition: opacity 0.15s cubic-bezier(0.4, 0, 0.2, 1),
              transform 0.15s cubic-bezier(0.4, 0, 0.2, 1);
}

.popup-scale-enter-from,
.popup-scale-leave-to {
  opacity: 0;
  transform: scale(0.95);
}

.popup-scale-enter-to,
.popup-scale-leave-from {
  opacity: 1;
  transform: scale(1);
}

.direct-note-editor {
  position: fixed;
  z-index: 1001;
  width: min(340px, calc(100vw - 16px));
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--r-line);
  border-radius: var(--radius-overlay);
  background: var(--popover-bg);
  box-shadow: var(--shadow-overlay);
}
.direct-note-excerpt {
  max-height: 72px;
  overflow: auto;
  padding: 8px;
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--r-muted);
  font-size: 12px;
  line-height: 1.5;
}

.inline-note-editor {
  position: fixed;
  z-index: 1002;
  width: min(360px, calc(100vw - 24px));
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--r-line);
  border-radius: var(--radius-overlay);
  background: var(--popover-bg);
  box-shadow: var(--shadow-overlay);
}

.inline-note-error {
  margin: 0;
  color: var(--error-color);
  font-size: 12px;
  line-height: 1.5;
}

.mark-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* #tag 聚类视图：分组之间靠间距分隔，标题只用小号弱色文字，不与标记正文争层级。 */
.mark-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mark-group + .mark-group {
  margin-top: 14px;
}

.mark-group-title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
  color: var(--r-muted);
}

.mark-group-count {
  font-size: 11px;
  padding: 0 5px;
  border: 1px solid var(--r-line);
  border-radius: 999px;
}

.mark-row {
  border: 1px solid var(--r-line);
  border-radius: var(--radius-control);
  padding: 8px 10px;
}

/* 颜色选择器只出现在划线上（书签不渲染底色）；色块本身就是图例，不再另加标签文字。 */
.mark-colors {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}

.mark-color-option {
  width: 16px;
  height: 16px;
  padding: 0;
  border: 1px solid var(--r-line);
  border-radius: 50%;
  cursor: pointer;
}

.mark-color-option.swatch-yellow { background: var(--hl-yellow-bg); }
.mark-color-option.swatch-green { background: var(--hl-green-bg); }
.mark-color-option.swatch-blue { background: var(--hl-blue-bg); }
.mark-color-option.swatch-red { background: var(--hl-red-bg); }
.mark-color-option.swatch-purple { background: var(--hl-purple-bg); }

.mark-color-option.active {
  border-color: transparent;
  box-shadow: 0 0 0 2px var(--r-focus);
}

.mark-color-option:focus-visible {
  outline: 2px solid var(--r-focus);
  outline-offset: 2px;
}

.mark-main {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  font-size: 13px;
}

.mark-icon {
  font-size: 12px;
}

.mark-chapter {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mark-lost {
  font-size: 11px;
  color: var(--danger);
}

.mark-excerpt {
  font-size: 12px;
  color: var(--r-muted);
  margin-top: 4px;
  line-height: 1.5;
  cursor: pointer;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.mark-note {
  font-size: 12px;
  color: var(--note-accent);
  margin-top: 4px;
  cursor: pointer;
}

/* 手写字体用于批注预览；系统缺字体时自然回退到浏览器默认字体。 */
.mark-note.handwriting-kai { font-family: 'KaiTi', '楷体', serif; }
.mark-note.handwriting-xingshu { font-family: 'STXingkai', '华文行楷', 'KaiTi', serif; }

.mark-note-source {
  display: inline-block;
  margin-right: 4px;
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: 3px;
  font-size: 10px;
  line-height: 14px;
  opacity: 0.7;
}

.mark-note-edit {
  margin-top: 6px;
}

.mark-actions {
  display: flex;
  gap: 4px;
  margin-top: 4px;
}

.hit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.hit-title {
  font-size: 13px;
  font-weight: 600;
}

.hit-excerpt {
  font-size: 12px;
  color: var(--r-muted);
  margin-top: 4px;
  line-height: 1.5;
}

.loading-hint {
  text-align: center;
  color: var(--r-muted);
  padding: 40px;
}

.chapter-error {
  text-align: center;
  color: var(--danger);
  padding: 16px 8px 24px;
}

.reader-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 8px 16px;
  border-top: 1px solid var(--r-line);
  background: var(--r-bar-bg);
  flex-shrink: 0;
}

.ch-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 0;
  font-size: 14px;
}

.ch-item.active {
  color: var(--active-chapter);
  font-weight: 600;
}

/* 底片也用字色半透明：浅底深字、暗底浅字都成立，不会出现「浅底 + 浅字」 */
/* 目录虚拟滚动：外层只负责滚动，内层按「行数 × 行高」撑出整本目录的高度，
   渲染窗口用 translateY 定位到当前视口起点。 */
.catalog-scroll {
  max-height: calc(100vh - 200px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.catalog-spacer {
  position: relative;
}

.catalog-row {
  height: 40px;
  overflow: hidden;
}

.catalog-row .ch-item {
  height: 40px;
  box-sizing: border-box;
  cursor: pointer;
}

.catalog-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-right: 8px;
}

.drawer-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 12px;
  padding: 3px;
  border-radius: 8px;
  background: color-mix(in srgb, currentColor 10%, transparent);
}

.drawer-tab {
  flex: 1;
  border: 0;
  border-radius: 6px;
  padding: 5px 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

/* 选中页签不再刷成实心白药丸：浅色主题下 --r-bar-bg 是白色，可抽屉在深色皮肤 / 真实书籍里是暗底，
   奶油白字落在白底上对比度只有 1.1:1（实测）。改用当前字色的半透明底色，浅底深字、暗底浅字都成立。 */
.drawer-tab.active {
  background: color-mix(in srgb, currentColor 14%, transparent);
  font-weight: 600;
}

.drawer-tab:focus-visible {
  outline: 2px solid var(--r-focus, #2f7fd0);
  outline-offset: 2px;
}

/* 真实书籍的暗色目录 / 标记抽屉：两个手写控件原来吃的是应用浅色变量
   （.drawer-tab.active 刷 --r-bar-bg、次级文字用 --r-muted），暗底上会变成
   白药丸配浅字、或深灰字看不清。这里显式换回奶油白低亮度。 */
.reader-drawer-realbook .drawer-tabs { background: rgba(244, 235, 211, 0.08); }
.reader-drawer-realbook .drawer-tab.active { background: rgba(244, 235, 211, 0.16); color: #f2d887; }
.reader-drawer-realbook .ch-item.active { color: #f2d887; }
.reader-drawer-realbook .mark-excerpt,
.reader-drawer-realbook .mark-group-title,
.reader-drawer-realbook .control-label { color: rgba(244, 235, 211, 0.58); }

.ai-budget-status {
  margin-bottom: 12px;
  padding: 12px 14px;
  border: 1px solid rgba(242, 216, 135, 0.2);
  border-radius: 12px;
  background: linear-gradient(145deg, rgba(242, 216, 135, 0.08), rgba(226, 194, 107, 0.05));
  font-size: 12px;
  line-height: 1.6;
}

.resume-card-panel {
  border-color: rgba(226, 194, 107, 0.28);
  background: linear-gradient(150deg, rgba(226, 194, 107, 0.11), rgba(242, 216, 135, 0.07) 55%, rgba(245, 158, 11, 0.05));
}
.resume-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.resume-group {
  margin-top: 8px;
  padding-left: 8px;
  border-left: 3px solid #e2c26b;
}
.resume-group.is-group-0 { border-left-color: #e2c26b; }
.resume-group.is-group-0 .resume-group-title { color: #f2d887; }
.resume-group.is-group-1 { border-left-color: #d99378; }
.resume-group.is-group-1 .resume-group-title { color: #ef9a86; }
.resume-group.is-group-2 { border-left-color: #f59e0b; }
.resume-group.is-group-2 .resume-group-title { color: #d97706; }

.ai-result {
  white-space: pre-wrap;
  line-height: 1.8;
  font-size: 14px;
  padding: 12px 14px;
  border-radius: 14px;
}
.recap-story-card {
  border: 1px solid rgba(226, 194, 107, 0.25);
  background: linear-gradient(160deg, rgba(226, 194, 107, 0.1), rgba(242, 216, 135, 0.06) 52%, rgba(217, 147, 120, 0.04));
  box-shadow: 0 6px 18px rgba(226, 194, 107, 0.07);
}
.notes-result-card {
  border: 1px solid rgba(245, 158, 11, 0.28);
  background: linear-gradient(160deg, rgba(245, 158, 11, 0.11), rgba(249, 115, 22, 0.06) 52%, rgba(217, 147, 120, 0.04));
  box-shadow: 0 6px 18px rgba(245, 158, 11, 0.07);
}
.output-result-card,
.is-output-head {
  border: 1px solid rgba(217, 147, 120, 0.26);
  background: linear-gradient(160deg, rgba(217, 147, 120, 0.1), rgba(242, 216, 135, 0.06));
}

.ai-assistant-heading {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
  color: var(--r-muted);
}

.ai-assistant-status,
.ai-save-warning {
  margin-bottom: 8px;
  padding: 8px 12px;
  border: 1px solid rgba(242, 216, 135, 0.24);
  border-radius: 10px;
  background: linear-gradient(90deg, rgba(242, 216, 135, 0.12), rgba(226, 194, 107, 0.08));
  color: var(--r-text);
  font-size: 12px;
}

.ai-save-warning {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-color: rgba(245, 158, 11, 0.35);
  background: linear-gradient(90deg, rgba(245, 158, 11, 0.14), rgba(239, 154, 134, 0.08));
}

/* 关系图与时间线：双色暖调折叠卡片 */
.memory-graph-panel {
  padding: 12px;
  border: 1px solid rgba(226, 194, 107, 0.28);
  border-radius: 12px;
  background: linear-gradient(145deg, rgba(226, 194, 107, 0.11), rgba(185, 199, 154, 0.07));
  box-shadow: 0 4px 14px rgba(226, 194, 107, 0.06);
}

.memory-graph-panel-summary {
  cursor: pointer;
  color: #f2d887;
  font-size: 13px;
  font-weight: 600;
}

.memory-graph-panel-summary:focus-visible {
  outline: 2px solid var(--active-chapter);
  outline-offset: 2px;
}
.memory-graph-progress {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0 0;
  color: var(--r-muted);
  font-size: 12px;
}
.memory-graph-progress-label {
  white-space: nowrap;
}
.memory-graph-range {
  flex: 0 0 120px;
  width: 120px;
  height: 14px;
  margin: 0;
  accent-color: #e2c26b;
}
.memory-graph-progress-title {
  flex: 1 1 60px;
  min-width: 0;
  overflow: hidden;
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.memory-timeline {
  border-color: rgba(242, 216, 135, 0.28);
  background: linear-gradient(145deg, rgba(242, 216, 135, 0.11), rgba(217, 147, 120, 0.06));
}
.memory-timeline > summary strong {
  color: #f2d887;
}

/* 四类记忆专属暖色：人物（黄铜）、关系（鼠尾草绿）、伏笔（琥珀金）、事件（陶土橙） */
.memory-section {
  --mem-accent: #f2d887;
  --mem-bg-start: rgba(242, 216, 135, 0.1);
  --mem-bg-end: rgba(242, 216, 135, 0.04);
  --mem-border: rgba(242, 216, 135, 0.25);
}
.memory-section.is-characters {
  --mem-accent: #f2d887;
  --mem-bg-start: rgba(242, 216, 135, 0.11);
  --mem-bg-end: rgba(185, 199, 154, 0.04);
  --mem-border: rgba(242, 216, 135, 0.26);
}
.memory-section.is-relations {
  --mem-accent: #b9c79a;
  --mem-bg-start: rgba(185, 199, 154, 0.11);
  --mem-bg-end: rgba(226, 194, 107, 0.04);
  --mem-border: rgba(185, 199, 154, 0.26);
}
.memory-section.is-foreshadows {
  --mem-accent: #d8b365;
  --mem-bg-start: rgba(216, 179, 101, 0.12);
  --mem-bg-end: rgba(239, 154, 134, 0.04);
  --mem-border: rgba(216, 179, 101, 0.28);
}
.memory-section.is-events {
  --mem-accent: #ef9a86;
  --mem-bg-start: rgba(217, 147, 120, 0.11);
  --mem-bg-end: rgba(239, 154, 134, 0.04);
  --mem-border: rgba(217, 147, 120, 0.26);
}

.sider-shell :deep(.memory-graph) {
  --mg-slot-0: #c69a5b;
  --mg-slot-1: #8f9f7b;
  --mg-slot-2: #d3b264;
  --mg-slot-3: #a96f53;
}

.memory-section h3 {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 12px 0 8px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--mem-bg-start);
  color: var(--mem-accent);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.03em;
}
.memory-section h3::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--mem-accent);
}

.memory-item {
  padding: 10px 12px;
  margin-bottom: 8px;
  border: 1px solid var(--mem-border, rgba(242, 216, 135, 0.22));
  border-left: 3px solid var(--mem-accent, #f2d887);
  border-radius: 10px;
  background: linear-gradient(135deg, var(--mem-bg-start, rgba(242, 216, 135, 0.08)), var(--mem-bg-end, rgba(226, 194, 107, 0.03)));
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.memory-item:hover {
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.07);
}

.memory-item summary {
  cursor: pointer;
  font-weight: 600;
}

.memory-item summary:focus-visible {
  outline: 2px solid var(--active-chapter);
  outline-offset: 2px;
}

.notes-archive strong {
  display: inline-block;
  margin: 12px 0 6px;
  padding: 2px 10px;
  border-radius: 999px;
  background: rgba(226, 194, 107, 0.12);
  color: #f2d887;
  font-size: 12px;
}

.notes-archive-item {
  padding: 10px 12px;
  margin-bottom: 8px;
  border: 1px solid rgba(226, 194, 107, 0.24);
  border-left: 3px solid #e2c26b;
  border-radius: 10px;
  background: linear-gradient(135deg, rgba(226, 194, 107, 0.09), rgba(242, 216, 135, 0.04));
}
.notes-archive-item.is-wordbook-card {
  border-color: rgba(217, 147, 120, 0.25);
  border-left-color: #d99378;
  background: linear-gradient(135deg, rgba(217, 147, 120, 0.09), rgba(245, 158, 11, 0.05));
}

.notes-archive-item summary {
  cursor: pointer;
  font-weight: 600;
}

.notes-archive-item summary:focus-visible {
  outline: 2px solid var(--active-chapter);
  outline-offset: 2px;
}

.notes-archive-item p {
  margin: 6px 0;
  white-space: pre-wrap;
}

.wordbook > strong {
  display: inline-block;
  margin: 12px 0 6px;
  padding: 2px 10px;
  border-radius: 999px;
  background: rgba(217, 147, 120, 0.12);
  color: #e2c26b;
  font-size: 12px;
}

.wordbook-list {
  margin: 8px 0 0;
  padding-left: 18px;
  list-style: disc;
}

.wordbook-list li {
  margin-bottom: 10px;
}

.wordbook-list p {
  margin: 4px 0 0;
  white-space: pre-wrap;
}

.wordbook-term {
  margin-right: 6px;
  padding: 2px 8px;
  border: 1px solid rgba(217, 147, 120, 0.28);
  border-radius: 6px;
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(217, 147, 120, 0.14));
  color: #f2d887;
  font: inherit;
  font-weight: 600;
  text-align: left;
  white-space: pre-wrap;
  cursor: pointer;
}

.wordbook-term:hover {
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.26), rgba(217, 147, 120, 0.22));
}

.wordbook-term:focus-visible {
  outline: 2px solid var(--r-focus);
  outline-offset: 2px;
}

/* 「真名未揭晓」是提示不是警告：用中性灰，别和存疑/待复核抢注意力。 */
.memory-reveal-tag {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: 999px;
  background: rgba(120, 128, 112, 0.14);
  color: #6b7264;
  font-size: 11px;
  font-weight: 600;
}

.memory-accuracy-tag {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.2), rgba(239, 154, 134, 0.14));
  color: #d97706;
  font-size: 11px;
  font-weight: 600;
}

.memory-item p {
  margin: 6px 0;
  white-space: pre-wrap;
}

.memory-source {
  display: block;
  width: 100%;
  margin: 6px 0;
  padding: 7px 10px;
  border: 1px solid rgba(242, 216, 135, 0.18);
  border-left: 3px solid #f2d887;
  border-radius: 8px;
  background: linear-gradient(90deg, rgba(242, 216, 135, 0.1), rgba(226, 194, 107, 0.05));
  color: var(--r-text);
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  text-align: left;
  white-space: pre-wrap;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.memory-source:hover {
  border-color: rgba(242, 216, 135, 0.4);
  background: linear-gradient(90deg, rgba(242, 216, 135, 0.18), rgba(226, 194, 107, 0.1));
}
.memory-source:focus-visible { outline: 2px solid var(--active-chapter); outline-offset: 2px; }

.chat-messages {
  flex: 1 1 0%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 8px 4px 12px 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  scrollbar-gutter: stable;
}

.chat-msg {
  display: flex;
  padding: 0 8px;
}

.chat-msg.user {
  justify-content: flex-end;
}

.chat-msg.assistant {
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 6px;
}
/* 可信度徽标：带翡翠绿与琥珀金色彩胶囊 */
.chat-verify {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--r-muted);
  background: rgba(127, 127, 127, 0.1);
}
.chat-verify.is-verified {
  color: #9fc88f;
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(226, 194, 107, 0.1));
  border: 1px solid rgba(16, 185, 129, 0.3);
}
.chat-verify.is-partial {
  color: #d97706;
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(249, 115, 22, 0.1));
  border: 1px solid rgba(245, 158, 11, 0.3);
}
.chat-verify.is-not_run,
.chat-verify.is-disabled {
  color: var(--r-muted);
}
.chat-scope-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  color: #f2d887;
  background: rgba(185, 199, 154, 0.1);
  border: 1px solid rgba(185, 199, 154, 0.22);
}
.chat-evidence {
  width: 90%;
  padding: 8px 12px;
  border: 1px solid rgba(226, 194, 107, 0.24);
  border-left: 3px solid #e2c26b;
  border-radius: 10px;
  background: linear-gradient(135deg, rgba(226, 194, 107, 0.1), rgba(16, 185, 129, 0.05));
  color: var(--r-text);
  font-size: 12px;
}

.chat-evidence > summary,
.chat-steps > summary {
  display: flex;
  align-items: center;
  gap: 4px;
  font-weight: 600;
  list-style: none;
  cursor: pointer;
}
.chat-evidence > summary { color: #f2d887; }
.chat-steps > summary { color: #f2d887; }
.chat-evidence > summary::-webkit-details-marker,
.chat-steps > summary::-webkit-details-marker { display: none; }
.chat-evidence > summary::after,
.chat-steps > summary::after { content: '⌄'; margin-left: auto; opacity: 0.7; }
.chat-evidence[open] > summary::after,
.chat-steps[open] > summary::after { content: '⌃'; }
.chat-evidence > summary:hover,
.chat-steps > summary:hover { opacity: 0.85; }

.chat-legacy {
  color: var(--r-muted);
  font-size: 12px;
}

.chat-bubble {
  max-width: 88%;
  padding: 10px 14px;
  border-radius: 16px;
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
}

.chat-msg.user .chat-bubble {
  background: linear-gradient(135deg, #d8bd73, #f2d887 55%, #b9c79a);
  color: #ffffff;
  border-bottom-right-radius: 4px;
  box-shadow: 0 6px 18px rgba(242, 216, 135, 0.28);
}

.chat-msg.assistant .chat-bubble {
  background: linear-gradient(160deg, rgba(242, 216, 135, 0.09), rgba(226, 194, 107, 0.05) 48%, var(--bubble-ai-bg, rgba(255, 255, 255, 0.9)));
  border: 1px solid rgba(242, 216, 135, 0.24);
  color: var(--bubble-ai-text);
  border-bottom-left-radius: 4px;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.06);
}

.chat-claim { margin: 0 0 5px; }
.chat-claim:last-child { margin-bottom: 0; }

/* 行内角标：暖 brass 小胶囊 */
.chat-cite {
  margin-left: 3px;
  padding: 1px 5px;
  border: 1px solid rgba(242, 216, 135, 0.28);
  border-radius: 6px;
  background: linear-gradient(135deg, rgba(242, 216, 135, 0.16), rgba(226, 194, 107, 0.12));
  color: #f6e3a8;
  font: inherit;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.2;
  vertical-align: super;
  cursor: pointer;
  transition: background 0.15s ease, transform 0.15s ease;
}
.chat-cite:hover:not(:disabled) {
  background: linear-gradient(135deg, rgba(242, 216, 135, 0.28), rgba(226, 194, 107, 0.22));
}
.chat-cite:disabled { opacity: 0.5; cursor: default; }

.chat-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  opacity: 0.72;
  transition: opacity 0.15s ease;
}
.chat-msg.assistant:hover .chat-actions,
.chat-actions:focus-within { opacity: 1; }
.chat-actions .chat-chip { padding: 2px 9px; font-size: 11px; }

.chat-steps {
  width: 90%;
  padding: 6px 10px;
  border: 1px solid rgba(242, 216, 135, 0.24);
  border-left: 3px solid #f2d887;
  border-radius: 10px;
  background: linear-gradient(135deg, rgba(242, 216, 135, 0.11), rgba(226, 194, 107, 0.05));
  color: var(--r-text);
  font-size: 12px;
}
.chat-steps ol { margin: 4px 0 0; padding-left: 18px; }
.chat-steps li { line-height: 1.6; }
.chat-steps li.is-running { color: #f2d887; font-weight: 600; }
.chat-steps li.is-done { opacity: 0.72; }
.chat-steps li.is-error { color: #ef9a86; font-weight: 600; }

/* ── Sider 极简居中欢迎舱 + 深色横幅 + 药丸快捷卡 + 悬浮输入坞 ─────────── */

.sider-welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin: auto;
  width: 100%;
  max-width: 420px;
  padding: 20px 8px 18px;
  background: transparent;
  border: 0;
  box-shadow: none;
  text-align: center;
}

.sider-welcome-logo {
  display: grid;
  place-items: center;
  width: 72px;
  height: 72px;
  filter: drop-shadow(0 10px 20px rgba(242, 216, 135, 0.24));
}
.sider-welcome-logo svg {
  width: 72px;
  height: 72px;
}

.sider-welcome h3 {
  margin: 4px 0 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--r-text, #1f2329);
  letter-spacing: -0.01em;
}
.sider-welcome p {
  margin: 0;
  max-width: 380px;
  color: var(--r-muted, #646a73);
  font-size: 12.5px;
  line-height: 1.55;
}


.sider-welcome-grid {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 9px;
  width: 100%;
  max-width: 400px;
  margin-top: 4px;
}

.sider-welcome-card {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 15px;
  border: 1px solid var(--sider-pill-border, rgba(15, 23, 42, 0.06));
  border-radius: 999px;
  background: var(--sider-pill-bg, #f6f7f9);
  color: var(--r-text, #1f2329);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease;
}
.sider-pill-icon {
  width: 15px;
  height: 15px;
  flex: 0 0 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.78;
}
.sider-welcome-card:hover {
  border-color: rgba(242, 216, 135, 0.32);
  background: rgba(242, 216, 135, 0.08);
  color: #f6e3a8;
  transform: translateY(-1px);
}

.chat-chip {
  padding: 4px 12px;
  border: 1px solid var(--sider-pill-border, rgba(15, 23, 42, 0.08));
  border-radius: 999px;
  background: var(--sider-pill-bg, #f6f7f9);
  color: var(--r-muted, #646a73);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.15s ease;
}
.chat-chip:hover:not(:disabled) {
  color: #f6e3a8;
  border-color: rgba(242, 216, 135, 0.35);
  background: rgba(242, 216, 135, 0.08);
}
.chat-chip:disabled { opacity: 0.45; cursor: default; }
.chat-chip-on {
  color: #f6e3a8;
  border-color: rgba(242, 216, 135, 0.32);
  background: rgba(242, 216, 135, 0.12);
  font-weight: 600;
}

.sider-composer {
  display: flex;
  flex-direction: column;
  width: 100%;
  border: 1px solid var(--sider-input-border, rgba(15, 23, 42, 0.11));
  border-radius: 16px;
  background: var(--sider-card-bg, #ffffff);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.03);
  overflow: hidden;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}
.sider-composer:focus-within {
  border-color: rgba(242, 216, 135, 0.48);
  box-shadow: 0 4px 18px rgba(242, 216, 135, 0.11);
}

.sider-composer :deep(.n-input),
.sider-composer :deep(.n-input:focus-within),
.sider-composer :deep(.n-input .n-input-wrapper),
.sider-composer :deep(.n-input .n-input__textarea),
.sider-composer :deep(.n-input .n-input__textarea-el),
.sider-composer :deep(.n-input .n-input__border),
.sider-composer :deep(.n-input .n-input__state-border) {
  --n-color: transparent !important;
  --n-color-focus: transparent !important;
  --n-color-disabled: transparent !important;
  --n-border: 0 !important;
  --n-border-hover: 0 !important;
  --n-border-focus: 0 !important;
  --n-border-disabled: 0 !important;
  --n-box-shadow-focus: none !important;
  --n-caret-color: #f2d887 !important;
  border: 0 !important;
  box-shadow: none !important;
  background: transparent !important;
  outline: none !important;
}

.sider-composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 12px 10px;
}

.sider-composer-chips { display: flex; align-items: center; gap: 6px; }
.sider-composer-send { display: flex; align-items: center; gap: 8px; }

.sider-main :deep(.n-button--primary-type) {
  --n-color: #f2d887 !important;
  --n-color-hover: #f6e3a8 !important;
  --n-color-pressed: #e6c96f !important;
  --n-color-focus: #f6e3a8 !important;
  --n-color-disabled: #6f6246 !important;
  --n-border: 1px solid #f2d887 !important;
  --n-border-hover: 1px solid #f6e3a8 !important;
  --n-border-pressed: 1px solid #e6c96f !important;
  --n-border-focus: 1px solid #f6e3a8 !important;
  --n-border-disabled: 1px solid #6f6246 !important;
  --n-border-radius: 999px !important;
  border-radius: 999px !important;
  font-weight: 600;
}

/* Sider 输入框上方的 Fusion 胶囊会话选择 + 右侧暖色「+ 新会话」栏 */
.chat-threads {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0 8px;
  margin-bottom: 0;
  border: 0;
  background: transparent;
}
.sider-fusion-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px 2px 7px;
  border-radius: 999px;
  background: var(--sider-pill-bg, #f6f7f9);
  border: 1px solid var(--sider-pill-border, rgba(15, 23, 42, 0.06));
  max-width: 240px;
}
.sider-fusion-badge {
  position: relative;
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: linear-gradient(135deg, #f2d887, #b9c79a 55%, #d99378);
  box-shadow: 0 2px 6px rgba(242, 216, 135, 0.28);
}
.sider-fusion-badge::after {
  content: '✦';
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #ffffff;
  font-size: 10px;
  line-height: 1;
}
.chat-threads-select {
  flex: 0 1 175px;
  min-width: 100px;
}
.chat-threads-select :deep(.n-base-selection) {
  --n-color: transparent !important;
  --n-color-active: transparent !important;
  --n-color-disabled: transparent !important;
  --n-border: 0 !important;
  --n-border-hover: 0 !important;
  --n-border-active: 0 !important;
  --n-border-focus: 0 !important;
  --n-border-disabled: 0 !important;
  --n-box-shadow-active: none !important;
  --n-box-shadow-focus: none !important;
  --n-box-shadow-hover: none !important;
  border-radius: 999px !important;
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
}
.chat-topbar-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  background: transparent;
  color: #f2d887;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 8px;
  transition: background 0.15s ease, color 0.15s ease;
}
.chat-topbar-btn.is-new-thread {
  margin-left: auto;
}
.chat-topbar-btn.is-new-thread::before {
  content: '+';
  display: inline-grid;
  place-items: center;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  background: #f2d887;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
}
.chat-topbar-btn.is-del-thread {
  color: var(--r-muted, #646a73);
  font-weight: 500;
}
.chat-topbar-btn:hover:not(:disabled) {
  background: rgba(242, 216, 135, 0.1);
  color: #e6c96f;
}
.chat-topbar-btn:disabled { opacity: 0.45; cursor: default; }

/* ── Sider 式问答界面：欢迎态 + 大圆角输入卡片 ───────────────────── */

.sider-welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 28px 8px 8px;
  text-align: center;
}

.sider-welcome-logo {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: linear-gradient(135deg, #f2d887, #f6e3a8 55%, #d8bd73);
  color: #fff;
  font-size: 20px;
  box-shadow: 0 6px 18px rgba(242, 216, 135, 0.28);
}

.sider-welcome h3 { margin: 0; font-size: 17px; font-weight: 600; }
.sider-welcome p { margin: 0; max-width: 300px; color: var(--r-muted); font-size: 12px; line-height: 1.6; }

.sider-welcome-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  width: 100%;
  margin-top: 6px;
}

.sider-welcome-card {
  padding: 10px;
  border: 1px solid var(--r-line);
  border-radius: 12px;
  background: var(--surface-3, rgba(127, 127, 127, 0.06));
  color: var(--r-text);
  font-size: 12px;
  line-height: 1.5;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.sider-welcome-card:hover {
  border-color: var(--active-chapter);
  background: var(--surface-2, rgba(127, 127, 127, 0.1));
}

.sider-welcome-find {
  display: flex;
  gap: 6px;
  width: 100%;
  align-items: center;
}

.chat-chip {
  padding: 3px 10px;
  border: 1px solid var(--r-line);
  border-radius: 999px;
  background: transparent;
  color: var(--r-muted);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
  cursor: pointer;
}

.chat-chip:hover:not(:disabled) { color: var(--r-text); border-color: var(--active-chapter); }
.chat-chip:disabled { opacity: 0.45; cursor: default; }
.chat-chip-on {
  color: var(--active-chapter);
  border-color: var(--active-chapter);
  background: color-mix(in srgb, var(--active-chapter) 12%, transparent);
}

.sider-composer {
  display: flex;
  flex-direction: column;
  width: 100%;
  border: 1px solid var(--r-line);
  border-radius: 16px;
  background: var(--card);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.06);
  overflow: hidden;
}

.sider-composer :deep(.n-input),
.sider-composer :deep(.n-input .n-input__textarea),
.sider-composer :deep(.n-input .n-input__border),
.sider-composer :deep(.n-input .n-input__state-border) {
  border: 0 !important;
  box-shadow: none !important;
  background: transparent !important;
}

.sider-composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px 8px;
}

.sider-composer-chips { display: flex; align-items: center; gap: 6px; }
.sider-composer-send { display: flex; align-items: center; gap: 8px; }
.sider-composer-task { color: var(--r-muted); font-size: 12px; }

/* 会话主体铺满抽屉：Sider 的对话区就是整块面板，不留多余留白。 */
:deep(.n-drawer-body-content-wrapper) { padding-top: 4px; }

.chat-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 2px 8px;
  border-bottom: 1px solid var(--r-line);
}

.chat-topbar-btn {
  border: 0;
  background: transparent;
  color: var(--r-muted);
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}
.chat-topbar-btn:hover:not(:disabled) { color: var(--r-text); background: var(--surface-3, rgba(127, 127, 127, 0.1)); }
.chat-topbar-btn:disabled { opacity: 0.45; cursor: default; }
.chat-topbar-count { color: var(--r-muted); font-size: 11px; }

.chat-input-row {
  display: flex;
  gap: 8px;
  padding: 2px 0 0;
  background: transparent;
}

:deep(.ai-assistant-drawer .n-drawer-header__main)::before {
  content: '✦';
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-right: 8px;
  border: 1px solid rgba(242, 216, 135, 0.24);
  border-radius: 6px;
  background: rgba(242, 216, 135, 0.08);
  color: #f2d887;
  font-size: 12px;
  vertical-align: middle;
}

.sider-shell .ai-budget-status,
.sider-shell .ai-assistant-status,
.sider-shell .ai-save-warning,
.sider-shell .memory-graph-panel,
.sider-shell .memory-timeline,
.sider-shell .chat-evidence,
.sider-shell .chat-steps,
.sider-shell .memory-source {
  border-color: var(--sider-pill-border);
  background: var(--sider-pill-bg);
  box-shadow: none;
}

.sider-shell .ai-budget-status,
.sider-shell .ai-assistant-status,
.sider-shell .ai-save-warning,
.sider-shell .memory-graph-panel,
.sider-shell .chat-evidence,
.sider-shell .chat-steps { border-radius: 8px; }

.sider-shell .resume-card-panel { border-color: rgba(226, 194, 107, 0.24); background: rgba(226, 194, 107, 0.06); }
.sider-shell .resume-group { border-left-width: 2px; }
.sider-shell .resume-group.is-group-2 { border-left-color: #e2c26b; }
.sider-shell .resume-group.is-group-2 .resume-group-title { color: #e2c26b; }
.sider-shell .ai-result { border-radius: 9px; }
.sider-shell .recap-story-card,
.sider-shell .notes-result-card,
.sider-shell .output-result-card,
.sider-shell .is-output-head {
  border-color: var(--sider-pill-border);
  background: rgba(244, 235, 211, 0.035);
  box-shadow: none;
}
.sider-shell .ai-save-warning { border-color: rgba(226, 194, 107, 0.28); background: rgba(226, 194, 107, 0.08); }
.sider-shell .memory-graph-panel-summary,
.sider-shell .memory-timeline > summary strong,
.sider-shell .notes-archive strong,
.sider-shell .wordbook > strong { color: var(--sider-accent); }

.sider-shell .memory-section {
  --mem-accent: #f2d887;
  --mem-bg-start: rgba(242, 216, 135, 0.08);
  --mem-bg-end: transparent;
  --mem-border: rgba(242, 216, 135, 0.16);
}
.sider-shell .memory-section.is-relations {
  --mem-accent: #b9c79a;
  --mem-bg-start: rgba(185, 199, 154, 0.08);
  --mem-border: rgba(185, 199, 154, 0.18);
}
.sider-shell .memory-section.is-foreshadows {
  --mem-accent: #e2c26b;
  --mem-bg-start: rgba(226, 194, 107, 0.08);
  --mem-border: rgba(226, 194, 107, 0.18);
}
.sider-shell .memory-section.is-events {
  --mem-accent: #d99378;
  --mem-bg-start: rgba(217, 147, 120, 0.08);
  --mem-border: rgba(217, 147, 120, 0.18);
}
.sider-shell .memory-section h3 { border-radius: 5px; font-weight: 600; letter-spacing: 0; }
.sider-shell .memory-item {
  border-radius: 8px;
  background: var(--mem-bg-start);
  transition: border-color 0.15s ease, background 0.15s ease;
}
.sider-shell .memory-item:hover { background: color-mix(in srgb, var(--mem-accent) 12%, transparent); box-shadow: none; }
.sider-shell .notes-archive-item,
.sider-shell .notes-archive-item.is-wordbook-card {
  border-color: var(--sider-pill-border);
  border-left-color: var(--sider-accent);
  border-radius: 8px;
  background: rgba(244, 235, 211, 0.03);
}
.sider-shell .wordbook-term {
  border-color: rgba(242, 216, 135, 0.2);
  border-radius: 5px;
  background: rgba(242, 216, 135, 0.07);
  color: var(--sider-accent);
}
.sider-shell .wordbook-term:hover { background: rgba(242, 216, 135, 0.13); }
.sider-shell .memory-reveal-tag { background: rgba(244, 235, 211, 0.07); color: var(--r-muted); }
.sider-shell .memory-accuracy-tag { background: rgba(226, 194, 107, 0.1); color: #e2c26b; }
.sider-shell .memory-source { border-left-width: 2px; }
.sider-shell .memory-source:hover { border-color: rgba(242, 216, 135, 0.32); background: rgba(242, 216, 135, 0.09); }

.sider-shell .chat-verify { border-radius: 5px; background: rgba(244, 235, 211, 0.06); }
.sider-shell .chat-verify.is-verified { color: #9fc88f; background: rgba(159, 200, 143, 0.09); border-color: rgba(159, 200, 143, 0.22); }
.sider-shell .chat-verify.is-partial { color: #e2c26b; background: rgba(226, 194, 107, 0.09); border-color: rgba(226, 194, 107, 0.22); }
.sider-shell .chat-scope-tag { color: var(--sider-accent); background: rgba(242, 216, 135, 0.07); border-color: rgba(242, 216, 135, 0.18); border-radius: 5px; }
.sider-shell .chat-evidence,
.sider-shell .chat-steps { border-left-width: 2px; }
.sider-shell .chat-evidence > summary,
.sider-shell .chat-steps > summary { color: var(--sider-accent); }
.sider-shell .chat-bubble { border-radius: 11px; }
.sider-shell .chat-msg.user .chat-bubble {
  background: #d8bd73;
  color: #241d12;
  box-shadow: none;
}
.sider-shell .chat-msg.assistant .chat-bubble {
  background: #211d17;
  border-color: var(--sider-pill-border);
  color: var(--r-text);
  box-shadow: none;
}
.sider-shell .chat-cite { border-radius: 4px; background: rgba(242, 216, 135, 0.09); color: var(--sider-accent); }
.sider-shell .chat-cite:hover:not(:disabled) { background: rgba(242, 216, 135, 0.17); }
.sider-shell .chat-steps li.is-error { color: #ef9a86; }

.sider-shell .sider-welcome {
  align-items: flex-start;
  gap: 9px;
  max-width: none;
  margin: auto 0;
  padding: 18px 2px 12px;
  text-align: left;
}
.sider-shell .sider-welcome-logo {
  width: 38px;
  height: 38px;
  border: 1px solid rgba(242, 216, 135, 0.18);
  border-radius: 9px;
  background: rgba(242, 216, 135, 0.06);
  filter: none;
}
.sider-shell .sider-welcome-logo svg { width: 25px; height: 25px; stroke: var(--sider-accent); stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
.sider-shell .sider-welcome h3 { margin: 0; font-size: 16px; font-weight: 600; letter-spacing: 0; }
.sider-shell .sider-welcome p { max-width: none; font-size: 12px; }
.sider-shell .sider-welcome-grid { grid-template-columns: 1fr 1fr; gap: 7px; margin-top: 3px; }
.sider-shell .sider-welcome-card {
  display: flex;
  padding: 8px 9px;
  border-color: var(--sider-pill-border);
  border-radius: 7px;
  background: rgba(244, 235, 211, 0.025);
  color: var(--r-text-dim);
  font-size: 12px;
  line-height: 1.4;
  white-space: normal;
}
.sider-shell .sider-welcome-card:hover { border-color: rgba(242, 216, 135, 0.26); background: rgba(242, 216, 135, 0.07); color: var(--sider-accent); transform: none; }
.sider-shell .chat-chip { border-color: var(--sider-pill-border); border-radius: 6px; background: transparent; color: var(--r-muted); }
.sider-shell .chat-chip:hover:not(:disabled) { color: var(--sider-accent); border-color: rgba(242, 216, 135, 0.28); background: rgba(242, 216, 135, 0.06); }
.sider-shell .chat-chip-on { color: var(--sider-accent); border-color: rgba(242, 216, 135, 0.28); background: rgba(242, 216, 135, 0.09); }

.sider-shell .sider-composer {
  border-color: var(--sider-input-border);
  border-radius: 10px;
  background: rgba(244, 235, 211, 0.025);
  box-shadow: none;
}
.sider-shell .sider-composer:focus-within { border-color: rgba(242, 216, 135, 0.42); box-shadow: none; }
.sider-shell .sider-composer-bar { padding: 4px 9px 8px; }
.sider-shell .sider-main :deep(.n-button--primary-type) {
  --n-color: #f2d887 !important;
  --n-color-hover: #f6e3a8 !important;
  --n-color-pressed: #e6c96f !important;
  --n-color-focus: #f6e3a8 !important;
  --n-color-disabled: rgba(242, 216, 135, 0.32) !important;
  --n-text-color: #241d12 !important;
  --n-text-color-hover: #241d12 !important;
  --n-text-color-pressed: #241d12 !important;
  --n-text-color-focus: #241d12 !important;
  --n-text-color-disabled: rgba(244, 235, 211, 0.48) !important;
  --n-border: 1px solid #f2d887 !important;
  --n-border-hover: 1px solid #f6e3a8 !important;
  --n-border-pressed: 1px solid #e6c96f !important;
  --n-border-focus: 1px solid #f6e3a8 !important;
  --n-border-disabled: 1px solid rgba(242, 216, 135, 0.2) !important;
  --n-border-radius: 7px !important;
  border-radius: 7px !important;
  font-weight: 600;
}
.sider-shell .sider-fusion-pill { border-radius: 7px; background: rgba(244, 235, 211, 0.025); }
.sider-shell .sider-fusion-badge { background: var(--sider-accent); box-shadow: none; }
.sider-shell .sider-fusion-badge::after { color: #241d12; }
.sider-shell .chat-threads-select :deep(.n-base-selection) { border-radius: 6px !important; }
.sider-shell .chat-topbar-btn { color: var(--sider-accent); }
.sider-shell .chat-topbar-btn.is-new-thread::before { background: var(--sider-accent); color: #241d12; }
.sider-shell .chat-topbar-btn:hover:not(:disabled) { color: var(--sider-accent-hover); }

.ai-settings-modal .n-card {
  border-color: rgba(242, 216, 135, 0.16);
  background: #1e1a15;
}
.ai-settings-modal .ai-settings-section { border-bottom-color: rgba(242, 216, 135, 0.11); }
.ai-settings-modal .ai-settings-label { color: #f4ebd3; }
.ai-settings-modal .ai-settings-hint { color: rgba(244, 235, 211, 0.58); }

.reader-toolbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 30;
  flex: 0 0 auto;
  width: 100%;
  min-height: 56px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 24px;
  border-bottom: 1px solid var(--r-line);
  border-radius: 0;
  background: color-mix(in srgb, var(--r-bar-bg) 94%, var(--r-surface));
  opacity: 1;
  pointer-events: auto;
}
.reader-toolbar {
  transform: translateY(0);
  transition: opacity 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              transform 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              visibility 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.reader-bottombar {
  transform: translateX(-50%);
  transition: opacity 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              transform 0.25s cubic-bezier(0.4, 0, 0.2, 1),
              visibility 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.reader-toolbar.reader-tools-hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(-8px);
  height: 0;
  min-height: 0;
  padding: 0;
  border: 0;
  overflow: hidden;
}

/* 目录 / 标记抽屉是 teleport 到 body 的浮层，它自己的 z-index 是 auto，而阅读器顶栏在应用栈里是 30，
   于是抽屉展开时「残经 / 书架 / 搜索 / 标记 / 地图」会浮在暗色抽屉上面。抽屉本来就盖住了那块区域，
   开抽屉时直接把顶栏收掉，比给三层栈抢 z-index 稳。 */
.reader-wrap.drawer-open .reader-toolbar {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}

/* 真实书籍的顶栏只保留隐藏页码；操作面板统一挂到工具坞上方。 */
.reader-toolbar.reader-toolbar-realbook {
  height: 0;
  min-height: 0;
  padding: 0;
  border: 0;
  background: transparent;
  overflow: visible;
}
/* 工具条收起时的浮动返回：半透明贴在左上，跟随阅读主题，不抢正文。
   只在 classic 模式用；真实书籍底栏已有 rb-btn 书库钮。 */
.reader-float-back {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 28;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 12px 5px 8px;
  border: 1px solid var(--r-line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--reader-paper) 78%, transparent);
  color: var(--reader-paper-text);
  font-size: 12.5px;
  line-height: 1;
  cursor: pointer;
  opacity: 0.55;
  backdrop-filter: blur(3px);
  transition: opacity 0.2s ease, background-color 0.2s ease;
}
.reader-float-back:hover {
  opacity: 1;
  background: var(--reader-paper);
}

/* 左页留白里的书名牌：极淡、不可点，只是让画面不空。 */
.reader-plate {
  position: absolute;
  z-index: 12;
  top: 84px;
  left: 32px;
  max-width: 220px;
  pointer-events: none;
  user-select: none;
}

.reader-plate-title {
  margin: 0;
  /* 26%/42% 在纸色底上几乎看不见，可“读到第几章”是读者真的想知道的信息。
     提亮到能读，但仍然比正文弱一档，不抢注意力。 */
  color: color-mix(in srgb, var(--reader-paper-text) 66%, transparent);
  font-family: var(--font-serif);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
  letter-spacing: 0.04em;
}

.reader-plate-meta {
  margin: 6px 0 0;
  color: color-mix(in srgb, var(--reader-paper-text) 50%, transparent);
  font-size: 11px;
  letter-spacing: 0.08em;
}

.reader-float-back svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }

.reader-toolbar.reader-toolbar-realbook .real-book-page-label {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.reader-bottombar.reader-tools-hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateX(-50%) translateY(8px);
}
.toolbar-gap { flex: 1 1 auto; min-width: 8px; }
/* 底栏 / 竖栏分组分隔线：横条里是竖线，经典竖栏里是横短线。 */
.bottom-sep { flex: 0 0 auto; align-self: center; width: 24px; height: 1px; margin: 0 2px; background: color-mix(in srgb, var(--text) 14%, transparent); }
.reader-bottombar:not(.is-realbook):not(.is-classic) .bottom-sep { width: 1px; height: 16px; margin: 0 4px; }
.tool-button.tool-text { width: auto; flex-basis: auto; padding: 0 10px; font: inherit; font-size: 13px; }

.tool-button {
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: var(--radius-control);
  color: inherit;
  background: transparent;
  cursor: pointer;
}

.tool-button:hover { background: var(--r-hover); }
.tool-button:focus-visible { outline: 2px solid var(--r-focus); outline-offset: 2px; }
.tool-button svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.reader-toolbar .reader-book-title { min-width: 0; }
/* 真实书籍顶栏的页码：只报位置，不抢标题；工具收起时整条顶栏隐藏。 */
.reader-toolbar .real-book-page-label {
  flex: 0 0 auto;
  margin-right: 4px;
  font-size: 12px;
  color: var(--r-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* 书页样式：标题靠左当眉题，其余工具靠右，像一张纸的页眉。 */
.reader-toolbar { border-bottom: 0; }
/* 顶栏底跟应用外壳色走，不是纸面：夜间主题下纸面字色是浅色，写在这里会让白底白字。 */
.reader-toolbar .reader-book-title { flex: 0 1 auto; text-align: left; padding: 0 12px 0 0; font-size: 15px; color: var(--text); }

.tool-panel {
  position: absolute;
  top: calc(100% + 8px);
  right: 48px;
  width: 280px;
  max-height: calc(100vh - 96px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--r-line);
  border-radius: var(--radius-overlay);
  background: var(--popover-bg);
  box-shadow: var(--shadow-overlay);
}

.reader-stage { flex: 1 1 auto; min-height: 0; display: flex; background: var(--reader-outer); }
/* 书页 / 真实书籍不需要 96px 的书页内边距：纸面自己按舞台尺寸排版，
   96px 会和舞台的 40px 叠成两道白边，把纸面挤窄一大截。 */
.reader-body.reader-body-paged { padding-left: 24px; padding-right: 24px; }
/* 真实书籍是整屏的书桌照：桌面要铺到窗口四边，不能再留一圈外壳底色的边框。 */
.reader-body.reader-body-realbook { padding: 0; }
.reader-body {
  position: relative; flex: 1 1 auto; min-width: 0;
  padding: 24px 96px 24px; justify-content: center; overflow: hidden;
  background: var(--reader-outer);
}
/* 右侧工具条：一串浮在画布上的圆形按钮，不再是带边框的长胶囊。 */
.reader-bottombar {
  position: absolute; z-index: 28; left: 50%; bottom: 18px; top: auto; right: auto;
  width: max-content; max-width: calc(100% - 32px);
  display: flex; flex-direction: row; align-items: center; justify-content: center;
  gap: 3px; padding: 7px 10px; border: 1px solid rgba(233, 220, 188, 0.16);
  border-radius: 18px; transform: translateX(-50%);
  background: rgba(24, 28, 25, 0.88);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 245, 216, 0.08);
  backdrop-filter: blur(14px) saturate(0.82);
  color: rgba(244, 235, 211, 0.82);
}
/* 目录/进度/背景/字体/批注：图标下面补一行小字。只留图形时新用户得把鼠标移上去才知道每个按钮干什么，
   悬浮提示在首次使用和触屏场景都指望不上（顶栏「搜索/标记/朗读/AI」已按同样理由加了字）。 */
.reader-bottombar:not(.is-realbook) .bottom-button {
  width: auto; min-width: 46px; height: auto; padding: 5px 7px; gap: 3px;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
}
.reader-bottombar:not(.is-realbook) .bottom-button-text {
  position: static; width: auto; height: auto; overflow: visible; clip: auto; clip-path: none;
  font-size: 10px; line-height: 1; letter-spacing: 0.04em; opacity: 0.78;
}

.bottom-button {
  position: relative; display: grid; place-items: center;
  width: 34px; height: 34px; min-width: 0; min-height: 0; padding: 0;
  border: 0; border-radius: 11px;
  background: transparent;
  color: rgba(244, 235, 211, 0.74);
  font: inherit; cursor: pointer;
}
.bottom-button svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
/* 图标圈里不排字：文字标签留给读屏与悬浮提示，视觉上只留图形。 */
.bottom-button-text {
  position: absolute; width: 1px; height: 1px; overflow: hidden;
  clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap;
}
.bottom-button:hover, .bottom-button.active {
  background: rgba(244, 224, 160, 0.14);
  color: #f2d887;
}
.bottom-button:focus-visible { outline: 2px solid var(--r-focus); outline-offset: 2px; }

/* 顶栏也复用了 .bottom-button（真实书籍的字号 / 平放）：底栏的奶油白字色在白顶栏上
   几乎看不见，这两个按钮要跟随顶栏的语义前景色与悬停底色。 */
.reader-toolbar .bottom-button { color: inherit; }
.reader-toolbar .bottom-button:hover { background: var(--r-hover); }
.reader-toolbar .bottom-button.active { background: var(--r-hover); color: var(--active-chapter); }

/* 真实书籍两层工具坞：显隐只移动控件，不改变书台尺寸。 */
.reader-bottombar.is-realbook {
  width: 760px;
  gap: 0;
  padding: 10px;
  border-radius: 16px;
  /* backdrop-filter 会在翻页动画期间每帧重算模糊，把 60fps 的翻页拖到二十几帧：
     这条栏用半透明实底，不要模糊。 */
  backdrop-filter: none;
}
/* 收起与展开都要像抽屉：往下缩一点、淡出，不能整条凭空消失。 */
.reader-bottombar.is-realbook.reader-tools-hidden {
  transform: translateX(-50%) translateY(10px) scale(0.98);
}

/* 收起后的底边横条：一个深色小胶囊，里面一根浅色横条，居中钉在视口底边。
   点击热区比视觉大一圈（48px 宽 × 26px 高），手指不用瞄准那根 4px 的线。 */
.real-book-dock {
  position: absolute;
  z-index: 29;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 108px;
  height: 32px;
  padding: 0 12px;
  color: rgba(244, 235, 211, 0.82);
  font: inherit;
  font-size: 12px;
  border: 1px solid rgba(233, 220, 188, 0.14);
  border-radius: 999px;
  background: rgba(24, 28, 25, 0.82);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.3);
  cursor: pointer;
  animation: real-book-dock-in 0.22s cubic-bezier(0.4, 0, 0.2, 1);
}
.real-book-dock:hover { background: rgba(34, 39, 35, 0.9); }
.real-book-dock:focus-visible { outline: 2px solid var(--r-focus); outline-offset: 2px; }
@keyframes real-book-dock-in {
  from { opacity: 0; transform: translateX(-50%) translateY(6px); }
  to { opacity: 1; transform: translateX(-50%) translateY(0); }
}
.rb-progress {
  position: relative;
  width: 100%;
  min-height: 44px;
  margin: 0 2px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border-radius: 10px;
  cursor: pointer;
  touch-action: none;
}
.rb-progress:hover { background: rgba(244, 224, 160, 0.08); }
.rb-progress-track {
  position: relative;
  width: calc(100% - 16px);
  height: 2px;
  border-radius: 1px;
  background: rgba(244, 235, 211, 0.22);
}
.rb-progress-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 1px;
  background: rgba(242, 216, 135, 0.75);
}
.rb-progress-dot {
  position: absolute;
  top: 50%;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #f2d887;
  transform: translate(-50%, -50%);
  box-shadow: 0 0 0 2px rgba(24, 28, 25, 0.6);
}
.rb-progress-label {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.4;
  color: rgba(244, 235, 211, 0.62);
  font-variant-numeric: tabular-nums;
}
.rb-zoom {
  min-width: 44px;
  height: 32px;
  padding: 0 4px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: rgba(244, 235, 211, 0.8);
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.rb-zoom:hover { background: rgba(244, 224, 160, 0.14); color: #f2d887; }

/* 真实书籍底栏的面板从栏上方展开：栏贴近视口底边，向下的面板会被裁掉。
   面板右缘对齐底栏右缘，和参考图的浮层位置一致。 */
.reader-bottombar.is-realbook .bottom-panel {
  top: auto;
  bottom: calc(100% + 10px);
  right: 0;
  max-height: min(440px, calc(100dvh - 240px));
  max-width: calc(100vw - 48px);
  transform: none;
}
.reader-bottombar.is-realbook .real-book-tool-panel {
  top: auto;
  bottom: calc(100% + 10px);
  right: 0;
  width: min(390px, calc(100vw - 48px));
  max-height: min(440px, calc(100dvh - 240px));
  border-color: rgba(233, 220, 188, 0.16);
  background: rgba(24, 28, 25, 0.96);
  color: rgba(244, 235, 211, 0.86);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.42);
  box-sizing: border-box;
}
.real-book-tool-panel strong { color: #f2d887; }
.real-book-tool-panel .control-label { color: rgba(244, 235, 211, 0.7); }
.real-book-tool-panel .shortcut-list dt { color: #f2d887; }
.real-book-tool-panel .shortcut-list dd { color: rgba(244, 235, 211, 0.75); }
.rb-panel-close { position: absolute; top: 8px; right: 8px; width: 30px; height: 30px; border: 0; border-radius: 7px; background: transparent; color: inherit; font-size: 22px; cursor: pointer; }
.rb-panel-close:hover { background: rgba(244, 235, 211, 0.1); }
.rb-panel-close:focus-visible, .rb-appearance-tabs button:focus-visible, .rb-progress:focus-visible, .rb-advanced summary:focus-visible { outline: 2px solid var(--r-focus); outline-offset: 2px; }
.rb-appearance-tabs { display: flex; gap: 4px; padding: 4px; margin: 5px 0 8px; border-radius: 10px; background: rgba(244, 235, 211, 0.05); }
.rb-appearance-tabs button { flex: 1; min-height: 32px; border: 0; border-radius: 7px; background: transparent; color: inherit; font: inherit; font-size: 12px; cursor: pointer; }
.rb-appearance-tabs button[aria-selected="true"] { background: rgba(242, 216, 135, 0.14); color: #f2d887; }
#rb-appearance-content { display: flex; flex-direction: column; gap: 8px; }
.rb-section-title { margin-top: 8px; padding-top: 10px; border-top: 1px solid rgba(244, 235, 211, 0.12); color: #f2d887; font-size: 12px; }
.rb-advanced { margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(244, 235, 211, 0.12); }
.rb-advanced summary { cursor: pointer; font-size: 12px; color: rgba(244, 235, 211, 0.68); }
.rb-advanced[open] .control-label { margin: 10px 0; }
.rb-panel-wide { min-height: 32px; border: 1px solid rgba(244, 235, 211, 0.14); border-radius: 7px; background: rgba(244, 235, 211, 0.06); color: inherit; cursor: pointer; }
.rb-panel-wide:focus-visible { outline: 2px solid var(--r-focus); outline-offset: 2px; }
@media (max-width: 900px) {
  .reader-bottombar.is-realbook .bottom-panel {
    right: auto;
    left: 50%;
    transform: translateX(-50%);
  }
}

/* 真实书籍的外观浮层跟随参考站刷成暗色：底栏本身就是深色图标带，浮层再用浅色
   应用底就像在书桌上贴了一张白纸。面板是底栏子节点，会继承奶油白字色；这里把
   浮层自己的底色与选项按钮一起翻到暗色，并保留浅色面板那套语义规则给经典模式。
   不用 backdrop-filter：面板开着也允许翻页，每帧重算模糊会拖慢翻页。 */
.reader-bottombar.is-realbook .bottom-panel {
  border-color: rgba(233, 220, 188, 0.16);
  background: rgba(24, 28, 25, 0.96);
  color: rgba(244, 235, 211, 0.86);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 245, 216, 0.06);
}
.reader-bottombar.is-realbook .bottom-panel strong { color: #f2d887; }
.reader-bottombar.is-realbook .bottom-panel .control-label { color: rgba(244, 235, 211, 0.58); }
.reader-bottombar.is-realbook .bottom-panel .option-grid button {
  border-color: rgba(244, 235, 211, 0.14);
  background: rgba(244, 235, 211, 0.06);
  color: rgba(244, 235, 211, 0.84);
}
.reader-bottombar.is-realbook .bottom-panel .option-grid button:hover {
  border-color: rgba(242, 216, 135, 0.42);
  background: rgba(244, 235, 211, 0.12);
}
.reader-bottombar.is-realbook .bottom-panel .option-grid button.active {
  border-color: rgba(242, 216, 135, 0.62);
  background: rgba(242, 216, 135, 0.16);
  color: #f2d887;
}
.reader-bottombar.is-realbook .bottom-panel .real-book-swatch {
  box-shadow: inset 0 0 0 1px rgba(244, 235, 211, 0.22);
}
.reader-bottombar.is-realbook .bottom-panel .reader-progress-row.panel {
  background: rgba(244, 235, 211, 0.14);
}
.bottom-panel {
  /* 向上展开：原先 top:50% + translateY(-50%) 把整个面板居中到底栏上，底栏贴着窗口底边时
     面板下沿会跑出屏幕（440 高面板实测出屏 177px），「字号 / 行距 / 主题 / 恢复默认」全在屏幕外。
     改成把面板底边钉在底栏上沿，高度仍由 max-height 控制。 */
  position: absolute; bottom: calc(100% + 12px); right: calc(100% + 12px); width: min(390px, calc(100vw - 96px));
  max-height: min(440px, 70vh); overflow-y: auto; display: flex;
  flex-direction: column; gap: 8px; padding: 14px; border: 1px solid var(--r-line);
  border-radius: var(--radius-overlay); background: var(--popover-bg); box-shadow: var(--shadow-overlay);
  /* 面板是深色底栏的子节点，会继承底栏的奶油白字色；面板自己刷的是浅色浮层底，
     不把字色拉回语义前景色，白底白字就只剩「屏幕压暗」几行弱色标签还看得见。 */
  color: var(--text);
  animation: bottom-panel-in 0.16s cubic-bezier(0.4, 0, 0.2, 1);
}

/* 浮层里的说明文字比正文弱一档就够：沿用全局 --r-muted 的白底对比度只有 3:1，
   12px 小字读着发虚，面板内改用次级前景色。 */
.bottom-panel .control-label { color: var(--text-secondary); }

/* 排版面板的分组小标题：比字段标签更弱、带细分隔线，把 20 来个设置切成几段可扫读的组。 */
.bottom-panel .panel-section-title {
  margin-top: 6px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--text) 10%, transparent);
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
}
.bottom-panel .panel-section-title:first-of-type { margin-top: 0; padding-top: 0; border-top: 0; }
.bottom-panel .panel-reset-button { align-self: flex-start; }

/* 入场动效走 CSS keyframes，不再依赖 Transition 的 enter/leave 状态机：
   面板 DOM 的存在与否必须严格等于 activeBottomPanel，避免离场被打断后留下透明残影。
   只动 opacity：窄屏样式会给面板加 translateX(-50%)，keyframes 里写 transform 会把它顶掉。 */
@keyframes bottom-panel-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

@media (max-width: 900px) {
  .reader-bottombar {
    bottom: 12px;
    max-width: calc(100% - 20px);
  }
}

.reader-progress-row.panel { height: 6px; overflow: hidden; background: var(--r-surface); }

.reader-content {
  /* 纸页上不长浏览器滚动条：滚动位置另有底部那条细进度线，原生滚动条会穿破“纸”的观感。 */
  scrollbar-width: none;
  position: relative;
  min-height: 0;
  width: min(100%, 38em);
  max-width: 38em;
  flex: 0 1 38em;
  padding: 64px clamp(32px, 5vw, 60px) 100px;
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
}

.reader-content.chapter-fade-in {
  animation: chapterFadeIn 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}

@keyframes chapterFadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .reader-content.chapter-fade-in {
    animation: none;
  }
}

.reader-dim {
  /* 护眼压暗：盖在正文上的一层纯黑遮罩，只降正文亮度，不吞掉点击。
     z-index 15：高于正文(0)、低于翻章热区(18)与页码(26)，让箭头和页码保持清晰。 */
  position: absolute;
  inset: 0;
  z-index: 15;
  pointer-events: none;
  background: #000;
}

.reader-page-indicator {
  /* 挂在 .reader-body（不滚动的定位上下文）上，不随正文滚动走掉。
     原来 bottom:14px 落在纸页下沿外面、浮在桌面上，像贴歪的标签；
     提到 34px 落进纸内下边距，颜色改用纸面字色，看着是页脚而不是外挂。 */
  position: absolute;
  z-index: 26;
  right: 50%;
  transform: translateX(50%);
  /* 34px 是相对 .reader-body 量的，它比纸页底边低约 10px，页码于是半个身子挂在纸外（实测 749 > 739）。 */
  bottom: 46px;
  padding: 1px 10px;
  border-radius: 999px;
  pointer-events: none;
  color: color-mix(in srgb, var(--reader-paper-text) 46%, transparent);
  /* 页码是浮在滚动正文上的：给一层纸色底，压在段落上时也像个“页码钤印”，不像错位的字。 */
  background: color-mix(in srgb, var(--reader-paper) 86%, transparent);
  backdrop-filter: blur(2px);
  font-size: 12px;
  letter-spacing: 0.04em;
}

.reader-progress-track {
  position: absolute;
  z-index: 25;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  height: 4px;
  background: var(--r-surface);
  pointer-events: auto;
  opacity: 0.6;
  transition: height 0.2s cubic-bezier(0.4, 0, 0.2, 1),
              opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}

.reader-progress-track:hover {
  height: 6px;
  opacity: 1;
}

.reader-progress-row { height: 2px; }
.reader-progress-row { position: relative; }
.reader-progress-fill {
  height: 100%;
  background: var(--active-chapter);
  transition: width .12s linear;
}
.reader-progress-fill.chapter { opacity: .55; }

/* 拖动预览：跟着指针走的细描边，盖在全书填充之上，读成「你要跳到这儿」。 */
.reader-progress-fill.scrub-preview {
  position: absolute;
  inset: 0 auto 0 0;
  opacity: .45;
  background: var(--r-focus);
  transition: none;
}

.reader-progress-track {
  cursor: pointer;
}

.reader-progress-track.scrubbing {
  height: 8px;
  opacity: 1;
  cursor: grabbing;
}

.reader-progress-track:focus-visible {
  outline: 2px solid var(--r-focus);
  outline-offset: -2px;
}

/* 拖动时的目标章名浮标：贴在进度条上方，不遮正文。 */
.reader-progress-scrub-hint {
  position: absolute;
  left: 12px;
  bottom: calc(100% + 8px);
  display: flex;
  align-items: baseline;
  gap: 6px;
  max-width: calc(100vw - 24px);
  padding: 4px 10px;
  border: 1px solid var(--r-line);
  border-radius: 999px;
  background: var(--popover-bg);
  box-shadow: var(--shadow-card);
  /* 浮标底是应用浮层色，不是纸面：夜间主题下纸面字色是浅色，会白底白字。 */
  color: var(--text);
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  pointer-events: none;
  overflow: hidden;
}

.reader-progress-scrub-ordinal { font-variant-numeric: tabular-nums; }
.reader-progress-scrub-title { overflow: hidden; text-overflow: ellipsis; color: var(--r-muted); }

.reader-wrap.immersive-locked .reader-progress-track { opacity: 1; }
@media (max-width: 1180px) {
  .reader-body { padding: 16px 16px 78px; }
  .reader-bottombar {
    top: auto; right: auto; bottom: 20px; left: 50%; width: auto;
    flex-direction: row; gap: 8px; padding: 0; transform: translateX(-50%);
  }
  .reader-bottombar.is-realbook { gap: 0; padding: 8px 10px; }
  .bottom-button { width: 42px; height: 42px; }
  .bottom-panel {
    top: auto; right: auto; bottom: calc(100% + 12px); left: 50%;
    width: min(390px, calc(100vw - 32px));
    transform: translateX(-50%);
  }
}

.chapter-end-card {
  width: 100%;
  min-height: 72px;
  margin: 56px 0 8px;
  padding: 16px 20px;
  border: 1px solid color-mix(in srgb, var(--reader-paper-text) 20%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--reader-paper-text) 5%, transparent);
  color: inherit;
  text-align: center;
  cursor: pointer;
}
.chapter-end-card:hover { background: color-mix(in srgb, var(--reader-paper-text) 9%, transparent); }
.chapter-end-card:focus-visible { outline: 2px solid var(--active-chapter); outline-offset: 2px; }
.chapter-end-card.finished { display: flex; flex-direction: column; align-items: center; gap: 12px; cursor: default; }
.para { position: relative; text-indent: var(--paragraph-indent, 2em); margin-bottom: var(--paragraph-spacing, .45em); }
.large-chapter .para { content-visibility: auto; contain-intrinsic-size: auto 4em; }
/* 经典模式页内批注：紧跟被批注段落，与书台旁批共用同一套墨色与分行。 */
.classic-inline-note {
  position: relative;
  z-index: 1;
  margin: 0.08em 0 calc(var(--paragraph-spacing, .45em) + .08em) var(--paragraph-indent, 2em);
  padding: 0.02em 0 0.08em 0.8em;
  border-left: 1.5px solid color-mix(in srgb, #a9552e 52%, transparent);
  border-radius: 0;
  background: none;
  color: color-mix(in srgb, #a33e2f 72%, var(--reader-paper-text));
  font-size: 0.92em;
  line-height: 1.68;
  text-indent: 0;
  text-align: left;
}
.classic-inline-note:focus-visible { outline-color: var(--active-chapter); }
.classic-inline-note + .classic-inline-note { margin-top: 0.38em; }
.classic-inline-note .real-book-note-label {
  display: block;
  margin-bottom: 0.2em;
  color: color-mix(in srgb, #8a6648 76%, var(--reader-paper-text));
  font-size: 0.62em;
  letter-spacing: 0.08em;
  line-height: 1.4;
}
.classic-inline-note .real-book-note-source {
  display: inline-block;
  margin-left: 0.35em;
  padding: 0 0.35em;
  border: 1px solid currentColor;
  border-radius: 3px;
  font-size: 0.9em;
  letter-spacing: 0;
  line-height: 1.3;
}
.classic-inline-note .real-book-note-text {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.classic-inline-note .real-book-note-tags {
  display: flex;
  flex-direction: column;
  gap: 0.08em;
  margin-top: 0.28em;
  color: color-mix(in srgb, #8b5e3c 82%, var(--reader-paper-text));
  font-size: 0.72em;
  line-height: 1.45;
}
.classic-inline-note .real-book-note-tag { display: block; white-space: pre-wrap; }
.classic-inline-note.handwriting-kai { font-family: 'KaiTi', '楷体', serif; }
.classic-inline-note.handwriting-xingshu { font-family: 'STXingkai', '华文行楷', 'KaiTi', serif; }

/* 经典模式的「注」标记：字形用伪元素，正文文本节点保持原文，不改选区与进度坐标。 */
.classic-note-anchor {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.32em;
  height: 2.32em;
  margin: 0 0.16em;
  border-radius: 50%;
  background: color-mix(in srgb, #a9552e 88%, var(--reader-paper-text));
  color: color-mix(in srgb, #fff7e6 94%, var(--reader-paper));
  font-size: 0.58em;
  font-weight: 600;
  line-height: 1;
  text-indent: 0;
  vertical-align: 0.18em;
  cursor: pointer;
  user-select: none;
}
.classic-note-anchor::before { content: '注'; }
.classic-note-anchor:focus-visible { outline: 2px solid var(--active-chapter); outline-offset: 2px; }
/* 窗口化占位间隙：不参与段落定位（无 .para/data-p），纯占高，跳过强制布局风暴 */
.large-chapter .reader-gap { contain: strict; }
.large-chapter .reader-gap.top { margin-top: var(--paragraph-spacing, .45em); }
.large-chapter .reader-gap.bottom { margin-bottom: var(--paragraph-spacing, .45em); }
.para-tts-start {
  position: absolute;
  /* 不再「鼠标扫过整段就弹」，也不再落在字上：原先钉在段落右上角，
     正好压住第一行的末尾几个字（实测截图里「第 7 段的」被盖掉）。
     现在挂在版心右侧的留白里，垂直居中于这一段，像页边的旁注。 */
  top: 50%;
  /* 版心右侧只有 60px 留白，54px 宽的文字胶囊放不进去，会压掉行尾十几个字；
     改成留白里的一枚 28px 图标，悬浮提示给全称。 */
  right: -40px;
  width: 28px; height: 28px; padding: 0;
  display: grid; place-items: center;
  transform: translateY(-50%);
  white-space: nowrap;
  box-shadow: 0 2px 8px rgb(0 0 0 / 8%);
  padding: 2px 6px;
  border: 1px solid var(--r-line);
  border-radius: var(--radius-control);
  background: var(--r-surface);
  color: var(--r-muted);
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  opacity: 0;
  cursor: pointer;
  transition: opacity var(--motion-duration) var(--motion-easing), background var(--motion-duration) var(--motion-easing);
}
.para-tts-start svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.para-tts-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.para-tts-zone {
  position: absolute;
  /* 热区跟着按钮一起挪到右侧留白：整段高度都能触发，但永远不盖字。 */
  top: 0;
  bottom: 0;
  right: -60px;
  width: 58px;
}
.para-tts-zone:hover + .para-tts-start, .para-tts-start:focus-visible { opacity: 1; }
.para-tts-start:focus-visible { outline: 2px solid var(--r-focus); outline-offset: 2px; }
.shortcut-list { display: grid; gap: 8px; margin: 0; }
.shortcut-list div { display: grid; gap: 2px; }
.shortcut-list dt { color: var(--text); font-weight: 600; }
.shortcut-list dd { margin: 0; color: var(--r-muted); font-size: 12px; }

.option-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
.option-grid.four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.option-grid .real-book-swatch {
  display: inline-block;
  width: 14px;
  height: 14px;
  margin-right: 5px;
  border-radius: 4px;
  vertical-align: -2px;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 18%, transparent);
}
.option-grid button {
  min-height: 30px;
  padding: 4px 5px;
  border: 1px solid var(--r-line);
  border-radius: 7px;
  /* 面板是浅色浮层：选项按钮要有可见的浅底与边框，否则白底上的透明按钮只剩字。 */
  background: var(--r-surface);
  color: inherit;
  cursor: pointer;
  font-size: 12px;
}
.option-grid button:hover { border-color: var(--hover-line); background: var(--surface-3); }
.option-grid button.active { border-color: var(--active-chapter); background: var(--info-surface); color: var(--text); font-weight: 600; }
.option-grid button:focus-visible { outline: 2px solid var(--r-focus); outline-offset: 1px; }

/* 背景主题：光写「纸白 / 暖黄 / 柔灰 / 夜间」四个词，点下去才知道长什么样。
   每个选项前面补一块真实色块（取的就是各主题的纸色）。 */
.theme-swatches button { display: flex; align-items: center; justify-content: center; gap: 5px; }
.theme-swatches button::before {
  content: ''; flex: 0 0 auto; width: 12px; height: 12px; border-radius: 3px;
  border: 1px solid color-mix(in srgb, var(--text) 18%, transparent);
}
.theme-swatches .swatch-paper::before { background: #f7f3e8; }
.theme-swatches .swatch-sepia::before { background: #efe1c3; }
.theme-swatches .swatch-gray::before { background: #dfdfd9; }
.theme-swatches .swatch-night::before { background: #1b1f22; }

/* 微信读书风格经典阅读模式：浅灰画布 + 干净顶栏 + 居中纸面 + 右侧 48×48 圆形悬浮工具栏 */
.reader-wrap.is-classic {
  --classic-accent: #1b88ee;
  --classic-border: rgba(13, 20, 30, 0.06);
  --classic-muted: rgba(13, 20, 30, 0.5);
  --classic-bar-bg: rgba(244, 245, 247, 0.94);
  --classic-rail-bg: #ffffff;
  --classic-rail-fg: #4a515a;
  --classic-rail-shadow: 0 4px 16px rgba(0, 0, 0, 0.06);
  --classic-rail-hover-shadow: 0 6px 22px rgba(0, 0, 0, 0.1);
}
.reader-wrap.is-classic.is-night {
  --classic-border: rgba(255, 255, 255, 0.08);
  --classic-muted: rgba(216, 216, 216, 0.55);
  --classic-bar-bg: rgba(24, 25, 28, 0.94);
  --classic-rail-bg: #26282c;
  --classic-rail-fg: #c9cdd4;
  --classic-rail-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
  --classic-rail-hover-shadow: 0 6px 22px rgba(0, 0, 0, 0.42);
}

.reader-toolbar.is-classic {
  min-height: 72px;
  padding: 6px 32px;
  background: var(--classic-bar-bg);
  border-bottom: 1px solid var(--classic-border);
  box-shadow: none;
  backdrop-filter: blur(12px);
}
.reader-wrap.is-classic.is-night .reader-toolbar.is-classic,
.reader-wrap.is-classic.is-night .reader-toolbar.is-classic .reader-book-title,
.reader-wrap.is-classic.is-night .reader-toolbar.is-classic .tool-button {
  color: #e5e7eb;
}
.classic-chapter-subtitle {
  flex: 1 1 auto;
  min-width: 0;
  margin-right: 12px;
  font-size: 13px;
  color: var(--classic-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reader-wrap.is-classic .reader-content {
  padding: 56px clamp(40px, 6vw, 76px) 108px;
  border-radius: 12px;
  border: 1px solid var(--classic-border);
  box-shadow: 0 2px 16px rgba(0, 0, 0, 0.03);
}
.reader-wrap.is-classic .reader-content.is-classic-double {
  position: relative;
  width: min(calc(100vw - 140px), 1320px) !important;
  max-width: min(calc(100vw - 140px), 1320px) !important;
  flex-basis: min(calc(100vw - 140px), 1320px) !important;
  padding: 48px clamp(36px, 4vw, 56px) 96px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 56px;
  align-content: start;
}
.reader-wrap.is-classic .reader-content.is-classic-double::before {
  content: '';
  position: absolute;
  top: 56px;
  bottom: 108px;
  left: 50%;
  width: 1px;
  background: var(--classic-border);
  pointer-events: none;
}
.reader-wrap.is-classic .reader-content.is-classic-double .ch-title,
.reader-wrap.is-classic .reader-content.is-classic-double .classic-chapter-footer,
.reader-wrap.is-classic .reader-content.is-classic-double .ai-budget-status,
.reader-wrap.is-classic .reader-content.is-classic-double .reader-gap,
.reader-wrap.is-classic .reader-content.is-classic-double .classic-inline-note {
  grid-column: 1 / -1;
}
.reader-wrap.is-classic .reader-content.classic-mark-wavy :deep(mark.hl-mark) {
  background: transparent;
  text-decoration: underline wavy #e6a23c;
  text-decoration-thickness: 1.5px;
  text-underline-offset: 4px;
}
.reader-wrap.is-classic .reader-content.classic-mark-wavy :deep(mark.hl-mark.hl-green) { text-decoration-color: #2fa866; }
.reader-wrap.is-classic .reader-content.classic-mark-wavy :deep(mark.hl-mark.hl-blue) { text-decoration-color: #1b88ee; }
.reader-wrap.is-classic .reader-content.classic-mark-wavy :deep(mark.hl-mark.hl-red) { text-decoration-color: #e05252; }
.reader-wrap.is-classic .reader-content.classic-mark-wavy :deep(mark.hl-mark.hl-purple) { text-decoration-color: #8b62e8; }
.reader-wrap.is-classic .reader-content.classic-mark-line :deep(mark.hl-mark) {
  background: transparent;
  text-decoration: underline solid #e6a23c;
  text-decoration-thickness: 1.8px;
  text-underline-offset: 4px;
}
.reader-wrap.is-classic .reader-content.classic-mark-line :deep(mark.hl-mark.hl-green) { text-decoration-color: #2fa866; }
.reader-wrap.is-classic .reader-content.classic-mark-line :deep(mark.hl-mark.hl-blue) { text-decoration-color: #1b88ee; }
.reader-wrap.is-classic .reader-content.classic-mark-line :deep(mark.hl-mark.hl-red) { text-decoration-color: #e05252; }
.reader-wrap.is-classic .reader-content.classic-mark-line :deep(mark.hl-mark.hl-purple) { text-decoration-color: #8b62e8; }
.classic-para-note-badge {
  position: absolute;
  right: -30px;
  top: 0.28em;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid var(--classic-border);
  background: var(--classic-rail-bg);
  color: var(--classic-muted);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
  text-indent: 0;
  cursor: pointer;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.06);
  transition: color 0.14s ease, border-color 0.14s ease, background 0.14s ease;
}
.classic-para-note-badge:hover {
  color: var(--classic-accent);
  border-color: color-mix(in srgb, var(--classic-accent) 40%, transparent);
  background: color-mix(in srgb, var(--classic-accent) 8%, var(--classic-rail-bg));
}
.reader-wrap.is-classic .ch-title {
  font-size: 1.32em;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--reader-paper-text);
  margin-bottom: 1.5em;
  padding-bottom: 0.75em;
  border-bottom: 1px solid var(--classic-border);
}

.reader-bottombar.is-classic {
  left: auto;
  right: max(24px, calc(50% - 490px));
  top: 50%;
  bottom: auto;
  transform: translateY(-50%);
  flex-direction: column;
  /* 11 颗按钮是竖栏的高度上限：间距收紧，矮窗口靠 wrap 折成两列兜底。 */
  gap: 10px;
  max-height: calc(100% - 120px);
  flex-wrap: wrap;
  align-content: flex-start;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  backdrop-filter: none;
}
.reader-bottombar.is-classic.is-classic-double {
  right: max(16px, calc(50% - 716px));
}
.reader-bottombar.is-classic.reader-tools-hidden {
  transform: translate(12px, -50%);
}
.reader-bottombar.is-classic .bottom-button {
  position: relative;
  width: 48px;
  min-width: 48px;
  height: 48px;
  padding: 0;
  gap: 0;
  border-radius: 50%;
  border: 1px solid var(--classic-border);
  background: var(--classic-rail-bg);
  color: var(--classic-rail-fg);
  box-shadow: var(--classic-rail-shadow);
  transition: transform 0.16s ease, box-shadow 0.16s ease, color 0.16s ease, background 0.16s ease;
}
.reader-bottombar.is-classic .bottom-button[data-tip]::after {
  content: attr(data-tip);
  position: absolute;
  right: calc(100% + 10px);
  top: 50%;
  transform: translate(4px, -50%);
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(28, 30, 34, 0.9);
  color: #f4f6f9;
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.14s ease, transform 0.14s ease;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.16);
}
.reader-bottombar.is-classic .bottom-button[data-tip]:hover::after {
  opacity: 1;
  transform: translate(0, -50%);
}
.reader-bottombar.is-classic .bottom-button svg {
  width: 20px;
  height: 20px;
}
.reader-bottombar.is-classic .bottom-button-text {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}
.reader-bottombar.is-classic .bottom-button:hover {
  transform: translateY(-1px);
  color: var(--classic-accent);
  background: var(--classic-rail-bg);
  box-shadow: var(--classic-rail-hover-shadow);
}
.reader-bottombar.is-classic .bottom-button.active {
  color: var(--classic-accent);
  border-color: color-mix(in srgb, var(--classic-accent) 32%, transparent);
  background: color-mix(in srgb, var(--classic-accent) 10%, var(--classic-rail-bg));
  box-shadow: var(--classic-rail-hover-shadow);
}
.reader-bottombar.is-classic .bottom-panel {
  left: auto;
  right: 62px;
  bottom: auto;
  top: 50%;
  transform: translateY(-50%);
  border-radius: 14px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.12);
}
.reader-wrap.is-classic.is-night .reader-bottombar.is-classic .bottom-panel {
  background: #232529;
  border-color: rgba(255, 255, 255, 0.1);
  color: #e5e7eb;
}
.reader-wrap.is-classic.is-night .reader-bottombar.is-classic .bottom-panel .control-label {
  color: rgba(229, 231, 235, 0.62);
}

/* 经典模式章末导航：微信读书式双按钮条（上一章次按钮 + 下一章主按钮）。 */
.classic-chapter-footer {
  display: flex;
  align-items: stretch;
  gap: 12px;
  margin-top: 32px;
}
.classic-chapter-footer .chapter-end-card {
  margin-top: 0;
  flex: 1 1 auto;
}
.reader-wrap.is-classic .classic-chapter-footer {
  margin-top: 44px;
  padding-top: 24px;
  border-top: 1px solid var(--classic-border);
}
.reader-wrap.is-classic .classic-chapter-prev,
.reader-wrap.is-classic .classic-chapter-footer .chapter-end-card {
  min-height: 48px;
  padding: 12px 20px;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.16s ease;
}
.reader-wrap.is-classic .classic-chapter-prev {
  flex: 0 1 42%;
  border: 1px solid var(--classic-border);
  background: transparent;
  color: var(--classic-muted);
  text-align: left;
}
.reader-wrap.is-classic .classic-chapter-prev:hover {
  color: var(--reader-paper-text);
  border-color: color-mix(in srgb, var(--reader-paper-text) 24%, transparent);
  background: color-mix(in srgb, var(--reader-paper-text) 4%, transparent);
}
.reader-wrap.is-classic .classic-chapter-footer .chapter-end-card {
  border: 1px solid color-mix(in srgb, var(--classic-accent) 26%, transparent);
  background: color-mix(in srgb, var(--classic-accent) 8%, transparent);
  color: var(--classic-accent);
}
.reader-wrap.is-classic .classic-chapter-footer .chapter-end-card:hover {
  background: var(--classic-accent);
  border-color: var(--classic-accent);
  color: #ffffff;
}

/* 经典模式划词工具条：微信读书式深色圆角胶囊，在纸面上保持高对比度。 */
.reader-wrap.is-classic .sel-bar {
  background: #2c2e33;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 999px;
  padding: 5px 8px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
}
.reader-wrap.is-classic.is-night .sel-bar {
  background: #363940;
  border-color: rgba(255, 255, 255, 0.14);
}
.reader-wrap.is-classic .sel-bar-btn {
  color: #f3f4f6;
  border-radius: 999px;
}
.reader-wrap.is-classic .sel-bar-btn:hover {
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
}
.reader-wrap.is-classic .sel-bar-btn-ai {
  color: #b7a6ff;
}
.reader-wrap.is-classic .sel-bar-sep {
  background: rgba(255, 255, 255, 0.16);
}

/* 经典模式底部细进度条统一采用微信读书主题蓝。 */
.reader-wrap.is-classic .reader-progress-fill.book,
.reader-wrap.is-classic .reader-progress-fill.chapter {
  background: var(--classic-accent);
}

/* 分页纸面给右侧工具轨留位置，工具显隐不触发重新分页。 */
.reader-wrap.is-classic-paged .real-book-host { padding-right: 72px; }
.reader-wrap.is-classic-paged .reader-bottombar.is-classic { right: 14px; gap: clamp(4px, 1.5vh, 14px); }
@media (max-height: 560px) {
  .reader-wrap.is-classic-paged .reader-bottombar.is-classic .bottom-button { width: 36px; height: 36px; min-height: 36px; }
}

@media (max-width: 1080px) {
  .reader-bottombar.is-classic {
    right: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .reader-wrap, .reader-wrap *, .reader-toolbar, .reader-bottombar, .reader-progress-fill { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
}

:deep(button:focus-visible), :deep(.n-button:focus-visible), :deep(.n-input:focus-within) {
  outline: 2px solid var(--active-chapter);
  outline-offset: 2px;
}

/* 右侧竖向导航轨固定在抽屉右侧，不随对话区滚动、不出滚动条 */
.ai-top-bar.sider-rail { flex-shrink: 0; height: 100%; overflow: hidden; }
.ai-clean-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 8px; }
.memory-item-actions { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.memory-edit-form { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; padding-top: 8px; border-top: 1px dashed rgba(242, 216, 135, 0.25); }
.memory-edit-buttons { display: flex; align-items: center; gap: 6px; }

.sider-composer-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.sider-composer-chips { flex-wrap: wrap; }
.sider-composer-send { margin-left: auto; white-space: nowrap; }

.ai-model-row { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
.ai-model-row .n-select { flex: 1 1 auto; min-width: 0; }
.ai-recall-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 8px; }
.ai-recall-hint { color: var(--r-muted, #646a73); font-size: 11px; line-height: 1.5; }

.memory-timeline > summary { cursor: pointer; list-style: none; display: flex; align-items: baseline; gap: 4px; }
.memory-timeline > summary::-webkit-details-marker { display: none; }
.memory-timeline > summary::after { content: '⌄'; margin-left: auto; opacity: 0.6; }
.memory-timeline[open] > summary::after { content: '⌃'; }

/* 模型回答的 Markdown：只做排版，不加卡片，跟气泡同一套字号。 */
.md-body p { margin: 0 0 6px; }
.md-body p:last-child { margin-bottom: 0; }
.md-body strong { font-weight: 600; }
.md-body ul, .md-body ol { margin: 4px 0 6px; padding-left: 18px; }
.md-body li { margin: 2px 0; }
.md-body code { padding: 0 3px; border-radius: 4px; background: var(--surface-3, rgba(127, 127, 127, 0.12)); font-size: 12px; }
.md-body pre { overflow-x: auto; padding: 8px; border-radius: 6px; background: var(--surface-3, rgba(127, 127, 127, 0.12)); }
.md-body h3, .md-body h4, .md-body h5 { margin: 8px 0 4px; font-size: 13px; }
.md-body blockquote { margin: 4px 0; padding-left: 8px; border-left: 2px solid var(--r-line); color: var(--r-muted); }
.md-body table { border-collapse: collapse; font-size: 12px; }
.md-body th, .md-body td { padding: 2px 6px; border: 1px solid var(--r-line); }
/* AI 助手独立设置弹窗（teleport 到 body，不能依赖 .sider-shell 内的变量） */
.ai-settings-modal { width: min(520px, calc(100vw - 48px)); }
.ai-settings-body { display: flex; flex-direction: column; gap: 16px; }
.ai-settings-section { display: flex; flex-direction: column; gap: 8px; padding-bottom: 14px; border-bottom: 1px solid rgba(15, 23, 42, 0.08); }
.ai-settings-section:last-child { padding-bottom: 0; border-bottom: 0; }
.ai-settings-label { font-size: 13px; font-weight: 600; color: #1f2329; }
.ai-settings-hint { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11.5px; line-height: 1.6; color: #646a73; }
.ai-settings-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.ai-settings-row .ai-settings-hint { margin-top: 3px; }
:global(body[data-skin="dark"]) .ai-settings-label { color: #f1f5f9; }
:global(body[data-skin="dark"]) .ai-settings-hint { color: #94a3b8; }
:global(body[data-skin="dark"]) .ai-settings-section { border-bottom-color: rgba(255, 255, 255, 0.09); }
</style>
