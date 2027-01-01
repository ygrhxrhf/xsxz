import { readFile, readdir } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { CAPABILITIES } from '../shared/agentCapabilities'

/**
 * IPC 契约：preload 侧行为化，主进程侧仍扫源码。
 *
 * preload 只依赖 electron 的 contextBridge / ipcRenderer：mock 掉后真导入
 * `./index`，拿到它实际暴露的 api 对象，逐个方法真调用，从 invoke / on 的
 * 实际参数枚举频道。这样改名、漏接、一个方法触发两条频道、on* 不转发或
 * 退订失效都会红，而不再依赖源码的缩进与字面写法（旧版靠正则读 index.ts）。
 *
 * 主进程侧暂时改不动：handler 注册入口 `registerIpc()` 在 src/main/index.ts，
 * 与 app 生命周期、窗口、session 等运行时状态绑在一起，导入即启动应用；
 * 各 register*Ipc 模块也都要注入真实 deps 且会拉起整张主进程依赖图，
 * 为枚举频道名全量实例化收益低、易引入副作用。故 handler / 推送频道仍按
 * 源码文本收集，但与之比对的 preload 频道已是行为枚举，不再是两边都读文本。
 */

type Listener = (event: unknown, payload: unknown) => void
type ApiMethod = (...args: unknown[]) => unknown
type Api = Record<string, Record<string, ApiMethod>>

const electron = vi.hoisted(() => ({
  exposed: [] as Array<{ name: string; api: unknown }>,
  invokes: [] as Array<{ channel: string; payload: unknown }>,
  listeners: [] as Array<{ channel: string; listener: Listener }>,
  removed: [] as Array<{ channel: string; listener: Listener }>,
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, api: unknown) => {
      electron.exposed.push({ name, api })
    },
  },
  ipcRenderer: {
    invoke: (channel: string, payload?: unknown) => {
      electron.invokes.push({ channel, payload })
      return Promise.resolve(undefined)
    },
    on: (channel: string, listener: Listener) => {
      electron.listeners.push({ channel, listener })
    },
    removeListener: (channel: string, listener: Listener) => {
      electron.removed.push({ channel, listener })
    },
  },
}))

// 导入即执行 contextBridge.exposeInMainWorld('api', api)。
import './index'

const api = electron.exposed[0]?.api as Api

/**
 * 万能入参：preload 方法只把参数拼进 invoke 的 payload 对象，不做字符串
 * 处理（sync.run 的真值判断、ai.clean 的展开都兼容），故一个可调用、
 * 任意属性都返回自身的 Proxy 足以让每个方法跑到 invoke 那一行。
 */
const stub: unknown = new Proxy(() => stub, {
  get: (_target, prop) => (prop === Symbol.toPrimitive ? () => '' : stub),
  apply: () => stub,
})

interface Probe {
  shape: Record<string, string[]>
  invoked: string[]
  /** 方法 label → 实际 invoke payload（万能入参下拼出的对象形状）。 */
  payloads: Record<string, unknown>
  listened: string[]
  /** 每个方法恰好触发一次 invoke 或一次 on 订阅的违规清单。 */
  violations: string[]
  subscriptions: Array<{
    label: string
    channel: string
    listener: Listener
    handler: ReturnType<typeof vi.fn>
    unsub: unknown
  }>
}

/** 逐个真调用 api 的每个方法，记录它实际触发的频道。 */
function probe(): Probe {
  electron.invokes.length = 0
  electron.listeners.length = 0
  electron.removed.length = 0
  const shape: Record<string, string[]> = {}
  const violations: string[] = []
  const subscriptions: Probe['subscriptions'] = []
  const payloads: Record<string, unknown> = {}
  for (const [group, methods] of Object.entries(api)) {
    shape[group] = Object.keys(methods)
    for (const [name, method] of Object.entries(methods)) {
      const label = `${group}.${name}`
      const invokesBefore = electron.invokes.length
      const listenersBefore = electron.listeners.length
      if (/^on[A-Z]/.test(name)) {
        const handler = vi.fn()
        const unsub = method(handler)
        const added = electron.listeners.slice(listenersBefore)
        if (added.length !== 1 || electron.invokes.length !== invokesBefore) {
          violations.push(
            `${label}：应恰好订阅一次，实际 on×${added.length} invoke×${electron.invokes.length - invokesBefore}`,
          )
        } else {
          subscriptions.push({ label, channel: added[0]!.channel, listener: added[0]!.listener, handler, unsub })
        }
      } else {
        const result = method(stub, stub, stub, stub, stub, stub)
        const invokedCount = electron.invokes.length - invokesBefore
        if (invokedCount !== 1 || electron.listeners.length !== listenersBefore) {
          violations.push(
            `${label}：应恰好 invoke 一次，实际 invoke×${invokedCount} on×${electron.listeners.length - listenersBefore}`,
          )
        }
        if (!(result instanceof Promise)) violations.push(`${label}：invoke 方法应返回 Promise`)
        if (invokedCount === 1) payloads[label] = electron.invokes[invokesBefore]!.payload
      }
    }
  }
  return {
    shape,
    invoked: electron.invokes.map((entry) => entry.channel),
    payloads,
    listened: electron.listeners.map((entry) => entry.channel),
    violations,
    subscriptions,
  }
}

