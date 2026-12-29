/**
 * 书级防剧透策略：`<书>/ai/spoiler-policy.json` v1。
 *
 * 「问答可聊全书」是读者对某一本书的决定，不该在换书后继续生效，也不该只活在某台设备的
 * localStorage 里。缺失、损坏、版本不符一律视为默认的 `progress`（只读已读边界）。
 */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AiSpoilerPolicy } from '../shared/types'
import { atomicWriteText, bookDir, getBook, withBookLock } from './library'

export const DEFAULT_SPOILER_POLICY: AiSpoilerPolicy = { recallScope: 'progress' }

function spoilerPolicyPath(bookId: string): string {
  return join(bookDir(bookId), 'ai', 'spoiler-policy.json')
}

/** 只认 `version === 1` 且 `recallScope === 'book'` 的文件；其余全部回落默认。 */
export function parseSpoilerPolicy(value: unknown): AiSpoilerPolicy {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const raw = value as { version?: unknown; recallScope?: unknown }
    if (raw.version === 1 && raw.recallScope === 'book') return { recallScope: 'book' }
  }
  return { ...DEFAULT_SPOILER_POLICY }
}

export async function readSpoilerPolicy(bookId: string): Promise<AiSpoilerPolicy> {
  try {
    return parseSpoilerPolicy(JSON.parse(await readFile(spoilerPolicyPath(bookId), 'utf-8')))
  } catch {
    return { ...DEFAULT_SPOILER_POLICY }
  }
}

export async function writeSpoilerPolicy(bookId: string, recallScope: unknown): Promise<AiSpoilerPolicy> {
  await getBook(bookId)
  const next: AiSpoilerPolicy = { recallScope: recallScope === 'book' ? 'book' : 'progress' }
  await withBookLock(bookId, async () => {
    await mkdir(join(bookDir(bookId), 'ai'), { recursive: true })
    await atomicWriteText(
      spoilerPolicyPath(bookId),
      JSON.stringify({ version: 1, recallScope: next.recallScope, updatedAt: new Date().toISOString() }),
    )
  })
  return next
}
