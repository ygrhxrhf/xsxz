import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomInt } from 'node:crypto'
import { join } from 'node:path'
import { createServer, Socket } from 'node:net'
import JSZip from 'jszip'
import { sessionFetch } from './sessionFetch'

/**
 * 内置代理内核（sing-box）的启动与管理。
 *
 * 为什么不复用用户自装的 v2rayN：
 * 1. 用户往往只有一条订阅，没有客户端；
 * 2. 即使装了，还得手动选节点、确认本地端口，再把端口填进本应用；
 * 3. 订阅里的 hysteria2 / tuic / anytls 是 UDP 系协议，v2rayN 的支持视版本而定，
 *    而 sing-box 对四种协议都是原生的。
 *
 * 内核由本应用拉起、随应用退出，用户只需要贴一条订阅链接。
 *
 * 进程管理刻意简单：一个内核、一个 mixed 端口、退出时杀掉。不做热重载，
 * 换节点就重启内核（几百毫秒），比维护热重载状态机可靠得多。
 */

// 区间要够宽：只有几十个端口时随机偏移也防不住同机进程逐个试（无认证入口）。
export const KERNEL_PORT_MIN = 21000
export const KERNEL_PORT_MAX = 43999

/** 内核可执行文件在 userData 下的相对位置。 */
export function kernelBinaryPath(userDataDir: string): string {
  return join(userDataDir, 'proxy-kernel', process.platform === 'win32' ? 'sing-box.exe' : 'sing-box')
}

/** 内核配置文件路径。每次启动重写，因此放临时文件名即可。 */
export function kernelConfigPath(userDataDir: string): string {
  return join(userDataDir, 'proxy-kernel', 'config.json')
}

interface KernelStartOptions {
  userDataDir: string
  config: Record<string, unknown>
  port: number
}

export interface KernelHandle {
  /** 内核进程 pid；拿不到时为 null。 */
  pid: number | null
  port: number
  /** 子进程是否还活着（就绪复核与会话切换前都要看，不能只信端口在监听）。 */
  isAlive(): boolean
  /** 子进程退出回调（意外退出时上层清状态/复位会话代理）。 */
  onExit(cb: () => void): void
  /** 停止内核并清理临时文件。可重复调用。 */
  stop(): Promise<void>
}

type KernelStartResult =
  | { ok: true; handle: KernelHandle }
  | { ok: false; message: string; portOccupied?: boolean }

/** 从区间里挑一个没被占用的本地端口。 */
export async function pickFreePort(
  opts: {
    min?: number
    max?: number
    isFree?: (port: number) => Promise<boolean>
    /** 返回 [0,1) 的随机数；测试注入。缺省用密码学随机。 */
    random?: () => number
  } = {},
): Promise<number> {
  const min = opts.min ?? KERNEL_PORT_MIN
  const max = opts.max ?? KERNEL_PORT_MAX
  const isFree = opts.isFree ?? defaultIsFree
  // 本地代理无认证：端口从随机偏移起扫，不让同机其它进程靠固定端口猜中
  // （入口本身只绑 127.0.0.1，见 subscription.buildSingBoxConfig）。
  const span = max - min + 1
  const offset = Math.floor((opts.random ? opts.random() : randomInt(span) / span) * span) % span
  for (let i = 0; i < span; i++) {
    const port = min + ((offset + i) % span)
    if (await isFree(port)) return port
  }
  throw new Error(`本机没有空闲端口可用（已试 ${min}–${max}）`)
}

function defaultIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
    const done = (value: boolean): void => {
      server.removeAllListeners()
      server.close(() => resolve(value))
    }
    server.once('error', () => done(false))
    server.once('listening', () => done(true))
    server.listen(port, '127.0.0.1')
  })
}

/** 端口上有没有东西在监听（用来判断内核是否已经起来）。 */
export function isPortListening(port: number, timeoutMs = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new Socket()
    const done = (value: boolean): void => {
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
    socket.connect(port, '127.0.0.1')
  })
}