// 主进程注册有两种写法：index.ts 的 ipcMain.handle，以及抽到 core 模块的 register（见 src/main/ipc/）。
const HANDLE = /(?:(?<![\w$.])ipcMain\.handle|(?<![\w$.])register)\(\s*(["'])([\w.]+)\1/g
// 主进程的推送有两种写法：webContents.send 与运行时注入的裸 send（见 src/main/aiRuntime.ts）。
const SEND = /(?:\.send|(?<![\w.$])send)\(\s*(["'])([\w.]+)\1/g
const DOC_ROW = /^\|\s*`([\w.]+)`\s*\|\s*(invoke|主→渲染)/gm

/**
 * 从源码文本收集频道名：先剔除整行注释（//、/*、* 开头），注释里举例的
 * ipcMain.handle('x') 不算注册；词边界在正则里（unregister/resend 不误报）。
 * 行尾注释里的调用仍会被扫到——可行范围内的取舍，真实注册不会写在行尾注释里。
 */
export function channelNames(source: string, pattern: RegExp): string[] {
  const code = source
    .split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n')
  return [...code.matchAll(pattern)].map((match) => match[2]!)
}

function names(source: string, pattern: RegExp): string[] {
  return channelNames(source, pattern)
}

/** 文档「preload 白名单形状」代码块里的 `group: { a, b }` 列表。 */
function docShape(source: string): Record<string, string[]> {
  // 本机检出为 CRLF：围栏后是 \r\n，先把行尾归一，再匹配 ```ts 代码块。
  const block = /## preload 白名单形状[\s\S]*?```ts\n([\s\S]*?)```/.exec(source.replace(/\r\n/g, '\n'))
  expect(block, 'ipc-contract.md 缺少 preload 白名单形状代码块').not.toBeNull()
  const groups: Record<string, string[]> = {}
  for (const line of block![1]!.split('\n')) {
    const entry = /^  (\w+): \{([^}]*)\},?$/.exec(line)
    if (!entry) continue
    groups[entry[1]!] = entry[2]!
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
  }
  return groups
}

function sorted(groups: Record<string, string[]>): [string, string[]][] {
  return Object.entries(groups)
    .map(([group, methods]) => [group, [...methods].sort()] as [string, string[]])
    .sort((a, b) => a[0].localeCompare(b[0]))
}

async function collectSources(dir: URL): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const sources: string[] = []
  for (const entry of entries) {
    if (entry.name.includes('.test.')) continue
    const child = new URL(entry.isDirectory() ? `${entry.name}/` : entry.name, dir)
    if (entry.isDirectory()) sources.push(...(await collectSources(child)))
    else if (entry.name.endsWith('.ts')) sources.push(await readFile(child, 'utf-8'))
  }
  return sources
}

async function mainSource(): Promise<string> {
  return (await collectSources(new URL('../main/', import.meta.url))).join('\n')
}

const doc = () => readFile(new URL('../../docs/ipc-contract.md', import.meta.url), 'utf-8')

describe('IPC 契约与实现一致', () => {
  it('只以 api 名暴露一次，真实形状与文档 preload 白名单逐组一致', async () => {
    expect(electron.exposed.map((entry) => entry.name)).toEqual(['api'])
    const contract = await doc()
    expect(sorted(docShape(contract))).toEqual(sorted(probe().shape))
  })

  it('每个方法恰好触发一条频道，invoke 与 on* 频道都不重复', () => {
    const { invoked, listened, violations } = probe()
    expect(violations).toEqual([])
    // 防枚举静默失效（如 mock 没接上导致全空）时假绿。
    expect(invoked.length).toBeGreaterThan(150)
    expect(listened.length).toBeGreaterThan(10)
    expect(new Set(invoked).size, '两个方法 invoke 同一频道').toBe(invoked.length)
    expect(new Set(listened).size, '两个 on* 方法订阅同一频道').toBe(listened.length)
  })

  it('每个 on* 都把 payload 转发给 handler，退订移除同一 listener', () => {
    const { subscriptions } = probe()
    expect(subscriptions.length).toBeGreaterThan(10)
    for (const sub of subscriptions) {
      expect(typeof sub.unsub, `${sub.label} 应返回退订函数`).toBe('function')
      const payload = { probe: sub.label }
      sub.listener({}, payload)
      expect(sub.handler, `${sub.label} 未转发 payload`).toHaveBeenCalledTimes(1)
      expect(sub.handler).toHaveBeenCalledWith(payload)
      ;(sub.unsub as () => void)()
      expect(
        electron.removed.some((entry) => entry.channel === sub.channel && entry.listener === sub.listener),
        `${sub.label} 退订未移除同一 listener`,
      ).toBe(true)
    }
  })

  it('preload 每条 invoke 频道都有主进程 handler', async () => {
    const handlers = new Set(names(await mainSource(), HANDLE))
    expect(handlers.size, '主进程 handler 收集疑似失效').toBeGreaterThan(150)
    expect(probe().invoked.filter((channel) => !handlers.has(channel))).toEqual([])
  })

  it('主进程每个 handler 都被 preload 暴露，没有无人调用的频道', async () => {
    const invoked = new Set(probe().invoked)
    expect(names(await mainSource(), HANDLE).filter((channel) => !invoked.has(channel))).toEqual([])
  })

  it('preload 每条 on* 频道都有主进程发送方', async () => {
    const sent = new Set(names(await mainSource(), SEND))
    expect(probe().listened.filter((channel) => !sent.has(channel))).toEqual([])
  })

  it('主进程每条推送频道都有 preload 监听，没有无人接收的推送', async () => {
    const sent = new Set(names(await mainSource(), SEND))
    expect(sent.size, '主进程推送收集疑似失效').toBeGreaterThan(5)
    const listened = new Set(probe().listened)
    expect([...sent].filter((channel) => !listened.has(channel))).toEqual([])
  })

  it('文档频道的 invoke/推送 与 preload 白名单双向一致', async () => {
    const contract = await doc()
    const rows = [...contract.matchAll(DOC_ROW)].map((match) => [match[1]!, match[2]!] as const)
    const { invoked, listened } = probe()
    const invokedSet = new Set(invoked)
    const listenedSet = new Set(listened)
    expect(
      rows
        .filter(([channel, kind]) => (kind === 'invoke' ? !invokedSet.has(channel) : !listenedSet.has(channel)))
        .map(([channel]) => channel),
    ).toEqual([])
    const documented = new Set(rows.map(([channel]) => channel))
    expect([...invoked, ...listened].filter((channel) => !documented.has(channel))).toEqual([])
  })

  it('agent 能力清单的频道与 preload 实际 invoke 的频道逐一一致', () => {
    const invoked = new Set(probe().invoked)
    const manifest = CAPABILITIES.map((capability) => capability.channel)
    expect(
      manifest.filter((channel) => !invoked.has(channel)),
      '清单登记了 preload 没暴露的频道',
    ).toEqual([])
    const manifestSet = new Set(manifest)
    expect(
      [...invoked].filter((channel) => !manifestSet.has(channel)),
      'preload 暴露了清单没登记的频道',
    ).toEqual([])
  })
  it('高风险方法 payload 参数键抽查：title/force 等不串位不改名', () => {
    const call = (group: string, name: string, ...args: unknown[]) => {
      electron.invokes.length = 0
      api[group]![name]!(...args)
      expect(electron.invokes).toHaveLength(1)
      return electron.invokes[0]!
    }
    expect(call('dialog', 'openDirectory', '选书库')).toEqual({
      channel: 'dialog.openDirectory',
      payload: { title: '选书库' },
    })
    // title 在 payload 里改名 chapterTitle，键名写错主进程就收不到。
    expect(call('library', 'setUpdatePaused', 'book-1', true, '第 3 章', false)).toEqual({
      channel: 'library.setUpdatePaused',
      payload: { bookId: 'book-1', paused: true, chapterTitle: '第 3 章', ignore: false },
    })
    expect(call('library', 'generateCover', 'book-1', { force: true }).payload).toEqual({
      bookId: 'book-1',
      force: true,
    })
    expect(call('library', 'generateCover', 'book-1').payload).toEqual({ bookId: 'book-1', force: false })
    expect(call('library', 'updateChapterBody', 'book-1', 'c1', '正文', true).payload).toEqual({
      bookId: 'book-1',
      chapterId: 'c1',
      body: '正文',
      restoreRaw: true,
    })
    expect(call('ai', 'createThread', 'book-1', '问人物').payload).toEqual({ bookId: 'book-1', title: '问人物' })
    expect(call('ai', 'generateMindmap', 'book-1', 'c1', true).payload).toEqual({
      bookId: 'book-1',
      chapterId: 'c1',
      force: true,
    })
    expect(call('ai', 'chapterNote', 'book-1', 'c1', true, true).payload).toEqual({
      bookId: 'book-1',
      chapterId: 'c1',
      confirmOverBudget: true,
      overwriteUserNote: true,
    })
    // probe 记录的 payload 形状：对象型 payload 的键集合可查（万能入参下）。
    const { payloads } = probe()
    expect(Object.keys(payloads['library.setUpdatePaused'] as object).sort()).toEqual([
      'bookId',
      'chapterTitle',
      'ignore',
      'paused',
    ])
  })

  it('handler/推送扫描：词边界与整行注释不误报', () => {
    const source = [
      "ipcMain.handle('real.one', handler)",
      "register('real.two', handler)",
      "globalShortcut.unregister('fake.one')",
      "fooRegister('fake.two')",
      "// ipcMain.handle('fake.three', handler)",
      " * register('fake.four', handler)",
      "/* ipcMain.handle('fake.five', handler) */",
      "webContents.send('push.one', payload)",
      "resend('push.fake')",
      "// send('push.fake2')",
    ].join('\n')
    expect(channelNames(source, HANDLE)).toEqual(['real.one', 'real.two'])
    expect(channelNames(source, SEND)).toEqual(['push.one'])
  })
})
