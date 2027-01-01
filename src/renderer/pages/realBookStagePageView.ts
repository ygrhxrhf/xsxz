import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { ReaderFocusMode } from '@shared/types'
import { chapterImageHeight, parseChapterImage } from '@shared/chapterImages'
import type { RealBookLine, RealBookPage } from './realBookPager'
import { decorateTextWithNotes, type NoteTextMark, type NoteTextPart, type RealBookNote } from './realBookNotes'
import type { RealBookTexturePage, RealBookTextureStyle } from './realBookTexture'
import type { RealBookWindow } from './realBookWindow'
import type { RealBookStageLayoutBox } from './realBookStageLayout'
import type { RealBookPalette } from './realBookStagePalette'
import type { RealBookVerticalLayout } from './realBookStagePagination'

export interface HighlightSpan {
  /** 段落下标（原始下标，与经典模式一致） */
  index: number
  /** 段内起始偏移（含） */
  start: number
  /** 段内结束偏移（不含） */
  end: number
  color?: string
}

/** 页投影只关心在飞纸的走向与起落页；完整 FlipRun 归舞台翻页引擎。 */
export interface RealBookFlipHead {
  direction: 1 | -1
  from: number
  to: number
}

/** 一页里要渲染的文字片段。 */
export interface PageTextPiece {
  kind: 'text'
  key: string
  paragraph: number
  original: number
  start: number
  end: number
  continued: boolean
  lines: readonly RealBookLine[]
  segs: NoteTextPart[]
}

export interface PageNotePiece {
  kind: 'note'
  key: string
  note: RealBookNote
}

/** CSS 3D 回退里的页内图片块。 */
export interface PageImagePiece {
  kind: 'image'
  key: string
  file: string
  width: number
  height: number
  caption: string
  displayHeight: number
}

export type PagePiece = PageTextPiece | PageNotePiece | PageImagePiece

export interface RealBookStagePageViewProps {
  paragraphs: string[]
  paragraphIndexes: number[]
  highlights: HighlightSpan[]
  verticalHighlights?: readonly (HighlightSpan & { chapterId: string })[]
  notes: RealBookNote[]
  verticalNotes?: readonly (RealBookNote & { chapterId: string })[]
  showNotes: boolean
  searchQuery: string
  chapterTitle: string
  bookTitle: string
  bookId: string
  currentChapterId: string
  focusMode: ReaderFocusMode
  lineHeight: number
  fontFamily: string
  paragraphGap: number
  highlightColor?: string
  highlightOpacity: number
  batchHead: boolean
  batchTail: boolean
}

export interface RealBookStagePageViewDeps {
  props: RealBookStagePageViewProps
  pages: Ref<RealBookPage[]>
  currentPage: Ref<number>
  flips: Ref<RealBookFlipHead[]>
  layout: Ref<RealBookStageLayoutBox>
  layoutFontSize: ComputedRef<number>
  phone: Ref<boolean>
  pageColumns: ComputedRef<number>
  pageStep: ComputedRef<number>
  verticalLayout: Ref<RealBookVerticalLayout | null>
  continuousWindow: ComputedRef<RealBookWindow | null>
  chapterTitleForMergedIndex: (mergedIndex: number) => string
  chapterIdOf: (mergedIndex: number) => string | undefined
  realbookColors: ComputedRef<RealBookPalette>
  webglInk: ComputedRef<string>
  webglMuted: ComputedRef<string>
}

/**
 * 页投影域：页表 → CSS 回退片段 / WebGL 纹理页 / 页眉页码 / 书页栏内容。
 *
 * 从 RealBookStage.vue 整块搬出来；页表、版面与在飞纸由舞台注入，
 * 模板沿用同名变量。批注、划线与搜索标记的投影口径都在这里。
 */
