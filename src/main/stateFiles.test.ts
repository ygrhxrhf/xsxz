import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ userDataPath: '' }))
vi.mock('electron', () => ({ app: { getPath: () => mocks.userDataPath } }))

import { STATE_FILE, setStateDirForTests, stateDir, statePath } from './stateFiles'

let dir = ''

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'spbf-state-files-'))
  mocks.userDataPath = dir
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterEach(() => {
  setStateDirForTests(null)
})

describe('状态文件定位', () => {
  it('默认落在 userData 下，文件名来自清单', () => {
    expect(stateDir()).toBe(dir)
    expect(statePath(STATE_FILE.browseState)).toBe(join(dir, 'browse-state.json'))
    expect(statePath(STATE_FILE.agentAudit)).toBe(join(dir, 'agent-audit.jsonl'))
  })

  it('整体换目录后所有文件跟着搬家', () => {
    setStateDirForTests('C:/tmp/alt')
    expect(statePath(STATE_FILE.craftPush)).toBe(join('C:/tmp/alt', 'craft-push.json'))
  })

  it('模块自己的覆盖目录优先于全局', () => {
    setStateDirForTests('C:/tmp/alt')
    expect(statePath(STATE_FILE.craftPush, 'C:/tmp/module')).toBe(join('C:/tmp/module', 'craft-push.json'))
  })

  it('清单里的文件名不重名且都带扩展名', () => {
    const names = Object.values(STATE_FILE)
    expect(new Set(names).size).toBe(names.length)
    for (const name of names) expect(name).toMatch(/\.(json|jsonl)$/)
  })
})
