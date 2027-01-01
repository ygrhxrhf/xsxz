import { app, session } from 'electron'
import type { ProxyKernelState, ProxySubscriptionState } from '../shared/types'
import { NOVEL_SESSION_PARTITION } from '../shared/session'
import { parseSubscription, buildSingBoxConfig, type ParsedNode } from './subscription'
import {
  pickFreePort,
  startKernel,
  type KernelHandle,
} from './proxyKernel'
import { applyProxyToSession } from './proxy'
import { DEFAULT_PROXY_PREFS } from '../shared/types'

/**
 * 订阅代理的运行时：订阅 → 节点 → 内核 → 会话。
 *
 * 这是「贴一条订阅链接就能上网」那条路的执行体。它和 `proxy.ts` 里手填
 * 地址的模式是并列的两种来源：
 * - `manual` / `system` / `off`：连用户已有的本地代理（比如他自己开的 v2rayN）；
 * - `subscription`：本应用自己拉内核，不依赖任何外部客户端。
 *
 * 内核托管在这里而不是散在 index.ts 里，是因为它有生命周期（启动 / 换节点 / 退出清理），
 * 需要一个所有者。
 */

let handle: KernelHandle | null = null
let nodes: ParsedNode[] = []
let selectedIndex = 0
let state: ProxyKernelState = { status: 'stopped' }
/**
 * 最近一次成功的订阅正文。
 *
 * 换节点要重启内核，重启需要重新生成配置，而重新生成需要正文。
 * 存在主进程而不是让渲染层传回来：机场订阅接口通常有频率限制，
 * 每换一次节点就重拉一遍很容易被限流。
 */
let cachedBody = ''

export function getCachedSubscriptionBody(): string {
  return cachedBody
}

/**
 * 只更新缓存的订阅正文，**不动节点、不重启内核**。
 *
 * 订阅自动更新用的就是这条：机场的订阅会换节点，但换节点要重启内核，
 * 而重启会掐断正在进行的下载。自动更新只保证「下次换节点时拿到的是新正文」，
 * 换不换仍然由本人点。
 */
export function cacheSubscriptionBody(body: string): void {
  if (typeof body !== 'string' || !body.trim()) return
  cachedBody = body
}

/** 测试与「断开订阅」共用：清掉缓存节点，避免拿旧正文换节点。 */
export function clearSubscriptionCache(): void {
  cachedBody = ''
  nodes = []
  selectedIndex = 0
}

function setState(next: ProxyKernelState): void {
  state = next
  emit?.()
}

let emit: (() => void) | null = null

/**
 * 会话代理复位器：index 注入 applySavedProxy（按保存偏好复位；订阅模式且
 * 内核未运行 = 直连）。停内核/启动失败/内核意外退出后必须复位，否则
 * novel+defaultSession 还指着死端口（或被抢占的端口），全应用断网。
 */
let sessionResetter: (() => Promise<void>) | null = null
export function setProxySessionResetter(fn: (() => Promise<void>) | null): void {
  sessionResetter = fn
}

async function resetSessionProxy(): Promise<void> {
  try {
    if (sessionResetter) {
      await sessionResetter()
      return
    }
    const direct = { ...DEFAULT_PROXY_PREFS, mode: 'off' as const }
    await Promise.all([
      applyProxyToSession(session.fromPartition(NOVEL_SESSION_PARTITION) as never, direct),
      applyProxyToSession(session.defaultSession as never, direct),
    ])
  } catch {
    /* 复位失败只记日志面：状态已清，用户可手动改代理设置触发重应用 */
  }
}

export function getKernelState(): ProxyKernelState {
  return state
}

export function getSubscriptionNodes(): { nodes: ParsedNode[]; selectedIndex: number } {
  return { nodes, selectedIndex }
}

/** 停止内核。可重复调用；退出时一定要走这里，否则会留下孤儿进程。 */
export async function stopSubscriptionProxy(): Promise<void> {
  const current = handle
  handle = null
  if (current) {
    try {
      await current.stop()
    } catch {
      /* 进程可能已经没了 */
    }
  }
  if (state.status !== 'stopped') setState({ status: 'stopped' })
  // 停内核后会话不能还指着内核端口：复位到保存偏好/直连。
  if (current) await resetSessionProxy()
}

/** 内核意外退出：清 handle/状态并复位会话，config 由内核层 exit 清理。 */
function onKernelUnexpectedExit(current: KernelHandle): void {
  if (handle !== current) return
  handle = null
  setState({ status: 'error', message: '代理内核进程已退出，会话代理已复位到直连/保存偏好' })
  void resetSessionProxy()
}

interface StartFromSubscriptionOptions {
  /** 订阅正文（已经过网络拉取；本模块不负责下载）。 */
  body: string
  /** 选第几个节点；缺省沿用上次或 0。 */
  index?: number
  /** 是否把结果应用到共用会话。 */
  applyToSession?: boolean
}

type StartFromSubscriptionResult =
  | { ok: true; port: number; node: { name: string; protocol: string } }
  | { ok: false; message: string }

/**
 * 用订阅正文启动内核。
 *
 * 流程：解析 → 选节点 → 挑端口 → 生成配置 → 拉起 → 等端口 → 把会话指过去。
 * 任何一步失败都会把内核停掉，不留半启动状态。
 */
