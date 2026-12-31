import { stat } from 'node:fs/promises'

/**
 * 导入与解压的体积限额（防 zip 炸弹打满内存/磁盘）。
 *
 * 口径按「正常小说文件远低于上限、炸弹远超上限」取：单本 txt/epub
 * 512MiB 已远超任何正常小说；备份是整库，限额放宽到 GiB 级，但解压
 * 总量与单文件仍封顶，恢复时逐个文件核对实际解压字节数。
 */
export const MAX_IMPORT_FILE_BYTES = 512 * 1024 * 1024
export const MAX_EPUB_ENTRIES = 20_000
export const MAX_EPUB_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024
export const MAX_EPUB_ENTRY_BYTES = 256 * 1024 * 1024
export const MAX_EPUB_IMAGE_BYTES = 8 * 1024 * 1024
export const MAX_EPUB_IMAGES = 2_000
export const MAX_EPUB_IMAGE_TOTAL_BYTES = 256 * 1024 * 1024

export const MAX_BACKUP_ZIP_BYTES = 2 * 1024 * 1024 * 1024
export const MAX_BACKUP_ENTRIES = 500_000
export const MAX_BACKUP_UNCOMPRESSED_BYTES = 8 * 1024 * 1024 * 1024
export const MAX_BACKUP_ENTRY_BYTES = 512 * 1024 * 1024

export interface ZipLimits {
  maxEntries: number
  maxTotalBytes: number
  maxEntryBytes: number
  /** 超限时给用户的中文主语，如「EPUB」「备份文件」。 */
  label: string
}

function formatMiB(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)}MB`
}

/** 导入文件大小检查：先 stat 再读，避免把超大文件整份读进内存才发现。 */
export async function assertImportFileSize(filePath: string, label: string): Promise<void> {
  const info = await stat(filePath)
  if (info.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error(`${label}文件过大（${formatMiB(info.size)}，上限 ${formatMiB(MAX_IMPORT_FILE_BYTES)}），无法导入`)
  }
}

/** JSZip 条目声明的解压后大小；拿不到时返回 null（调用方按实际解压字节兜底）。 */
export function declaredUncompressedSize(entry: unknown): number | null {
  const data = (entry as { _data?: { uncompressedSize?: unknown } } | null)?._data
  return typeof data?.uncompressedSize === 'number' && Number.isFinite(data.uncompressedSize)
    ? data.uncompressedSize
    : null
}

/**
 * 按条目声明大小预检 zip：条目数、单文件、解压总量任一超限即抛中文错误。
 * 声明大小可被伪造，所以解压时还要按实际字节数再核一遍（见 backup 恢复）。
 */
export function assertZipWithinLimits(
  entries: Array<{ name: string; uncompressedSize: number | null }>,
  limits: ZipLimits,
): void {
  if (entries.length > limits.maxEntries) {
    throw new Error(`${limits.label}条目过多（${entries.length} 个，上限 ${limits.maxEntries} 个），拒绝解压`)
  }
  let total = 0
  for (const entry of entries) {
    if (entry.uncompressedSize === null) continue
    if (entry.uncompressedSize > limits.maxEntryBytes) {
      throw new Error(
        `${limits.label}内文件 ${entry.name} 解压后过大（${formatMiB(entry.uncompressedSize)}，上限 ${formatMiB(limits.maxEntryBytes)}），拒绝解压`,
      )
    }
    total += entry.uncompressedSize
    if (total > limits.maxTotalBytes) {
      throw new Error(`${limits.label}解压总量过大（超过 ${formatMiB(limits.maxTotalBytes)}），拒绝解压`)
    }
  }
}

/** JSZip 条目的最小结构面：只用 nodeStream 流式解压，不整份 async 进内存。 */
export interface StreamableZipEntry {
  name: string
  nodeStream(type?: 'nodebuffer'): NodeJS.ReadableStream
}

export interface ZipReadLimits {
  maxEntryBytes: number
  /** 跨条目累计预算（同一 zip 的多次读取共用一份，见 ZipByteBudget）。 */
  budget?: ZipByteBudget
  label: string
}

/**
 * 解压总量预算：声明大小可伪造，实际字节在流式解压过程中逐块累计，
 * 超限立刻中止该条目的解压，而不是整份解进内存后才发现。
 */
export class ZipByteBudget {
  private usedBytes = 0

  constructor(
    private readonly maxTotalBytes: number,
    private readonly label: string,
  ) {}

  charge(bytes: number): void {
    this.usedBytes += bytes
    if (this.usedBytes > this.maxTotalBytes) {
      throw new Error(`${this.label}解压总量过大（超过 ${formatMiB(this.maxTotalBytes)}），拒绝解压`)
    }
  }

  get used(): number {
    return this.usedBytes
  }
}

/**
 * 事件驱动消费解压流（JSZip 的 nodeStream 是旧版 readable-stream，
 * 不支持异步迭代）：逐块累计实际字节，超限立刻 destroy 掐断解压，
 * onChunk 异步时暂停流做背压，不把剩余字节解出来占内存/磁盘。
 */
async function consumeBounded(
  entry: StreamableZipEntry,
  limits: ZipReadLimits,
  onChunk: (chunk: Buffer) => Promise<void> | void,
): Promise<void> {
  let entryBytes = 0
  const stream = entry.nodeStream('nodebuffer') as NodeJS.ReadableStream & {
    destroy?: (error?: Error) => void
    pause?: () => void
    resume?: () => void
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      stream.destroy?.()
      reject(error instanceof Error ? error : new Error(String(error)))
    }
    stream.on('data', (chunk: Buffer | string) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      entryBytes += buf.length
      if (entryBytes > limits.maxEntryBytes) {
        fail(
          new Error(
            `${limits.label}内文件 ${entry.name} 解压后过大（上限 ${formatMiB(limits.maxEntryBytes)}），拒绝解压`,
          ),
        )
        return
      }
      try {
        limits.budget?.charge(buf.length)
      } catch (error) {
        fail(error)
        return
      }
      stream.pause?.()
      Promise.resolve()
        .then(() => onChunk(buf))
        .then(
          () => {
            if (!settled) stream.resume?.()
          },
          (error: unknown) => fail(error),
        )
    })
    stream.on('end', () => {
      if (!settled) {
        settled = true
        resolve()
      }
    })
    stream.on('error', (error: unknown) => fail(error))
  })
}

/** 流式读一个 zip 条目进内存：实际字节逐块累计，超限中途中止。 */
export async function readZipEntryBounded(entry: StreamableZipEntry, limits: ZipReadLimits): Promise<Buffer> {
  const chunks: Buffer[] = []
  await consumeBounded(entry, limits, (chunk) => {
    chunks.push(chunk)
  })
  return Buffer.concat(chunks)
}

/** 流式把 zip 条目解到磁盘：不整份进内存，超限中止并删掉半截文件。 */
export async function extractZipEntryBounded(
  entry: StreamableZipEntry,
  dest: string,
  limits: ZipReadLimits,
): Promise<number> {
  const { createWriteStream } = await import('node:fs')
  const { rm } = await import('node:fs/promises')
  const out = createWriteStream(dest)
  let written = 0
  try {
    await consumeBounded(entry, limits, async (chunk) => {
      written += chunk.length
      if (!out.write(chunk)) await new Promise<void>((resolve) => out.once('drain', resolve))
    })
    await new Promise<void>((resolve, reject) => {
      out.once('error', reject)
      out.end(() => resolve())
    })
    return written
  } catch (error) {
    out.destroy()
    await rm(dest, { force: true }).catch(() => {})
    throw error
  }
}
