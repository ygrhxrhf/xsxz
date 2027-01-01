/**
 * 代理内核运行时的 IPC 注册（订阅拉起 / 换节点 / 内核安装与本机端口探测）。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。订阅自动更新的四个频道在 `../proxyIpc.ts`，这里只管
 * 「拉订阅起内核」与内核本身的动作；会话与「已保存代理」的接线只有
 * 主进程知道，经 deps 注入。
 */

import { app } from 'electron'
import { sessionFetch } from '../sessionFetch'
import { getSettings, updateSettings } from '../settings'
import { applyProxyToSession, judgeProxyProbe, normalizeProxyPrefs } from '../proxy'
import { installKernel, kernelInstalled } from '../proxyKernel'
import { describeScanResult, findOpenProxyPorts } from '../proxyScan'
import {
  describeSubscription,
  getKernelState,
  selectSubscriptionNode,
  startFromSubscription,
  stopSubscriptionProxy,
} from '../proxyRuntime'
import type { IpcRegistrar } from './libraryIpc'

export interface ProxyKernelIpcDeps {
  /** 浏览与下载共用的会话：proxy.test 要在真会话上试。 */
  novelSession: () => Electron.Session
  /** 用真会话加载目标地址，只看有没有拿到 HTTP 响应。 */
  probeThroughSession: (url: string) => Promise<number | undefined>
  /** 试完/选完节点后把会话还原或切到已保存的设置。 */
  applySavedProxy: (options?: { settleMs?: number }) => Promise<void>
}

