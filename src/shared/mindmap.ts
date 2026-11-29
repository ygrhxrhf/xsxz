/**
 * 章节 AI 思维导图共享类型（移植自 infinite-reader/shared/mindmap.ts）。
 */

export interface AiMindmapNode {
  text: string
  children: AiMindmapNode[]
  /** 仅由主进程核对逐字摘录后填写；旧缓存可以没有来源。 */
  paragraphIndex?: number
  paragraphOffset?: number
}

export interface AiMindmapResult {
  tree: AiMindmapNode
  title: string
  generatedAt: number
  model: string
}

export type AiMindmapGetResponse =
  | { ok: true; result: AiMindmapResult | null }
  | { ok: false; message: string }

export type AiMindmapGenerateResponse =
  | { ok: true; result: AiMindmapResult; cached: boolean }
  | { ok: false; message: string; code?: string }
