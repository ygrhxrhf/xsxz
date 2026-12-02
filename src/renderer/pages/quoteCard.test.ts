import { describe, expect, it } from 'vitest'
import { drawQuoteCard, layoutQuoteCard, QUOTE_CARD_DEFAULT_WIDTH, wrapQuoteLines } from './quoteCard'

const COLORS = { paper: '#F7F3E8', text: '#2F2A24' }

/** 只记录调用、不真画：绘制函数只依赖 ctx 的少数方法。 */
function fakeCtx() {
  const calls: Array<{ op: string; args: unknown[] }> = []
  const record = (op: string) => (...args: unknown[]) => { calls.push({ op, args }) }
  const ctx = {
    calls,
    save: record('save'),
    restore: record('restore'),
    fillRect: record('fillRect'),
    fillText: record('fillText'),
    fillStyle: '',
    font: '',
    textBaseline: '',
    globalAlpha: 1,
  }
  return ctx
}

describe('wrapQuoteLines', () => {
  it('按可用宽度折行，CJK 每字全宽', () => {
    const lines = wrapQuoteLines('字'.repeat(40), 40, 40 * 10)
    expect(lines).toHaveLength(4)
    expect(lines.every((line) => line.length <= 10)).toBe(true)
  })

  it('保留原文换行作为强制断行，丢空行', () => {
    const lines = wrapQuoteLines('第一行\n\n第二行', 40, 4000)
    expect(lines).toEqual(['第一行', '第二行'])
  })
})

describe('layoutQuoteCard', () => {
  it('生成竖版卡片：正文折行、页脚含书名与作者', () => {
    const layout = layoutQuoteCard({
      quote: '人生如逆旅，我亦是行人。',
      bookTitle: '临江仙',
      author: '苏轼',
      chapterTitle: '第三章',
      colors: COLORS,
    })
    expect(layout.width).toBe(QUOTE_CARD_DEFAULT_WIDTH)
    expect(layout.lines.join('')).toBe('人生如逆旅，我亦是行人。')
    expect(layout.bookLines[0]).toBe('《临江仙》 · 苏轼')
    expect(layout.bookLines[1]).toBe('第三章')
    expect(layout.footerTop).toBeLessThan(layout.height)
    expect(layout.truncated).toBe(false)
  })

  it('超出上限的行按最后一行加省略号截断', () => {
    const layout = layoutQuoteCard({
      quote: '字'.repeat(4000),
      bookTitle: '长书',
      colors: COLORS,
    })
    expect(layout.truncated).toBe(true)
    expect(layout.lines.at(-1)!.endsWith('…')).toBe(true)
  })

  it('正文最多排到页脚之上，长句不会压住书名与章节', () => {
    const layout = layoutQuoteCard({
      quote: '字'.repeat(4000),
      bookTitle: '长书',
      chapterTitle: '第一章',
      colors: COLORS,
    })
    const bodyBottom = layout.quoteTop + layout.lines.length * layout.lineHeight
    expect(bodyBottom).toBeLessThanOrEqual(layout.footerTop)
    // 章节行占掉一行页脚高度后，能排下的正文行数随之减少（不是写死 12）
    const shorter = layoutQuoteCard({ quote: '字'.repeat(4000), bookTitle: '长书', colors: COLORS })
    expect(shorter.lines.length).toBeGreaterThanOrEqual(layout.lines.length)
  })

  it('空句子给占位文案，书名缺省写「未知书名」', () => {
    const layout = layoutQuoteCard({ quote: '   ', bookTitle: '', colors: COLORS })
    expect(layout.lines).toEqual(['（无内容）'])
    expect(layout.bookLines[0]).toBe('《未知书名》')
  })

  it('超宽的书名/作者行按估算截断', () => {
    const layout = layoutQuoteCard({
      quote: '短句',
      bookTitle: '书'.repeat(200),
      author: '作者'.repeat(50),
      colors: COLORS,
    })
    expect(layout.bookLines[0]!.endsWith('…')).toBe(true)
  })
})

describe('drawQuoteCard', () => {
  it('先用纸色铺满整张卡片，再写正文与页脚', () => {
    const layout = layoutQuoteCard({ quote: '一句话', bookTitle: '书', colors: COLORS })
    const ctx = fakeCtx()
    drawQuoteCard(ctx as unknown as CanvasRenderingContext2D, layout)
    const ops = ctx.calls.map((call) => call.op)
    expect(ops[0]).toBe('save')
    expect(ops[1]).toBe('fillRect')
    expect(ctx.calls[1]!.args).toEqual([0, 0, layout.width, layout.height])
    expect(ops.at(-1)).toBe('restore')
    // 正文 + 页脚都写到了画布上
    const texts = ctx.calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toContain('一句话')
    expect(texts).toContain('《书》')
  })
})
