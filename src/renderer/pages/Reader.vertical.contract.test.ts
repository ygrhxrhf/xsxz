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
    // 窗口化与双栏在竖排里会撕开排版，必须让位。
    expect(source).toContain('const isLargeChapter = computed(() => !verticalText.value && paras.value.length > LARGE_CHAPTER_PARAS)')
    expect(source).toContain('const effectiveClassicDouble = computed(() => classicDoubleColumn.value && !verticalText.value)')
  })
})
