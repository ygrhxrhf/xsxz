// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import { paginateReferenceChapter } from './referencePagination'

const layout = {
  pageWidth: 640,
  pageHeight: 920,
  marginTop: 78,
  marginBottom: 100,
  marginInner: 80,
  marginOuter: 58,
  fontSize: 20,
  lineHeight: 1.6,
  family: 'serif',
  singlePage: false,
}

beforeAll(() => {
  // jsdom 没有 Canvas 2D 实现；分页只需要稳定的字宽。
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({
      font: '',
      measureText: (text: string) => ({ width: text.length * 10 }),
    }),
  })
})

describe('paginateReferenceChapter front matter', () => {
  it('keeps title and blank pages for the first batch', async () => {
    const { pages } = await paginateReferenceChapter({
      chapterTitle: '第一章',
      chapterOpenings: [{ paragraph: 0, title: '第一章' }],
      paragraphs: ['第一段正文。', '第二段正文。'],
      paragraphIndexes: [0, 1],
      notes: [],
      showNotes: false,
      layout,
    })

    expect(pages.slice(0, 2).map((page) => page.special)).toEqual(['title', 'blank'])
    expect(pages.some((page) => page.items.some((item) => item.kind === 'text'))).toBe(true)
  })

  it('omits front matter for a continuation batch without losing paragraph mapping', async () => {
    const { pages } = await paginateReferenceChapter({
      chapterTitle: '第一章',
      chapterOpenings: [],
      frontMatter: false,
      paragraphs: ['续排第一段。', '续排第二段。'],
      paragraphIndexes: [320, 321],
      notes: [],
      showNotes: false,
      layout,
    })

    expect(pages.some((page) => page.special === 'title')).toBe(false)
    expect(pages[0]?.special).toBeUndefined()
    expect(pages[0]?.paragraph).toBe(0)
    expect(
      pages
        .flatMap((page) => page.items)
        .filter((item) => item.kind === 'text')
        .map((item) => item.paragraph),
    ).toEqual(expect.arrayContaining([0, 1]))
  })
})
