import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { importReaderAsset, setLibraryPath } from './library'

/** 每个用例独立的临时书库：importReaderAsset 按 getLibraryPath() 落盘。 */
let cleanupDir: string | null = null
afterEach(async () => {
  if (cleanupDir) {
    await rm(cleanupDir, { recursive: true, force: true })
    cleanupDir = null
  }
})

async function withTempLibrary(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'spbf-assets-'))
  cleanupDir = dir
  await setLibraryPath(dir)
  await mkdir(dir, { recursive: true })
  return dir
}

describe('importReaderAsset 阅读器自定义资产', () => {
  it('字体按扩展名与文件名白名单复制进书库 fonts/，文件名带内容哈希', async () => {
    const dir = await withTempLibrary()
    const source = join(dir, 'My-Font_1.ttf')
    await writeFile(source, 'FAKE')
    const res = await importReaderAsset('font', source)
    // 内容哈希后缀：同名换文件后 URL 与偏好值都变化，渲染端才能刷新
    expect(res.fileName).toMatch(/^My-Font_1\.[0-9a-f]{8}\.ttf$/)
    expect(res.bytes).toBe(4)
    const copied = await stat(join(dir, 'fonts', res.fileName))
    expect(copied.isFile()).toBe(true)
  })

  it('背景图落 backgrounds/；同名换内容后文件名跟着变', async () => {
    const dir = await withTempLibrary()
    const source = join(dir, 'paper.png')
    await writeFile(source, 'A')
    const first = await importReaderAsset('background', source)
    await writeFile(source, 'BB')
    const again = await importReaderAsset('background', source)
    expect(again.bytes).toBe(2)
    expect(again.fileName).not.toBe(first.fileName)
    const copied = await stat(join(dir, 'backgrounds', again.fileName))
    expect(copied.isFile()).toBe(true)
  })

  it('拒绝不支持扩展名与非白名单文件名', async () => {
    const dir = await withTempLibrary()
    const bad = join(dir, 'evil.exe')
    await writeFile(bad, 'x')
    await expect(importReaderAsset('font', bad)).rejects.toThrow('不支持的文件类型')
    const spaced = join(dir, 'My Font.ttf')
    await writeFile(spaced, 'x')
    // 空格不在安全名单内（协议按安全文件名寻址）：提示用户改名而不是悄悄写坏路径
    await expect(importReaderAsset('font', spaced)).rejects.toThrow('文件名含特殊字符')
  })
})
