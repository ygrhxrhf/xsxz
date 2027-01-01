import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBookFromBootstrap, loadBook, setLibraryPath, writeChapterFile } from './library'
import { importEpub } from './importEpub'
import { exportBook, sanitizeExportName } from './exportBook'

describe('exportBook', () => {
  let lib: string
  let dest: string

  beforeEach(async () => {
    lib = await mkdtemp(join(tmpdir(), 'spbf-export-lib-'))
    dest = await mkdtemp(join(tmpdir(), 'spbf-export-out-'))
    await setLibraryPath(lib)
  })

  afterEach(async () => {
    await rm(lib, { recursive: true, force: true })
    await rm(dest, { recursive: true, force: true })
  })

  it('sanitizes reserved filename characters', () => {
    expect(sanitizeExportName('书名:卷一/上?')).toBe('书名 卷一 上')
    expect(sanitizeExportName('   ')).toBe('未命名')
  })

  it('exports ready chapters to a local txt and skips failed ones', async () => {
    const book = await createBookFromBootstrap({
      bookId: 'i_exporttxt000001',
      title: '导出书',
      author: '甲',
      importType: 'txt',
      chapterTitles: ['第一章', '失败章', '第二章'],
    })
    await writeChapterFile(book.id, book.chapters[0].id, {
      title: '第一章',
      body: '正文甲',
      status: 'ready',
    })
    await writeChapterFile(book.id, book.chapters[1].id, {
      title: '失败章',
      body: '',
      status: 'failed',
      failCode: 'BodyEmpty',
    })
    await writeChapterFile(book.id, book.chapters[2].id, {
      title: '第二章',
      body: '正文乙',
      status: 'ready',
    })

    const res = await exportBook(book.id, 'txt', dest)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    // 跳过未就绪章必须透明告知：返回值带导出/跳过章数，UI 文案据此提示。
    expect(res.exportedChapters).toBe(2)
    expect(res.skippedChapters).toBe(1)
    expect(res.path.endsWith('导出书.txt')).toBe(true)
    const text = await readFile(res.path, 'utf-8')
    expect(text).toContain('《导出书》')
    expect(text).toContain('## 第一章')
    expect(text).toContain('正文甲')
    expect(text).toContain('## 第二章')
    expect(text).toContain('正文乙')
    expect(text).not.toContain('失败章')
  })

  it('exports inline images into the epub with manifest and figcaption', async () => {
    const book = await createBookFromBootstrap({
      bookId: 'i_exportimg000001',
      title: '带图书',
      author: '丙',
      importType: 'epub',
      chapterTitles: ['第一章'],
    })
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAYAAACM/rhtAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAABFSURBVFhH7c4hAQAgEAAxIn4cItIKQswgTsxvnT33ZwVVQVVQFVQFVUFVUBVUBVVBVVAVVAVVQVVQFVQFVUFVUH0enPsADzr+opQvf9EAAAAASUVORK5CYII=',
      'base64',
    )
    await mkdir(join(lib, book.id, 'images'), { recursive: true })
    await writeFile(join(lib, book.id, 'images', 'c0001-1.png'), png)
    await writeChapterFile(book.id, book.chapters[0].id, {
      title: '第一章',
      body: `图前正文。

[图]c0001-1.png|40|40|示意图

图后正文。`,
      status: 'ready',
    })
    const res = await exportBook(book.id, 'epub', dest)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const zip = await JSZip.loadAsync(await readFile(res.path))
    expect(zip.file('OEBPS/images/c0001-1.png')).not.toBeNull()
    const xhtml = await zip.file('OEBPS/ch0001.xhtml')!.async('text')
    expect(xhtml).toContain('<figure><img src="images/c0001-1.png"')
    expect(xhtml).toContain('<figcaption>示意图</figcaption>')
    expect(xhtml).not.toContain('[图]')
    const opf = await zip.file('OEBPS/content.opf')!.async('text')
    expect(opf).toContain('href="images/c0001-1.png" media-type="image/png"')

    // 往返：导出的 epub 再导入，图片应被重新抽出来并落回 [图] 标记。
    const imported = await importEpub(res.path)
    const importedBook = await loadBook(imported.bookId)
    const importedChapter = JSON.parse(await readFile(join(lib, imported.bookId, importedBook.chapters[0].file), 'utf-8'))
    expect(importedChapter.body).toMatch(/\[图\][^|]+\|40\|40\|示意图/)
  })

  it('renders image markers as readable text in the txt export', async () => {
    const book = await createBookFromBootstrap({
      bookId: 'i_exportimgtxt0001',
      title: '带图 txt',
      author: '丁',
      importType: 'epub',
      chapterTitles: ['第一章'],
    })
    await writeChapterFile(book.id, book.chapters[0].id, {
      title: '第一章',
      body: `正文甲。

[图]c0001-1.png|40|40|示意图

正文乙。`,
      status: 'ready',
    })
    const res = await exportBook(book.id, 'txt', dest)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const text = await readFile(res.path, 'utf-8')
    expect(text).toContain('［图片：示意图］')
    expect(text).not.toContain('[图]')
  })

  it('exports a local epub that can be unzipped', async () => {
    const book = await createBookFromBootstrap({
      bookId: 'i_exportepub00001',
      title: 'Epub书',
      author: '乙',
      importType: 'txt',
      chapterTitles: ['开篇'],
    })
    await writeChapterFile(book.id, book.chapters[0].id, {
      title: '开篇',
      body: '一段可导出的正文',
      status: 'ready',
    })
    const res = await exportBook(book.id, 'epub', dest)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.exportedChapters).toBe(1)
    expect(res.skippedChapters).toBe(0)
    const zip = await JSZip.loadAsync(await readFile(res.path))
    expect(await zip.file('mimetype')?.async('string')).toBe('application/epub+zip')
    const xhtml = await zip.file('OEBPS/ch0001.xhtml')?.async('string')
    expect(xhtml).toContain('一段可导出的正文')
    expect(xhtml).not.toMatch(/<script/i)
  })

  it('fails when nothing is ready', async () => {
    const book = await createBookFromBootstrap({
      bookId: 'i_exportempty0001',
      title: '空书',
      author: '',
      importType: 'txt',
      chapterTitles: ['未下'],
    })
    const res = await exportBook(book.id, 'txt', dest)
    expect(res).toEqual({ ok: false, message: '没有可导出的章节' })
  })

  it('导出目录不可用时给出可执行的下一步，而不是甩系统错误码', async () => {
    const book = await createBookFromBootstrap({
      bookId: 'i_exporthint0001',
      title: '提示书',
      author: '',
      importType: 'txt',
      chapterTitles: ['第一章'],
    })
    await writeChapterFile(book.id, book.chapters[0].id, {
      title: '第一章',
      body: '正文内容',
      status: 'ready',
    })
    // 用文件占住路径中间一段：Windows 下 mkdir 抛 ENOTDIR
    const blocker = join(tmpdir(), 'spbf-export-blocker')
    await writeFile(blocker, 'x')
    try {
      const res = await exportBook(book.id, 'txt', join(blocker, 'sub'))
      expect(res.ok).toBe(false)
      if (res.ok) return
      expect(res.message).toContain('无法写入导出目录')
      expect(res.message).toContain('文件夹')
      expect(res.message).not.toContain('ENOTDIR')
    } finally {
      await rm(blocker, { force: true })
    }
  })

  it('已就绪章节正文缺失时明确报错点名，不写导出文件', async () => {
    const book = await createBookFromBootstrap({
      bookId: 'i_exportmissing1', title: '缺章书', author: '甲', importType: 'txt',
      chapterTitles: ['第一章', '第二章'],
    })
    await writeChapterFile(book.id, book.chapters[0].id, { title: '第一章', body: '正文甲', status: 'ready' })
    await writeChapterFile(book.id, book.chapters[1].id, { title: '第二章', body: '正文乙', status: 'ready' })
    await rm(join(lib, book.id, book.chapters[1].file), { force: true })
    const res = await exportBook(book.id, 'txt', dest)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.message).toContain('第二章')
      expect(res.message).toContain('缺失')
    }
    expect(await readdir(dest)).toEqual([])
  })

  it('原子导出：目标被目录占住时失败且不留临时文件', async () => {
    const book = await createBookFromBootstrap({
      bookId: 'i_exportatomic1', title: '原子书', author: '甲', importType: 'txt',
      chapterTitles: ['第一章'],
    })
    await writeChapterFile(book.id, book.chapters[0].id, { title: '第一章', body: '正文', status: 'ready' })
    await mkdir(join(dest, '原子书.txt'), { recursive: true })
    const res = await exportBook(book.id, 'txt', dest)
    expect(res.ok).toBe(false)
    const names = await readdir(dest)
    expect(names).toEqual(['原子书.txt'])
    expect(names.some((name) => name.endsWith('.tmp'))).toBe(false)
  })
})
