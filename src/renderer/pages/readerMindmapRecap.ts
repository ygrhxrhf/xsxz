/**
 * 前情回顾：把最近若干章已缓存的 AI 剧情导图聚成一棵跨章回顾树。
 *
 * 纯数据层——不 import Vue、DOM 或 IPC；Reader 负责按章逐个取缓存并喂进
 * `buildRecapTree`，节点带 `chapterId`，跳转时由 Reader 决定换章还是章内定位。
 * 缺缓存的章保留占位节点（无子树、带 chapterId），外层据此给「现场生成」入口。
 */

import type { AiMindmapNode, AiMindmapResult } from '@shared/mindmap'
import {
  prepareMindmapTree,
  trimMindmapLabel,
  type MindmapBuildOptions,
  type MindmapNode,
} from './readerMindmap'

/** 回顾窗口：当前章之前的最近 10 章。再多一次读盘与画布都太挤，够回忆用。 */
export const RECAP_CHAPTER_LIMIT = 10

export interface RecapChapterEntry {
  chapterId: string
  title: string
  /** 该章已缓存的 AI 导图；null 表示还没生成（渲染为「未生成」占位）。 */
  result: AiMindmapResult | null
}

/** 把 AI 节点挂进回顾树：id 前缀用章节，锚点与文案沿用章级导图的同一套规则。 */
function walkChapterNode(
  node: AiMindmapNode,
  id: string,
  level: number,
  chapterId: string,
): MindmapNode {
  return {
    id,
    label: trimMindmapLabel(node.text),
    level,
    chapterId,
    ...(level > 0 && Number.isSafeInteger(node.paragraphIndex) && node.paragraphIndex! >= 0
      && Number.isSafeInteger(node.paragraphOffset) && node.paragraphOffset! >= 0
      ? { paragraphIndex: node.paragraphIndex, paragraphOffset: node.paragraphOffset }
      : {}),
    children: node.children.map((child, index) => walkChapterNode(child, `${id}-${index}`, level + 1, chapterId)),
    collapsed: false,
  }
}

/** 聚合回顾树：入口按阅读顺序（旧 → 新），缓存章挂剧情分支，缺失章留占位。 */
export function buildRecapTree(
  entries: readonly RecapChapterEntry[],
  options: MindmapBuildOptions = {},
): MindmapNode {
  const root: MindmapNode = {
    id: 'recap-root',
    label: '前情回顾',
    level: 0,
    children: [],
    collapsed: false,
  }
  root.children = entries.map((entry) => {
    const chapterNode: MindmapNode = {
      id: `recap-${entry.chapterId}`,
      label: trimMindmapLabel(entry.title.trim() || '未命名章节'),
      level: 1,
      chapterId: entry.chapterId,
      children: [],
      collapsed: false,
    }
    // 默认展开预算按章计数：每章的分支完整保留，折叠层级由整棵树的预算统一裁决。
    if (entry.result) {
      chapterNode.children = entry.result.tree.children.map((child, index) =>
        walkChapterNode(child, `recap-${entry.chapterId}-${index}`, 2, entry.chapterId))
    }
    return chapterNode
  })
  return prepareMindmapTree(root, options)
}

/**
 * 章末自动生成的防重发队列：同一章成功一次就不再发；失败的章允许下次章末再试；
 * 单次只允许一个在途请求。换书时 reset。
 */
export interface AutoMindmapQueue {
  claim(bookId: string, chapterId: string): boolean
  settle(bookId: string, chapterId: string, ok: boolean): void
  reset(): void
}

export function createAutoMindmapQueue(): AutoMindmapQueue {
  let inFlight = ''
  const done = new Set<string>()
  const claim = (bookId: string, chapterId: string): boolean => {
    if (inFlight) return false
    const key = `${bookId}:${chapterId}`
    if (done.has(key)) return false
    inFlight = key
    return true
  }
  const settle = (bookId: string, chapterId: string, ok: boolean): void => {
    if (inFlight !== `${bookId}:${chapterId}`) return
    inFlight = ''
    if (ok) done.add(`${bookId}:${chapterId}`)
  }
  return {
    claim,
    settle,
    reset: () => {
      inFlight = ''
      done.clear()
    },
  }
}
