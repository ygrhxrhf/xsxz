/**
 * 主进程日志：把 console 的输出同时落到 userData/logs/main.log，并兜住未捕获异常。
 *
 * 为什么不用 electron-log：这个应用不需要它的分类/传输体系，几十行足够，
 * 也少一个运行时依赖。写入失败绝不影响主流程——烟囱里日志崩掉比没有日志更糟。
 */
import { app } from 'electron'
import {
  appendFileSync,
  mkdirSync,
  renameSync,
  statSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** 单个日志文件的软上限；超过就滚成 main.1.log（只留一份旧的）。 */
export const MAX_LOG_BYTES = 4 * 1024 * 1024

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

let currentLogFile: string | null = null
let installed = false
let writeFailures = 0

export function logFilePath(userData: string): string {
  return join(userData, 'logs', 'main.log')
}

export function formatLogLine(level: LogLevel, message: string, at: Date = new Date()): string {
  return `${at.toISOString()} ${level.toUpperCase().padEnd(5)} ${message}`
}

/** 瞬时网络错误被忽略的累计次数：只用来限流，进程生命周期内递增即可。 */
let transientNetworkDrops = 0

/**
 * 判定一个未捕获异常是不是「网络套接字层的瞬时错误」。
 *
 * 这类错误从 socket 的异步事件里抛出（不在任何 await 的控制流里），所以业务代码的
 * try/catch 永远接不到，只有 process 级 uncaughtException 看得见。它不代表应用状态损坏，
 * 进程完全可以继续跑。
 *
 * 实测（2026-12-10，Electron 45 / Node 22，全新用户目录 + AdGuard 拉取超时/断连）：
 * undici 会在 `TLSSocket.onHttpSocketEnd → Parser.finish` 里抛
 * `AssertionError [ERR_ASSERTION]: assert(!this.paused)`，而且一次接一次地抛。
 * 它一旦走 rethrow，Electron 就弹原生崩溃框，把启动和启动后 2 秒的自动备份一起挡住。
 * 于是「自动备份」在换机器 / 清缓存 / 断网时形同虚设。这里把这一类识别出来，
 * 让上层决定「记一笔、继续跑」而不是「崩给用户看」。
 */
export function isTransientNetworkError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const err = error as { name?: string; code?: string; stack?: string }
  const stack = err.stack ?? ''
  const fromSocketLayer = /undici|TLSSocket|onHttpSocketEnd|Parser\.finish|net.js/i.test(stack)
  // undici 解析器在 socket 被中止后收尾时撞上的断言：名字是 AssertionError，但来路是网络层。
  if (err.name === 'AssertionError' && err.code === 'ERR_ASSERTION' && fromSocketLayer) return true
  // 常见的瞬时套接字/解析错误码：连接被重置、对端断开、超时、DNS 没解析出来。
  const transientCodes = new Set([
    'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNABORTED',
    'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN',
    'ERR_SOCKET_CONNECTION_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
    'UND_ERR_ABORTED', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  ])
  return typeof err.code === 'string' && transientCodes.has(err.code) && fromSocketLayer
}

/** 测试注入点：真正致命的未捕获异常怎么收场（生产里 rethrow 让进程照旧终止）。 */
export type FatalExit = (error: unknown) => void

/**
 * 处理一个未捕获异常：网络层的瞬时错误记一笔就继续跑，其余才交给致命收场。
 *
 * `fatal` 注入是为了让「不阻塞启动」这条可被单元测试锁住——测试传一个 spy，
 * 断言网络错误不会触发它；生产传 rethrow，保持「状态未知的应用不留在前台」的旧语义。
 * 返回「是否判定为致命」（致命 = true）：测试用它断言走了哪条路。
 */
export function handleUncaughtException(
  error: unknown,
  fatal: FatalExit,
  options: { warn?: (message: string, detail: unknown) => void } = {},
): boolean {
  if (isTransientNetworkError(error)) {
    // 不致命，也不该把日志刷满：风暴时只记头几条，之后每 50 条记一条代表还有。
    transientNetworkDrops += 1
    if (transientNetworkDrops <= 3 || transientNetworkDrops % 50 === 0) {
      const message = `网络套接字瞬时错误（已忽略，不影响启动与后台任务，累计 ${transientNetworkDrops} 次）：`
      if (options.warn) options.warn(message, error)
      else sink('warn', [message, error])
    }
    return false
  }
  sink('error', ['未捕获异常：', error])
  fatal(error)
  return true
}

