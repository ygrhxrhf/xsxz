import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setLibraryPath, getBook, setProgress } from './library'
import {
  parseCraftDocList,
  craftBookId,
  craftDocumentUrl,
  pullCraftDocument,
  splitMarkdownChapters,
  type CraftPullDeps,
} from './craftPull'

const ENDPOINT = 'http://localhost:3000'

function payload(fields: Record<string, unknown>) {
  return { status: 200, body: { ok: true, ...fields } }
}

function deps(response: { status: number; body: unknown } | Error): CraftPullDeps {
  return {
    fetchJson: vi.fn(async () => {
      if (response instanceof Error) throw response
      return response
    }),
    now: () => '2026-11-29T03:00:00.000Z',
  }
}

const DOC = {
  id: 'doc_1',
  title: '长夜行·第一稿',
  markdown: '## 第一章 归来\n\n铜锁在门上挂了三次。\n\n## 第二章 夜色\n\n沈砚抄完最后一页。',
}

describe('Markdown 切章', () => {
  it('按 #~### 标题切，首个标题前的正文单独成章且用文档标题', () => {
    const chapters = splitMarkdownChapters('开场白。\n\n## 第一章\n\n正文一\n\n### 小节\n\n正文二', '长夜行')
    expect(chapters).toEqual([
      { title: '长夜行', body: '开场白。' },
      { title: '第一章', body: '正文一' },
      { title: '小节', body: '正文二' },
    ])
  })

  it('没有标题就是一章；空内容没有章', () => {
    expect(splitMarkdownChapters('只有一段。', '长夜行')).toEqual([{ title: '长夜行', body: '只有一段。' }])
    expect(splitMarkdownChapters('   ', '长夜行')).toEqual([])
  })

  it('#### 及更深的标题不切章（否则稿子里的小标题会把目录切碎）', () => {
    const chapters = splitMarkdownChapters('## 第一章\n\n#### 小节\n\n正文', '长夜行')
    expect(chapters).toHaveLength(1)
    expect(chapters[0].body).toContain('#### 小节')
  })
})

describe('文档列表解析', () => {
  it('按 id/标题/更新时间归一化，缺 id 的行丢掉', () => {
    const docs = parseCraftDocList(JSON.stringify([
      { id: 'doc_1', title: '长夜行', updatedAt: '2026-11-29T00:00:00.000Z', isDailyNote: false },
      { id: '', title: '无 id' },
      { title: '缺 id' },
      { id: 'doc_2' },
    ]))
    expect(docs).toEqual([
      { id: 'doc_1', title: '长夜行', updatedAt: '2026-11-29T00:00:00.000Z' },
      { id: 'doc_2', title: '未命名文档', updatedAt: '' },
    ])
  })

  it('不是数组就是空列表；不是 JSON 直接报错', () => {
    expect(parseCraftDocList('{"a":1}')).toEqual([])
    expect(() => parseCraftDocList('<html>504</html>')).toThrow('不是 JSON')
  })
})

describe('书籍身份与地址', () => {
  it('同一篇文档的 bookId 稳定，换站点就换书', () => {
    expect(craftBookId(ENDPOINT, 'doc_1')).toBe(craftBookId(`${ENDPOINT}/api/mcp`, 'doc_1'))
    expect(craftBookId(ENDPOINT, 'doc_1')).not.toBe(craftBookId(ENDPOINT, 'doc_2'))
    expect(craftBookId(ENDPOINT, 'doc_1')).not.toBe(craftBookId('https://other.example.com', 'doc_1'))
  })

  it('导出地址跟在站点根后面', () => {
    expect(craftDocumentUrl(ENDPOINT, 'doc_1')).toBe(`${ENDPOINT}/api/v1/documents/doc_1/markdown`)
  })
})