/** 等内核把端口监听起来；超时说明配置有问题或内核没跑起来。 */
export async function waitForKernel(
  port: number,
  opts: { timeoutMs?: number; intervalMs?: number; probe?: (port: number) => Promise<boolean> } = {},
): Promise<boolean> {
  const timeoutMs = opts.timeoutMs ?? 8000
  const intervalMs = opts.intervalMs ?? 150
  const probe = opts.probe ?? isPortListening
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await probe(port)) return true
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return false
}

/** 应用内置的 sing-box 版本。升级时改这一处并同步下面的哈希表。 */
const KERNEL_VERSION = '1.14.4'

/**
 * 固定版本 + SHA256 哈希表：内核是整条代理链路的信任根，下载与运行都验。
 *
 * - `archive`：官方 Release 资产的 SHA256，与 GitHub Release API 的 asset
 *   `digest` 字段一致（2027-01-01 核对 v1.14.4 三个平台）。
 * - `binary`：从已验哈希的压缩包里解出的 sing-box 可执行文件 SHA256，
 *   启动前复核，手动放进来/被篡改的二进制一律拒绝运行。
 *
 * 版本升级路径：①改 KERNEL_VERSION；②从 GitHub Release API 取新版本各平台
 * 资产 digest 填 `archive`；③下载资产、先验 archive 哈希、再解出可执行
 * 文件算 `binary` 哈希填表；④跑 proxyKernel 定向测试。表里没有的版本
 * 拒绝自动安装（见 installKernel），不会静默装未钉住的内核。
 */
interface KernelReleaseHashes {
  archive: Record<string, string>
  binary: Record<string, string>
}

export const KERNEL_RELEASE_HASHES: Record<string, KernelReleaseHashes> = {
  '1.14.4': {
    archive: {
      win32: '99185d75d314a07dbba4a130c8ad986cbeb629a07927975636b341ca61f991df',
      darwin: '0d8c7f5ed5d587b0f1a5e9772a708ec3bfa4ac4c9329604b01d8d9c2ba406838',
      linux: '699a1b510aa4396b2176d32d1181920399ebf1e267835da6f3b598d0f7c24968',
    },
    binary: {
      win32: '8f30682ee198855440d2a7fe070d5d3653793b2d01bb8c85eea88f93bbe7c8b9',
      darwin: '6546126c1759683fe85798da92409215d53c50e0f2b346b4f74a61babc8dbec2',
      linux: '1264361b5f8868c8768f7555d3e77e20118bf503c41ac08bb290a0d99056aa3a',
    },
  },
}

/** 字节的 SHA256 十六进制摘要。 */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * 复核已落盘内核的完整性：与固定版本哈希表比对，不符/读不到都算失败。
 * 平台不在表里（无钉住哈希）同样失败——宁可拒绝运行，不跑未验二进制。
 */
export async function verifyKernelBinary(
  userDataDir: string,
  version = KERNEL_VERSION,
): Promise<boolean> {
  const expected = KERNEL_RELEASE_HASHES[version]?.binary[process.platform]
  if (!expected) return false
  try {
    return sha256Hex(await readFile(kernelBinaryPath(userDataDir))) === expected
  } catch {
    return false
  }
}

/**
 * 清理节点凭据临时 config 与下载残留。
 *
 * config.json 里是节点密码/UUID：正常 stop 会删，崩溃/强杀会残留。
 * 应用启动时调一次（index.ts），把上次崩溃的残留清掉；可重复调用。
 */
export async function cleanupKernelConfig(userDataDir: string): Promise<void> {
  await rm(kernelConfigPath(userDataDir), { force: true }).catch(() => {})
  await rm(`${kernelBinaryPath(userDataDir)}.download`, { force: true }).catch(() => {})
}

/**
 * 启动内核。
 *
 * 先把配置写成临时文件再拉起进程——sing-box 只接受配置文件，不做命令行传参。
 * 内核的 stdout/stderr 收进环形缓冲，起不来时把最后几行还给用户，
 * 否则「点了没反应」是最难查的故障。
 */