/** 异常统一成「一行消息 + 栈」，避免多行栈把日志切碎得读不出来。 */
export function formatError(error: unknown): string {
  if (error instanceof Error) {
    const stack = error.stack ?? `${error.name}: ${error.message}`
    return stack.replace(/\r?\n/g, '\n  ')
  }
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

export function formatArgs(args: unknown[]): string {
  return args
    .map((arg) => (typeof arg === 'string' ? arg : formatError(arg)))
    .join(' ')
}

export function shouldRotate(bytes: number, max: number = MAX_LOG_BYTES): boolean {
  return bytes >= max
}

export function writeLogLine(file: string, line: string): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    let size = 0
    try {
      size = statSync(file).size
    } catch {
      size = 0
    }
    if (shouldRotate(size + line.length + 1)) {
      try {
        renameSync(file, `${file.slice(0, -'.log'.length)}.1.log`)
      } catch {
        // 旧文件不存在或正被占用：直接续写，日志断一代也比丢现场好。
      }
    }
    appendFileSync(file, `${line}\n`, 'utf-8')
    writeFailures = 0
  } catch (error) {
    // 连续失败就别再试了：磁盘满/权限错时，每次 console 都去撞一次只会拖慢主进程。
    writeFailures += 1
    if (writeFailures === 1) {
      originalConsoleError('日志落盘失败：', formatError(error))
    }
  }
}

/** 首次安装时抓住当时的 console 实现，卸载时原样还回去。 */
let originalConsole: Record<'log' | 'info' | 'warn' | 'error' | 'debug', (...args: unknown[]) => void> | null = null

function originalConsoleError(...args: unknown[]): void {
  ;(originalConsole?.error ?? console.error)(...args)
}

function sink(level: LogLevel, args: unknown[]): void {
  if (!currentLogFile || writeFailures >= 3) return
  writeLogLine(currentLogFile, formatLogLine(level, formatArgs(args)))
}

/** 把 console 的五个常用方法接到文件上，同时保留终端输出。重复调用无副作用。 */
export function installMainLogging(userData: string = app.getPath('userData')): string {
  currentLogFile = logFilePath(userData)
  if (installed) return currentLogFile
  installed = true
  originalConsole ??= {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  }
  const captured = originalConsole
  const level: LogLevel = process.env.SPBF_LOG_LEVEL === 'debug' ? 'debug' : 'info'
  const floor = LEVEL_ORDER[level]

  const tee = (target: LogLevel, original: (...args: unknown[]) => void) =>
    (...args: unknown[]) => {
      original(...args)
      if (LEVEL_ORDER[target] >= floor) sink(target, args)
    }

  console.log = tee('info', captured.log)
  console.info = tee('info', captured.info)
  console.debug = tee('debug', captured.debug)
  console.warn = tee('warn', captured.warn)
  console.error = tee('error', captured.error)

  // 未捕获异常分流：网络套接字层的瞬时错误（undici 的 AssertionError 断言、ECONNRESET 一类）
  // 记一笔就继续跑——它从 socket 异步事件里抛出，接不到任何 try/catch，但不代表应用坏了。
  // 旧实现一律 rethrow，Electron 会弹原生崩溃框把启动和启动后 2 秒的自动备份一起挡住。
  // 真正致命的异常仍走 fatal（rethrow）让进程终止，保持「状态未知的应用不留在前台」的旧语义。
  process.on('uncaughtException', (error) => {
    handleUncaughtException(error, (fatalError) => {
      setImmediate(() => {
        throw fatalError
      })
    })
  })
  process.on('unhandledRejection', (reason) => {
    sink('error', ['未处理的 Promise 拒绝：', reason])
  })

  sink('info', [`主进程日志启动 pid=${process.pid} version=${process.versions.electron ?? 'n/a'}`])
  return currentLogFile
}

/** 测试钩子：换掉落盘路径并允许重新安装。 */
export function resetLoggingForTests(userData?: string): void {
  if (installed && originalConsole) {
    console.log = originalConsole.log
    console.info = originalConsole.info
    console.debug = originalConsole.debug
    console.warn = originalConsole.warn
    console.error = originalConsole.error
  }
  originalConsole = null
  currentLogFile = userData ? logFilePath(userData) : null
  installed = false
  writeFailures = 0
}

export function currentLogPath(): string | null {
  return currentLogFile
}
