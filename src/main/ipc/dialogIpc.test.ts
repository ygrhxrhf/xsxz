import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const state = vi.hoisted(() => ({
  filePaths: [] as string[],
  properties: [] as string[],
  title: '',
  calls: 0,
}))

vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: async (_parent: unknown, options: { properties: string[]; title: string }) => {
      state.calls++
      state.properties = options.properties
      state.title = options.title
      return { canceled: false, filePaths: state.filePaths }
    },
  },
}))

import { registerDialogIpc } from './dialogIpc'

const dirs: string[] = []
afterEach(async () => {
  state.filePaths = []
  state.calls = 0
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function handlers(parent: unknown = {}) {
  const map = new Map<string, (...args: any[]) => any>()
  registerDialogIpc((channel, fn) => map.set(channel, fn), { getParentWindow: () => parent as never })
  return map
}

describe('dialog.openFile', () => {
  it('defaults to a single file and books mode to multiple selection', async () => {
    const openFile = handlers().get('dialog.openFile')!
    state.filePaths = ['/tmp/一本书.txt']

    expect(await openFile({}, undefined)).toEqual({ filePaths: ['/tmp/一本书.txt'] })
    expect(state.properties).toEqual(['openFile'])
    expect(state.title).toBe('选择要导入的文件')

    await openFile({}, { mode: 'books' })
    expect(state.properties).toEqual(['openFile', 'multiSelections'])
    expect(state.title).toBe('选择要导入的文件')
  })

  it('collects txt/epub recursively in natural order and skips links', async () => {
    const root = await mkdtemp(join(tmpdir(), 'spbf-dialog-'))
    dirs.push(root)
    await mkdir(join(root, 'sub', 'deep'), { recursive: true })
    const outside = await mkdtemp(join(tmpdir(), 'spbf-dialog-outside-'))
    dirs.push(outside)
    await writeFile(join(outside, 'linked.txt'), '链接目标')
    await writeFile(join(root, '10.txt'), '十')
    await writeFile(join(root, '2.txt'), '二')
    await writeFile(join(root, 'note.md'), '不是小说')
    await writeFile(join(root, 'sub', 'a.epub'), '书')
    await writeFile(join(root, 'sub', 'deep', '3.txt'), '三')
    if (process.platform !== 'win32') {
      // 符号链接不跟随：紧跟目录会把 sub 里的文件重复收一遍，文件链接会指向书库外的文件。
      await symlink(join(outside, 'linked.txt'), join(root, 'link.txt'))
      await symlink(join(root, 'sub'), join(root, 'dirlink'), 'dir')
    }

    const openFile = handlers().get('dialog.openFile')!
    state.filePaths = [root]
    const result = await openFile({}, { mode: 'folder' })

    expect(state.properties).toEqual(['openDirectory'])
    expect(state.title).toContain('文件夹')
    expect(result).toEqual({
      filePaths: [
        join(root, '2.txt'),
        join(root, '10.txt'),
        join(root, 'sub', 'a.epub'),
        join(root, 'sub', 'deep', '3.txt'),
      ],
      message: '',
    })
  })

  it('explains an empty folder and stays quiet when the user cancels', async () => {
    const root = await mkdtemp(join(tmpdir(), 'spbf-dialog-'))
    dirs.push(root)
    await writeFile(join(root, 'note.md'), '不是小说')
    const openFile = handlers().get('dialog.openFile')!

    state.filePaths = [root]
    expect(await openFile({}, { mode: 'folder' })).toEqual({
      filePaths: [],
      message: '文件夹里没有 TXT 或 EPUB 文件',
    })

    state.filePaths = []
    expect(await openFile({}, { mode: 'folder' })).toEqual({ filePaths: [] })
  })

  it('returns nothing without a parent window', async () => {
    const openFile = handlers(null).get('dialog.openFile')!
    expect(await openFile({}, undefined)).toEqual({ filePaths: [] })
    expect(state.calls).toBe(0)
  })
})
