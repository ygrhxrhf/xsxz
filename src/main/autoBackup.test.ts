import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ prefs: { destDir: '', lastSuccessAt: '', lastError: '' } }))
vi.mock('./settings', () => ({
  getSettings: async () => ({ autoBackup: state.prefs }),
  updateSettings: async (patch: { autoBackup: Partial<typeof state.prefs> }) => {
    Object.assign(state.prefs, patch.autoBackup)
    return { autoBackup: state.prefs }
  },
}))

import { createBookFromBootstrap, rebuildIndex, setLibraryPath, writeChapterFile } from './library'
import { runAutoBackupIfDue } from './backup'

describe('每周自动备份', () => {
  let library: string
  let dest: string
  beforeEach(async () => {
    library = await mkdtemp(join(tmpdir(), 'spbf-auto-lib-'))
    dest = await mkdtemp(join(tmpdir(), 'spbf-auto-dest-'))
    await setLibraryPath(library)
    await createBookFromBootstrap({ bookId: 'd_auto', title: '自动备份', author: '',
      importType: 'txt', chapterTitles: ['第一章'] })
    await writeChapterFile('d_auto', 'c0001', { title: '第一章', body: '正文', status: 'ready' })
    Object.assign(state.prefs, { destDir: dest, lastSuccessAt: '', lastError: '' })
  })
  afterEach(async () => {
    await rm(library, { recursive: true, force: true })
    await rm(dest, { recursive: true, force: true })
  })

  it('runs when due and rotates only automatic archives', async () => {
    for (let day = 1; day <= 6; day++) {
      await writeFile(join(dest, `spbf-auto-2026090${day}-120000.zip`), 'old')
    }
    await writeFile(join(dest, 'spbf-backup-20260901-120000.zip'), 'manual')
    const now = new Date('2026-09-30T12:00:00.000Z')
    expect((await runAutoBackupIfDue(now)).status).toBe('created')
    const names = await readdir(dest)
    expect(names.filter((name) => name.startsWith('spbf-auto-'))).toHaveLength(5)
    expect(names).toContain('spbf-backup-20260901-120000.zip')
    expect((await runAutoBackupIfDue(now)).status).toBe('notDue')
  })

  it.each(['丢失', '损坏'])('已就绪章节文件%s时不轮换、保留成功日期、给出书名和章名', async fault => {
    const file = join(library, 'd_auto', 'chapters', '0001.json')
    if (fault === '丢失') await rm(file)
    else await writeFile(file, '{')
    for (let n = 1; n <= 5; n++) await writeFile(join(dest, 'spbf-auto-2026010' + n + '-120000.zip'), 'prior')
    const before = await readdir(dest)
    const previous = '2026-01-05T12:00:00.000Z'
    state.prefs.lastSuccessAt = previous
    const result = await runAutoBackupIfDue(new Date('2026-04-01T12:00:00Z'))
    expect(result.status).toBe('failed')
    expect(state.prefs.lastError).toContain('自动备份')
    expect(state.prefs.lastError).toContain('第一章')
    expect(state.prefs.lastSuccessAt).toBe(previous)
    expect(await readdir(dest)).toEqual(before)
  })

  it('records a failure and leaves the last successful time unset', async () => {
    state.prefs.destDir = join(library, 'backups')
    const result = await runAutoBackupIfDue(new Date('2026-09-30T12:00:00.000Z'))
    expect(result.status).toBe('failed')
    expect(state.prefs.lastError).toContain('书库内')
    expect(state.prefs.lastSuccessAt).toBe('')
  })
})

describe('自动备份审查修复', () => {
  let library: string
  let dest: string
  beforeEach(async () => {
    library = await mkdtemp(join(tmpdir(), 'spbf-auto2-lib-'))
    dest = await mkdtemp(join(tmpdir(), 'spbf-auto2-dest-'))
    await setLibraryPath(library)
    await createBookFromBootstrap({ bookId: 'd_good2', title: '好书', author: '',
      importType: 'txt', chapterTitles: ['第一章'] })
    await writeChapterFile('d_good2', 'c0001', { title: '第一章', body: '正文', status: 'ready' })
    Object.assign(state.prefs, { destDir: dest, lastSuccessAt: '', lastError: '' })
  })
  afterEach(async () => {
    await rm(library, { recursive: true, force: true })
    await rm(dest, { recursive: true, force: true })
  })

  it('skipped 非空的自动备份不轮换，保留最后完整包', async () => {
    await createBookFromBootstrap({ bookId: 'd_bad2', title: '坏书', author: '',
      importType: 'txt', chapterTitles: ['第一章'] })
    await writeChapterFile('d_bad2', 'c0001', { title: '第一章', body: '正文', status: 'ready' })
    await rm(join(library, 'd_bad2', 'chapters', '0001.json'))
    await rebuildIndex()
    for (let day = 1; day <= 5; day++) {
      await writeFile(join(dest, `spbf-auto-2026090${day}-120000.zip`), 'complete')
    }
    const result = await runAutoBackupIfDue(new Date('2026-09-30T12:00:00.000Z'))
    expect(result.status).toBe('created')
    expect(result.message).toContain('坏书')
    const names = (await readdir(dest)).filter((name) => name.startsWith('spbf-auto-'))
    // 5 份旧完整包一份不少，新残包另加。
    expect(names).toHaveLength(6)
    expect(names).toContain('spbf-auto-20260901-120000.zip')
  })

  it('disabled/notDue 清掉暂未完成假报', async () => {
    state.prefs.lastError = '自动备份暂未完成：书库正在写入'
    state.prefs.destDir = ''
    expect((await runAutoBackupIfDue()).status).toBe('disabled')
    expect(state.prefs.lastError).toBe('')
    state.prefs.destDir = dest
    state.prefs.lastSuccessAt = new Date().toISOString()
    state.prefs.lastError = '自动备份暂未完成：书库正在写入'
    expect((await runAutoBackupIfDue()).status).toBe('notDue')
    expect(state.prefs.lastError).toBe('')
  })
})