export async function startFromSubscription(
  options: StartFromSubscriptionOptions,
  deps: {
    userDataDir?: string
    startKernelFn?: typeof startKernel
    pickPort?: () => Promise<number>
    isListening?: (port: number) => Promise<boolean>
  } = {},
): Promise<StartFromSubscriptionResult> {
  setState({ status: 'starting' })
  await stopSubscriptionProxy()

  const parsed = parseSubscription(options.body)
  if (parsed.nodes.length === 0) {
    const why = parsed.reasons.length > 0 ? `（${parsed.reasons.join('；')}）` : ''
    setState({ status: 'error', message: `订阅里没有可用的节点${why}` })
    await resetSessionProxy()
    return { ok: false, message: `订阅里没有可用的节点${why}` }
  }

  nodes = parsed.nodes
  cachedBody = options.body
  const index = Number.isSafeInteger(options.index) ? Number(options.index) : selectedIndex
  selectedIndex = index >= 0 && index < nodes.length ? index : 0

  const userDataDir = deps.userDataDir ?? app.getPath('userData')
  // 端口被抢占（pick 后 bind 前竞态）换端口重试，不把会话指到抢占者。
  let port = 0
  let started: Awaited<ReturnType<typeof startKernel>> | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      port = await (deps.pickPort ?? (() => pickFreePort()))()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setState({ status: 'error', message })
      await resetSessionProxy()
      return { ok: false, message }
    }
    const config = buildSingBoxConfig(nodes, { listenPort: port, selectedIndex })
    started = await (deps.startKernelFn ?? startKernel)({ userDataDir, config, port }, {})
    if (started.ok || !started.portOccupied) break
  }
  if (!started || !started.ok) {
    const message = started?.message ?? '内核没能启动'
    setState({ status: 'error', message })
    await resetSessionProxy()
    return { ok: false, message }
  }
  // 就绪后再核子进程存活：端口监听者未必是内核本身。
  if (started.handle.isAlive && !started.handle.isAlive()) {
    await started.handle.stop().catch(() => {})
    const message = '代理内核启动后立即退出，会话代理已复位'
    setState({ status: 'error', message })
    await resetSessionProxy()
    return { ok: false, message }
  }

  handle = started.handle
  handle.onExit?.(() => onKernelUnexpectedExit(started.handle))

  // 把浏览与下载共用的会话指到内核上
  if (options.applyToSession !== false) {
    try {
      const ses = session.fromPartition(NOVEL_SESSION_PARTITION)
      // 走 applyProxyToSession 而不是裸 setProxy：它带着「先等再断连」的保护，
      // 否则内核刚换过时留在死端口上的连接会把 network service 打崩。
      const kernelPrefs = {
        ...DEFAULT_PROXY_PREFS,
        mode: 'manual' as const,
        protocol: 'http' as const,
        host: '127.0.0.1',
        port,
        bypass: '',
      }
      const applied = await applyProxyToSession(ses as never, kernelPrefs)
      if (!applied.ok) throw new Error(applied.message ?? '切换代理失败')
      // 主进程 net.fetch（AI / 向量 / TTS）走 defaultSession，和浏览共用同一个内核出口。
      const defaultApplied = await applyProxyToSession(session.defaultSession as never, kernelPrefs)
      if (!defaultApplied.ok) throw new Error(defaultApplied.message ?? '切换代理失败')
    } catch (e) {
      await stopSubscriptionProxy()
      const message = `内核已启动但会话没能切过去：${e instanceof Error ? e.message : String(e)}`
      setState({ status: 'error', message })
      return { ok: false, message }
    }
  }

  const node = nodes[selectedIndex]
  // insecure=1 节点不验 TLS 证书（可被中间人冒充）：日志 + 状态警告双通道明示，
  // 不静默按订阅原样跑。
  const warning = node.insecure
    ? `当前节点「${node.name}」带 insecure=1：TLS 不验证服务端证书，存在被中间人冒充的风险`
    : undefined
  if (warning) console.warn(`[proxy] ${warning}`)
  setState({ status: 'running', port, nodeName: node.name, nodeProtocol: node.protocol, warning })
  return { ok: true, port, node: { name: node.name, protocol: node.protocol } }
}

/** 换节点：重启内核（几百毫秒），比维护热重载状态机可靠。 */
export async function selectSubscriptionNode(
  index: number,
  body?: string,
  deps: Parameters<typeof startFromSubscription>[1] = {},
): Promise<StartFromSubscriptionResult> {
  if (index < 0 || index >= nodes.length) {
    return { ok: false, message: '节点序号超出范围' }
  }
  const source = body && body.trim() ? body : cachedBody
  if (!source.trim()) return { ok: false, message: '还没有可用的订阅，请先连接订阅' }
  selectedIndex = index
  return startFromSubscription({ body: source, index }, deps)
}

/** 订阅概览：给界面显示「有多少节点、都能用哪些协议」。 */
export function describeSubscription(body: string): ProxySubscriptionState {
  const parsed = parseSubscription(body)
  const byProtocol: Record<string, number> = {}
  for (const node of parsed.nodes) {
    byProtocol[node.protocol] = (byProtocol[node.protocol] ?? 0) + 1
  }
  return {
    total: parsed.nodes.length,
    skipped: parsed.skipped,
    byProtocol,
    nodes: parsed.nodes.map((node) => ({ name: node.name, protocol: node.protocol, insecure: node.insecure })),
  }
}
