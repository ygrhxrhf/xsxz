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