export async function startKernel(
  options: KernelStartOptions,
  deps: {
    exists?: (path: string) => boolean
    spawnFn?: typeof spawn
    waitFor?: (port: number) => Promise<boolean>
    /** 内核完整性复核；测试注入。缺省按固定版本哈希表验二进制。 */
    verifyBinary?: (userDataDir: string) => Promise<boolean>
    /** spawn 前端口占用复核；测试注入。 */
    isPortFree?: (port: number) => Promise<boolean>
    /** 端口监听后等子进程 bind 失败退出的观察窗；测试注入。 */
    settleMs?: number
  } = {},
): Promise<KernelStartResult> {
  const binary = kernelBinaryPath(options.userDataDir)
  const exists = deps.exists ?? existsSync
  if (!exists(binary)) {
    return {
      ok: false,
      message: `还没有内置代理内核。请在「网络代理」里点「下载内核」（约 32MB），或把 sing-box 手动放到 ${binary}`,
    }
  }

  // 运行前复核完整性：哈希不符（被篡改/手动放的其它版本）拒绝运行，
  // 不让未验二进制带着节点凭据配置跑起来。
  const verifyBinary = deps.verifyBinary ?? ((dir: string) => verifyKernelBinary(dir))
  if (!(await verifyBinary(options.userDataDir))) {
    return {
      ok: false,
      message: `内置内核完整性校验失败（与固定版本 ${KERNEL_VERSION} 的 SHA256 不符），已拒绝运行。请在「网络代理」里重新下载内核`,
    }
  }

  // spawn 前再核端口：pickFreePort 释放到内核 bind 之间有竞态窗口，
  // 同机进程抢先占住时绝不能把会话指过去（那是别人的代理）。
  const isPortFree = deps.isPortFree ?? defaultIsFree
  if (!(await isPortFree(options.port))) {
    return { ok: false, portOccupied: true, message: `本地端口 ${options.port} 已被占用` }
  }

  const configPath = kernelConfigPath(options.userDataDir)
  try {
    await mkdir(join(options.userDataDir, 'proxy-kernel'), { recursive: true })
    // config 含节点密码/UUID：权限收紧到仅本人可读写（Windows 上为尽力而为）。
    await writeFile(configPath, JSON.stringify(options.config, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    })
  } catch (e) {
    return { ok: false, message: `写入内核配置失败：${e instanceof Error ? e.message : String(e)}` }
  }

  const spawnFn = deps.spawnFn ?? spawn
  let child: ChildProcess
  try {
    child = spawnFn(binary, ['run', '-c', configPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (e) {
    await rm(configPath, { force: true }).catch(() => {})
    return { ok: false, message: `启动内核失败：${e instanceof Error ? e.message : String(e)}` }
  }

  const tail: string[] = []
  const collect = (chunk: Buffer): void => {
    for (const line of chunk.toString('utf-8').split(/\r?\n/)) {
      const text = line.trim()
      if (!text) continue
      tail.push(text)
      if (tail.length > 20) tail.shift()
    }
  }
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)

  let exited = false
  let readyConfirmed = false
  const exitListeners: Array<() => void> = []
  child.once('exit', () => {
    exited = true
    // 意外退出也清含凭据 config，不等 stop/下次启动兜底。
    if (readyConfirmed) void rm(configPath, { force: true }).catch(() => {})
    for (const cb of exitListeners.splice(0)) {
      try {
        cb()
      } catch {
        /* 监听者异常不挡清理 */
      }
    }
  })

  const waitFor = deps.waitFor ?? ((port: number) => waitForKernel(port))
  const ready = await waitFor(options.port)
  // 端口在监听不等于内核在监听：抢占者先 bind 时内核会因 bind 失败退出，
  // 等一个观察窗再复核子进程存活，死了就判端口被抢、绝不交付 handle。
  if (ready && !exited) {
    const settleMs = deps.settleMs ?? 250
    if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs))
  }
  if (!ready || exited) {
    try {
      child.kill()
    } catch {
      /* 已退出 */
    }
    // 启动失败也清掉含凭据的临时 config，不等下次启动兜底。
    await rm(configPath, { force: true }).catch(() => {})
    const detail = tail.slice(-3).join(' / ')
    return {
      ok: false,
      portOccupied: ready && exited ? true : undefined,
      message:
        ready && exited
          ? `本地端口 ${options.port} 已被其它进程占用，内核未能监听`
          : detail
            ? `内核没能启动：${detail}`
            : '内核没能启动，请检查订阅的节点是否可用',
    }
  }
  readyConfirmed = true

  let stopped = false
  return {
    ok: true,
    handle: {
      pid: child.pid ?? null,
      port: options.port,
      isAlive: () => !exited,
      onExit: (cb) => {
        if (exited) cb()
        else exitListeners.push(cb)
      },
      async stop() {
        if (stopped) return
        stopped = true
        try {
          child.kill()
        } catch {
          /* 已退出 */
        }
        // 等进程真的退出，避免下次启动撞端口
        await new Promise<void>((resolve) => {
          if (exited) return resolve()
          const timer = setTimeout(resolve, 2000)
          child.once('exit', () => {
            clearTimeout(timer)
            resolve()
          })
        })
        await rm(configPath, { force: true }).catch(() => {})
      },
    },
  }
}

