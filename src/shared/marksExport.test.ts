import { describe, expect, it } from 'vitest'
import { formatBookMarksMarkdown } from './marksExport'
import type { Annotation } from './types'

const CHAPTERS = [
  { id: 'c1', title: '第一章 起' },
  { id: 'c2', title: '第二章 承' },
]

function mark(partial: Partial<Annotation> & Pick<Annotation, 'id' | 'chapterId'>): Annotation {
  return {
    bookId: 'book-1',
    kind: 'highlight',
    start: 0,
    end: 3,
    excerpt: '片段',
    createdAt: '2026-12-01T10:00:00.000Z',
    ...partial,
  }
}

const BASE = {
  bookTitle: '测试之书',
  author: '某作者',
  chapters: CHAPTERS,
  exportedAt: new Date(2026, 11, 2, 9, 5, 0),
}

describe('formatBookMarksMarkdown', () => {
  it('按目录顺序分组，未知章节排在最后', () => {
    const md = formatBookMarksMarkdown({
      ...BASE,
      annotations: [
        mark({ id: 'x', chapterId: 'ghost', excerpt: '孤儿章' }),
        mark({ id: 'b', chapterId: 'c2', excerpt: '第二章的句子' }),
        mark({ id: 'a', chapterId: 'c1', excerpt: '第一章的句子' }),
      ],
    })
    const first = md.indexOf('## 第一章 起')
    const second = md.indexOf('## 第二章 承')
    const ghost = md.indexOf('## 未命名章节')
    expect(first).toBeGreaterThan(-1)
    expect(second).toBeGreaterThan(first)
    expect(ghost).toBeGreaterThan(second)
    expect(md).toContain('第一章的句子')
    expect(md).toContain('孤儿章')
  })

  it('没有备注与标签时不写空的批注行', () => {
    const md = formatBookMarksMarkdown({
      ...BASE,
      annotations: [mark({ id: 'a', chapterId: 'c1', note: '   ', tags: [] })],
    })
    expect(md).not.toContain('批注：')
    expect(md).not.toContain('标签：')
  })

  it('带备注与标签时各自成行，换行压成一行', () => {
    const md = formatBookMarksMarkdown({
      ...BASE,
      annotations: [mark({ id: 'a', chapterId: 'c1', note: '第一行\n第二行', tags: ['quote', 'scene'] })],
    })
    expect(md).toContain('  - 批注：第一行 第二行')
    expect(md).toContain('  - 标签：#quote #scene')
  })

  it('章节标题缺失时回退「未命名章节」，书签不带摘录', () => {
    const md = formatBookMarksMarkdown({
      ...BASE,
      chapters: [{ id: 'c1', title: '   ' }],
      annotations: [mark({ id: 'b', chapterId: 'c1', kind: 'bookmark', excerpt: '', createdAt: '2026-12-01T10:00:01.000Z' })],
    })
    expect(md).toContain('## 未命名章节')
    expect(md).toContain('- 书签（')
    expect(md).not.toContain('「」')
  })

  it('转义 Markdown 语法字符，避免读者原文破坏文档结构', () => {
    const md = formatBookMarksMarkdown({
      ...BASE,
      bookTitle: '书名*带*星号',
      annotations: [
        mark({ id: 'a', chapterId: 'c1', excerpt: '**加粗** [链接](x) `代码`', note: '下划线_与<尖括号>' }),
      ],
    })
    expect(md).toContain('书名\\*带\\*星号')
    expect(md).toContain('\\*\\*加粗\\*\\* \\[链接\\](x) \\`代码\\`')
    expect(md).toContain('下划线\\_与\\<尖括号\\>')
  })

  it('头部统计划线/书签与带批注数量，并按时间排序', () => {
    const md = formatBookMarksMarkdown({
      ...BASE,
      annotations: [
        mark({ id: 'late', chapterId: 'c1', excerpt: '后写的', createdAt: '2026-12-01T11:00:00.000Z' }),
        mark({ id: 'early', chapterId: 'c1', excerpt: '先写的', createdAt: '2026-12-01T09:00:00.000Z', note: '批注' }),
        mark({ id: 'bm', chapterId: 'c1', kind: 'bookmark', excerpt: '', createdAt: '2026-12-01T10:00:00.000Z' }),
      ],
    })
    expect(md).toContain('共 3 条（划线 2 / 书签 1，其中 1 条带批注），覆盖 1 章')
    expect(md.indexOf('先写的')).toBeLessThan(md.indexOf('后写的'))
  })

  it('截断按原文 Unicode 字符算，转义补的反斜杠不占额度', () => {
    const md = formatBookMarksMarkdown({
      ...BASE,
      annotations: [mark({ id: 'a', chapterId: 'c1', excerpt: '*'.repeat(150) })],
    })
    const line = md.split('\n').find((text) => text.includes('\\*'))!
    // 150 个星号 → 150 个转义星号，没超 200 字上限，不该被截断
    expect(line).not.toContain('…')
    expect(line.match(/\\\*/g)).toHaveLength(150)
  })

  it('超长摘录按字数截断并补省略号', () => {
    const md = formatBookMarksMarkdown({
      ...BASE,
      annotations: [mark({ id: 'a', chapterId: 'c1', excerpt: '字'.repeat(260) })],
    })
    const line = md.split('\n').find((text) => text.includes('「'))
    // 时间按本机时区渲染，断言只锁「截断过」与括号收尾，不锁具体时刻（CI 跑 UTC）
    expect(line).toMatch(/…」（\d{4}-\d{2}-\d{2} \d{2}:\d{2}）$/)
    expect(line!.length).toBeLessThan(230)
  })
})
