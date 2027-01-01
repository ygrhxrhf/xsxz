import { copyFile, readFile, rename, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

/**
 * 损坏 JSON 隔离：解析失败的文件改名保留为 `<原名>.corrupt-<时间>-<随机>`，
 * 而不是静默当空、等下一次保存把原内容永久覆盖掉。隔离后调用方按空数据
 * 继续运行，用户（或支持排查）还能从隔离副本里找回原内容。
 * 改名失败只记录不抛错——隔离是兜底，不能让读路径因此整体失败。
 */
/**
 * 隔离双失败（改名与复制都失败）的原文件登记表：内容还没保住，
 * 后续保存绝不许覆盖它。atomicWriteText 写前查这张表并拒绝报错，
 * 等用户处理（腾空间/解除占用后重启，隔离会重试）或文件被修好。
 * 键用 resolve 后的绝对路径，Windows 大小写差异由 resolve 规范化盘符。
 */
const unquarantinedCorruptPaths = new Set<string>()

/**
 * 损坏隔离的用户可见提示：隔离发生时登记一条中文提示，入口文件注入监听器
 * 推给渲染层（窗口还没建好时先排队，渲染层启动后补报）。同一文件在本进程
 * 内只提示一次——重复读同一坏文件（或隔离后新文件又坏）不刷屏。
 */
export interface CorruptDataNotice {
  /** 数据类别，如「设置」「批注」 */
  label: string
  message: string
  quarantinedTo: string | null
}

const pendingCorruptNotices: CorruptDataNotice[] = []
const notifiedCorruptPaths = new Set<string>()
let corruptNoticeListener: ((notice: CorruptDataNotice) => void) | null = null

export function setCorruptNoticeListener(listener: ((notice: CorruptDataNotice) => void) | null): void {
  corruptNoticeListener = listener
}

/** 排队中的提示快照（渲染层启动时补报窗口建成前的隔离；不清空，渲染层自行去重）。 */
export function peekCorruptNotices(): CorruptDataNotice[] {
  return [...pendingCorruptNotices]
}

function recordCorruptNotice(path: string, label: string | undefined, quarantinedTo: string | null): void {
  if (!label) return
  // 按路径+级别去重：隔离成功提示过之后再坏且隔离失败（保存被拒）仍要提示。
  const key = `${registryKey(path)}|${quarantinedTo ? 'kept' : 'failed'}`
  if (notifiedCorruptPaths.has(key)) return
  notifiedCorruptPaths.add(key)
  const notice: CorruptDataNotice = {
    label,
    quarantinedTo,
    message: quarantinedTo
      ? `${label}数据文件已损坏，原内容已保留（隔离副本：${quarantinedTo}），当前按空数据运行。`
      : `${label}数据文件已损坏且隔离保留失败，原文件保留不动、后续保存会被拒绝，当前按空数据运行。请腾出磁盘空间或解除文件占用后重启应用。`,
  }
  pendingCorruptNotices.push(notice)
  corruptNoticeListener?.(notice)
}

function registryKey(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function assertSaveAllowedOverCorrupt(path: string): void {
  if (unquarantinedCorruptPaths.has(registryKey(path))) {
    throw new Error(
      `文件已损坏且隔离保留失败，为避免覆盖原内容已拒绝保存：${path}。请腾出磁盘空间或解除文件占用后重启应用再试`,
    )
  }
}

interface FileFingerprint {
  hash: string
  ino: number
  size: number
}

async function fingerprint(path: string, text: string): Promise<FileFingerprint> {
  const info = await stat(path).catch(() => null)
  return {
    hash: createHash('sha256').update(text).digest('hex'),
    ino: info?.ino ?? 0,
    size: info?.size ?? Buffer.byteLength(text),
  }
}

export interface QuarantineOptions {
  /** 仅供故障测试注入改名失败。 */
  renameFn?: typeof rename
  copyFn?: typeof copyFile
}

export async function quarantineCorruptFile(
  path: string,
  expected?: FileFingerprint,
  options: QuarantineOptions = {},
  label?: string,
): Promise<string | null> {
  // 改名前校验内容未变：读到坏内容之后文件可能已被新保存替换，
  // 把新文件隔离走等于删掉用户刚写好的数据。变了就不隔离。
  if (expected) {
    const currentText = await readFile(path, 'utf-8').catch(() => null)
    if (currentText === null) return null
    const current = await fingerprint(path, currentText)
    if (current.hash !== expected.hash || (expected.ino && current.ino && current.ino !== expected.ino)) {
      console.warn(`损坏的 JSON 文件在隔离前已被替换，跳过隔离：${path}`)
      return null
    }
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dest = `${path}.corrupt-${stamp}-${randomUUID().slice(0, 8)}`
  try {
    await (options.renameFn ?? rename)(path, dest)
    unquarantinedCorruptPaths.delete(registryKey(path))
    console.warn(`损坏的 JSON 文件已隔离保留：${path} -> ${dest}`)
    recordCorruptNotice(path, label, dest)
    return dest
  } catch (error) {
    // 改名失败（跨卷/占用）退而复制保留：原文件之后被新保存覆盖时，
    // 坏内容至少还有一份副本，不静默丢失。
    try {
      await (options.copyFn ?? copyFile)(path, dest)
      unquarantinedCorruptPaths.delete(registryKey(path))
      console.warn(`损坏的 JSON 文件改名失败，已复制保留：${path} -> ${dest}`)
      recordCorruptNotice(path, label, dest)
      return dest
    } catch {
      // 双失败：原内容还没保住，登记拦截后续保存，绝不让新保存覆盖它。
      unquarantinedCorruptPaths.add(registryKey(path))
      console.warn(`损坏的 JSON 文件隔离失败（原文件保留不动）：${path}`, error)
      recordCorruptNotice(path, label, null)
      return null
    }
  }
}

export type JsonReadResult =
  { status: 'ok'; value: unknown } | { status: 'missing' } | { status: 'corrupt'; quarantinedTo: string | null }

/**
 * 读 JSON 文件：不存在返回 missing；解析失败先隔离改名再返回 corrupt，
 * 调用方据此按空数据运行，且后续保存写的是新文件、不覆盖坏文件原内容。
 * 其它 IO 错误（权限等）原样抛给调用方，不把「读不到」误判成「损坏」。
 */
export async function readJsonWithQuarantine(path: string, label?: string): Promise<JsonReadResult> {
  let text: string
  try {
    text = await readFile(path, 'utf-8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      unquarantinedCorruptPaths.delete(registryKey(path))
      return { status: 'missing' }
    }
    throw error
  }
  try {
    const value = JSON.parse(text) as unknown
    unquarantinedCorruptPaths.delete(registryKey(path))
    return { status: 'ok', value }
  } catch {
    const expected = await fingerprint(path, text)
    const quarantinedTo = await quarantineCorruptFile(path, expected, {}, label)
    if (!quarantinedTo) {
      // 隔离前内容变了：新内容可能已是合法 JSON，重新读一次再判定，
      // 不把新文件当坏文件、也不让调用方按空覆盖它。
      const fresh = await readFile(path, 'utf-8').catch(() => null)
      if (fresh !== null && fresh !== text) {
        try {
          return { status: 'ok', value: JSON.parse(fresh) as unknown }
        } catch {
          const retry = await quarantineCorruptFile(path, await fingerprint(path, fresh), {}, label)
          return { status: 'corrupt', quarantinedTo: retry }
        }
      }
    }
    return { status: 'corrupt', quarantinedTo }
  }
}
