import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { REALBOOK_PHONE_KEY } from '../storageKeys'
import {
  PAGE_TEXTURE_HEIGHT,
  PAGE_TEXTURE_MARGIN_BOTTOM,
  PAGE_TEXTURE_MARGIN_INNER,
  PAGE_TEXTURE_MARGIN_OUTER,
  PAGE_TEXTURE_MARGIN_TOP,
  PAGE_TEXTURE_WIDTH,
} from './realBookTexture'

/** 舞台版面尺寸：JS 算版心、CSS 按同一组数排版，两处必须同源。 */
export interface RealBookStageLayoutBox {
  pageWidth: number
  pageHeight: number
  paddingX: number
  paddingY: number
  contentWidth: number
  contentHeight: number
}

export interface RealBookStageLayoutProps {
  variant: 'book' | 'sheet'
  renderer: 'css' | 'webgl'
  fontSize: number
  lineHeight: number
  fontFamily: string
  letterSpacing: number
  pageMargin?: 'narrow' | 'normal' | 'wide'
  paragraphGap: number
  headHeight: number
  footHeight: number
  columns: number
}

export interface RealBookStageLayoutDeps {
  props: RealBookStageLayoutProps
  hostRef: Ref<HTMLElement | null>
  verticalRequested: ComputedRef<boolean>
  effectiveRenderer: ComputedRef<boolean>
  webglFailed: Ref<boolean>
  /** 纸垛最大抬升/书脚让位由舞台的 spine 段算；updateLayout 挂载后才跑，延迟取。 */
  maxStackLiftPx: () => number
  blockBandPx: () => number
}

/**
 * 每层纸的纵深（px）。参考图是一本厚书：书脚露出的纸垛接近半指高，
 * 一层 3.4px，整本最多 12 层约 41px，书脚才读得出「一摞纸」。
 */
export const BLOCK_DEPTH_PER_LAYER_PX = 3.4

/**
 * 真实书籍的开本：单页宽高比。参考图是一本接近正方形的书（单页约 1:1），
 * 摊开后的双页近乎占满画面宽度，上下留出一条桌面——这就是它「方」的来源。
 */
export const BOOK_PAGE_ASPECT = 1

/**
 * V 形摊开角（deg）：两页以书脊为轴向外掀起的角度。
 * 翻页的起翻角与落位角都由它推出来——两处必须同一个数，否则落定时会错开一个折角。
 *
 * 参考图里摊开的纸几乎是平的，只在书脊有一条极浅的折痕；9° 的 V 形会把书脊
 * 读成一道深谷，所以压到 4°。透视下两页外缘仍会微微向观者掀起来。
 */
export const BEND_DEG = 4

/**
 * 翻动页转轴到摊开中心线的距离（px）。
 *
 * 书心不占宽度（见 `.real-book-gutter`）：两页以各自的装订边为 3D 轴心，
 * 内缘正好落在中心线上，所以翻动页就直接绕中心线翻。
 */
export const FLIP_ANCHOR_OFFSET_PX = 0

/**
 * 底栏让位（px）：真实书籍的图标底栏常驻在视口底部，
 * 书要在它上方留出一段，封面下沿、纸垛切口的层线才看得见，
 * 不会被底栏压住。参考图里书脚与底栏之间也有一段空桌。
 */
export const REALBOOK_BAR_CLEARANCE_PX = 56

/**
 * 俯仰角到纸垛可见高度的换算：以 16° 为基准（此时纸垛的屏幕高度≈纸垛纵深），
 * 俯仰越深，纸垛与页面拱起在屏幕上越高。35° 约为 2.05 倍。
 * 参考图 2 是浅俯仰（纸垛只露一窄条），参考图 1 是深俯仰（纸垛与拱起都很高），
 * 两张图对应的是同一条连续曲线。
 */
export const MAX_PITCH_VIEW_FACTOR = Math.sin((35 * Math.PI) / 180) / Math.sin((16 * Math.PI) / 180)

/** 书脚让位：封面包边 + 投影 + 常驻底栏。 */
export const REALBOOK_STAGE_PADDING_Y_PX = 28

/**
 * 版面域：舞台尺寸 → 页尺寸/版心/栏宽的换算与量测样式。
 *
 * 从 RealBookStage.vue 整块搬出来；宿主元素与渲染器状态由舞台注入，
 * 模板沿用同名变量。分页、投影与舞台编排都读这里产出的 layout。
 */
