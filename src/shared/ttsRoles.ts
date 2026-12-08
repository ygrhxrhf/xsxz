/**
 * 听书分角色：把 AI 标出的「第几段由谁说话」解析成可用的映射，并决定该段用哪个音色。
 *
 * 纯逻辑、零 IO：主进程拿到模型输出后用同一份实现校验，渲染端用它挑音色，
 * 两边口径一致才不会出现「界面显示了角色、播出来还是旁白」的错位。
 */

/** 旁白的固定角色名；模型不标说话人的段落都算旁白。 */
export const TTS_ROLE_NARRATOR = '旁白'

/** 一段最多用到多少个字的角色名：再长基本是模型把整句当人名了。 */
const MAX_SPEAKER_LENGTH = 12

export interface TtsRoleAssignment {
  paragraphIndex: number
  speaker: string
}

function cleanSpeaker(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().replace(/[「」“”"'《》]/g, '')
  if (!trimmed || trimmed.length > MAX_SPEAKER_LENGTH) return null
  return trimmed
}

/**
 * 解析模型给的角色数组；越界下标、空名字、超长名字整条丢弃，不猜。
 * 返回按段落下标升序的数组。
 */
export function parseTtsRoleAssignments(value: unknown, paragraphCount: number): TtsRoleAssignment[] {
  const raw = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { roles?: unknown }).roles)
      ? (value as { roles: unknown[] }).roles
      : []
  const seen = new Map<number, string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const entry = item as { paragraphIndex?: unknown; speaker?: unknown }
    const index = entry.paragraphIndex
    if (!Number.isSafeInteger(index) || (index as number) < 0 || (index as number) >= paragraphCount) continue
    const speaker = cleanSpeaker(entry.speaker)
    if (!speaker) continue
    seen.set(index as number, speaker)
  }
  return [...seen.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([paragraphIndex, speaker]) => ({ paragraphIndex, speaker }))
}

/** 某段该用的音色：角色没单独配就回落到旁白音色（在线语音的 onlineVoice）。 */
export function voiceForSpeaker(
  speaker: string | undefined,
  roleVoices: Record<string, string> | undefined,
  narratorVoice: string,
): string {
  if (!speaker || speaker === TTS_ROLE_NARRATOR) return narratorVoice
  // 模型会把 constructor / toString 之类当成角色名：只认自有字符串值，继承属性一律按未配置处理。
  if (!roleVoices || !Object.prototype.hasOwnProperty.call(roleVoices, speaker)) return narratorVoice
  const configured = roleVoices[speaker]
  const mapped = typeof configured === 'string' ? configured.trim() : ''
  return mapped || narratorVoice
}

/** 设置面板的「角色=音色」多行文本 → 映射；空行与坏行跳过。 */
export function parseRoleVoicesText(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const at = trimmed.indexOf('=')
    if (at < 0) continue
    const speaker = cleanSpeaker(trimmed.slice(0, at))
    const voice = trimmed.slice(at + 1).trim()
    if (!speaker || !voice) continue
    out[speaker] = voice
  }
  return out
}

/** 映射 → 文本（用于回填设置面板），按键名排序保证稳定。 */
export function formatRoleVoicesText(map: Record<string, string> | undefined): string {
  if (!map) return ''
  return Object.keys(map)
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))
    .map((speaker) => `${speaker}=${map[speaker]}`)
    .join('\n')
}
