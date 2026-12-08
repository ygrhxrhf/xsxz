import { describe, expect, it, vi } from 'vitest'
import { paginateVerticalPaper } from './verticalPaperPagination'
import { createVerticalCanvasMetricsProvider, drawVerticalPaperPage } from './verticalPaperCanvas'
import { tokenizeVerticalText } from './verticalTypography'

function context() {
  const ctx = {
    font: '', fillStyle: '', textAlign: '', textBaseline: '',
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(), rotate: vi.fn(), fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 10, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })),
  }
  return ctx as unknown as CanvasRenderingContext2D & typeof ctx
}

describe('竖排纸面 Canvas', () => {
  it('使用真实测量生成正立、侧排和纵中横的绘制约定', () => {
    const ctx = context()
    const provider = createVerticalCanvasMetricsProvider(ctx, { family: 'serif', columnWidth: 20 })
    const [han, latin, digits] = tokenizeVerticalText('中AB12')
    expect(provider.measure(han!, 20)).toMatchObject({ advance: 20, draw: { text: '中', fontKey: '400 20px serif', rotation: 0, scaleX: 1 } })
    expect(provider.measure(latin!, 20)).toMatchObject({ advance: 20, draw: { rotation: 90 } })
    expect(provider.measure(digits!, 20)).toMatchObject({ advance: 20, draw: { rotation: 0, scaleX: 1 } })
    expect(ctx.measureText).toHaveBeenCalledTimes(5)
    expect(provider.measure(digits!, 20).carets).toHaveLength(3)
    expect(provider.measure(digits!, 20).carets[1]).toMatchObject({ offset: 4, x: 10, y: 10 })
    expect(ctx.measureText).toHaveBeenCalledTimes(5)
    expect(ctx.font).toBe('400 20px serif')
  })

  it('消费分页纸面坐标并应用侧排旋转与挤压', () => {
    const ctx = context()
    const provider = createVerticalCanvasMetricsProvider(ctx, { family: 'serif', columnWidth: 20 })
    const result = paginateVerticalPaper([{ source: { chapterId: 'c', paragraph: 0, start: 0, end: 5 }, text: '中AB12', noIndent: true }], provider, 20,
      { columnWidth: 20, columnGap: 5, indent: 0, hangLimit: 0, squeezeLimit: 0 },
      { width: 100, height: 100, margins: { inner: 10, outer: 10, top: 10, bottom: 10 }, firstPageSide: 'right' })
    const page = result.pages[0]!
    const tokens = page.items.flatMap((item) => item.column.tokens)
    tokens[1]!.advance = 10
    drawVerticalPaperPage(ctx, page, provider, 20)
    expect(ctx.fillText).toHaveBeenCalledWith('中', tokens[0]!.box.x + 5, tokens[0]!.box.y + 13)
    expect(ctx.translate).toHaveBeenCalledWith(tokens[1]!.box.x + 13, tokens[1]!.box.y)
    expect(ctx.scale).toHaveBeenCalledWith(1, 0.5)
    expect(ctx.rotate).toHaveBeenCalledWith(Math.PI / 2)
    expect(ctx.fillText.mock.calls.map((call) => call[0])).toEqual(['中', 'AB', '12'])
    expect(ctx.save.mock.calls.length).toBe(ctx.restore.mock.calls.length)
  })

  it('按不同方式排标点，替换字形不改源文与 UTF-16 偏移', () => {
    const ctx = context()
    const provider = createVerticalCanvasMetricsProvider(ctx, { family: 'serif', columnWidth: 20 })
    const text = '“甲，乙”《（丙）》……——！？。'
    const tokens = tokenizeVerticalText(text)
    const measured = tokens.map((token) => provider.measure(token, 20))
    expect(tokens.map((token) => token.text).join('')).toBe(text)
    expect(measured.map((m) => m.draw?.text).join('')).toBe('「甲，乙」《（丙）》……——！？。')
    expect(measured[0]!.draw?.rotation).toBe(90)
    expect(measured[2]).toMatchObject({ advance: 16, ink: { y: 0 }, draw: { rotation: 0 } })
    expect(measured[2]!.ink?.x).toBeCloseTo(10)
    expect(measured[11]).toMatchObject({ advance: 40, draw: { rotation: 90 } })
    expect(measured.at(-2)!.draw?.rotation).toBe(0)
    const [again] = tokenizeVerticalText('，')
    expect(provider.measure(again!, 20).carets.map(({ offset }) => offset)).toEqual([0, 1])
    expect(ctx.measureText.mock.calls.filter(([glyph]) => glyph === '，')).toHaveLength(1)
  })

  it('纵中横太窄时改侧排，空格不画墨', () => {
    const ctx = context()
    const provider = createVerticalCanvasMetricsProvider(ctx, { family: 'serif', columnWidth: 10 })
    expect(provider.measure(tokenizeVerticalText('12')[0]!, 20).draw?.rotation).toBe(90)
    expect(provider.measure(tokenizeVerticalText(' ')[0]!, 20).draw).toBeNull()
  })
})
