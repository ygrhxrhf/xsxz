import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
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
  it('只在竖排真实书籍且超过一批段数时分批，横排路径完全不变', async () => {
    const reader = await readPage('Reader.vue')
    const start = reader.indexOf('const realBookBatchedChapter = computed(')
    expect(start).toBeGreaterThan(0)
    const block = reader.slice(start, start + 400)
    expect(block).toContain("realBookTextOrientation.value === 'vertical'")
    expect(block).toContain('realBookParagraphTexts.value.length > REALBOOK_BATCH_SIZE')
    // 分批时不再拼连排窗口：两种窗口同时开，段落会重复喂给同一张页表。
    expect(reader).toContain('!realBookBatchedChapter.value &&\n    !!realBookWindow.value')
    expect(reader).toContain('if (realBookBatchedChapter.value) {\n    realBookWindow.value = null')
  })

  it('喂给舞台的是当前批的段落与原始段落下标，不是整章', async () => {
    const reader = await readPage('Reader.vue')
    const start = reader.indexOf('const effectiveRealBookParagraphs = computed<string[]>(() =>')
    const block = reader.slice(start, start + 700)
    expect(block).toContain('realBookBatch.value.paragraphs')
    expect(block).toContain('realBookBatch.value.paragraphIndexes')
    // 批注只给批内的：竖排分页遇到批外锚点会整章失败。
    expect(reader).toContain('const realBookStageNotes = computed(')
    expect(reader).toContain(':notes="realBookStageNotes"')
  })

  it('舞台拿得到「批首之前 / 批尾之后还有正文」，并且只在第一批带章题', async () => {
    const reader = await readPage('Reader.vue')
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
    const stage = await readPage('RealBookStage.vue')
    expect(stage).toContain('batchTail?: boolean')
    expect(stage).toContain('batchHead?: boolean')
    expect(stage).toContain('chapterHeading?: boolean')
    expect(stage).toContain("(event: 'batch-forward'): void")
    expect(stage).toContain("(event: 'batch-backward'): void")
    // 非 WebGL 路径（CSS 3D / 竖排瞬间换页）两处翻到头都走同一个函数。
    expect(stage).toContain("emit(props.batchTail ? 'batch-forward' : 'next-chapter')")
    expect(stage.match(/forwardPastLastPage\(\)/g)?.length).toBeGreaterThanOrEqual(3)
    // WebGL 书体自己发 next-chapter/prev-chapter，必须经过同一道闸门。
    expect(stage).toContain('@next-chapter="forwardPastLastPage"')
    expect(stage).toContain('@prev-chapter="onWebglPrevChapter"')
    // 分批窗口每换一批都重排章名大标题页会很跳：只有第一批带章题。
    expect(stage).toContain("title: props.chapterHeading ? props.chapterTitle : ''")
  })
})