export function useRealBookStageLayout(deps: RealBookStageLayoutDeps) {
  const { props, hostRef, verticalRequested, effectiveRenderer, webglFailed, maxStackLiftPx, blockBandPx } = deps

  /** 窄屏单页：窗口宽度小于 768 或本机调试开关打开时启用。 */
  const phone = ref(false)
  /** 手机单页走参考站的固定 20px 档：桌面字号偏好（18→22）在窄屏上会把一页挤成两行。 */
  const layoutFontSize = computed(() => (phone.value && !verticalRequested.value ? 20 : Math.max(1, props.fontSize)))
  const forcePhone = (() => {
    try {
      return localStorage.getItem(REALBOOK_PHONE_KEY) === '1'
    } catch {
      return false
    }
  })()

  /** 版面尺寸：双页摊开，每页宽度取舞台的一半，页高按开本比例约束。 */
  const layout = ref<RealBookStageLayoutBox>({
    pageWidth: 480,
    pageHeight: 640,
    paddingX: 43,
    paddingY: 38,
    contentWidth: 420,
    contentHeight: 560,
  })
  const lineHeightPx = computed(() => Math.max(1, layoutFontSize.value) * Math.max(0.5, props.lineHeight))
  const paragraphGapPx = computed(() => Math.max(0, layoutFontSize.value) * Math.max(0, props.paragraphGap))

  /** 书页模式的栏数与栏间距；栏间距跟着字号走，换字号不会把两栏挤到一起。 */
  const pageColumns = computed(() => (props.columns === 2 ? 2 : 1))
  const columnGapPx = computed(() => Math.round(Math.max(1, layoutFontSize.value) * 3))
  /** 一张书页折几栏就是一页翻几步：书台一页=一页，书页一页=栏数个分页器页。 */
  const pageStep = computed(() => (props.variant === 'sheet' ? pageColumns.value : 1))
  /**
   * 一次翻页前进多少页。
   *
   * 书台是**双页摊开**：翻一张纸会同时换掉左右两页——旧右页翻到对面成为新的左页，
   * 新的右页是再往后一页。所以一次翻页要前进 2 页。若只前进 1 页，读者会看到
   * 旧右页滑到左页、右页换成下一页，那是「挪一个窗口」，不是「翻一张纸」。
   *
   * 书页模式一张纸折几栏就是翻几步，用 pageStep。
   */
  const advance = computed(() => (props.variant === 'book' ? (phone.value ? 1 : 2) : pageStep.value))
  /**
   * 页眉页脚占高（px）：它们是排版输入，必须参与页表签名。
   * 不传时按字号推导；显式传入主要是为了让签名可测——同一字号下改占高，页数必须变。
   */
  const headHeightPx = computed(() =>
    props.headHeight > 0 ? Math.round(props.headHeight) : Math.round(Math.max(1, layoutFontSize.value) * 1.8),
  )
  const footHeightPx = computed(() =>
    props.footHeight > 0 ? Math.round(props.footHeight) : Math.round(Math.max(1, layoutFontSize.value) * 1.6),
  )
  /** 书页页脚放翻页按钮，比书台的页码占高得多，必须单独算进版心高度。 */
  const sheetFootHeightPx = computed(() =>
    props.footHeight > 0 ? Math.round(props.footHeight) : Math.round(Math.max(1, layoutFontSize.value) * 3.2),
  )

  function updateLayout(): void {
    const host = hostRef.value
    if (!host) return
    const width = host.clientWidth || 960
    const height = host.clientHeight || 720
    phone.value = props.variant === 'book' && (width < 768 || forcePhone)
    if (verticalRequested.value || (props.variant === 'book' && props.renderer === 'webgl' && !webglFailed.value)) {
      if (phone.value) {
        // 窄屏单页：逻辑页就是视口，版心四边留 24/44，字号固定参考站的 20px 档。
        const marginX = 24
        const marginTop = 44
        const marginBottom = 44
        const foot = Math.max(1, Math.round(layoutFontSize.value * 1.6))
        layout.value = {
          pageWidth: width,
          pageHeight: height,
          paddingX: marginX,
          paddingY: marginTop,
          contentWidth: Math.max(80, width - marginX * 2),
          contentHeight: Math.max(120, height - marginTop - marginBottom - foot),
        }
        return
      }
      // WebGL 使用固定 640×920 逻辑页，再由相机适配视口；分页输入必须与纹理绘制
      // 使用同一组边距，否则页面底部会多一行/少一行。
      const foot = Math.max(1, Math.round(layoutFontSize.value * 1.6))
      const contentWidth = PAGE_TEXTURE_WIDTH - PAGE_TEXTURE_MARGIN_INNER - PAGE_TEXTURE_MARGIN_OUTER
      layout.value = {
        pageWidth: PAGE_TEXTURE_WIDTH,
        pageHeight: PAGE_TEXTURE_HEIGHT,
        paddingX: PAGE_TEXTURE_MARGIN_INNER,
        paddingY: PAGE_TEXTURE_MARGIN_TOP,
        contentWidth,
        contentHeight: Math.max(120, PAGE_TEXTURE_HEIGHT - PAGE_TEXTURE_MARGIN_TOP - PAGE_TEXTURE_MARGIN_BOTTOM - foot),
      }
      return
    }
    if (props.variant === 'sheet') {
      // 纸面铺满舞台可用区：内边留白从宿主盒子扣掉。
      // 不能读 .real-book-viewport 的 clientWidth：那个 flex 项的基础尺寸由纸面自身撑出，
      // 拿它当输入会自反馈，纸面越量越小。
      const box = typeof getComputedStyle === 'function' ? getComputedStyle(host) : null
      const padX = Number.parseFloat(box?.paddingLeft ?? '') + Number.parseFloat(box?.paddingRight ?? '')
      const padY = Number.parseFloat(box?.paddingTop ?? '') + Number.parseFloat(box?.paddingBottom ?? '')
      const sheetWidth = Math.max(320, Math.min(1600, width - (Number.isFinite(padX) ? padX : 48)))
      const sheetHeight = Math.max(320, height - (Number.isFinite(padY) ? padY : 28))
      // 页边距档位在比例留白上加减：窄收紧、宽放宽；钳在 16–104 避免贴边或挤成一条。
      const marginExtra = props.pageMargin === 'narrow' ? -12 : props.pageMargin === 'wide' ? 18 : 0
      const paddingX = Math.round(Math.min(104, Math.max(16, sheetWidth * 0.06 + marginExtra)))
      const paddingY = Math.round(Math.min(56, Math.max(28, sheetHeight * 0.055)))
      const innerWidth = Math.max(160, sheetWidth - paddingX * 2)
      // 栏宽必须与 CSS 的等分结果逐像素一致，否则离屏量出的断行与真实渲染错位、整章漂页。
      const columnWidth = Math.max(120, (innerWidth - columnGapPx.value * (pageColumns.value - 1)) / pageColumns.value)
      layout.value = {
        pageWidth: sheetWidth,
        pageHeight: sheetHeight,
        paddingX,
        paddingY,
        contentWidth: columnWidth,
        contentHeight: Math.max(120, sheetHeight - paddingY * 2 - headHeightPx.value - sheetFootHeightPx.value),
      }
      return
    }
    // 书尽量铺满可用宽度，只留一圈窄桌边：阅读面积优先。
    // 默认俯仰会把投影再放大，因此按 0.88 预留，而不是把整行宽度都塞给书页。
    const availableHeight = Math.floor(height * 0.99) - REALBOOK_STAGE_PADDING_Y_PX - maxStackLiftPx() - blockBandPx()
    const widthLimit = Math.floor(((width * 0.88) / 2) * 0.99)
    // 开本按参考图取接近正方形的单页（宽高约 1:1）：摊开后是一本横向的宽书，
    // 和参考图里「双页几乎占满画面宽度、上下留出桌面」的构图一致。
    // 宽度同时受高度约束：只按宽度算会在矮窗口里把书压成横向卡片。
    const heightLimit = Math.floor(availableHeight / BOOK_PAGE_ASPECT)
    const pageWidth = Math.max(260, Math.min(widthLimit, heightLimit))
    const pageHeight = Math.max(320, Math.min(Math.floor(pageWidth * BOOK_PAGE_ASPECT), availableHeight))
    const paddingX = Math.round(pageWidth * 0.08)
    // 垂直内边距与 CSS 共用同一变量：JS 算版心、CSS 排版，两处不一致就会裁字。
    const paddingY = Math.round(pageHeight * 0.055)
    layout.value = {
      pageWidth,
      pageHeight,
      paddingX,
      paddingY,
      contentWidth: Math.max(120, pageWidth - paddingX * 2),
      // 版心扣掉页眉页脚：它们占走的正是正文能用的高度。
      contentHeight: Math.max(120, pageHeight - paddingY * 2 - headHeightPx.value - footHeightPx.value),
    }
  }

  const measureStyle = computed(() => ({
    width: `${layout.value.contentWidth}px`,
    fontSize: `${layoutFontSize.value}px`,
    lineHeight: `${lineHeightPx.value}px`,
    fontFamily: props.fontFamily,
    // 文字间距参与断行：量测与渲染必须同距，否则行区间与可见文本错位。
    letterSpacing: props.letterSpacing ? `${props.letterSpacing}px` : undefined,
    // 正文段落有 2em 首行缩进（.real-book-para）；量断行不带它，首行就会多盛两个字，
    // 算出的行数比实际少一行，最后一页的末行会被栏底裁掉。
    textIndent: '2em',
  }))

  return {
    layout,
    phone,
    layoutFontSize,
    lineHeightPx,
    paragraphGapPx,
    pageColumns,
    columnGapPx,
    pageStep,
    advance,
    headHeightPx,
    footHeightPx,
    sheetFootHeightPx,
    updateLayout,
    measureStyle,
  }
}