/**
 * 内核下载地址。
 *
 * 只从官方 GitHub Release 取——代理内核是整条链路的信任根，不从第三方镜像拿，
 * 哪怕镜像更快。下载慢的问题交给用户自己的网络条件解决。
 */

export function kernelDownloadUrl(version = KERNEL_VERSION): string {
  const asset =
    process.platform === 'win32'
      ? `sing-box-${version}-windows-amd64.zip`
      : process.platform === 'darwin'
        ? `sing-box-${version}-darwin-arm64.tar.gz`
        : `sing-box-${version}-linux-amd64.tar.gz`
  return `https://github.com/SagerNet/sing-box/releases/download/v${version}/${asset}`
}

/**
 * 低于这个大小的一律当作坏包。
 *
 * 真实内核约 80MB，压缩包约 32MB；设一个下限是为了拦住「下载到半截」
 * 或「拿 HTML 错误页当压缩包」的情况，不是完整性校验。
 */
const KERNEL_MIN_BYTES = 1_000_000

/** 内核可执行文件是否已经在 userData 下（手动放的也算）。 */
export function kernelInstalled(userDataDir: string): boolean {
  return existsSync(kernelBinaryPath(userDataDir))
}

interface KernelInstallResult {
  ok: boolean
  message?: string
  /** 安装后的可执行文件路径；成功时有值。 */
  binaryPath?: string
  /** 安装的版本。 */
  version?: string
}

interface KernelInstallOptions {
  userDataDir: string
  /** 缺省用 KERNEL_VERSION。 */
  version?: string
  /** 已存在时是否重新下载覆盖。 */
  force?: boolean
  /** 下载实现；测试注入。生产走官方 GitHub Release。 */
  download?: (url: string) => Promise<Uint8Array>
  /** 期望的压缩包 SHA256；仅测试注入，生产按固定版本哈希表取。 */
  expectedArchiveSha256?: string
  /** 期望的内核二进制 SHA256；仅测试注入，生产按固定版本哈希表取。 */
  expectedBinarySha256?: string
}

/**
 * 下载并安装内置内核。
 *
 * 用户只有一条订阅链接时，不该再被要求「自己去 GitHub 下个 exe 放进某个目录」。
 * 这里把下载 → 解压 → 落盘做成一步：只认官方 Release，不改文件名，
 * 写临时文件再 rename，避免半截文件被下次启动当成可用内核。
 *
 * 目前只做 Windows 的 zip；其它平台返回可读的提示，由本人手动安装。
 */
