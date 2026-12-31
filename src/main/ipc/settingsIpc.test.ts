import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  libraryPath: '/tmp/spbf-old-lib',
  defaultPath: '/tmp/spbf-default-lib',
  busy: null as string | null,
  updates: [] as unknown[],
  setPaths: [] as string[],
  updateGate: null as Promise<void> | null,
}))

vi.mock('../settings', () => ({
  getSettings: async () => ({ libraryPath: state.libraryPath, ai: { autoBookOverview: true } }),
  normalizeSettingsUpdatePayload: (value: unknown) => value,
  updateSettings: async (patch: { libraryPath?: string }) => {
    if (state.updateGate) await state.updateGate
    state.updates.push(patch)
    if (patch.libraryPath !== undefined) {
      state.libraryPath = patch.libraryPath.trim() || state.defaultPath
    }
    return { libraryPath: state.libraryPath, ai: { autoBookOverview: true } }
  },
}))
vi.mock('../library', () => ({
  setLibraryPath: async (path: string) => {
    state.setPaths.push(path)
  },
}))
vi.mock('../libraryPath', () => ({ defaultLibraryPath: () => state.defaultPath }))
vi.mock('../aiEvidenceIndex', () => ({ clearEvidenceIndexCache: () => {} }))
vi.mock('../webAnnotations', () => ({ resetWebAnnotationsCache: () => {} }))

import { registerSettingsIpc } from './settingsIpc'

describe('settings.set 改书库路径闸门', () => {
  let dir: string
  let handler: (e: unknown, update: unknown) => Promise<unknown>

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spbf-settings-ipc-'))
    state.libraryPath = join(dir, 'old')
    state.busy = null
    state.updates = []
    state.setPaths = []
    state.updateGate = null
    state.defaultPath = join(dir, 'default')
    const handlers = new Map<string, (...args: never[]) => unknown>()
    registerSettingsIpc((channel, fn) => handlers.set(channel, fn as never), {
      isLibraryRestoring: () => false,
      libraryBusyReason: () => state.busy,
      bookOverviewChanged: () => {},
      aiFollowSettingsChanged: () => {},
      applyProxy: async () => {},
      disconnectCraft: async () => {},
    })
    handler = handlers.get('settings.set') as never
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('有在途任务时拒绝改路径且不落盘', async () => {
    state.busy = '下载任务进行中'
    await expect(handler(null, { libraryPath: join(dir, 'new') })).rejects.toThrow('下载任务进行中')
    expect(state.updates).toEqual([])
    expect(state.libraryPath).toBe(join(dir, 'old'))
  })

  it('目标不可写时拒绝且不落盘', async () => {
    const blocker = join(dir, 'blocker')
    await writeFile(blocker, 'x')
    await expect(handler(null, { libraryPath: join(blocker, 'lib') })).rejects.toThrow('不可写')
    expect(state.updates).toEqual([])
  })

  it('空闲且目标可写时正常更换；同路径不查忙', async () => {
    const target = join(dir, 'new')
    await handler(null, { libraryPath: target })
    expect(state.libraryPath).toBe(target)
    state.busy = '导入进行中'
    await handler(null, { libraryPath: target })
    expect(state.updates).toHaveLength(2)
  })

  it('规范化同路径（尾斜杠）不查忙、不切运行时路径', async () => {
    state.busy = '下载任务进行中'
    await handler(null, { libraryPath: `${state.libraryPath}/` })
    expect(state.setPaths).toEqual([])
  })

  it('空 libraryPath 解析为默认路径：与当前不同时查忙，忙则拒绝', async () => {
    state.busy = 'AI 任务进行中'
    await expect(handler(null, { libraryPath: '' })).rejects.toThrow('AI 任务进行中')
    expect(state.updates).toEqual([])
    state.busy = null
    await handler(null, { libraryPath: '' })
    expect(state.libraryPath).toBe(state.defaultPath)
    expect(state.setPaths).toEqual([state.defaultPath])
  })

  it('占位同步登记：切换未完成时入口查到 switching，并发两次改路径串行', async () => {
    const { isLibraryPathSwitching } = await import('../libraryMaintenance')
    let release!: () => void
    state.updateGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = handler(null, { libraryPath: join(dir, 'a') })
    // 同步段内占位已登记，下载/导入/AI 入口据此拒绝启动。
    expect(isLibraryPathSwitching()).toBe(true)
    const second = handler(null, { libraryPath: join(dir, 'b') })
    expect(isLibraryPathSwitching()).toBe(true)
    release()
    state.updateGate = null
    await first
    await second
    expect(isLibraryPathSwitching()).toBe(false)
    // 串行：先落 a 再落 b，最终 b，不交错。
    expect(state.setPaths).toEqual([join(dir, 'a'), join(dir, 'b')])
    expect(state.libraryPath).toBe(join(dir, 'b'))
  })
})
