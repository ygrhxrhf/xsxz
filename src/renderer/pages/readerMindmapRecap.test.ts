import { describe, expect, it } from 'vitest'
import type { AiMindmapResult } from '@shared/mindmap'
import { flattenVisibleNodes, mindmapAnchor } from './readerMindmap'
import {
  buildRecapTree,
  createAutoMindmapQueue,
  RECAP_CHAPTER_LIMIT,
  type RecapChapterEntry,
} from './readerMindmapRecap'

function resultOf(chapterTitle: string, text: string, paragraphIndex = 3): AiMindmapResult {
  return {
    tree: {
      text: chapterTitle,
      children: [
        {
          text,
          paragraphIndex,
          paragraphOffset: 0,
          children: [{ text: `${text}·伏笔`, paragraphIndex, paragraphOffset: 2, children: [] }],
        },
      ],
    },
    title: chapterTitle,
    generatedAt: 0,
    model: 'test',
  }
}

function entries(): RecapChapterEntry[] {
  return [
    { chapterId: 'c1', title: '第一章', result: resultOf('第一章', '王林拜入山门') },
    { chapterId: 'c2', title: '第二章', result: null },
    { chapterId: 'c3', title: '第三章', result: resultOf('第三章', '铁柱开山', 7) },
  ]
}

describe('readerMindmapRecap（前情回顾聚合树）', () => {
  it('聚合保持阅读顺序，缺缓存的章是占位节点', () => {
    const root = buildRecapTree(entries())
    expect(root.label).toBe('前情回顾')
    expect(root.children.map((node) => node.id)).toEqual(['recap-c1', 'recap-c2', 'recap-c3'])
    expect(root.children[1]!.children).toHaveLength(0)
    expect(root.children[1]!.chapterId).toBe('c2')
    expect(root.children[0]!.children).toHaveLength(1)
  })

  it('剧情节点带 chapterId，锚点可跨章跳回原文', () => {
    const root = buildRecapTree(entries())
    const event = root.children[0]!.children[0]!
    expect(event.chapterId).toBe('c1')
    expect(mindmapAnchor(event)).toEqual({ paragraphIndex: 3, paragraphOffset: 0, chapterId: 'c1' })
    // 章节点本身没有正文坐标，不能当跳转锚点用。
    expect(mindmapAnchor(root.children[0]!)).toBeNull()
  })

  it('同一章不同剧情节点不共用 id，缓存与缓存之间不串号', () => {
    const root = buildRecapTree(entries())
    const ids = flattenVisibleNodes(root).map((node) => node.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(root.children[2]!.children[0]!.id).toContain('recap-c3')
  })

  it('默认展开到剧情层，孙辈折叠；预算不够时收紧到章层', () => {
    const root = buildRecapTree(entries())
    expect(root.children[0]!.collapsed).toBe(false)
    expect(root.children[0]!.children[0]!.collapsed).toBe(true)
    const crowded = buildRecapTree(
      Array.from({ length: RECAP_CHAPTER_LIMIT }, (_, i) => ({
        chapterId: `c${i}`,
        title: `第${i + 1}章`,
        // 每章先算出情节数：预算收紧目标是让可见节点落回根 + 10 个章层。
        result: resultOf(`第${i + 1}章`, `剧情${i}`, i),
      })),
      { nodeBudget: 15 },
    )
    expect(crowded.children[0]!.collapsed).toBe(true)
    expect(flattenVisibleNodes(crowded)).toHaveLength(11)
  })

  it('空标题占位章有稳定回退文案', () => {
    const root = buildRecapTree([{ chapterId: 'c0', title: '  ', result: null }])
    expect(root.children[0]!.label).toBe('未命名章节')
  })
})

describe('AutoMindmapQueue（章末自动生成防重发）', () => {
  it('同一章成功一次后不再发；失败可重试', () => {
    const queue = createAutoMindmapQueue()
    expect(queue.claim('b1', 'c1')).toBe(true)
    expect(queue.claim('b1', 'c2')).toBe(false)
    queue.settle('b1', 'c1', true)
    expect(queue.claim('b1', 'c1')).toBe(false)
    expect(queue.claim('b1', 'c2')).toBe(true)

    queue.settle('b1', 'c2', false)
    expect(queue.claim('b1', 'c2')).toBe(true)
  })

  it('settle 只对已 claim 的章生效，reset 清空全部状态', () => {
    const queue = createAutoMindmapQueue()
    queue.settle('b1', 'c9', true)
    expect(queue.claim('b1', 'c9')).toBe(true)
    queue.claim('b1', 'c9')
    queue.reset()
    expect(queue.claim('b1', 'c9')).toBe(true)
  })
})
