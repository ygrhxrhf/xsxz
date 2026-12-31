import * as fs from 'node:fs/promises'
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import {
  createBookFromBootstrap,
  deleteBook,
  ensureLibrary,
  listBooks,
  loadBook,
  setLibraryPath,
  writeChapterFile,
} from './library'
import { backupFileName, createBackup, restoreBackup, recoverInterruptedRestore, scheduleAutoBackupChecks } from './backup'
import { addWebAnnotation, listWebAnnotations, setWebAnnotationsDirForTests } from './webAnnotations'
import { setAtomicWriteBeforeCommitForTests } from './atomicFile'

// 保留真实文件系统实现，用可配置导出承载单用例 spy（原生 ESM 导出不可重定义）。
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:fs/promises')>(),
}))

describe('backup（书库备份/恢复）', () => {
  let libDir: string

  beforeEach(async () => {
    libDir = await mkdtemp(join(tmpdir(), 'spbf-backup-lib-'))
    await setLibraryPath(libDir)
  })

  afterEach(async () => {
    await rm(libDir, { recursive: true, force: true })
    await rm(join(tmpdir(), 'spbf-backup-out'), { recursive: true, force: true })
  })

  async function seedBook(id: string, title: string): Promise<void> {
    await createBookFromBootstrap({
      bookId: id,
      title,
      author: '作者',
      importType: 'txt',
      chapterTitles: ['第一章', '第二章'],
    })
    await writeChapterFile(id, 'c0001', { title: '第一章', body: '正文一', status: 'ready' })
  }

  it('round-trips the whole library through a zip, excluding __trash__', async () => {
    await seedBook('d_keep_a', '书甲')
    await seedBook('d_keep_b', '书乙')
    // 造一本进回收站的书：不应进入备份
    await seedBook('d_gone', '回收站的书')
    await deleteBook('d_gone')

    const outDir = join(tmpdir(), 'spbf-backup-out')
    const created = await createBackup(outDir)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.path.endsWith('.zip')).toBe(true)

    const zip = await JSZip.loadAsync(await readFile(created.path))
    expect(zip.file('index.json')).toBeTruthy()
    expect(Object.keys(zip.files).some((n) => n.startsWith('__trash__'))).toBe(false)
    expect(zip.file('d_keep_a/book.json')).toBeTruthy()
    expect(zip.file('d_keep_a/chapters/0001.json')).toBeTruthy()

    // 清空书库后恢复
    for (const ent of await readdir(libDir)) {
      await rm(join(libDir, ent), { recursive: true, force: true })
    }
    expect(await listBooks()).toHaveLength(0)

    const restored = await restoreBackup(created.path)
    expect(restored.ok).toBe(true)
    if (!restored.ok) return
    expect(restored.books).toBe(2)

    const books = await listBooks()
    expect(books.map((b) => b.title).sort()).toEqual(['书乙', '书甲'])
    const back = await loadBook('d_keep_a')
    expect(back.chapters[0].status).toBe('ready')
    const ch = await import('./library').then((m) => m.readChapter('d_keep_a', 'c0001'))
    expect(ch.body).toBe('正文一')
  })

  it('备份与恢复覆盖书库根目录的 web-annotations.json', async () => {
    await seedBook('d_anno_a', '书甲')
    setWebAnnotationsDirForTests(libDir)
    try {
      await addWebAnnotation({ url: 'https://novel.example/c/1.html', kind: 'highlight', start: 1, end: 5, excerpt: '划线一条' })
      const outDir = join(tmpdir(), 'spbf-backup-out')
      const created = await createBackup(outDir)
      expect(created.ok).toBe(true)
      if (!created.ok) return
      const zip = await JSZip.loadAsync(await readFile(created.path))
      expect(zip.file('web-annotations.json')).toBeTruthy()

      // 清空书库后恢复：标注文件跟着书库整体就位，内存态被清掉后重读
      for (const ent of await readdir(libDir)) {
        await rm(join(libDir, ent), { recursive: true, force: true })
      }
      const restored = await restoreBackup(created.path)
      expect(restored.ok).toBe(true)
      const items = await listWebAnnotations('https://novel.example/c/1.html')
      expect(items.map((a) => a.excerpt)).toEqual(['划线一条'])
    } finally {
      setWebAnnotationsDirForTests(null)
    }
  })

  it('纯网页阅读的库：没有书也能备份/恢复标注', async () => {
    setWebAnnotationsDirForTests(libDir)
    try {
      await addWebAnnotation({ url: 'https://novel.example/d/1.html', kind: 'bookmark', start: 0, end: 0, excerpt: '' })
      const outDir = join(tmpdir(), 'spbf-backup-webonly')
      const created = await createBackup(outDir)
      expect(created.ok).toBe(true)
      if (!created.ok) return
      const zip = await JSZip.loadAsync(await readFile(created.path))
      expect(zip.file('index.json')).toBeTruthy()
      expect(zip.file('web-annotations.json')).toBeTruthy()

      for (const ent of await readdir(libDir)) {
        await rm(join(libDir, ent), { recursive: true, force: true })
      }
      const restored = await restoreBackup(created.path)
      expect(restored.ok).toBe(true)
      if (!restored.ok) return
      expect(restored.books).toBe(0)
      expect(await listWebAnnotations('https://novel.example/d/1.html')).toHaveLength(1)
      // 网页标注也没有的空书库：照旧拒绝备份
      await rm(join(libDir, 'web-annotations.json'), { force: true })
      await expect(createBackup(outDir)).resolves.toMatchObject({ ok: false, message: '书库是空的，没有可备份的内容' })

      // 纯网页备份里 web-annotations.json 坏了：恢复必须拒绝，不能清掉旧库换一个空壳
      await restoreBackup(created.path)
      const broken = join(tmpdir(), 'spbf-backup-broken-web.zip')
      await writeFile(broken, await readFile(created.path))
      const zipBroken = await JSZip.loadAsync(await readFile(broken))
      zipBroken.file('web-annotations.json', '{"version":1,"items":[')
      await writeFile(broken, await zipBroken.generateAsync({ type: 'nodebuffer' }))
      const before = await listWebAnnotations('https://novel.example/d/1.html')
      expect(before).toHaveLength(1)
      await expect(restoreBackup(broken)).resolves.toMatchObject({ ok: false })
      expect(await listWebAnnotations('https://novel.example/d/1.html')).toHaveLength(1)
    } finally {
      setWebAnnotationsDirForTests(null)
    }
  })

  it('rejects zips without index.json and non-zip files with Chinese messages', async () => {
    const outDir = join(tmpdir(), 'spbf-backup-out')
    await mkdir(outDir, { recursive: true })

    const badZip = new JSZip()
    badZip.file('random.txt', '不是书库')
    const badPath = join(outDir, 'bad.zip')
    await writeFile(badPath, await badZip.generateAsync({ type: 'nodebuffer' }))
    const bad = await restoreBackup(badPath)
    expect(bad).toMatchObject({ ok: false })
    if (!bad.ok) expect(bad.message).toContain('不是有效的书库备份')

    const notZip = join(outDir, 'nope.zip')
    await writeFile(notZip, 'plain text')
    const worse = await restoreBackup(notZip)
    expect(worse).toMatchObject({ ok: false })
    if (!worse.ok) expect(worse.message.length).toBeGreaterThan(0)

    expect(await restoreBackup('')).toMatchObject({ ok: false })
    expect(await createBackup('')).toMatchObject({ ok: false })
  })

  it('names backups spbf-backup-<date>-<time>.zip', () => {
    expect(backupFileName(new Date('2026-08-25T09:07:05'))).toBe('spbf-backup-20260825-090705.zip')
  })

  it('refuses an empty library instead of writing an empty zip', async () => {
    await ensureLibrary()
    const outDir = join(tmpdir(), 'spbf-backup-out')
    const res = await createBackup(outDir)
    expect(res).toMatchObject({ ok: false })
  })

  it('keeps the old book when a backup has an index but no ready chapter body', async () => {
    await seedBook('d_old', '原书')
    const outDir = join(tmpdir(), 'spbf-backup-out')
    const created = await createBackup(outDir)
    if (!created.ok) throw new Error('backup failed')
    const zip = await JSZip.loadAsync(await readFile(created.path))
    zip.remove('d_old/chapters/0001.json')
    await writeFile(created.path, await zip.generateAsync({ type: 'nodebuffer' }))

    const result = await restoreBackup(created.path)
    expect(result.ok).toBe(false)
    expect((await loadBook('d_old')).title).toBe('原书')
    expect((await readFile(join(libDir, 'd_old', 'chapters', '0001.json'), 'utf-8'))).toContain('正文一')
  })

  it('rejects unsafe zip paths before touching the current library', async () => {
    await seedBook('d_old', '原书')
    const zip = new JSZip()
    zip.file('index.json', JSON.stringify({ version: 1, books: [] }))
    zip.file('../outside.json', '{}')
    const outDir = join(tmpdir(), 'spbf-backup-out')
    await mkdir(outDir, { recursive: true })
    const path = join(outDir, 'unsafe.zip')
    await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
    const result = await restoreBackup(path)
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('不安全') })
    expect((await loadBook('d_old')).title).toBe('原书')
  })

  it('keeps the old library when staging extraction or directory switch fails', async () => {
    await seedBook('d_old', '原书')
    const outDir = join(tmpdir(), 'spbf-backup-out')
    const created = await createBackup(outDir)
    if (!created.ok) throw new Error('backup failed')
    const before = await readFile(join(libDir, 'd_old', 'book.json'), 'utf-8')

    const extraction = await restoreBackup(created.path, {
      beforeExtractWrite: () => { throw new Error('disk full') },
    })
    expect(extraction.ok).toBe(false)
    expect(await readFile(join(libDir, 'd_old', 'book.json'), 'utf-8')).toBe(before)

    let moves = 0
    const switching = await restoreBackup(created.path, {
      rename: async (from, to) => {
        moves++
        if (moves === 2) throw new Error('switch failed')
        await rename(from, to)
      },
    })
    expect(switching.ok).toBe(false)
    expect(moves, JSON.stringify(switching)).toBe(3)
    expect(await readFile(join(libDir, 'd_old', 'book.json'), 'utf-8')).toBe(before)
  })

  it('removes the temporary old-library copy after a successful restore', async () => {
    await seedBook('d_backup', '备份书')
    const outDir = join(tmpdir(), 'spbf-backup-out')
    const created = await createBackup(outDir)
    if (!created.ok) throw new Error('backup failed')
    await seedBook('d_current', '当前书')
    const result = await restoreBackup(created.path)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, books: 1 })
    expect((await listBooks()).map((book) => book.id)).toEqual(['d_backup'])
    const leftovers = (await readdir(dirname(libDir))).filter((name) =>
      name.startsWith('.spbf-previous-') || name.startsWith('.spbf-restore-'))
    expect(leftovers).toEqual([])
  })

  it('rolls back when rebuilding the restored index fails', async () => {
    await seedBook('d_backup', '备份书')
    const outDir = join(tmpdir(), 'spbf-backup-out')
    const created = await createBackup(outDir)
    if (!created.ok) throw new Error('backup failed')
    await seedBook('d_current', '当前书')
    const before = await readFile(join(libDir, 'd_current', 'book.json'), 'utf-8')
    setAtomicWriteBeforeCommitForTests((path) => {
      if (path === join(libDir, 'index.json')) throw new Error('index write failed')
    })
    try {
      const result = await restoreBackup(created.path)
      expect(result.ok).toBe(false)
      expect(await readFile(join(libDir, 'd_current', 'book.json'), 'utf-8')).toBe(before)
    } finally {
      setAtomicWriteBeforeCommitForTests(null)
    }
  })

  it('备份目录不可用时给出可执行的下一步，而不是甩系统错误码', async () => {
    await seedBook('d_hint', '提示书')
    // 用文件占住路径中间一段：Windows 下 mkdir 抛 ENOTDIR
    const blocker = join(tmpdir(), 'spbf-backup-blocker')
    await writeFile(blocker, 'x')
    try {
      const res = await createBackup(join(blocker, 'sub'))
      expect(res.ok).toBe(false)
      if (res.ok) return
      expect(res.message).toContain('无法写入备份目录')
      expect(res.message).toContain('文件夹')
      // 不能把原始错误码甩给用户
      expect(res.message).not.toContain('ENOTDIR')
    } finally {
      await rm(blocker, { force: true })
    }
  })

  it('目标盘不存在时提示先去创建目录', async () => {
    await seedBook('d_hint2', '提示书二')
    const outDir = join(tmpdir(), 'spbf-backup-out')
    const realMkdir = fs.mkdir
    // 只让备份目标目录报错，书库索引重建等其它 mkdir 仍走真实文件系统。
    const mkdirSpy = vi.spyOn(fs, 'mkdir').mockImplementation((path, options) => {
      if (path === outDir) return Promise.reject(Object.assign(new Error('missing destination'), { code: 'ENOENT' }))
      return realMkdir(path, options)
    })
    try {
      const res = await createBackup(outDir)
      expect(mkdirSpy).toHaveBeenCalledWith(outDir, { recursive: true })
      expect(res.ok).toBe(false)
      if (res.ok) return
      expect(res.message).toContain('无法写入备份目录')
      expect(res.message).toContain('创建该目录')
      expect(res.message).not.toContain('ENOENT')
    } finally {
      mkdirSpy.mockRestore()
    }
  })

  it('坏书与孤儿目录被隔离点名，好书照常备份且可恢复', async () => {
    await seedBook('d_good', '好书')
    await seedBook('d_bad', '坏书')
    // 坏书：已就绪章节正文被删
    await rm(join(libDir, 'd_bad', 'chapters', '0001.json'), { force: true })
    // 孤儿目录：只有 images/，没有 book.json（旧版 EPUB 导入失败残留）
    await mkdir(join(libDir, 'i_orphan', 'images'), { recursive: true })
    await writeFile(join(libDir, 'i_orphan', 'images', 'x.png'), 'png')

    const outDir = join(tmpdir(), 'spbf-backup-out')
    const created = await createBackup(outDir)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.skipped?.join('；')).toContain('坏书')
    expect(created.skipped?.join('；')).toContain('i_orphan')
    const zip = await JSZip.loadAsync(await readFile(created.path))
    expect(zip.file('d_good/book.json')).toBeTruthy()
    expect(zip.file('d_bad/book.json')).toBeNull()
    expect(Object.keys(zip.files).some((n) => n.startsWith('i_orphan/'))).toBe(false)
    const index = JSON.parse(await zip.file('index.json')!.async('string')) as { books: Array<{ id: string }> }
    expect(index.books.map((b) => b.id)).toEqual(['d_good'])

    const restored = await restoreBackup(created.path)
    expect(restored).toMatchObject({ ok: true, books: 1 })
    expect((await listBooks()).map((b) => b.id)).toEqual(['d_good'])
  })

  it('只有坏书时拒绝备份并点名，不写空包', async () => {
    await seedBook('d_bad', '坏书')
    await rm(join(libDir, 'd_bad', 'chapters', '0001.json'), { force: true })
    const res = await createBackup(join(tmpdir(), 'spbf-backup-out'))
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('坏书')
  })

  it('创建与恢复限额一致：小限额下创建成功即可恢复，超限创建点名且不发布', async () => {
    await seedBook('d_limit', '限额书')
    const outDir = join(tmpdir(), 'spbf-backup-out')
    const generous = { maxEntries: 500_000, maxTotalBytes: 8 * 1024 ** 3, maxEntryBytes: 512 * 1024 * 1024, label: '备份文件' }
    const created = await createBackup(outDir, false, { limits: generous })
    if (!created.ok) throw new Error(created.message)
    expect((await restoreBackup(created.path, { limits: generous })).ok).toBe(true)

    const single = await createBackup(outDir, false, {
      limits: { ...generous, maxEntryBytes: 10 },
    })
    expect(single.ok).toBe(false)
    if (!single.ok) expect(single.message).toContain('解压后过大')
    const total = await createBackup(outDir, false, {
      limits: { ...generous, maxTotalBytes: 10 },
    })
    expect(total.ok).toBe(false)
    if (!total.ok) expect(total.message).toContain('解压总量过大')
    const entries = await createBackup(outDir, false, {
      limits: { ...generous, maxEntries: 1 },
    })
    expect(entries.ok).toBe(false)
    if (!entries.ok) expect(entries.message).toContain('条目过多')
    const zipSize = await createBackup(outDir, false, {
      limits: { ...generous, maxZipBytes: 10 },
    })
    expect(zipSize.ok).toBe(false)
    if (!zipSize.ok) expect(zipSize.message).toContain('超过恢复上限')
  })

  it('恢复限额：解压总量超限拒绝且原书库不动', async () => {
    await seedBook('d_old', '原书')
    const outDir = join(tmpdir(), 'spbf-backup-out')
    const created = await createBackup(outDir)
    if (!created.ok) throw new Error('backup failed')
    const result = await restoreBackup(created.path, {
      limits: { maxEntries: 500_000, maxTotalBytes: 10, maxEntryBytes: 512 * 1024 * 1024, label: '备份文件' },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain('解压总量过大')
    expect((await loadBook('d_old')).title).toBe('原书')
    const zipTooBig = await restoreBackup(created.path, {
      limits: { maxEntries: 500_000, maxTotalBytes: 8 * 1024 ** 3, maxEntryBytes: 512 * 1024 * 1024, label: '备份文件', maxZipBytes: 1 },
    })
    expect(zipTooBig.ok).toBe(false)
    if (!zipTooBig.ok) expect(zipTooBig.message).toContain('过大')
  })
})

