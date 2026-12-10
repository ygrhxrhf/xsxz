import { mkdtemp, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ userDataPath: '' }))
vi.mock('electron', () => ({ app: { getPath: () => mocks.userDataPath } }))

import {
  MAX_LOG_BYTES,
  currentLogPath,
  formatArgs,
  formatError,
  formatLogLine,
  handleUncaughtException,
  installMainLogging,
  isTransientNetworkError,
  logFilePath,
  resetLoggingForTests,
  shouldRotate,
  writeLogLine,
} from './logger'

let dir = ''

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'spbf-logger-'))
  mocks.userDataPath = dir
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('formatLogLine', () => {
  it('带 ISO 时间、定宽级别和正文', () => {
    const line = formatLogLine('warn', '书库写入失败', new Date('2026-12-10T01:02:03.000Z'))
    expect(line).toBe('2026-12-10T01:02:03.000Z WARN  书库写入失败')
  })

  it('四个级别的行长一致（级别列定宽 5）', () => {
    const at = new Date('2026-12-10T00:00:00.000Z')
    const lengths = (['debug', 'info', 'warn', 'error'] as const).map(
      (level) => formatLogLine(level, 'x', at).length,
    )
    expect(new Set(lengths).size).toBe(1)
  })
})

describe('formatError / formatArgs', () => {
  it('Error 保留消息与栈，且折叠成缩进多行', () => {
    const error = new Error('目录不可读')
    const text = formatError(error)
    expect(text).toContain('目录不可读')
    expect(text.split('\n').length).toBeGreaterThan(1)
  })

  it('非 Error 值也能落成一行', () => {
    expect(formatError('纯字符串')).toBe('纯字符串')
    expect(formatError({ code: 7 })).toBe('{"code":7}')
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(typeof formatError(cyclic)).toBe('string')
  })

  it('多条参数按空格拼接', () => {
    expect(formatArgs(['启动失败', new Error('boom'), 42])).toContain('启动失败')
    expect(formatArgs(['a', 'b'])).toBe('a b')
  })
})

describe('isTransientNetworkError', () => {
  it('认出 undici 的 AssertionError 断言（网络层瞬时错误）', () => {
    const error = Object.assign(new Error('The expression evaluated to a falsy value:\n  assert(!this.paused)\n'), {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      stack: 'AssertionError: ... at Parser.finish (node:internal/deps/undici/undici:7433:9)',
    })
    expect(isTransientNetworkError(error)).toBe(true)
  })

  it('认出常见网络错误码', () => {
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND']) {
      const error = Object.assign(new Error('net error'), {
        code,
        stack: `Error at TLSSocket.emit (node:events:526:24)`,
      })
      expect(isTransientNetworkError(error)).toBe(true)
    }
  })

  it('非网络层错误不误判', () => {
    expect(isTransientNetworkError(new TypeError('Cannot read properties of undefined'))).toBe(false)
    expect(isTransientNetworkError(new RangeError('index out of bounds'))).toBe(false)
  })

  it('网络错误码但非网络层栈也不算（避免误吞真 bug）', () => {
    const error = Object.assign(new Error('something else'), {
      code: 'ECONNRESET',
      stack: 'Error at Object.<anonymous> (src/main/library.ts:123:4)',
    })
    expect(isTransientNetworkError(error)).toBe(false)
  })
})

describe('handleUncaughtException', () => {
  it('网络瞬时错误：不触发致命收场，只记 warn', () => {
    const fatal = vi.fn()
    const warn = vi.fn()
    const error = Object.assign(new Error('assert(!this.paused)'), {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      stack: 'AssertionError at Parser.finish (node:internal/deps/undici/undici:7433:9)',
    })
    const result = handleUncaughtException(error, fatal, { warn })
    expect(result).toBe(false) // 判定为非致命
    expect(fatal).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  })

  it('致命错误：触发 fatal 收场（生产 rethrow 让进程终止）', () => {
    const fatal = vi.fn()
    const error = new TypeError('Cannot read properties of undefined')
    const result = handleUncaughtException(error, fatal)
    expect(result).toBe(true) // 判定为致命
    expect(fatal).toHaveBeenCalledWith(error)
  })
})

describe('writeLogLine', () => {
  it('自动建 logs 目录并追加', async () => {
    const file = join(dir, 'logs', 'append.log')
    writeLogLine(file, 'first')
    writeLogLine(file, 'second')
    expect(await readFile(file, 'utf-8')).toBe('first\nsecond\n')
  })

  it('超过阈值时滚成 .1.log，新文件从空开始', async () => {
    const file = join(dir, 'logs', 'rotate.log')
    await writeFile(file, '')
    await truncate(file, MAX_LOG_BYTES)
    writeLogLine(file, '本轮第一条')
    const rotated = join(dir, 'logs', 'rotate.1.log')
    expect(statSync(rotated).size).toBe(MAX_LOG_BYTES)
    expect(await readFile(file, 'utf-8')).toBe('本轮第一条\n')
  })

  it('shouldRotate 只在上限处翻转', () => {
    expect(shouldRotate(MAX_LOG_BYTES - 1)).toBe(false)
    expect(shouldRotate(MAX_LOG_BYTES)).toBe(true)
    expect(shouldRotate(5, 5)).toBe(true)
  })
})

describe('installMainLogging', () => {
  it('把 console 输出同时写进 userData/logs/main.log，并保留终端输出', async () => {
    const printed: unknown[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      printed.push(...args)
    })
    resetLoggingForTests()
    const file = installMainLogging(dir)
    expect(file).toBe(logFilePath(dir))
    console.log('下载完成', 3)
    console.warn('镜像失败', new Error('超时'))
    const text = await readFile(file, 'utf-8')
    expect(text).toContain('下载完成 3')
    expect(text).toContain('镜像失败')
    expect(printed.length).toBeGreaterThan(0)
    expect(currentLogPath()).toBe(file)
  })

  it('重复安装不会叠加写入', async () => {
    resetLoggingForTests()
    installMainLogging(dir)
    installMainLogging(dir)
    const file = logFilePath(dir)
    const before = (await readFile(file, 'utf-8')).split('\n').filter((line) => line.includes('只写一次')).length
    console.error('只写一次')
    const after = (await readFile(file, 'utf-8')).split('\n').filter((line) => line.includes('只写一次')).length
    expect(after - before).toBe(1)
  })

  it('落盘路径指向 userData/logs 下', async () => {
    resetLoggingForTests(dir)
    writeLogLine(logFilePath(dir), 'x')
    expect(await readdir(join(dir, 'logs'))).toContain('main.log')
  })
})
