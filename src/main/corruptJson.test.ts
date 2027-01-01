import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { assertSaveAllowedOverCorrupt, quarantineCorruptFile, readJsonWithQuarantine } from './corruptJson'
import { atomicWriteText } from './atomicFile'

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
    expect(await readdir(dir)).toEqual([basename(result.quarantinedTo!)])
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

  it('改名+复制双失败后保存被拒绝，原内容不被覆盖', async () => {
    const path = join(dir, 'settings.json')
    await writeFile(path, '{"apiKeyEnc":"secret-cipher",')
    const dest = await quarantineCorruptFile(path, undefined, {
      renameFn: async () => {
        throw new Error('EPERM')
      },
      copyFn: async () => {
        throw new Error('ENOSPC')
      },
    })
    expect(dest).toBeNull()
    expect(() => assertSaveAllowedOverCorrupt(path)).toThrow('拒绝保存')
    await expect(atomicWriteText(path, '{"fresh":true}')).rejects.toThrow('拒绝保存')
    expect(await readFile(path, 'utf-8')).toBe('{"apiKeyEnc":"secret-cipher",')
    // 文件被修好后重新读到合法 JSON，拦截解除、保存恢复。
    await writeFile(path, '{"fixed":true}')
    await expect(readJsonWithQuarantine(path)).resolves.toMatchObject({ status: 'ok' })
    expect(() => assertSaveAllowedOverCorrupt(path)).not.toThrow()
    await expect(atomicWriteText(path, '{"fresh":true}')).resolves.toBeUndefined()
  })
})

describe('损坏隔离用户提示', () => {
  it('带标签隔离时登记中文提示，同文件重复隔离不重复登记，peek 不清空', async () => {
    const { peekCorruptNotices, setCorruptNoticeListener } = await import('./corruptJson')
    const dir2 = await mkdtemp(join(tmpdir(), 'spbf-corrupt-notice-'))
    const seen: string[] = []
    setCorruptNoticeListener((notice) => seen.push(notice.message))
    try {
      const path = join(dir2, 'settings.json')
      await writeFile(path, '{bad')
      await readJsonWithQuarantine(path, '设置')
      await writeFile(path, '{bad2')
      await readJsonWithQuarantine(path, '设置')
      expect(seen).toHaveLength(1)
      expect(seen[0]).toContain('设置')
      expect(seen[0]).toContain('已保留')
      expect(seen[0]).toContain('按空数据')
      expect(peekCorruptNotices()).toHaveLength(1)
      expect(peekCorruptNotices()).toHaveLength(1)
    } finally {
      setCorruptNoticeListener(null)
      await rm(dir2, { recursive: true, force: true })
    }
  })
})
