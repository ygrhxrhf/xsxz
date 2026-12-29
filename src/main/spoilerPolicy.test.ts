import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBookFromBootstrap, setLibraryPath } from './library'
import { parseSpoilerPolicy, readSpoilerPolicy, writeSpoilerPolicy } from './spoilerPolicy'

let directory = ''
let bookId = ''

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'spbf-spoiler-policy-'))
  await setLibraryPath(directory)
  const book = await createBookFromBootstrap({
    bookId: 'i_policy',
    title: '策略书',
    author: '',
    importType: 'txt',
    chapterTitles: ['第一章'],
  })
  bookId = book.id
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('书级防剧透策略', () => {
  it('没有策略文件时默认 progress（新默认对所有书生效）', async () => {
    await expect(readSpoilerPolicy(bookId)).resolves.toEqual({ recallScope: 'progress' })
  })

  it('写入 book 后落盘并读回；再写回 progress', async () => {
    await expect(writeSpoilerPolicy(bookId, 'book')).resolves.toEqual({ recallScope: 'book' })
    await expect(readSpoilerPolicy(bookId)).resolves.toEqual({ recallScope: 'book' })
    const raw = JSON.parse(await readFile(join(directory, bookId, 'ai', 'spoiler-policy.json'), 'utf-8'))
    expect(raw).toMatchObject({ version: 1, recallScope: 'book' })

    await expect(writeSpoilerPolicy(bookId, 'progress')).resolves.toEqual({ recallScope: 'progress' })
    await expect(readSpoilerPolicy(bookId)).resolves.toEqual({ recallScope: 'progress' })
  })

  it('脏值不放大权限：只认精确的 book，其余一律 progress', () => {
    expect(parseSpoilerPolicy({ version: 1, recallScope: 'book' })).toEqual({ recallScope: 'book' })
    expect(parseSpoilerPolicy({ version: 1, recallScope: 'BOOK' })).toEqual({ recallScope: 'progress' })
    expect(parseSpoilerPolicy({ version: 2, recallScope: 'book' })).toEqual({ recallScope: 'progress' })
    expect(parseSpoilerPolicy(null)).toEqual({ recallScope: 'progress' })
    expect(parseSpoilerPolicy([])).toEqual({ recallScope: 'progress' })
  })

  it('损坏的 JSON 视为默认，不阻断打开书', async () => {
    const aiDir = join(directory, bookId, 'ai')
    await writeFile(join(aiDir, 'spoiler-policy.json'), '{not json').catch(async () => {
      const { mkdir } = await import('node:fs/promises')
      await mkdir(aiDir, { recursive: true })
      await writeFile(join(aiDir, 'spoiler-policy.json'), '{not json')
    })
    await expect(readSpoilerPolicy(bookId)).resolves.toEqual({ recallScope: 'progress' })
  })

  it('不存在的书拒绝写入', async () => {
    await expect(writeSpoilerPolicy('missing-book', 'book')).rejects.toThrow()
  })
})
