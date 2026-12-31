/**
 * 与本机凭据成对使用的端点 / 信任 / 代理字段清单（单一定义，两处共用）：
 *
 * - 云同步（syncCloud）：这些字段不上云、云端写回前剥掉——Key 本身不上云，
 *   跨设备同步它们没有收益，云端改写却能把本机 Key 与正文发往攻击者端点，
 *   或给攻击者 origin 预先授予信任、把全部流量改道攻击者代理。
 * - agent 桥 settings_set（agentBridge）：拒绝递交这些字段。否则两步绕过
 *   成立：先 settings_set 把 baseUrl 改成 evil 并把 evil origin 写进
 *   trustedCustomOrigins，再 ai_test 就「合法」地把已存 Key 发往 evil。
 *   proxy 整体拒绝（不只 subscriptionUrl）：mode/host/port 任一都能改道，
 *   代价是 agent 不能再切代理节点/模式——那是用户在设置页做的事，
 *   agent 读 settings_get 仍能看到当前代理状态（订阅地址除外）。
 *
 * 新增带 Key 的端点字段时把路径补进这里，同步与 agent 桥同时生效。
 */
export const SENSITIVE_SETTING_PATHS: readonly (readonly string[])[] = [
  ['baseUrl'],
  ['proxy'],
  ['ai', 'trustedCustomOrigins'],
  ['ai', 'tierSense', 'baseUrl'],
  ['tts', 'onlineEndpoint'],
  ['embedding', 'baseUrl'],
  ['coverGen', 'baseUrl'],
  ['atlasVision', 'baseUrl'],
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** patch 里是否携带敏感字段路径；命中返回点分路径名，否则 null。 */
export function findSensitiveSettingPath(patch: unknown): string | null {
  if (!isRecord(patch)) return null
  for (const path of SENSITIVE_SETTING_PATHS) {
    let node: unknown = patch
    let found = true
    for (const key of path) {
      if (!isRecord(node) || !(key in node)) {
        found = false
        break
      }
      node = node[key]
    }
    if (found) return path.join('.')
  }
  return null
}

/**
 * 从设置对象副本里剥掉敏感字段路径（同步打包/解析用）。
 * 只剥清单路径，不动其它字段；原对象不被修改。
 */
export function stripSensitiveSettingPaths<T>(settings: T): T {
  if (!isRecord(settings)) return settings
  const out: Record<string, unknown> = { ...settings }
  for (const path of SENSITIVE_SETTING_PATHS) {
    let node: Record<string, unknown> = out
    for (let i = 0; i < path.length - 1; i++) {
      const next = node[path[i]!]
      if (!isRecord(next)) {
        node = {}
        break
      }
      const copy = { ...next }
      node[path[i]!] = copy
      node = copy
    }
    delete node[path[path.length - 1]!]
  }
  return out as T
}
