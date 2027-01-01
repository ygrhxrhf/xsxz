import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readerSurface } from '../testSupport/readerSurface'
import { realBookStageSurface } from '../testSupport/realBookStageSurface'
import { describe, expect, it } from 'vitest'

/**
 * 超长章分批窗口的接线契约：Reader 只喂一批段落，舞台把「末页/首页翻到头」交回 Reader。
 *
 * 这些是模板与脚本之间的连线，`tsc` 看不出来；纯窗口算术在
 * `realBookBatchWindow.test.ts`，舞台行为在 `RealBookStage.ui.test.ts`。
 */
async function readPage(name: string): Promise<string> {
  return (await readFile(join(process.cwd(), 'src/renderer/pages', name), 'utf-8')).replace(/\r\n/g, '\n')
}

describe('超长章分批窗口接线', () => {
  it('竖排与横排 WebGL 超过一批段数时分批，CSS 横排保持惰性分页', async () => {
    const reader = await readerSurface()
    const start = reader.indexOf('const realBookBatchedChapter = computed(')
    expect(start).toBeGreaterThan(0)
    const block = reader.slice(start, start + 500)
    expect(block).toContain("realBookTextOrientation.value === 'vertical'")
    expect(block).toContain("realBookRenderer.value === 'webgl'")
    expect(block).toContain('!realBookWebglFailed.value')
    expect(block).toContain('realBookParagraphTexts.value.length > REALBOOK_BATCH_SIZE')
    expect(reader).toContain('@update:webgl-failed="realBookWebglFailed = $event"')
    // 分批时不再拼连排窗口：两种窗口同时开，段落会重复喂给同一张页表。
    expect(reader).toContain('!realBookBatchedChapter.value &&\n      !!realBookWindow.value')
    expect(reader).toContain('if (realBookBatchedChapter.value) {\n      realBookWindow.value = null')
  })

  it('喂给舞台的是当前批的段落与原始段落下标，不是整章', async () => {
    const reader = await readerSurface()
    const start = reader.indexOf('const effectiveRealBookParagraphs = computed<string[]>(() =>')
    const block = reader.slice(start, start + 700)
    expect(block).toContain('realBookBatch.value.paragraphs')
    expect(block).toContain('realBookBatch.value.paragraphIndexes')
    // 批注只给批内的：批外锚点没有对应段落，竖排分页会整章失败。
    expect(reader).toContain('const realBookStageNotes = computed(')
    expect(reader).toContain(':notes="realBookStageNotes"')
  })

  it('舞台拿得到「批首之前 / 批尾之后还有正文」，并且只在第一批带章题', async () => {
    const reader = await readerSurface()
    expect(reader).toContain(':batch-head="realBookBatchHead"')
    expect(reader).toContain(':batch-tail="realBookBatchTail"')
    expect(reader).toContain(':chapter-heading="!realBookBatch || realBookBatch.start === 0"')
    expect(reader).toContain('@batch-forward="onRealBookBatchForward"')
    expect(reader).toContain('@batch-backward="onRealBookBatchBackward"')
    // 分批窗口的总页数只是这一批的页数，不能再印成「第 n / N 页」。
    expect(reader).toContain('{{ realBookPageLabel }}')
    const label = reader.indexOf('const realBookPageLabel = computed(')
    expect(reader.slice(label, label + 260)).toContain('realBookBatchedChapter.value')
  })

  it('舞台把末页/首页翻到头交给父级换批，WebGL 书体也一样', async () => {
    const stage = await realBookStageSurface()
    expect(stage).toContain('batchTail?: boolean')
    expect(stage).toContain('batchHead?: boolean')
    expect(stage).toContain('chapterHeading?: boolean')
    expect(stage).toContain("(event: 'batch-forward'): void")
    expect(stage).toContain("(event: 'batch-backward'): void")
    // 非 WebGL 路径（CSS 3D / 竖排瞬间换页）两处翻到头都走同一个函数。
    expect(stage).toContain("if (props.batchTail) emit('batch-forward')")
    expect(stage.match(/forwardPastLastPage\(\)/g)?.length).toBeGreaterThanOrEqual(3)
    // WebGL 书体自己发 next-chapter/prev-chapter，必须经过同一道闸门。
    expect(stage).toContain('@next-chapter="forwardPastLastPage"')
    expect(stage).toContain('@prev-chapter="onWebglPrevChapter"')
    // 分批窗口每换一批都重排章名大标题页会很跳：只有第一批带章题。
    expect(stage).toContain("title: props.chapterHeading ? props.chapterTitle : ''")
    // 横排 WebGL 非首批同样不能重复书名页、空白页和注入章题。
    expect(stage).toContain('frontMatter: props.chapterHeading')
    expect(stage).toContain('if (!props.chapterHeading) return []')
    expect(stage).toContain('if (props.batchHead || props.batchTail)')
    // 异步换批期间旧页表重复发跨批事件会跳过正文；批注 reveal 也不能提前消费 token。
    // 待落位/异步分页状态归 realBookStagePagination，舞台经只读口守卫，口径不变。
    expect(stage).toContain('if (isPendingRestore() || isReferenceRebuildPending()) return')
    expect(stage).toContain('if (!note || referenceRebuildPending) return')
    expect(stage).toContain("emit('update:webgl-failed', true)")
    expect(stage).toContain(':batch-head="batchHead"')
  })

  it('WebGL 书体不重复听翻页键，批首回翻不合书', async () => {
    const webgl = await readPage('RealBookWebGLStage.vue')
    expect(webgl).not.toContain('pageKeyDirection')
    expect(webgl).toContain('batchHead?: boolean')
    expect(webgl).toContain('scene.settledTurned === 0 && !props.batchHead')
  })

  it('切渲染器或方向刚开启分批时按当前锚点迁批，横排不提前迁窗', async () => {
    const reader = await readerSurface()
    expect(reader).toContain('function restoreRealBookAnchorAfterModeSwitch()')
    expect(reader.match(/restoreRealBookAnchorAfterModeSwitch\(\)/g)?.length).toBeGreaterThanOrEqual(3)
    expect(reader).toContain("realBookTextOrientation.value === 'vertical') {\n      followRealBookBatch")
  })

  it('经典窗口只装饰当前渲染段，不再预先生成整章装饰片段', async () => {
    const reader = await readerSurface()
    expect(reader).not.toContain('plainDecoratedParas')
    expect(reader).toContain(
      'const indexes = visibleIndexesInRange(visibleParaIndexes.value, start, count)',
    )
    expect(reader).toContain(
      "indexes.map((index) => ({ index, segs: decorateText(paras.value[index] ?? '', '', []) }))",
    )
  })
})
