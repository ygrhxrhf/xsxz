import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readerSurface } from '../testSupport/readerSurface'
import { describe, expect, it } from 'vitest'

/**
 * 竖排的接线契约：偏好字段走完「类型 → 主进程校验 → 面板 → 正文样式」这条链，
 * 且不会被只给横排写的几何代码悄悄吞掉。
 */
describe('Reader vertical typesetting contract', () => {
  it('keeps the preference in the shared contract and the settings normalizer', async () => {
    const [types, settings] = await Promise.all([
      // types.ts 只是 re-export，实际定义按域拆在 types/reader.ts。
      readFile(join(process.cwd(), 'src/shared/types/reader.ts'), 'utf-8'),
      readFile(join(process.cwd(), 'src/main/settings.ts'), 'utf-8'),
    ])
    expect(types).toContain("export type ReaderTextOrientation = 'horizontal' | 'vertical'")
    expect(types).toContain('textOrientation?: ReaderTextOrientation')
    expect(types).toContain("textOrientation: 'horizontal',")
    expect(settings).toContain("const READER_TEXT_ORIENTATIONS: readonly ReaderTextOrientation[] = ['horizontal', 'vertical']")
    expect(settings).toContain('textOrientation: readEnum(')
  })

  it('offers the switch in the classic appearance panel only', async () => {
    const source = await readerSurface()
    expect(source).toContain('aria-label="排版方向"')
    expect(source).toContain("item in [{v:'horizontal',l:'横排'},{v:'vertical',l:'竖排'}]")
    // 竖排与屏幕翻页正交：翻屏与书页模式不参与。
    expect(source).toContain(
      "const verticalText = computed(() => isClassic.value && !pagedView.value && textOrientation.value === 'vertical')",
    )
  })

  it('renders the pane in vertical-rl and keeps the reading axis horizontal', async () => {
    const source = await readerSurface()
    expect(source).toContain('.reader-pane.reader-vertical {')
    expect(source).toContain('writing-mode: vertical-rl')
    expect(source).toContain("'reader-vertical': verticalText")
    // 竖排下把纵向滚轮换算到横轴，否则滚不动。
    expect(source).toContain('function onContentWheel(e: WheelEvent)')
    expect(source).toContain('scrollReaderBy(el, true, delta)')
    // 双栏在竖排里会撕开排版，必须让位；窗口化则横竖排共用（阅读轴换横轴）。
    expect(source).toContain('const isLargeChapter = computed(() => paras.value.length > LARGE_CHAPTER_PARAS)')
    expect(source).not.toContain('!verticalText.value && paras.value.length > LARGE_CHAPTER_PARAS')
    expect(source).toContain('const effectiveClassicDouble = computed(() => classicDoubleColumn.value && !verticalText.value)')
  })

  it('sets the chapter title vertically and keeps the horizontal-only cards horizontal', async () => {
    const source = await readerSurface()
    // 章题是正文排版的起点，必须跟着竖排走；留在横排会白白占掉一整列高度。
    const titleRule = source.slice(source.indexOf('.reader-pane.reader-vertical .ch-title {'))
    expect(titleRule.slice(0, 400)).toContain('writing-mode: vertical-rl')
    // 竖排里 border-bottom 会画成题签底下的一条横线，分隔线换到物理左缘。
    expect(titleRule.slice(0, 400)).toContain('border-bottom: 0')
    expect(titleRule.slice(0, 400)).toContain('border-left: 1px solid var(--classic-border)')
    // 提示卡、错误与加载文案是界面文字，仍保持横排。
    expect(source).toContain('.reader-pane.reader-vertical .chapter-end-card,')
    expect(source).toContain('.reader-pane.reader-vertical .loading-hint { writing-mode: horizontal-tb; }')
  })

  it('keeps the reading position when the direction flips', async () => {
    const source = await readerSurface()
    // 旧方向里先记原文锚点，换完版面再落回去；否则 scrollTop/scrollLeft 互不相干，会跳回章首。
    expect(source).toContain('const anchor = !pagedView.value && chapterReady.value ? paragraphAnchor() : null')
    expect(source).toContain('scrollToParagraphOffset(anchor.paragraphIndex, anchor.paragraphOffset, 0)')
    // 竖排下双栏没有意义：面板里把两个按钮禁用并说明。
    expect(source).toContain(':disabled="verticalText" @click="classicDoubleColumn && toggleClassicColumns()"')
    // 排版面板在竖排下按中文习惯叫列距 / 列高。
    expect(source).toContain("verticalText ? '列距' : '行距'")
    expect(source).toContain("verticalText ? '列高' : '列宽'")
  })

  it('lays interface blocks in the pane out horizontally and bounds them by content', async () => {
    const style = await readFile(join(process.cwd(), 'src/renderer/pages/reader.css'), 'utf-8')
    const start = style.indexOf('.reader-pane.reader-vertical .classic-chapter-footer,')
    expect(start).toBeGreaterThan(0)
    const rule = style.slice(start, start + 400)
    // 章末导航 / 续读提示 / 重试按钮组是界面件：不随竖流写成竖条，flex 行轴回到左右向。
    expect(rule).toContain('writing-mode: horizontal-tb')
    expect(rule).toContain('width: max-content')
    // 竖排里 inline-size: min(100%, 24em) 会把卡宽算到列向去，footer 里的卡恢复自然宽。
    expect(style.slice(start, start + 900)).toContain('.reader-pane.reader-vertical .classic-chapter-footer .chapter-end-card { inline-size: auto')
  })
})