export async function installKernel(options: KernelInstallOptions): Promise<KernelInstallResult> {
  const version = options.version ?? KERNEL_VERSION
  const binary = kernelBinaryPath(options.userDataDir)
  const expectedArchive =
    options.expectedArchiveSha256 ?? KERNEL_RELEASE_HASHES[version]?.archive[process.platform]
  const expectedBinary =
    options.expectedBinarySha256 ?? KERNEL_RELEASE_HASHES[version]?.binary[process.platform]
  if (!expectedArchive || !expectedBinary) {
    return {
      ok: false,
      message: `内核版本 ${version} 没有钉住的 SHA256 哈希，已拒绝安装（升级内核需先更新哈希表）`,
    }
  }
  if (!options.force && existsSync(binary)) {
    // 已就位也要验：哈希不符说明被篡改或版本不对，重新下载覆盖，不假报就位。
    const intact =
      options.expectedBinarySha256 !== undefined
        ? sha256Hex(await readFile(binary).catch(() => new Uint8Array())) === expectedBinary
        : await verifyKernelBinary(options.userDataDir, version)
    if (intact) return { ok: true, message: '内置内核已就位', binaryPath: binary, version }
  }

  // 非 Windows 的官方包是 tar.gz；自动安装只做 Windows 的 zip。
  // 注入 download 是测试入口，跳过平台判断，便于在任何 CI 上验证解压逻辑。
  if (process.platform !== 'win32' && !options.download) {
    return {
      ok: false,
      message: `自动安装目前只支持 Windows。请手动下载 ${kernelDownloadUrl(version)} 并放到 ${binary}`,
    }
  }

  let zipBytes: Uint8Array
  try {
    zipBytes = await (options.download ?? downloadBytes)(kernelDownloadUrl(version))
  } catch (e) {
    return { ok: false, message: `内核下载失败：${e instanceof Error ? e.message : String(e)}` }
  }
  if (zipBytes.byteLength < KERNEL_MIN_BYTES) {
    return { ok: false, message: `下载的内核包不完整（只有 ${zipBytes.byteLength} 字节），请重试` }
  }
  if (sha256Hex(zipBytes) !== expectedArchive) {
    return {
      ok: false,
      message: `内核压缩包 SHA256 校验失败（与固定版本 ${version} 不符），已拒绝安装，请重试下载`,
    }
  }

  let archive: JSZip
  try {
    archive = await JSZip.loadAsync(zipBytes)
  } catch {
    return { ok: false, message: '内核压缩包无法解压，请重试' }
  }
  const entry = Object.values(archive.files).find(
    (file) => !file.dir && /(^|\/)sing-box\.exe$/i.test(file.name),
  )
  if (!entry) return { ok: false, message: '内核压缩包里没有 sing-box.exe' }

  let exeBytes: Uint8Array
  try {
    exeBytes = await entry.async('uint8array')
  } catch (e) {
    return { ok: false, message: `解压内核失败：${e instanceof Error ? e.message : String(e)}` }
  }
  if (exeBytes.byteLength < KERNEL_MIN_BYTES) {
    return { ok: false, message: '解压出的 sing-box.exe 不完整，请重试' }
  }
  if (sha256Hex(exeBytes) !== expectedBinary) {
    return {
      ok: false,
      message: `内核二进制 SHA256 校验失败（与固定版本 ${version} 不符），已拒绝安装`,
    }
  }

  const dir = join(options.userDataDir, 'proxy-kernel')
  const tempPath = `${binary}.download`
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(tempPath, exeBytes)
    // rename 覆盖旧文件：内核没在跑时才允许走到这里（调用方负责先停内核）。
    await rename(tempPath, binary)
  } catch (e) {
    await rm(tempPath, { force: true }).catch(() => {})
    return { ok: false, message: `写入内核失败：${e instanceof Error ? e.message : String(e)}` }
  }
  return { ok: true, message: `内核 ${version} 已安装`, binaryPath: binary, version }
}

/** 官方 Release 下载；跟随重定向（GitHub 会跳 release-assets）。 */
async function downloadBytes(url: string): Promise<Uint8Array> {
  const res = await sessionFetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': 'spbf/0.1' },
    signal: AbortSignal.timeout(180_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}
