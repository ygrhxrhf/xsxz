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

  process.on('uncaughtException', (error) => {
    sink('error', ['未捕获异常：', error])
    // 记完就把异常交回默认处理（进程照旧终止），不把一个状态未知的应用留在前台。
    setImmediate(() => {
      throw error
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
