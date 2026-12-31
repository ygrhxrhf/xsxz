import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { quarantineCorruptFile, readJsonWithQuarantine } from './corruptJson'

describe('readJsonWithQuarantine（损坏 JSON 隔离）', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spbf-corrupt-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('正常 JSON 原样返回，不动文件', async () => {
    const path = join(dir, 'a.json')
    await writeFile(path, '{"x":1}')
    await expect(readJsonWithQuarantine(path)).resolves.toEqual({ status: 'ok', value: { x: 1 } })
    expect(await readdir(dir)).toEqual(['a.json'])
  })

  it('文件不存在返回 missing，不隔离', async () => {
    await expect(readJsonWithQuarantine(join(dir, 'nope.json'))).resolves.toEqual({ status: 'missing' })
    expect(await readdir(dir)).toEqual([])
  })

  it('损坏 JSON 改名隔离保留原内容，原路径腾空给新保存', async () => {
    const path = join(dir, 'settings.json')
    await writeFile(path, '{"apiKeyEnc":"secret-cipher",')
    const result = await readJsonWithQuarantine(path)
    expect(result.status).toBe('corrupt')
    if (result.status !== 'corrupt') return
    expect(result.quarantinedTo).toBeTruthy()
    expect(result.quarantinedTo).toContain('settings.json.corrupt-')
    // 原内容完整保留在隔离副本里
    expect(await readFile(result.quarantinedTo!, 'utf-8')).toBe('{"apiKeyEnc":"secret-cipher",')
    // 原路径已腾空：下一次保存写新文件，不覆盖坏文件
    expect(await readdir(dir)).toEqual([result.quarantinedTo!.split('/').pop()])
    await writeFile(path, '{"fresh":true}')
    expect(await readFile(result.quarantinedTo!, 'utf-8')).toContain('secret-cipher')
  })
})

describe('quarantineCorruptFile 审查修复', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spbf-quarantine-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('隔离前内容已变（新保存替换）时不隔离新文件', async () => {
    const path = join(dir, 'a.json')
    await writeFile(path, '{"fresh":true}')
    const expected = {
      hash: createHash('sha256').update('{"broken",').digest('hex'),
      ino: 0,
      size: 10,
    }
    await expect(quarantineCorruptFile(path, expected)).resolves.toBeNull()
    expect(await readFile(path, 'utf-8')).toBe('{"fresh":true}')
    expect(await readdir(dir)).toEqual(['a.json'])
  })

  it('改名失败时复制保留，原文件不动', async () => {
    const path = join(dir, 'a.json')
    await writeFile(path, '{"broken",')
    const dest = await quarantineCorruptFile(path, undefined, {
      renameFn: async () => {
        throw new Error('EXDEV')
      },
    })
    expect(dest).toBeTruthy()
    expect(await readFile(dest!, 'utf-8')).toBe('{"broken",')
    expect(await readFile(path, 'utf-8')).toBe('{"broken",')
  })
})
