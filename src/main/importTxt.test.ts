import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { importTxt, decodeTxtBuffer } from './importTxt'
import { loadBook, saveBook, setLibraryPath } from './library'


describe('decodeTxtBuffer', () => {
  it('detects UTF-8 without a BOM', () => {
    const result = decodeTxtBuffer(Buffer.from('第一章 测试\n正文内容', 'utf8'))
    expect(result.encoding).toBe('utf-8')
    expect(result.text).toContain('第一章 测试')
  })

  it('detects GBK bytes without a BOM', () => {
    const result = decodeTxtBuffer(Buffer.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xb2, 0xe2, 0xca, 0xd4]))
    expect(result.encoding).toBe('gbk')
    expect(result.text).toBe('第一章 测试')
  })
})

describe('importTxt', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spbf-txt-'))
    await setLibraryPath(dir)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('预览不建书，支持整本一章，并在文件变化时要求重新预览', async () => {
    const src = join(dir, '预览.txt')
    await writeFile(src, '第一章 开始\n正文甲\n第二章 结束\n正文乙')
    const scan = await importTxt(src, { previewOnly: true, encoding: 'utf-8' })
    expect(scan.preview).toMatchObject({ count: 2, sample: '正文甲' })
    await expect(loadBook(scan.bookId)).rejects.toThrow()
    const opts = { expectedId: scan.bookId, singleChapter: true }
    expect((await importTxt(src, { ...opts, previewOnly: true })).preview?.count).toBe(1)
    const imported = await importTxt(src, opts)
    expect((await loadBook(imported.bookId)).chapters).toHaveLength(1)
    expect((await importTxt(src)).existing).toBe(true)
    await writeFile(src, '变动后的正文')
    await expect(importTxt(src, opts)).rejects.toThrow('重新预览')
  })

  it('拒绝不支持的编码和没有正文的 TXT', async () => {
    const src = join(dir, '编码.txt')
    await writeFile(src, '第一章 开始\n正文甲')
    await expect(importTxt(src, { encoding: 'rot13' })).rejects.toThrow('不支持的编码')

    const empty = join(dir, '空.txt')
    await writeFile(empty, ' \r\n\t')
    await expect(importTxt(empty)).rejects.toThrow('TXT 文件没有正文')
  })

  it('splits chapters, copies origin, and does not overwrite on reimport', async () => {
    const src = join(dir, 'sample.txt')
    await writeFile(src, '前言\n第一章 起\n正文甲\n第二章 承\n正文乙\n', 'utf-8')
    const first = await importTxt(src)
    const book = await loadBook(first.bookId)
    expect(book.chapters.map((c) => c.title)).toEqual(['第一章 起', '第二章 承'])
    expect(book.importType).toBe('txt')
    const origin = await readFile(join(dir, first.bookId, 'origin', 'sample.txt'), 'utf-8')
    expect(origin).toContain('第一章 起')

    const ch1 = JSON.parse(await readFile(join(dir, first.bookId, 'chapters', '0002.json'), 'utf-8'))
    ch1.body = '已被用户改过'
    await writeFile(join(dir, first.bookId, 'chapters', '0002.json'), JSON.stringify(ch1), 'utf-8')

    const second = await importTxt(src)
    expect(second.bookId).toBe(first.bookId)
    const again = JSON.parse(await readFile(join(dir, first.bookId, 'chapters', '0002.json'), 'utf-8'))
    expect(again.body).toBe('已被用户改过')
  })

  it('半本书（目录已建、章节残缺）再次导入会重跑补齐，而不是永远短路', async () => {
    const src = join(dir, 'half.txt')
    await writeFile(src, '第一章 起\n\n甲。\n\n第二章 承\n\n乙。\n', 'utf-8')
    const first = await importTxt(src)
    // 模拟导入中途被杀：把第二章退回 pending，让它看起来「没下完」
    const book = await loadBook(first.bookId)
    const target = book.chapters[1]!
    book.chapters[1]!.status = 'pending'
    await saveBook(book)
    await writeFile(join(dir, first.bookId, target.file), JSON.stringify({
      title: target.title, body: '', status: 'pending',
    }), 'utf-8')

    const second = await importTxt(src)
    expect(second.bookId).toBe(first.bookId)
    const healed = await loadBook(first.bookId)
    expect(healed.chapters.every((c) => c.status === 'ready')).toBe(true)
    const chapter2 = JSON.parse(await readFile(join(dir, first.bookId, target.file), 'utf-8'))
    expect(chapter2.body).toContain('乙')
  })

  it('treats unsplittable txt (no 第x章) as one ready chapter', async () => {
    const src = join(dir, 'plain.txt')
    await writeFile(src, '只是一段没有章节标题的散文。\n第二段也还是同一章。\n', 'utf-8')
    const { bookId } = await importTxt(src)
    expect(bookId.startsWith('i_')).toBe(true)
    const book = await loadBook(bookId)
    expect(book.importType).toBe('txt')
    expect(book.chapters).toHaveLength(1)
    expect(book.chapters[0].status).toBe('ready')
    expect(book.status).toBe('ready')
    const file = JSON.parse(await readFile(join(dir, bookId, book.chapters[0].file), 'utf-8'))
    expect(file.body).toContain('没有章节标题的散文')
    expect(file.status).toBe('ready')
  })

  it('keeps paragraph breaks for CRLF files (Windows 记事本导出)', async () => {
    const src = join(dir, 'crlf.txt')
    await writeFile(src, '第一章 起\r\n\r\n第一段。\r\n\r\n第二段。\r\n', 'utf-8')
    const { bookId } = await importTxt(src)
    const book = await loadBook(bookId)
    const file = JSON.parse(await readFile(join(dir, bookId, book.chapters[0].file), 'utf-8'))
    expect(file.body).not.toContain('\r')
    expect(file.body.split(/\n{2,}/).map((p: string) => p.trim())).toEqual(['第一段。', '第二段。'])
  })

  it('recognizes 楔子 / 番外 / 带空格的章节号, and 卷 is not a chapter', async () => {
    const src = join(dir, 'titles.txt')
    await writeFile(src, '楔子\n开场。\n第 1 章 起\n正文甲\n第一卷 风起\n正文乙\n番外一\n后续。\n', 'utf-8')
    const { bookId } = await importTxt(src)
    const book = await loadBook(bookId)
    expect(book.chapters.map((c) => c.title)).toEqual(['楔子', '第 1 章 起', '番外一'])
    // 「第一卷」不是章节标题：它连同后面的正文一起归进上一章
    const second = JSON.parse(await readFile(join(dir, bookId, book.chapters[1].file), 'utf-8'))
    expect(second.body).toContain('第一卷 风起')
    expect(second.body).not.toContain('番外一')
  })

  it('gives a different i_ id for different bytes', async () => {    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, '第一章 甲\n正文甲\n', 'utf-8')
    await writeFile(b, '第一章 乙\n正文乙\n', 'utf-8')
    const first = await importTxt(a)
    const second = await importTxt(b)
    expect(first.bookId).not.toBe(second.bookId)
    expect(second.bookId.startsWith('i_')).toBe(true)
  })
})