export function useRealBookStagePageView(deps: RealBookStagePageViewDeps) {
  const {
    props,
    pages,
    currentPage,
    flips,
    layout,
    layoutFontSize,
    phone,
    pageColumns,
    pageStep,
    verticalLayout,
    continuousWindow,
    chapterTitleForMergedIndex,
    chapterIdOf,
    realbookColors,
    webglInk,
    webglMuted,
  } = deps

  /** 原始段落下标 → 段内「注」标记。批注关闭时不挂标记，和卡片一起消失。 */
  const noteMarksByParagraph = computed(() => {
    const groups = new Map<number, NoteTextMark[]>()
    if (!props.showNotes) return groups
    for (const note of props.notes) {
      const list = groups.get(note.paragraph)
      if (list) list.push({ id: note.id, offset: note.offset })
      else groups.set(note.paragraph, [{ id: note.id, offset: note.offset }])
    }
    return groups
  })

  /** CSS 3D 回退的图片地址：与 WebGL 同一套 spbf-image 协议。 */
  function bookImageSrc(file: string): string {
    if (!props.bookId || !file) return ''
    return `spbf-image://i/${encodeURIComponent(props.bookId)}/${encodeURIComponent(file)}`
  }

  function blockOfNote(noteId: string, key: string): PageNotePiece | null {
    const note = props.notes.find((item) => item.id === noteId)
    return note ? { kind: 'note', key, note } : null
  }

  function piecesOf(page: RealBookPage | undefined): PagePiece[] {
    if (!page) return []
    const out: PagePiece[] = []
    for (const item of page.items) {
      if (item.kind === 'image') {
        out.push({
          kind: 'image',
          key: `img-${item.paragraph}-${item.anchorOffset}`,
          file: item.file,
          width: item.width,
          height: item.height,
          caption: item.caption,
          displayHeight: item.displayHeight,
        })
        continue
      }
      if (item.kind === 'note') {
        const block = blockOfNote(item.noteId, `note-${item.noteId}-${item.paragraph}`)
        if (block) out.push(block)
        continue
      }
      const paragraphText = props.paragraphs[item.paragraph] ?? ''
      const image = parseChapterImage(paragraphText)
      if (image) {
        // 图片段落被拆到续页时只画一次：后面的片段是空占位。
        if (!item.continued) {
          out.push({
            kind: 'image',
            key: `img-${item.paragraph}`,
            file: image.file,
            width: image.width,
            height: image.height,
            caption: image.caption,
            displayHeight: chapterImageHeight(image, layout.value.contentWidth, layout.value.contentHeight * 0.7),
          })
        }
        continue
      }
      const original = props.paragraphIndexes[item.paragraph]
      if (original === undefined) continue
      const text = paragraphText
      const slice = text.slice(item.start, item.end)
      const local = props.highlights
        .filter((h) => h.index === original)
        .map((h) => ({
          start: Math.max(0, h.start - item.start),
          end: Math.max(0, h.end - item.start),
          color: h.color,
        }))
        .filter((h) => h.end > h.start)
      // 「注」标记只在真正包含锚点的那一段片段里出现；跨页续排时不能每页都挂一个。
      const marks = (noteMarksByParagraph.value.get(original) ?? [])
        .map((mark) => ({ id: mark.id, offset: mark.offset - item.start }))
        .filter((mark) => mark.offset >= 0 && mark.offset <= slice.length && (mark.offset > 0 || item.start === 0))
      out.push({
        kind: 'text',
        key: `${item.paragraph}-${item.start}-${item.end}`,
        paragraph: item.paragraph,
        original,
        start: item.start,
        end: item.end,
        continued: item.continued,
        lines: item.lines ?? [{ start: item.start, end: item.end }],
        segs: decorateTextWithNotes(slice, props.searchQuery, local, marks),
      })
    }
    return out
  }

  /**
   * 摊开的两页各自显示第几页（0-based 页下标）。
   *
   * 翻页中要按纸的走向分开对待：纸正抬起的那一侧立刻换成翻页后的内容——纸一离开，
   * 下面露出来的就该是下一页（否则抬起的纸底下压着和自己一模一样的同一页，看着像没动）；
   * 纸要落下的那一侧保持旧内容到落定为止——它此刻还被纸压着，提前换等于凭空抠掉一页。
   */
  const flipHead = computed(() => flips.value[0] ?? null)
  const flipTail = computed(() => flips.value[flips.value.length - 1] ?? null)
  /**
   * 静态页此刻摊开的是哪一页。
   *
   * 空中有纸时按**整条纸链**算：抬起的那一侧显示最终落点（每张纸都是从它上面掀起来的），
   * 落下的那一侧一直停在翻页前的内容，直到最前面那张纸落定才换——两张纸同时飞的时候
   * 中间那张的落点还压在旧内容上，提前换会让纸底下凭空多出一页。
   */
  const slotPage = computed(() => flipTail.value?.to ?? currentPage.value)
  const leftViewIndex = computed(() => {
    const head = flipHead.value
    if (!head) return currentPage.value - 1
    return head.direction === 1 ? head.from - 1 : slotPage.value - 1
  })
  const rightViewIndex = computed(() => {
    const head = flipHead.value
    if (!head) return currentPage.value
    return head.direction === 1 ? slotPage.value : head.from
  })
  const leftViewPieces = computed(() => piecesOf(pages.value[leftViewIndex.value]))
  const rightViewPieces = computed(() => piecesOf(pages.value[rightViewIndex.value]))

  /**
   * 正被翻动的那张纸：往后翻它是右页、往前翻它是左页，正反面是同一张纸。
   *
   * 正面是抬起的那一页（旧右页 / 旧左页）。背面只画纸：纸背若是半透明字影，
   * 铺在落点那一页上会读成一块灰影，翻页时看着像左边多了个影子。背面保持
   * 不透明纸面，落定后静态页再一次性换成新内容，读者不会看到半透明旧字。
   */
  const flipSheetIndex = computed(() => {
    const head = flipHead.value
    if (!head) return currentPage.value
    return head.direction === -1 ? head.from - 1 : head.from
  })
  const flipSheetPieces = computed(() => piecesOf(pages.value[flipSheetIndex.value]))
  /**
   * 翻动纸背的内容：一张纸的正面是右页，背面就是落到对面后露出的左页。
   *
   * 之前因为“纸背透字会在落点页上叠出灰影”把背面正文整层去掉了，结果翻页中
   * 看到一整块空白纸板——这正是僵硬感的来源之一。正确的做法不是不画，而是
   * 只在转角越过 90° 后画**另一页**内容，并沿纸面镜像；正反面互斥后不会再重影。
   */
  const flipBackIndex = computed(() => {
    const head = flipHead.value
    if (!head) return -1
    return head.direction === 1 ? head.from + 1 : head.from - 2
  })
  const flipBackPieces = computed(() => piecesOf(pages.value[flipBackIndex.value]))
  /** 飞页页眉也随纸的侧面：左页印书名、右页印章节名。 */
  const flipSheetHeader = computed(() => (flipSheetIndex.value % 2 === 1 ? leftHeader.value : rightHeader.value))
  const flipBackHeader = computed(() => (flipBackIndex.value % 2 === 1 ? leftHeader.value : rightHeader.value))

  /**
   * 把分页结果投影成 WebGL 纹理数据。
   *
   * 注意这里不再走 `decorateTextWithNotes` 的 DOM 片段，而是把整段文本和行区间
   * 一起交给纹理层，让 Canvas 按与分页完全相同的断行绘制。
   */
  function texturePageOf(index: number, header = props.chapterTitle): RealBookTexturePage | null {
    const page = pages.value[index]
    if (!page) return null
    if (page.special) {
      return {
        pageNumber: index + 1,
        chapterTitle: '',
        header: '',
        special: page.special,
        label: '',
        items: [],
        source: page.source,
      }
    }
    const vertical = verticalLayout.value
    const verticalPage = vertical?.paper.pages[index]
    if (!page.items.length && !verticalPage) return null
    const items: Array<RealBookTexturePage['items'][number]> = []
    const sourceMarks: Array<{ start: number; end: number; color: string }> = []
    for (const item of page.items) {
      if (item.kind === 'image') {
        items.push({
          kind: 'image',
          file: item.file,
          width: item.width,
          height: item.height,
          caption: item.caption,
          displayHeight: item.displayHeight,
        })
        continue
      }
      if (item.kind === 'note') {
        const note = (verticalPage ? (props.verticalNotes ?? props.notes) : props.notes).find(
          (candidate) => candidate.id === item.noteId,
        )
        // 便签片段数据（lines/continued/continues/textColor）原样透传，纹理层交给上游 renderPage 内联绘制。
        if (note) {
          items.push({
            kind: 'note',
            note,
            height: item.height,
            continued: item.continued,
            continues: item.continues,
            lines: item.lines,
            textColor: item.textColor,
          })
        }
        continue
      }
      const paragraphText = props.paragraphs[item.paragraph] ?? ''
      const image = parseChapterImage(paragraphText)
      if (image) {
        items.push({
          kind: 'image',
          file: image.file,
          width: image.width,
          height: image.height,
          caption: image.caption,
          displayHeight: chapterImageHeight(image, layout.value.contentWidth, layout.value.contentHeight * 0.7),
        })
        continue
      }
      const original = props.paragraphIndexes[item.paragraph]
      if (original === undefined) continue
      const chapterId = chapterIdOf(item.paragraph) ?? (props.currentChapterId || 'chapter')
      const highlights = (
        verticalPage && props.verticalHighlights
          ? props.verticalHighlights.filter((highlight) => highlight.chapterId === chapterId)
          : props.highlights
      )
        .filter((highlight) => highlight.index === original)
        .map((highlight) => ({ start: highlight.start, end: highlight.end, color: highlight.color }))
      const noteAnchors =
        verticalPage && props.verticalNotes && props.showNotes
          ? props.verticalNotes
              .filter((note) => note.chapterId === chapterId && note.paragraph === original)
              .map(({ id, offset }) => ({ id, offset }))
          : (noteMarksByParagraph.value.get(original) ?? [])
      const noteMarks = noteAnchors.map((mark) => mark.offset)
      const chapterSource = verticalPage
        ? { chapterId, sourceParagraph: original, inputIndex: item.paragraph, noteAnchors }
        : {}
      const base = page.paragraphStarts?.get(item.paragraph)
      if (base !== undefined) {
        for (const highlight of highlights)
          sourceMarks.push({
            start: base + highlight.start,
            end: base + highlight.end,
            color: highlight.color ?? 'yellow',
          })
      }
      items.push({
        kind: 'text',
        text: props.paragraphs[item.paragraph] ?? '',
        originalIndex: original,
        ...chapterSource,
        // 章内字符坐标：纹理层据此把这一段的每一行对到参考站排出的真实位置。
        chapterStart: base,
        start: item.start,
        end: item.end,
        continued: item.continued,
        lines: item.lines ?? [{ start: item.start, end: item.end }],
        highlights,
        noteMarks,
      })
    }
    return {
      pageNumber: index + 1,
      chapterTitle: props.chapterTitle,
      // 章首页不印页眉：参考站由 chapterStart 隐去，否则大标题上方还会重复一行章名。
      header: page.source?.chapterStart ? '' : header,
      label: page.label,
      items,
      source: page.source,
      sourceMarks,
      vertical: verticalPage && vertical ? { page: verticalPage, ...vertical.font } : undefined,
    }
  }

  /** 参考站的书页页眉：左页印书名，右页印章节名；手机单页印章节名。 */
  // 连排时页眉随页所在章变（同一本物理书翻到不同章印不同章名）；单章则左书名、右章名。

  const leftHeader = computed(() =>
    continuousWindow.value ? chapterTitleForMergedIndex(leftViewIndex.value) : props.bookTitle || props.chapterTitle,
  )
  const rightHeader = computed(() =>
    continuousWindow.value
      ? chapterTitleForMergedIndex(phone.value ? slotPage.value : rightViewIndex.value)
      : props.chapterTitle,
  )
  const webglLeftPage = computed(() => (phone.value ? null : texturePageOf(leftViewIndex.value, leftHeader.value)))
  const webglRightPage = computed(() =>
    phone.value
      ? texturePageOf(slotPage.value, rightHeader.value)
      : texturePageOf(rightViewIndex.value, rightHeader.value),
  )
  /**
   * 交给 WebGL 层的飞页列表（从旧到新）。
   *
   * 每张纸自带正反面该印哪一页：正面是起手朝上的那一页，背面是落定后朝上的那一页。
   * 单页模式下没有"对面"，正面就是当前页、背面就是落点页。
   */
  /** WebGL 的整本页纹理源：BookModel 按页号取，不再只喂当前左右两页。 */
  const webglPageAt = computed(
    () => (index: number) =>
      texturePageOf(
        index,
        // 连排：每张纸印自己所属章的章名；单章：手机/右页印章名、左页印书名。
        continuousWindow.value
          ? chapterTitleForMergedIndex(pages.value[index]?.paragraph ?? 0)
          : phone.value || index % 2 === 0
            ? rightHeader.value
            : leftHeader.value,
      ),
  )
  /** 当前摊开的叶序号：双页模式 currentPage 是右页，除以 2 就是左侧页数。 */
  const webglTurned = computed(() => (phone.value ? currentPage.value : Math.floor(currentPage.value / 2)))
  const flatStyle = computed<RealBookTextureStyle>(() => ({
    fontSize: layoutFontSize.value,
    lineHeight: props.lineHeight,
    fontFamily: props.fontFamily,
    paragraphGap: props.paragraphGap,
    pageWidth: layout.value.pageWidth,
    pageHeight: layout.value.pageHeight,
    paper: realbookColors.value.paper,
    ink: webglInk.value,
    muted: webglMuted.value,
    searchQuery: props.searchQuery,
    referencePageRender: false,
    highlightColors: props.highlightColor
      ? {
          [props.highlightColor]: `rgba(${parseInt(props.highlightColor.slice(1, 3), 16)},${parseInt(props.highlightColor.slice(3, 5), 16)},${parseInt(props.highlightColor.slice(5, 7), 16)},${props.highlightOpacity / 100})`,
        }
      : undefined,
  }))
  const flatPages = computed(() => {
    const logicalFirst = phone.value || currentPage.value === 0 ? currentPage.value : currentPage.value - 1
    const first = webglPageAt.value(logicalFirst)
    if (phone.value) return [{ side: 'left' as const, page: first }]
    if (currentPage.value === 0)
      return [
        { side: 'left' as const, page: first },
        { side: 'right' as const, page: null },
      ]
    return [
      { side: 'right' as const, page: first },
      { side: 'left' as const, page: webglPageAt.value(currentPage.value) },
    ]
  })

  const pageCount = computed(() => pages.value.length)
  /** 参考站 layout 的正文页数（标题/空白页不计入页码）。 */
  const contentPageCount = computed(() => pages.value.filter((page) => !page.special).length)
  const currentLabel = computed(() => {
    const page = pages.value[currentPage.value]
    // 分批窗口的页数只是当前批的页数，不能冒充整章总页数。
    if (props.batchHead || props.batchTail) return `第 ${currentPage.value + 1} 页`
    if (page?.label && contentPageCount.value > 0) return `第 ${page.label} / ${contentPageCount.value} 页`
    return `第 ${Math.min(currentPage.value + 1, pageCount.value || 1)} / ${Math.max(1, pageCount.value)} 页`
  })
  /** 页码跟着「这一侧此刻显示哪一页」走：抬起的那一侧已经换成新页，号也得跟着换。 */
  const leftPageNumber = computed(() => (leftViewPieces.value.length ? leftViewIndex.value + 1 : 0))
  const rightPageNumber = computed(() => (rightViewPieces.value.length ? rightViewIndex.value + 1 : 0))

  /** 书页模式：这一张纸上从左到右的每一栏内容（单栏只有一栏）。 */
  const sheetFocusAnchor = ref(-1)
  const sheetParagraphFocus = computed(() => props.focusMode !== 'off' && props.focusMode !== 'line')
  const sheetPieces = computed<PagePiece[][]>(() => {
    const out: PagePiece[][] = []
    for (let i = 0; i < pageColumns.value; i += 1) out.push(piecesOf(pages.value[currentPage.value + i]))
    return out
  })

  const sheetPageCount = computed(() => Math.max(1, Math.ceil(pages.value.length / pageStep.value)))
  const sheetPageIndex = computed(() => Math.floor(currentPage.value / pageStep.value))
  const sheetLabel = computed(
    () => `第 ${Math.min(sheetPageIndex.value + 1, sheetPageCount.value)} / ${sheetPageCount.value} 页`,
  )

  return {
    bookImageSrc,
    texturePageOf,
    leftHeader,
    rightHeader,
    leftViewPieces,
    rightViewPieces,
    flipSheetIndex,
    flipBackIndex,
    flipSheetPieces,
    flipBackPieces,
    flipSheetHeader,
    flipBackHeader,
    webglLeftPage,
    webglRightPage,
    webglPageAt,
    webglTurned,
    flatStyle,
    flatPages,
    pageCount,
    currentLabel,
    leftPageNumber,
    rightPageNumber,
    sheetFocusAnchor,
    sheetParagraphFocus,
    sheetPieces,
    sheetPageIndex,
    sheetLabel,
  }
}