describe('把 Crafty 文档拉成一本书', () => {
  let dir = ''

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spbf-craft-pull-'))
    await setLibraryPath(dir)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('建成一本书，章节与正文都落在书库里', async () => {
    const result = await pullCraftDocument(deps(payload(DOC)), { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' })

    expect(result).toMatchObject({ created: true, title: DOC.title, chapters: 2, docId: 'doc_1' })
    expect(result.chars).toBe(DOC.markdown.length)
    expect(result.bookId).toBe(craftBookId(ENDPOINT, 'doc_1'))

    const book = await getBook(result.bookId)
    expect(book.title).toBe(DOC.title)
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(['第一章 归来', '第二章 夜色'])
    expect(book.chapters.every((chapter) => chapter.status === 'ready')).toBe(true)
    const first = JSON.parse(await readFile(join(dir, result.bookId, book.chapters[0].file), 'utf-8'))
    expect(first.body).toContain('铜锁在门上挂了三次。')
  })

  it('再拉一次同一篇：同一本书原地更新，章节表跟着稿子走，多余章节文件删掉', async () => {
    const first = await pullCraftDocument(deps(payload({ ...DOC, markdown: `${DOC.markdown}\n\n## 第三章 收尾\n\n结案。` })), {
      endpoint: ENDPOINT,
      token: 'tk',
      docId: 'doc_1',
    })
    await setProgress(first.bookId, { chapterId: 'c0003', scrollRatio: 0.4, updatedAt: '2026-11-29T02:00:00.000Z' })

    const second = await pullCraftDocument(deps(payload(DOC)), { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' })
    expect(second.bookId).toBe(first.bookId)
    expect(second.created).toBe(false)
    expect(second.chapters).toBe(2)

    const book = await getBook(first.bookId)
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(['第一章 归来', '第二章 夜色'])
    // 读到的第三章已经不在稿子里：进度清空，而不是指着一个不存在的章。
    expect(book.progress).toBeNull()
    await expect(readFile(join(dir, first.bookId, 'chapters', '0003.json'), 'utf-8')).rejects.toThrow()
  })

  it('连点两次拉到书库只建一本，第二次按更新走', async () => {
    const [a, b] = await Promise.all([
      pullCraftDocument(deps(payload(DOC)), { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' }),
      pullCraftDocument(deps(payload(DOC)), { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' }),
    ])
    expect([a.created, b.created].sort()).toEqual([false, true])
    expect(a.bookId).toBe(b.bookId)

    const book = await getBook(a.bookId)
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(['第一章 归来', '第二章 夜色'])
    expect(book.chapters.every((chapter) => chapter.status === 'ready')).toBe(true)
  })

  it('稿子变短但读到的那章还在，进度保留', async () => {
    const first = await pullCraftDocument(deps(payload(DOC)), { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' })
    await setProgress(first.bookId, { chapterId: 'c0002', scrollRatio: 0.5, updatedAt: '2026-11-29T02:00:00.000Z' })

    await pullCraftDocument(
      deps(payload({ ...DOC, markdown: '## 第一章 归来\n\n改写过的开头。\n\n## 第二章 夜色\n\n新的夜色。' })),
      { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' },
    )

    const book = await getBook(first.bookId)
    expect(book.progress?.chapterId).toBe('c0002')
    const second = JSON.parse(await readFile(join(dir, first.bookId, 'chapters', '0002.json'), 'utf-8'))
    expect(second.body).toContain('新的夜色。')
  })

  it('令牌无效 / 文档不存在 / 稿子为空 / 超长都给中文拒绝', async () => {
    const unauthorized = deps({ status: 401, body: { ok: false } })
    await expect(pullCraftDocument(unauthorized, { endpoint: ENDPOINT, token: 'bad', docId: 'doc_1' })).rejects.toThrow(
      '令牌无效',
    )

    const missing = deps({ status: 404, body: { ok: false, message: '文档不存在' } })
    await expect(pullCraftDocument(missing, { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' })).rejects.toThrow(
      '文档不存在',
    )

    const empty = deps(payload({ id: 'doc_1', title: '空稿', markdown: '   ' }))
    await expect(pullCraftDocument(empty, { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' })).rejects.toThrow(
      '还没有正文',
    )

    const huge = deps(payload({ id: 'doc_1', title: '巨稿', markdown: 'x'.repeat(5_000_001) }))
    await expect(pullCraftDocument(huge, { endpoint: ENDPOINT, token: 'tk', docId: 'doc_1' })).rejects.toThrow('太长')
  })

  it('没配置地址/令牌、没选文档都不发请求', async () => {
    const fake = deps(payload(DOC))
    await expect(pullCraftDocument(fake, { endpoint: '', token: 'tk', docId: 'doc_1' })).rejects.toThrow('地址')
    await expect(pullCraftDocument(fake, { endpoint: ENDPOINT, token: '', docId: 'doc_1' })).rejects.toThrow('令牌')
    await expect(pullCraftDocument(fake, { endpoint: ENDPOINT, token: 'tk', docId: '  ' })).rejects.toThrow('选一篇')
    expect(fake.fetchJson).not.toHaveBeenCalled()
  })
})