describe('recoverInterruptedRestore（恢复中途被杀后的启动兜底）', () => {
  let parentDir: string
  let libDir: string

  beforeEach(async () => {
    parentDir = await mkdtemp(join(tmpdir(), 'spbf-recover-'))
    libDir = join(parentDir, 'library')
    await setLibraryPath(libDir)
  })

  afterEach(async () => {
    await rm(parentDir, { recursive: true, force: true })
  })

  async function seedBook(id: string, title: string): Promise<void> {
    await createBookFromBootstrap({
      bookId: id,
      title,
      author: '作者',
      importType: 'txt',
      chapterTitles: ['第一章'],
    })
    await writeChapterFile(id, 'c0001', { title: '第一章', body: '正文一', status: 'ready' })
  }

  it('把被移走的旧书库从 .spbf-previous-* 还原回原位', async () => {
    await seedBook('d_old', '原书')
    // 模拟崩溃后的磁盘状态：书库目录被改名成 .spbf-previous-*，原位只剩空壳（启动流程建的）
    const previous = join(parentDir, '.spbf-previous-abc')
    await rename(libDir, previous)
    await mkdir(libDir, { recursive: true })

    const restored = await recoverInterruptedRestore(libDir)
    expect(restored).toBe('.spbf-previous-abc')
    expect(await readFile(join(libDir, 'd_old', 'book.json'), 'utf-8')).toContain('原书')
    // 残留目录被移走，不再留孤儿
    const leftovers = (await readdir(parentDir)).filter((name) => name.startsWith('.spbf-previous-'))
    expect(leftovers).toEqual([])
  })

  it('书库目录缺失（连空壳都没有）时也能还原', async () => {
    await seedBook('d_old', '原书')
    const previous = join(parentDir, '.spbf-previous-xyz')
    await rename(libDir, previous)

    const restored = await recoverInterruptedRestore(libDir)
    expect(restored).toBe('.spbf-previous-xyz')
    expect(await readFile(join(libDir, 'd_old', 'book.json'), 'utf-8')).toContain('原书')
  })

  it('当前书库完好时绝不用残留覆盖，只清理孤儿目录', async () => {
    await seedBook('d_current', '当前书')
    // 造一个残留目录：正常流程不会出现，这里模拟清理失败留下的孤儿
    const stale = join(parentDir, '.spbf-previous-stale')
    await mkdir(stale, { recursive: true })
    await writeFile(join(stale, 'index.json'), '{}')

    const restored = await recoverInterruptedRestore(libDir)
    expect(restored).toBe(null)
    expect(await readFile(join(libDir, 'd_current', 'book.json'), 'utf-8')).toContain('当前书')
    expect((await readdir(parentDir)).filter((name) => name.startsWith('.spbf-previous-'))).toEqual([])
  })

  it('书库目录非空即视为完好：即便没有 index.json 也不用残留覆盖', async () => {
    const stale = join(parentDir, '.spbf-previous-keep')
    await mkdir(stale, { recursive: true })
    await writeFile(join(stale, 'index.json'), '{}')
    // 原位目录有内容（一本书的目录）但没有 index.json：index.json 只是缓存，不能拿它当完好判据。
    await mkdir(join(libDir, 'd_x'), { recursive: true })
    await writeFile(join(libDir, 'd_x', 'book.json'), '{}')

    const restored = await recoverInterruptedRestore(libDir)
    expect(restored).toBe(null)
    expect((await readdir(parentDir)).some((name) => name === '.spbf-previous-keep')).toBe(false)
    expect((await readdir(libDir)).includes('d_x')).toBe(true)
  })
})

