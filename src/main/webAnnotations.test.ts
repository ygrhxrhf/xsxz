import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  addWebAnnotation,
  exportAllWebAnnotations,
  listWebAnnotations,
  removeWebAnnotation,
  resetWebAnnotationsCache,
  setWebAnnotationsDirForTests,
  updateWebAnnotation,
  WEB_ANNOTATION_LIMIT,
  webAnnotationKey,
} from './webAnnotations'

const URL_A = 'https://novel.example/book/1/chapter-2.html'
/** 同一章、不同噪音参数：归一后应与 URL_A 同键。 */
const URL_A_NOISY = 'https://novel.example/book/1/chapter-2.html?utm_source=x&page=3#top'
const URL_B = 'https://novel.example/book/1/chapter-3.html'

describe('webAnnotations（网页阅读模式标注）', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spbf-webanno-'))
    setWebAnnotationsDirForTests(dir)
  })

  afterEach(async () => {
    setWebAnnotationsDirForTests(null)
    await rm(dir, { recursive: true, force: true })
  })

  it('adds highlights and bookmarks, lists only the requested chapter', async () => {
    const hl = await addWebAnnotation({
      url: URL_A, kind: 'highlight', start: 3, end: 9, excerpt: '窗外月光',
    })
    expect(hl.id).toBeTruthy()
    expect(hl.createdAt).toBeTruthy()
    await addWebAnnotation({ url: URL_B, kind: 'bookmark', start: 0, end: 0, excerpt: '' })

    expect((await listWebAnnotations(URL_A)).map((a) => a.id)).toEqual([hl.id])
    expect((await listWebAnnotations(URL_B))).toHaveLength(1)
  })

  it('treats noisy query parameters as the same chapter', async () => {
    const hl = await addWebAnnotation({
      url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: '风从山口',
    })
    expect(webAnnotationKey(URL_A_NOISY)).toBe(webAnnotationKey(URL_A))
    const items = await listWebAnnotations(URL_A_NOISY)
    expect(items.map((a) => a.id)).toEqual([hl.id])
  })

  it('rejects illegal urls and bad coordinates', async () => {
    await expect(addWebAnnotation({ url: 'javascript:void(0)', kind: 'highlight', start: 0, end: 1, excerpt: 'x' }))
      .rejects.toThrow('地址不合法')
    await expect(addWebAnnotation({ url: URL_A, kind: 'highlight', start: 9, end: 3, excerpt: 'x' }))
      .rejects.toThrow('划线位置不合法')
    await expect(addWebAnnotation({ url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: '' }))
      .rejects.toThrow('划线缺少原文摘录')
    expect(await listWebAnnotations('not-a-url')).toEqual([])
  })

  it('updates notes, resets noteSource to user, and relocates offsets', async () => {
    const hl = await addWebAnnotation({
      url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: '风从山口',
    })
    const noted = await updateWebAnnotation(URL_A, hl.id, { note: 'AI 的解释', noteSource: 'ai' })
    expect(noted?.note).toBe('AI 的解释')
    expect(noted?.noteSource).toBe('ai')

    // 改写正文却不声明来源：文本换了就是新的作者，来源落回 user
    const edited = await updateWebAnnotation(URL_A, hl.id, { note: '我自己的话' })
    expect(edited?.noteSource).toBe('user')

    const moved = await updateWebAnnotation(URL_A, hl.id, { start: 40, end: 44 })
    expect(moved?.start).toBe(40)
    expect(moved?.end).toBe(44)

    // 归位丢失划线：坐标换到新位置的同时把摘录换成新选区文本，否则漂移校正按旧摘录找不到会再判丢失
    const relocated = await updateWebAnnotation(URL_A, hl.id, { start: 80, end: 88, excerpt: '新选区文本' })
    expect(relocated?.start).toBe(80)
    expect(relocated?.excerpt).toBe('新选区文本')
    // 不带摘录的坐标修改不动旧摘录
    const nudged = await updateWebAnnotation(URL_A, hl.id, { start: 90, end: 94 })
    expect(nudged?.excerpt).toBe('新选区文本')

    // 清空备注：note 与 noteSource 一起删
    const cleared = await updateWebAnnotation(URL_A, hl.id, { note: '' })
    expect(cleared?.note).toBeUndefined()
    expect(cleared?.noteSource).toBeUndefined()
  })

  it('removes only within the owning chapter', async () => {
    const hl = await addWebAnnotation({ url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: '风从山口' })
    expect(await removeWebAnnotation(URL_B, hl.id)).toBe(false)
    expect(await listWebAnnotations(URL_A)).toHaveLength(1)
    expect(await removeWebAnnotation(URL_A, hl.id)).toBe(true)
    expect(await listWebAnnotations(URL_A)).toHaveLength(0)
  })

  it('exports all annotations to markdown grouped by page', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'spbf-webanno-export-'))
    try {
      await addWebAnnotation({ url: URL_B, kind: 'bookmark', start: 0, end: 0, excerpt: '' })
      const hl = await addWebAnnotation({ url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: '风从山口' })
      await updateWebAnnotation(URL_A, hl.id, { note: '第一行\n第二行' })

      const result = await exportAllWebAnnotations(outDir)
      expect(result.count).toBe(2)
      expect(result.path).toMatch(/web-annotations-\d{8}-\d{6}\.md$/)
      const md = await readFile(result.path, 'utf-8')
      // 组顺序跟随全局创建时间：先加的 URL_B 在前
      expect(md.indexOf(URL_B)).toBeGreaterThan(0)
      expect(md.indexOf(URL_B)).toBeLessThan(md.indexOf(URL_A))
      expect(md).toContain('「风从山口」')
      expect(md).toContain('备注：第一行 第二行')
      expect(md).toContain('书签')
    } finally {
      await rm(outDir, { recursive: true, force: true })
    }
  })

  it('refuses to export when nothing is stored or no directory is given', async () => {
    await expect(exportAllWebAnnotations('')).rejects.toThrow('未选择导出目录')
    await expect(exportAllWebAnnotations('   ')).rejects.toThrow('未选择导出目录')
    await expect(exportAllWebAnnotations(dir)).rejects.toThrow('还没有可导出的标注')
    await addWebAnnotation({ url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: '风从山口' })
    const result = await exportAllWebAnnotations(dir)
    expect(result.count).toBe(1)
    expect(result.path).toMatch(/web-annotations-\d{8}-\d{6}\.md$/)
  })

  it('migrates the legacy userData file to the library root once', async () => {
    const legacyDir = await mkdtemp(join(tmpdir(), 'spbf-webanno-legacy-'))
    const libDir = await mkdtemp(join(tmpdir(), 'spbf-webanno-lib-'))
    try {
      await writeFile(join(legacyDir, 'web-annotations.json'), JSON.stringify({
        version: 1,
        items: [
          { id: 'a', url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: '旧划线', createdAt: '2026-01-01T00:00:00.000Z' },
          { id: 'bad', url: 'not-a-url', kind: 'bookmark', start: 0, end: 0, excerpt: '', createdAt: '2026-01-02T00:00:00.000Z' },
        ],
      }), 'utf-8')
      setWebAnnotationsDirForTests(libDir, legacyDir)

      const items = await listWebAnnotations(URL_A)
      expect(items.map((a) => a.id)).toEqual(['a'])
      // 迁移一次性完成：新位置有文件，旧位置清空
      const moved = JSON.parse(await readFile(join(libDir, 'web-annotations.json'), 'utf-8')) as { items: { id: string }[] }
      expect(moved.items.map((a) => a.id)).toEqual(['a'])
      await expect(stat(join(legacyDir, 'web-annotations.json'))).rejects.toThrow()
    } finally {
      setWebAnnotationsDirForTests(null)
      await rm(legacyDir, { recursive: true, force: true })
      await rm(libDir, { recursive: true, force: true })
    }
  })

  it('keeps the legacy file when the library root already has its own file', async () => {
    const legacyDir = await mkdtemp(join(tmpdir(), 'spbf-webanno-legacy-'))
    const libDir = await mkdtemp(join(tmpdir(), 'spbf-webanno-lib-'))
    try {
      await writeFile(join(legacyDir, 'web-annotations.json'), JSON.stringify({
        version: 1,
        items: [{ id: 'old', url: URL_B, kind: 'bookmark', start: 0, end: 0, excerpt: '', createdAt: '2026-01-01T00:00:00.000Z' }],
      }), 'utf-8')
      await writeFile(join(libDir, 'web-annotations.json'), JSON.stringify({
        version: 1,
        items: [{ id: 'new', url: URL_A, kind: 'highlight', start: 1, end: 2, excerpt: '新划线', createdAt: '2026-01-03T00:00:00.000Z' }],
      }), 'utf-8')
      setWebAnnotationsDirForTests(libDir, legacyDir)

      // 新位置为准：只看到新文件的条目，旧文件原样保留
      expect((await listWebAnnotations(URL_A)).map((a) => a.id)).toEqual(['new'])
      expect((await listWebAnnotations(URL_B))).toHaveLength(0)
      const legacy = JSON.parse(await readFile(join(legacyDir, 'web-annotations.json'), 'utf-8')) as { items: { id: string }[] }
      expect(legacy.items.map((a) => a.id)).toEqual(['old'])
    } finally {
      setWebAnnotationsDirForTests(null)
      await rm(legacyDir, { recursive: true, force: true })
      await rm(libDir, { recursive: true, force: true })
    }
  })

  it('drops illegal items on read and caps the file', async () => {
    const { writeFile } = await import('node:fs/promises')
    // 基准时间必须显式用 UTC：本用例先写 5005 条超限数据，再断言 id=ok 的那条被保留，
    // 而保留策略是按 createdAt 升序取最后 5000 条。若这里用本地时间构造，在 UTC+8 上
    // 这些时间戳会早于 ok，在 UTC 的 CI 上却晚于 ok，测试结果随 runner 时区翻转。
    const seeded = Array.from({ length: WEB_ANNOTATION_LIMIT + 5 }, (_, i) => ({
      id: `a${i}`, url: URL_B, kind: 'bookmark', start: 0, end: 0, excerpt: '',
      createdAt: new Date(Date.UTC(2025, 11, 31, 23, 59, 0, i % 1000)).toISOString(),
    }))
    await writeFile(join(dir, 'web-annotations.json'), JSON.stringify({
      version: 1,
      items: [
        { id: 'ok', url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: 'x', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'bad-url', url: 'javascript:1', kind: 'highlight', start: 1, end: 5, excerpt: 'x', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'bad-kind', url: URL_A, kind: 'scribble', start: 1, end: 5, excerpt: 'x', createdAt: '2026-01-01T00:00:00.000Z' },
        null,
        ...seeded,
      ],
    }), 'utf-8')

    expect((await listWebAnnotations(URL_A)).map((a) => a.id)).toEqual(['ok'])
    const raw = JSON.parse(await readFile(join(dir, 'web-annotations.json'), 'utf-8')) as { items: unknown[] }
    // 读盘时已按上限裁剪，写回后不超限
    await addWebAnnotation({ url: URL_B, kind: 'bookmark', start: 0, end: 0, excerpt: '' })
    const after = JSON.parse(await readFile(join(dir, 'web-annotations.json'), 'utf-8')) as { items: unknown[] }
    expect(after.items.length).toBeLessThanOrEqual(WEB_ANNOTATION_LIMIT)
    expect(raw.items.length).toBeGreaterThan(0)
  })
})

