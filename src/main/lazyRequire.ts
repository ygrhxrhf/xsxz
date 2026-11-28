import { createRequire } from 'node:module'

const requireCjs = createRequire(import.meta.url)
const loaded = new Map<string, unknown>()

/**
 * 同步懒加载一个 CJS 依赖，第一次用到时才真正 require。
 *
 * 主进程里有几个「只在特定功能才需要」的重依赖：jsdom（首次 2s）、
 * @ghostery/adblocker（1.7s）、MCP / agent 内核（各 1s 上下）。它们在顶部 import，
 * 就等于每次开机都要先付这笔钱。这里把加载推迟到第一次调用，行为与静态 import 完全一致
 * （同一个模块实例，重复调用命中缓存）。
 */
export function lazyRequire<T>(specifier: string): T {
  const hit = loaded.get(specifier)
  if (hit !== undefined) return hit as T
  const value = requireCjs(specifier) as T
  loaded.set(specifier, value)
  return value
}
