/** 阅读器的共享类型：外观偏好、听书位置与默认值。 */

/** 每本书独立的听书续播位置。 */
export interface TtsPosition {
  chapterId: string
  paragraphIndex: number
  bodyHash: string
  updatedAt: string
}

/**
 * 阅读纸面主题。`weread-light` / `weread-night` 是微信读书风格外观包（P4.5）：
 * 冷灰白纸面 + 微信读书式 chrome（主题驱动，见 reader.css 的 is-weread 段）。
 */
export type ReaderTheme = 'paper' | 'sepia' | 'gray' | 'night' | 'weread-light' | 'weread-night'

export type ReaderFontFamily = 'serif' | 'system' | 'mono' | 'wenkai'

export type ReaderContentWidth = 'narrow' | 'medium' | 'wide'

export type ReaderParagraphSpacing = 'compact' | 'normal' | 'relaxed'

export type ReaderFocusMode = 'off' | 'line' | 'one' | 'three' | 'five'
export type ReaderLineGuide = 'off' | 'pointer' | 'center'

export type ReaderReadingMode = 'scroll' | 'screen'

/**
 * 阅读界面（与 `ReaderReadingMode` 正交）：`classic` 是现有的滚动/翻屏，
 * `sheet` 是单张书页的分页排版（单栏或双栏），`realbook` 是双页 3D 的「真实书籍」。
 * 对外文案只用「经典模式 / 书页模式 / 真实书籍」。
 */
export type ReaderBookView = 'classic' | 'sheet' | 'realbook'

/** 书页模式的每页栏数：`single` 一栏到底，`double` 左右两栏续排。 */
export type ReaderSheetColumns = 'single' | 'double'

/** 批注手写字体：只影响批注呈现，不改正文字体与分页量测。 */
export type ReaderHandwritingFont = 'none' | 'kai' | 'xingshu'

export type ReaderTextOrientation = 'horizontal' | 'vertical'

export interface ReaderPrefs {
  fontSize: number
  lineHeight: number
  theme: ReaderTheme
  fontFamily: ReaderFontFamily
  /**
   * 真实书籍的书页字体；缺省 `wenkai`（参考站默认的霞鹜文楷）。
   * 只影响书页排版，不改经典模式的正文。
   */
  bookFontFamily?: ReaderFontFamily
  /**
   * 真实书籍模式的字号（px，12–40）；缺省 22。
   * 与经典模式的 `fontSize` 独立存储，切换模式时不互相覆盖。
   */
  realBookFontSize?: number
  /** 真实书籍的版式方向；与经典阅读的 textOrientation 独立。 */
  realBookTextOrientation?: ReaderTextOrientation
  /**
   * 真实书籍模式的行距（倍数，1.2–2.5）；缺省 1.5。
   * 与经典模式的 `lineHeight` 独立存储，切换模式时不互相覆盖。
   */
  realBookLineHeight?: number
  contentWidth: ReaderContentWidth
  paragraphSpacing: ReaderParagraphSpacing
  paragraphIndent: boolean
  focusMode: ReaderFocusMode
  /** 经典阅读的当前行提示；缺省关闭。 */
  lineGuide?: ReaderLineGuide
  /** 经典阅读的段落边缘色条；缺省关闭。 */
  gutterBar?: boolean
  /** 经典阅读的排版方向；缺省 `horizontal`（横排），旧设置文件缺字段即横排。 */
  textOrientation?: ReaderTextOrientation
  readingMode: ReaderReadingMode
  /** 阅读界面；缺省 `classic`（连续滚动），旧设置文件缺字段同样落到经典模式。 */
  bookView?: ReaderBookView
  /** 书页模式的每页栏数；缺省 `double`，旧设置文件缺字段即双栏。 */
  sheetColumns?: ReaderSheetColumns
  /** 批注手写字体；缺省 `none`（与正文同体）。 */
  handwritingFont?: ReaderHandwritingFont
  /**
   * 真实书籍的页内批注开关；缺省 `true`。
   * 只控制带 note 的划线是否在书页正文流中显示，不影响划线底色。
   */
  showInlineNotes?: boolean
  /** 自动滚屏速度档，1–5（越界夹紧）；缺省按 DEFAULT_READER_PREFS。 */
  autoScrollSpeed?: number
  /** 连续滚动到章末时自动接下一章；缺省按 DEFAULT_READER_PREFS。 */
  autoNextChapter?: boolean
  /** 护眼压暗：正文区叠一层黑色遮罩的不透明度百分比，0–70（越界夹紧）；0 = 关，缺省按 DEFAULT_READER_PREFS。 */
  dim?: number
  /** 渲染层净化整段站点尾巴（字体面板「净化」）；缺省 true，旧文件缺字段等于 true。 */
  hideSiteTail?: boolean
  /** 是否默认收起顶栏与右侧胶囊（字体面板「工具一直显示」的反义）；缺省 true，旧文件缺字段等于 true。 */
  hideReaderChrome?: boolean
  /** 高亮色带颜色（十六进制，如 #ffe45c）；缺省按主题内置黄色。 */
  highlightColor?: string
  /** 高亮色带透明度 0–100；缺省 35。 */
  highlightOpacity?: number
  /**
   * 经典模式页边距档位：窄 / 标准 / 宽。只改正文的水平留白；
   * 缺省 `normal`，旧设置文件缺字段按标准。
   */
  pageMargin?: 'narrow' | 'normal' | 'wide'
  /** 文字间距（px，0–6，0.5 步进）；缺省 0（不加字距）。 */
  letterSpacing?: number
  /**
   * 经典模式自定义背景：纯色或书库 `backgrounds/` 目录里的图片（安全文件名）。
   * 缺省无（跟随主题纸色）。设置后覆盖主题纸色，夜间主题下仍按主题混合压暗。
   */
  customBackground?: { kind: 'color'; color: string } | { kind: 'image'; image: string }
  /**
   * 自定义正文字体：书库 `fonts/` 目录里的字体文件安全文件名（经 `spbf-font://u/` 提供）。
   * 存在时覆盖 `fontFamily` 的取值；删除/清空后回退四族。
   */
  customFontName?: string
  /**
   * 定时夜间：进入时间窗自动切到夜间主题，出窗还原手动主题。
   * `start`/`end` 为 `"HH:mm"`，支持跨零点（22:00 → 07:00）；同值视为不启用。
   */
  nightSchedule?: ReaderNightSchedule
  /** 久坐提醒间隔（分钟，0 = 关，5–120）；缺省 0。 */
  restReminderMinutes?: number
}