describe('webAnnotations 在途保存与重置', () => {
  it('保存入队后换库：旧库收到完整快照，新库不被写 null/旧内容', async () => {
    const oldDir = await mkdtemp(join(tmpdir(), 'spbf-webanno-old-'))
    const newDir = await mkdtemp(join(tmpdir(), 'spbf-webanno-new-'))
    try {
      setWebAnnotationsDirForTests(oldDir)
      await addWebAnnotation({ url: URL_A, kind: 'bookmark', start: 0, end: 0, excerpt: '' })
      const adding = addWebAnnotation({
        url: URL_A, kind: 'highlight', start: 1, end: 5, excerpt: '在途划线',
      })
      // 让 add 走到 save 入队，再模拟换库 + 重置。
      await Promise.resolve()
      await Promise.resolve()
      setWebAnnotationsDirForTests(newDir)
      await resetWebAnnotationsCache()
      await adding
      const oldFile = JSON.parse(await readFile(join(oldDir, 'web-annotations.json'), 'utf-8')) as {
        items: unknown[]
      }
      expect(oldFile.items).toHaveLength(2)
      expect(await listWebAnnotations(URL_A)).toEqual([])
      await expect(stat(join(newDir, 'web-annotations.json'))).rejects.toThrow()
    } finally {
      setWebAnnotationsDirForTests(null)
      await rm(oldDir, { recursive: true, force: true })
      await rm(newDir, { recursive: true, force: true })
    }
  })

  it('同路径重置不丢内存态（不重读外部改动）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'spbf-webanno-same-'))
    try {
      setWebAnnotationsDirForTests(dir)
      await addWebAnnotation({ url: URL_A, kind: 'bookmark', start: 0, end: 0, excerpt: '' })
      await writeFile(join(dir, 'web-annotations.json'), JSON.stringify({ version: 1, items: [] }))
      await resetWebAnnotationsCache()
      expect(await listWebAnnotations(URL_A)).toHaveLength(1)
      await resetWebAnnotationsCache(true)
      expect(await listWebAnnotations(URL_A)).toHaveLength(0)
    } finally {
      setWebAnnotationsDirForTests(null)
      await rm(dir, { recursive: true, force: true })
    }
  })
})
