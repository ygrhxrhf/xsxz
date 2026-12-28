import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBookFromBootstrap, readChapter, repairChapterBody, setLibraryPath, writeChapterFile } from './library'
import { auditBook } from './quality'

describe('章节质量报告与人工修复', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spbf-quality-'))
    await setLibraryPath(dir)
    await createBookFromBootstrap({
      bookId: 'd_quality', title: '测试书', author: '', importType: 'download',
      chapterTitles: ['一', '二', '三'],
      chapterUrls: ['https://example.com/1', 'https://example.com/2', 'https://example.com/2'],
    })
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('区分缺文件、损坏、同名改址和未入库章节，远端比较不写入旧书', async () => {
    for (const id of ['c0001', 'c0002']) {
      await writeChapterFile('d_quality', id, { title: id, body: '测试', status: 'ready' })
    }
    const root = join(dir, 'd_quality')
    const original = await readFile(join(root, 'book.json'), 'utf8')
    await rm(join(root, 'chapters/0001.json'))
    await writeFile(join(root, 'chapters/0002.json'), '{')
    const report = await auditBook('d_quality', [
      { title: '一', url: 'https://example.com/new1', index: 1 },
      { title: '新章', url: 'https://example.com/new2', index: 2 },
    ])
    expect(report.issues.map(i => i.kind)).toEqual(expect.arrayContaining(['missingFile', 'invalidFile', 'changedUrl', 'failedDownload']))
    expect(report.catalog?.missing.map(ch => ch.title)).toEqual(['新章'])
    expect(report.catalog?.localOnly).toEqual(['二', '三'])
    expect(await readFile(join(root, 'book.json'), 'utf8')).toBe(original)
  })

  it('reports suspicious chapters without changing their status', async () => {
    const text = '这是正常正文。'.repeat(30)
    await writeChapterFile('d_quality', 'c0001', { title: '一', body: text, status: 'ready' })
    await writeChapterFile('d_quality', 'c0002', { title: '二', body: text, status: 'ready' })
    await writeChapterFile('d_quality', 'c0003', { title: '三', body: '请先登录后阅读', status: 'ready' })
    const report = await auditBook('d_quality')
    expect(report.checked).toBe(3)
    expect(report.issues.map((issue) => issue.kind)).toEqual(expect.arrayContaining([
      'duplicateBody', 'duplicateUrl', 'short', 'suspectedWall',
    ]))
    expect((await readChapter('d_quality', 'c0003')).status).toBe('ready')
  })

  it('flags a stored paid teaser as suspectedWall without changing its status', async () => {
    const teaser = `${'夜风吹过城墙，林舟把信收进袖中，沿着石阶继续前行。'.repeat(4)}本章剩余内容需要付费阅读，购买本章后可解锁后续章节。`
    await writeChapterFile('d_quality', 'c0001', { title: '一', body: teaser, status: 'ready' })
    const report = await auditBook('d_quality')
    const wall = report.issues.filter((issue) => issue.kind === 'suspectedWall')
    expect(wall.map((issue) => issue.chapterId)).toEqual(['c0001'])
    expect(wall[0]!.reason).toMatch(/付费/)
    expect((await readChapter('d_quality', 'c0001')).status).toBe('ready')
  })

  it('flags an auto-unlocked chapter for a completeness check', async () => {
    const text = '这是正常正文。'.repeat(60)
    await writeChapterFile('d_quality', 'c0001', {
      title: '一', body: text, status: 'ready', unlockedBy: 'hiddenDom',
    })
    const report = await auditBook('d_quality')
    const unlocked = report.issues.filter((issue) => issue.kind === 'unlockedBody')
    expect(unlocked.map((issue) => issue.chapterId)).toEqual(['c0001'])
    expect(unlocked[0]!.reason).toContain('页面隐藏正文')
    expect((await readChapter('d_quality', 'c0001')).unlockedBy).toBe('hiddenDom')
  })

  it('saves manual text and preserves the first original for undo', async () => {
    await writeChapterFile('d_quality', 'c0001', { title: '一', body: '旧正文', status: 'ready' })
    await repairChapterBody('d_quality', 'c0001', '修好后的正文')
    await repairChapterBody('d_quality', 'c0001', '第二次修改')
    const chapter = await readChapter('d_quality', 'c0001')
    expect(chapter.body).toBe('第二次修改')
    expect(chapter.bodyRaw).toBe('旧正文')
    await expect(repairChapterBody('d_quality', 'c0001', ' ')).rejects.toThrow('正文不能为空')
  })
})
