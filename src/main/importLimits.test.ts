import { mkdtemp, readdir, rm, truncate, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertImportFileSize,
  assertZipWithinLimits,
  extractZipEntryBounded,
  MAX_IMPORT_FILE_BYTES,
  readZipEntryBounded,
  ZipByteBudget,
  type StreamableZipEntry,
  type ZipLimits,
} from './importLimits'

const LIMITS: ZipLimits = { maxEntries: 3, maxTotalBytes: 1000, maxEntryBytes: 600, label: 'EPUB' }

describe('导入/解压限额', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spbf-limits-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('导入文件超限在读入内存前拒绝', async () => {
    const path = join(dir, 'big.txt')
    await writeFile(path, 'x')
    await truncate(path, MAX_IMPORT_FILE_BYTES + 1)
    await expect(assertImportFileSize(path, 'TXT')).rejects.toThrow('文件过大')
    const small = join(dir, 'small.txt')
    await writeFile(small, '正文')
    await expect(assertImportFileSize(small, 'TXT')).resolves.toBeUndefined()
  })

  it('zip 条目数、单文件、解压总量任一超限都拒绝', () => {
    expect(() =>
      assertZipWithinLimits(
        [1, 2, 3, 4].map((i) => ({ name: `f${i}`, uncompressedSize: 1 })),
        LIMITS,
      ),
    ).toThrow('条目过多')
    expect(() => assertZipWithinLimits([{ name: 'bomb.bin', uncompressedSize: 601 }], LIMITS)).toThrow('bomb.bin')
    expect(() =>
      assertZipWithinLimits(
        [
          { name: 'a', uncompressedSize: 600 },
          { name: 'b', uncompressedSize: 600 },
        ],
        LIMITS,
      ),
    ).toThrow('解压总量过大')
    expect(() => assertZipWithinLimits([{ name: 'a', uncompressedSize: 600 }], LIMITS)).not.toThrow()
  })

  /** 声明大小可伪造的条目：实际流式吐出的字节远超声明，靠流式累计拦截。 */
  function fakeEntry(name: string, chunks: Buffer[], pulled?: { count: number }): StreamableZipEntry {
    return {
      name,
      nodeStream: () =>
        Readable.from(
          (async function* () {
            for (const chunk of chunks) {
              if (pulled) pulled.count += 1
              yield chunk
            }
          })(),
        ) as NodeJS.ReadableStream,
    }
  }

  it('流式读：实际字节超单文件限额中途中止，不再继续解压', async () => {
    const pulled = { count: 0 }
    const entry = fakeEntry('bomb.bin', [Buffer.alloc(400), Buffer.alloc(400), Buffer.alloc(400)], pulled)
    await expect(readZipEntryBounded(entry, { maxEntryBytes: 600, label: 'EPUB' })).rejects.toThrow('bomb.bin')
    // 第二块已超限即中止：不把整份解完才报错（预取至多多拉一块）。
    expect(pulled.count).toBeLessThanOrEqual(3)
  })

  it('流式读：总量预算跨条目累计，第二个条目中途被拦', async () => {
    const budget = new ZipByteBudget(1000, 'EPUB')
    const first = fakeEntry('a.bin', [Buffer.alloc(600)])
    await expect(readZipEntryBounded(first, { maxEntryBytes: 600, budget, label: 'EPUB' })).resolves.toHaveLength(600)
    const second = fakeEntry('b.bin', [Buffer.alloc(300), Buffer.alloc(300)])
    await expect(readZipEntryBounded(second, { maxEntryBytes: 600, budget, label: 'EPUB' })).rejects.toThrow(
      '解压总量过大',
    )
  })

  it('流式落盘：超限中止并删掉半截文件', async () => {
    const dest = join(dir, 'out.bin')
    const entry = fakeEntry('bomb.bin', [Buffer.alloc(400), Buffer.alloc(400)])
    await expect(extractZipEntryBounded(entry, dest, { maxEntryBytes: 600, label: '备份文件' })).rejects.toThrow(
      'bomb.bin',
    )
    expect(await readdir(dir)).toEqual([])
    const ok = fakeEntry('ok.bin', [Buffer.from('正文')])
    await expect(extractZipEntryBounded(ok, dest, { maxEntryBytes: 600, label: '备份文件' })).resolves.toBe(
      Buffer.byteLength('正文'),
    )
  })
})
