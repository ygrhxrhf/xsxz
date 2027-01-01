import { afterAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import JSZip from 'jszip'
import {
  KERNEL_PORT_MAX,
  KERNEL_PORT_MIN,
  KERNEL_RELEASE_HASHES,
  cleanupKernelConfig,
  installKernel,
  isPortListening,
  kernelBinaryPath,
  kernelConfigPath,
  kernelDownloadUrl,
  kernelInstalled,
  pickFreePort,
  sha256Hex,
  startKernel,
  verifyKernelBinary,
  waitForKernel,
} from './proxyKernel'

/** 测试用临时目录：落在系统 temp 下，跑完删掉，别污染工作区。 */
const TEMP_DIRS: string[] = []
function tempDir(tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `spbf-kernel-${tag}-`))
  TEMP_DIRS.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true })
})

describe('kernelBinaryPath / kernelConfigPath', () => {
  it('内核与配置都放在 userData/proxy-kernel 下', () => {
    const base = 'C:\\Users\\x\\AppData\\Roaming\\spbf'
    expect(kernelConfigPath(base)).toContain('proxy-kernel')
    expect(kernelBinaryPath(base)).toContain('proxy-kernel')
    expect(kernelBinaryPath(base)).toMatch(/sing-box(\.exe)?$/)
  })
})

describe('pickFreePort', () => {
  it('返回第一个空闲端口', async () => {
    const port = await pickFreePort({
      min: 20801,
      max: 20805,
      isFree: async (p) => p === 20803,
    })
    expect(port).toBe(20803)
  })

  it('全被占用时抛错，而不是返回一个坏端口', async () => {
    await expect(
      pickFreePort({ min: 20801, max: 20803, isFree: async () => false }),
    ).rejects.toThrow(/没有空闲端口/)
  })

  it('默认区间够宽，随机端口不靠几十个端口防猜', () => {
    expect(KERNEL_PORT_MAX - KERNEL_PORT_MIN).toBeGreaterThan(10000)
  })
})

describe('waitForKernel', () => {
  it('端口起来就返回 true', async () => {
    let calls = 0
    const ok = await waitForKernel(1234, {
      timeoutMs: 500,
      intervalMs: 10,
      probe: async () => ++calls >= 3,
    })
    expect(ok).toBe(true)
    expect(calls).toBe(3)
  })

  it('超时返回 false，不会无限等', async () => {
    const ok = await waitForKernel(1234, {
      timeoutMs: 100,
      intervalMs: 10,
      probe: async () => false,
    })
    expect(ok).toBe(false)
  })
})

describe('startKernel', () => {
  function fakeChild() {
    const handlers: Record<string, Array<() => void>> = {}
    return {
      pid: 4242,
      stdout: { on: () => {} },
      stderr: { on: () => {} },
      kill: vi.fn(),
      once: (event: string, fn: () => void) => {
        ;(handlers[event] ??= []).push(fn)
      },
      emit: (event: string) => {
        for (const fn of handlers[event] ?? []) fn()
      },
    }
  }

  it('内核文件不存在时给出可操作的提示，不去 spawn', async () => {
    const spawnFn = vi.fn()
    const res = await startKernel(
      { userDataDir: '/tmp/x', config: {}, port: 20801 },
      { exists: () => false, spawnFn: spawnFn as never },
    )
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('下载内核')
    expect(spawnFn).not.toHaveBeenCalled()
  })

  it('内核起来了就返回 handle，stop 可重复调用', async () => {
    const child = fakeChild()
    const res = await startKernel(
      { userDataDir: tempDir('a'), config: { a: 1 }, port: 20801 },
      {
        exists: () => true,
        verifyBinary: async () => true,
        spawnFn: (() => child) as never,
        waitFor: async () => true,
      },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.handle.pid).toBe(4242)
    expect(res.handle.port).toBe(20801)
    child.emit('exit')
    await res.handle.stop()
    await res.handle.stop()
    expect(child.kill).toHaveBeenCalledTimes(1)
  })

  it('内核没把端口听起来时判失败，并把最后几行输出带出来', async () => {
    const child = fakeChild()
    const res = await startKernel(
      { userDataDir: tempDir('b'), config: {}, port: 20801 },
      {
        exists: () => true,
        verifyBinary: async () => true,
        spawnFn: (() => child) as never,
        waitFor: async () => false,
      },
    )
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toMatch(/没能启动/)
    expect(child.kill).toHaveBeenCalled()
  })

  it('进程立刻退出也算失败（不进 handle）', async () => {
    const child = fakeChild()
    const res = await startKernel(
      { userDataDir: tempDir('c'), config: {}, port: 20801 },
      {
        exists: () => true,
        verifyBinary: async () => true,
        spawnFn: (() => child) as never,
        waitFor: async () => {
          child.emit('exit')
          return true
        },
      },
    )
    expect(res.ok).toBe(false)
  })
})

