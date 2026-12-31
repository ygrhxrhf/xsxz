import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assertImportFileSize, assertZipWithinLimits, MAX_IMPORT_FILE_BYTES, type ZipLimits } from './importLimits'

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
})