describe('scheduleAutoBackupChecks（自动备份周期复查）', () => {
  it('启动先查一次，之后周期复查；忙时跳过不整周丢失，stop 后不再查', async () => {
    vi.useFakeTimers()
    try {
      let busy = true
      let attempts = 0
      let completed = 0
      const stop = scheduleAutoBackupChecks(async () => {
        attempts += 1
        if (busy) return
        completed += 1
      }, { initialDelayMs: 2000, intervalMs: 6000 })
      await vi.advanceTimersByTimeAsync(2000)
      expect(attempts).toBe(1)
      expect(completed).toBe(0)
      busy = false
      await vi.advanceTimersByTimeAsync(6000)
      expect(attempts).toBe(2)
      expect(completed).toBe(1)
      stop()
      await vi.advanceTimersByTimeAsync(60000)
      expect(attempts).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('上次检查未跑完时不重叠触发', async () => {
    vi.useFakeTimers()
    try {
      let attempts = 0
      let release!: () => void
      const stop = scheduleAutoBackupChecks(async () => {
        attempts += 1
        await new Promise<void>((resolve) => { release = resolve })
      }, { initialDelayMs: 1000, intervalMs: 1000 })
      await vi.advanceTimersByTimeAsync(5000)
      expect(attempts).toBe(1)
      release()
      await vi.advanceTimersByTimeAsync(1000)
      expect(attempts).toBe(2)
      release()
      stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