describe('端口抢占与意外退出', () => {
  function fakeChild2() {
    const handlers: Record<string, Array<() => void>> = {}
    return {
      pid: 4242,
      stdout: { on: () => {} },
      stderr: { on: () => {} },
      kill: vi.fn(),
      once: (event: string, fn: () => void) => {
        ;(handlers[event] ??= []).push(fn)
      },
      emit: (event: string) => {
        for (const fn of [...(handlers[event] ?? [])]) fn()
      },
    }
  }

  it('spawn 前端口已被占用：不 spawn、不写 config，报 portOccupied', async () => {
    const dir = tempDir('occupied')
    const spawnFn = vi.fn()
    const res = await startKernel(
      { userDataDir: dir, config: { password: 'secret' }, port: 20801 },
      {
        exists: () => true,
        verifyBinary: async () => true,
        spawnFn: spawnFn as never,
        isPortFree: async () => false,
      },
    )
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.portOccupied).toBe(true)
    expect(spawnFn).not.toHaveBeenCalled()
    expect(existsSync(kernelConfigPath(dir))).toBe(false)
  })

  it('端口在监听但子进程 bind 失败退出（被抢占）：观察窗后判失败', async () => {
    const child = fakeChild2()
    const res = await startKernel(
      { userDataDir: tempDir('squatted'), config: {}, port: 20801 },
      {
        exists: () => true,
        verifyBinary: async () => true,
        spawnFn: (() => child) as never,
        isPortFree: async () => true,
        waitFor: async () => {
          setTimeout(() => child.emit('exit'), 5)
          return true
        },
        settleMs: 50,
      },
    )
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.portOccupied).toBe(true)
      expect(res.message).toContain('已被其它进程占用')
    }
  })

  it('就绪后意外退出：onExit 通知且凭据 config 被清', async () => {
    const dir = tempDir('unexpected-exit')
    const child = fakeChild2()
    const res = await startKernel(
      { userDataDir: dir, config: { password: 'secret' }, port: 20801 },
      {
        exists: () => true,
        verifyBinary: async () => true,
        spawnFn: (() => child) as never,
        isPortFree: async () => true,
        waitFor: async () => true,
        settleMs: 0,
      },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.handle.isAlive()).toBe(true)
    expect(existsSync(kernelConfigPath(dir))).toBe(true)
    const onExit = vi.fn()
    res.handle.onExit(onExit)
    child.emit('exit')
    expect(onExit).toHaveBeenCalledTimes(1)
    expect(res.handle.isAlive()).toBe(false)
    await vi.waitFor(() => expect(existsSync(kernelConfigPath(dir))).toBe(false))
  })
})

describe('kernelDownloadUrl', () => {
  it('指向官方 GitHub Release，不经过第三方镜像', () => {
    const url = kernelDownloadUrl('1.14.4')
    expect(url).toContain('github.com/SagerNet/sing-box/releases/download/v1.14.4/')
    expect(url).toContain('sing-box-1.14.4-')
  })
})