export function registerProxyKernelIpc(register: IpcRegistrar, deps: ProxyKernelIpcDeps): void {
  /**
   * 拉订阅并启动内置内核。
   *
   * 用户只有一条订阅链接时走这条路：本应用自己下载正文、解析节点、拉起 sing-box，
   * 再把浏览与下载的会话指到内核端口。全程不依赖任何外部客户端。
   */
  register('proxy.subscribe', async (_e, args: { url?: string } | undefined) => {
    const prefs = (await getSettings()).proxy
    const url = String(args?.url ?? prefs?.subscriptionUrl ?? '').trim()
    if (!url) return { ok: false, message: '请先填写订阅地址' }
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return { ok: false, message: '订阅地址不是合法的网址' }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, message: '订阅地址只支持 http / https' }
    }

    // 拉订阅：走主进程 sessionFetch（net.fetch 认 session 代理），不受页面 CORS 限制。
    let body = ''
    try {
      const res = await sessionFetch(url, { headers: { 'user-agent': 'spbf/0.1' } })
      if (!res.ok) return { ok: false, message: `订阅拉取失败：HTTP ${res.status}` }
      body = await res.text()
    } catch (e) {
      return { ok: false, message: `订阅拉取失败：${e instanceof Error ? e.message : String(e)}` }
    }
    if (!body.trim()) return { ok: false, message: '订阅内容为空' }

    const overview = describeSubscription(body)
    if (overview.total === 0) {
      return {
        ok: false,
        message: `订阅里没有可用的节点${overview.skipped ? `（跳过 ${overview.skipped} 条）` : ''}`,
      }
    }

    const started = await startFromSubscription({ body, index: prefs?.nodeIndex ?? 0 })
    if (!started.ok) return started

    // 记下订阅地址与选择，下次启动可直接复现
    await updateSettings({
      proxy: { subscriptionUrl: url, subscriptionCached: true, nodeIndex: prefs?.nodeIndex ?? 0 },
    })
    return { ok: true, port: started.port, node: started.node, overview }
  })

  /** 订阅概览：只解析不启动，用来在界面上先看到有多少节点。 */
  register('proxy.parseSubscription', async (_e, args: { body?: string } | undefined) => {
    const body = String(args?.body ?? '')
    if (!body.trim()) return { ok: false, message: '没有可解析的订阅内容' }
    return { ok: true, overview: describeSubscription(body) }
  })

  /** 换节点：重启内核。 */
  register('proxy.selectNode', async (_e, args: { index?: number; body?: string } | undefined) => {
    const index = Number(args?.index)
    if (!Number.isSafeInteger(index) || index < 0) return { ok: false, message: '节点序号不合法' }
    // body 可省略：主进程缓存着上次的订阅正文，换节点不必重拉（订阅接口有频率限制）
    const res = await selectSubscriptionNode(index, args?.body)
    if (res.ok) await updateSettings({ proxy: { nodeIndex: index } })
    return res
  })

  /** 内核状态：界面据此显示「运行中 / 端口 / 当前节点」，以及内核装没装。 */
  register('proxy.kernelState', () => ({
    ok: true,
    state: getKernelState(),
    installed: kernelInstalled(app.getPath('userData')),
  }))

  /**
   * 下载并安装内置内核（官方 sing-box Release）。
   *
   * 内核没在跑时才能覆盖：Windows 上运行中的 exe 不允许被替换。
   * 下载和解压都在主进程做，渲染层只显示进度与结果。
   */
  register('proxy.installKernel', async () => {
    const status = getKernelState().status
    if (status === 'running' || status === 'starting') {
      return { ok: false, message: '内核正在运行，请先停止内核再更新' }
    }
    return installKernel({
      userDataDir: app.getPath('userData'),
      // 内核是整条链路的前提，下载走 Electron 的网络栈（跟随系统代理），
      // 而不是 Node 的 fetch：后者不读系统代理，GitHub 直连往往拉不动。
      download: async (url) => {
        const res = await sessionFetch(url, {
          headers: { 'user-agent': 'spbf/0.1' },
          signal: AbortSignal.timeout(300_000),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return new Uint8Array(await res.arrayBuffer())
      },
    })
  })

  /** 停掉内核（切回直连或手填代理前调用）。 */
  register('proxy.stopKernel', async () => {
    await stopSubscriptionProxy()
    return { ok: true }
  })

  /**
   * 扫本机常见代理端口。
   *
   * 用户装了 v2rayN 却不知道本地端口开在哪个数字上；让人一个个试不现实。
   * 这里只查回环地址上的常见端口，且只回答「在不在监听」——能不能真转发
   * 由 `proxy.test` 确认，两者分开是因为「端口开着但没选节点」很常见。
   */
  register('proxy.scan', async () => {
    const net = await import('node:net')
    const open = await findOpenProxyPorts({
      isOpen: (port) =>
        new Promise<boolean>((resolve) => {
          const socket = new net.Socket()
          const done = (value: boolean): void => {
            socket.destroy()
            resolve(value)
          }
          socket.setTimeout(400)
          socket.once('connect', () => done(true))
          socket.once('timeout', () => done(false))
          socket.once('error', () => done(false))
          socket.connect(port, '127.0.0.1')
        }),
    })
    return { ok: true, ports: open, message: describeScanResult(open) }
  })

  /**
   * 试一次代理：用当前会话加载目标地址，只看有没有拿到 HTTP 响应。
   *
   * 走的是真会话，不是另起一个：只有这样才能验证「浏览与下载共用的那条出口」确实通。
   * 挑战页 / 403 都算通——那已经证明 TCP + TLS + DNS 全过了。
   */
  register('proxy.test', async (_e, args: { url?: string; prefs?: unknown } | undefined) => {
    let url = 'https://www.baidu.com/'
    try {
      const candidate = typeof args?.url === 'string' && args.url.trim() ? args.url.trim() : url
      const parsed = new URL(candidate)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, message: '只能测试 http / https 地址' }
      }
      url = parsed.toString()
    } catch {
      return { ok: false, message: '测试地址不是合法的网址' }
    }

    // 允许先试未保存的设置：用户在填表过程中就想点一下试试。
    let restore: (() => Promise<void>) | null = null
    if (args?.prefs) {
      const { normalizeProxyPrefs } = await import('../proxy')
      const trial = normalizeProxyPrefs(args.prefs)
      const res = await applyProxyToSession(deps.novelSession(), trial)
      if (!res.ok) return { ok: false, message: res.message }
      // 试完立刻还原成已保存的设置，避免「测一下」把会话留在临时配置上。
      restore = () => deps.applySavedProxy()
    }

    try {
      const status = await deps.probeThroughSession(url)
      return judgeProxyProbe({ ok: status !== undefined, status })
    } catch (e) {
      return judgeProxyProbe({ ok: false, error: e instanceof Error ? e.message : String(e) })
    } finally {
      if (restore) await restore().catch(() => {})
    }
  })

}