/** 定时夜间的时间窗；`start`/`end` 用 `"HH:mm"`，允许跨零点。 */
export interface ReaderNightSchedule {
  enabled: boolean
  start: string
  end: string
}

/** 网页阅读模式的页边距档位。 */
export type WebReadingPageMargin = 'narrow' | 'normal' | 'wide'

/** 网页阅读模式（内置浏览器的阅读模式）偏好；与本地阅读器 ReaderPrefs 分开。 */
export interface WebReadingPrefs {
  /** 自动模式用翻页（true，一屏一页）还是连续滚动（false）。 */
  autoPage: boolean
  /** 自动滚动/自动翻页速度档，1–5。 */
  autoSpeed: number
  /** 翻页模式下的版面：1 单栏、2 双栏（左右两页，像翻开的书）。滚动模式下忽略。 */
  columns: 1 | 2
  /** 排版页边距档位：窄 / 标准 / 宽。只改阅读覆层非分栏排版的留白；分栏版心仍随 contentWidth。 */
  pageMargin: WebReadingPageMargin
}

/** 朗读偏好（Web speechSynthesis） */
export interface TtsPrefs {
  /** 语速，0.5–2 */
  rate: number
  /** 一章读完后自动跳下一章继续 */
  autoNextChapter: boolean
  source: 'system' | 'online'
  systemVoiceURI: string
  onlineEndpoint: string
  onlineModel: string
  onlineVoice: string
  /** 在线密钥只存在主进程；此字段不含明文。 */
  onlineKeyConfigured: boolean
  /**
   * 分角色音色：角色名 → 在线音色 id。旁白固定用 `onlineVoice`；
   * 没配的角色回落到旁白音色。缺省无（等于不分角色）。
   */
  roleVoices?: Record<string, string>
}

/** 应用界面外观：浅色 / 深色；阅读正文主题独立保存。 */
export type Skin = 'light' | 'dark'

/** 外观偏好 */
export interface AppearancePrefs {
  skin: Skin
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  theme: 'paper',
  fontFamily: 'serif',
  bookFontFamily: 'wenkai',
  fontSize: 18,
  lineHeight: 1.8,
  realBookFontSize: 22,
  realBookTextOrientation: 'horizontal',
  realBookLineHeight: 1.5,
  contentWidth: 'medium',
  paragraphSpacing: 'normal',
  paragraphIndent: true,
  focusMode: 'off',
  lineGuide: 'off',
  gutterBar: false,
  textOrientation: 'horizontal',
  readingMode: 'screen',
  bookView: 'classic',
  sheetColumns: 'double',
  handwritingFont: 'none',
  showInlineNotes: true,
  autoScrollSpeed: 3,
  autoNextChapter: false,
  dim: 0,
  hideSiteTail: true,
  hideReaderChrome: true,
  highlightColor: '#ffe45c',
  highlightOpacity: 35,
  pageMargin: 'normal',
  letterSpacing: 0,
  nightSchedule: { enabled: false, start: '22:00', end: '07:00' },
  restReminderMinutes: 0,
}

export const DEFAULT_WEB_READING_PREFS: WebReadingPrefs = {
  autoPage: true,
  autoSpeed: 3,
  columns: 1,
  pageMargin: 'normal',
}

export const DEFAULT_TTS_PREFS: TtsPrefs = {
  rate: 1,
  autoNextChapter: true,
  source: 'system',
  systemVoiceURI: '',
  onlineEndpoint: '',
  onlineModel: '',
  onlineVoice: '',
  onlineKeyConfigured: false,
}

export const DEFAULT_APPEARANCE_PREFS: AppearancePrefs = {
  skin: 'light',
}