describe('installKernel', () => {
  /** 造一份「足够大」的假内核，zip 里体积也要过得了下限检查。 */
  async function kernelZip(bytes = randomBytes(1_100_000)): Promise<Uint8Array> {
    const zip = new JSZip()
    zip.file('sing-box-1.14.4-windows-amd64/sing-box.exe', bytes)
    return zip.generateAsync({ type: 'uint8array' })
  }

  /** 假包的期望哈希（生产走固定版本哈希表，测试注入假包自己的哈希）。 */
  async function fakeInstall(dir: string) {
    const exe = randomBytes(1_100_000)
    const zipBytes = await kernelZip(exe)
    return installKernel({
      userDataDir: dir,
      download: async () => zipBytes,
      expectedArchiveSha256: sha256Hex(zipBytes),
      expectedBinarySha256: sha256Hex(exe),
    })
  }

  it('下载 → 解压 → 落到 userData/proxy-kernel/sing-box.exe', async () => {
    const dir = tempDir('install')
    const res = await fakeInstall(dir)
    expect(res.ok).toBe(true)
    expect(res.binaryPath).toBe(kernelBinaryPath(dir))
    expect(res.version).toBeTruthy()
    expect(kernelInstalled(dir)).toBe(true)
    expect(existsSync(kernelBinaryPath(dir))).toBe(true)
    expect(readFileSync(kernelBinaryPath(dir)).byteLength).toBe(1_100_000)
  })

  it('已安装时不再重复下载', async () => {
    const dir = tempDir('installed')
    await fakeInstall(dir)
    let calls = 0
    const again = await installKernel({
      userDataDir: dir,
      download: async () => {
        calls++
        return kernelZip()
      },
      expectedArchiveSha256: sha256Hex(new Uint8Array(1)),
      expectedBinarySha256: sha256Hex(readFileSync(kernelBinaryPath(dir))),
    })
    expect(again.ok).toBe(true)
    expect(again.message).toContain('已就位')
    expect(calls).toBe(0)
  })

  it('压缩包里没有 sing-box.exe 时给出可读错误，不落半截文件', async () => {
    const dir = tempDir('noexe')
    const zip = new JSZip()
    zip.file('README.txt', randomBytes(1_100_000))
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const res = await installKernel({
      userDataDir: dir,
      download: async () => bytes,
      expectedArchiveSha256: sha256Hex(bytes),
      expectedBinarySha256: sha256Hex(new Uint8Array(1)),
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('sing-box.exe')
    expect(kernelInstalled(dir)).toBe(false)
  })

  it('下载失败时把原因带回界面', async () => {
    const dir = tempDir('fail')
    const res = await installKernel({
      userDataDir: dir,
      download: async () => {
        throw new Error('HTTP 502')
      },
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('HTTP 502')
  })

  it('下载到的包太小视为坏包', async () => {
    const dir = tempDir('small')
    const res = await installKernel({ userDataDir: dir, download: async () => new Uint8Array(100) })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('不完整')
  })
})

describe('isPortListening', () => {
  it('没在监听的端口返回 false', async () => {
    expect(await isPortListening(1, 200)).toBe(false)
  })
})

describe('内核完整性校验（固定版本哈希表）', () => {
  it('哈希表钉住 1.14.4 三个平台的压缩包与二进制', () => {
    const entry = KERNEL_RELEASE_HASHES['1.14.4']
    expect(entry).toBeDefined()
    for (const platform of ['win32', 'darwin', 'linux']) {
      expect(entry.archive[platform]).toMatch(/^[0-9a-f]{64}$/)
      expect(entry.binary[platform]).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('压缩包哈希不符拒绝安装，不落文件', async () => {
    const dir = tempDir('badhash')
    const zip = new JSZip()
    zip.file('sing-box.exe', randomBytes(1_100_000))
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const res = await installKernel({ userDataDir: dir, download: async () => bytes })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('SHA256 校验失败')
    expect(kernelInstalled(dir)).toBe(false)
  })

  it('表里没有的版本拒绝安装且不下载', async () => {
    const dir = tempDir('unknownver')
    let calls = 0
    const res = await installKernel({
      userDataDir: dir,
      version: '9.9.9',
      download: async () => {
        calls++
        return new Uint8Array(2_000_000)
      },
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('没有钉住的 SHA256')
    expect(calls).toBe(0)
  })

  it('已落盘二进制哈希不符时 verifyKernelBinary 为 false，startKernel 拒绝运行', async () => {
    const dir = tempDir('tampered')
    mkdirSync(join(dir, 'proxy-kernel'), { recursive: true })
    writeFileSync(kernelBinaryPath(dir), randomBytes(1_100_000))
    expect(await verifyKernelBinary(dir)).toBe(false)
    const spawnFn = vi.fn()
    const res = await startKernel(
      { userDataDir: dir, config: {}, port: 20801 },
      { spawnFn: spawnFn as never },
    )
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.message).toContain('完整性校验失败')
    expect(spawnFn).not.toHaveBeenCalled()
  })
})

describe('节点凭据 config 清理', () => {
  it('cleanupKernelConfig 清掉崩溃残留的 config 与下载残留，可重复调用', async () => {
    const dir = tempDir('cleanup')
    mkdirSync(join(dir, 'proxy-kernel'), { recursive: true })
    writeFileSync(kernelConfigPath(dir), '{"password":"secret"}')
    writeFileSync(`${kernelBinaryPath(dir)}.download`, 'partial')
    await cleanupKernelConfig(dir)
    expect(existsSync(kernelConfigPath(dir))).toBe(false)
    expect(existsSync(`${kernelBinaryPath(dir)}.download`)).toBe(false)
    await cleanupKernelConfig(dir)
  })

  it('内核启动失败后不留含凭据的 config', async () => {
    const dir = tempDir('failclean')
    const child = {
      pid: 1,
      stdout: { on: () => {} },
      stderr: { on: () => {} },
      kill: vi.fn(),
      once: () => {},
    }
    const res = await startKernel(
      { userDataDir: dir, config: { password: 'secret' }, port: 20801 },
      { exists: () => true, verifyBinary: async () => true, spawnFn: (() => child) as never, waitFor: async () => false },
    )
    expect(res.ok).toBe(false)
    expect(existsSync(kernelConfigPath(dir))).toBe(false)
  })

  it('stop 后 config 被删', async () => {
    const dir = tempDir('stopclean')
    const handlers: Record<string, Array<() => void>> = {}
    const child = {
      pid: 1,
      stdout: { on: () => {} },
      stderr: { on: () => {} },
      kill: vi.fn(),
      once: (event: string, fn: () => void) => {
        ;(handlers[event] ??= []).push(fn)
      },
    }
    const res = await startKernel(
      { userDataDir: dir, config: { password: 'secret' }, port: 20801 },
      { exists: () => true, verifyBinary: async () => true, spawnFn: (() => child) as never, waitFor: async () => true },
    )
    expect(res.ok).toBe(true)
    expect(existsSync(kernelConfigPath(dir))).toBe(true)
    if (!res.ok) return
    for (const fn of handlers.exit ?? []) fn()
    await res.handle.stop()
    expect(existsSync(kernelConfigPath(dir))).toBe(false)
  })
})

describe('pickFreePort 随机偏移', () => {
  it('从随机偏移起扫，不总是从区间首端口开始', async () => {
    const tried: number[] = []
    const port = await pickFreePort({
      min: 20801,
      max: 20810,
      random: () => 0.5,
      isFree: async (p) => {
        tried.push(p)
        return p === 20807
      },
    })
    expect(tried[0]).toBe(20806)
    expect(port).toBe(20807)
  })
})