describe('Reader vertical large chapter window', () => {
  it('caps the rendered window and migrates it along the horizontal axis', async () => {
    const source = await readerSurface()
    // 渲染窗口上限与迁窗余量横竖排共用同一组常量。
    expect(source).toContain('const WINDOW_SIZE = 240')
    expect(source).toContain('function followRenderWindow()')
    expect(source).toContain('function recenterWindowTo(target: number)')
    // 占位沿阅读轴撑尺寸：竖排撑宽而不是撑高。
    expect(source).toContain("return verticalText.value ? { width: `${size}px` } : { height: `${size}px` }")
    expect(source).toContain(':style="topGapStyle"')
    expect(source).toContain(':style="bottomGapStyle"')
    // 迁窗补偿与比例落点走阅读轴（竖排写负 scrollLeft），不写死 scrollTop。
    expect(source).toContain('scrollContentTo(axis.position + shift)')
    expect(source).toContain('scrollContentTo(Math.max(0, span.top - 8))')
    // 竖排窗口内段落不用横排口径的 content-visibility 估宽。
    expect(source).toContain('.reader-pane.reader-vertical.large-chapter .para { content-visibility: visible;')
    expect(source).toContain('.reader-pane.reader-vertical .reader-gap.top { margin: 0 0 0 var(--paragraph-spacing, .45em); }')
  })

  it('keeps anchor, search and annotation jumps on the shared window path', async () => {
    const source = await readerSurface()
    // 锚点恢复 / 搜索命中 / 批注 reveal 都先 waitForParagraph 迁窗再落位，
    // 竖排超长章不另开一条会绕过窗口的路径。
    expect(source).toContain('async function waitForParagraph(index: number')
    expect(source).toContain('const bounds = windowBoundsFor(index, total, WINDOW_SIZE)')
    expect(source).toContain('await waitForParagraph(m.paraIndex, generation)')
    expect(source).toContain('void waitForParagraph(paragraph).then(() => scrollToParagraphOffset(paragraph, 0, 0))')
    // 搜索精确定位在竖排量段宽。
    expect(source).toContain('const paraExtent = verticalText.value ? paraEl?.offsetWidth : paraEl?.offsetHeight')
  })
})
