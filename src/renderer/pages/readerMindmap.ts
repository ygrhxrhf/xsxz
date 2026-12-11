/**
 * M4 章节思维导图的纯数据层。
 *
 * 首版不调用 AI：章节标题 + 规范化段落就是结构真源。这里刻意不 import Vue、DOM 或
 * IPC，SVG 组件只消费这棵树；节点保存原始段落下标，净化过滤不能改变标注/进度坐标。
 *
 * 层级约定：根节点 level=0；章节段落 level=1；段落内部按句号/问号/感叹号/分号
 * 的句组 level=2。默认只展开到 level 2，超长章不会一次展开无限深度。
 */

import type { AiMindmapNode } from '@shared/mindmap'

export interface MindmapAnchor {
  paragraphIndex: number
  paragraphOffset: number
  /** 节点所属章节；跨章回顾树的节点带它，跳转时据此先换章。 */
  chapterId?: string
}

export interface MindmapNode {
  id: string
  label: string
  level: number
  /** 对应规范化正文中的原始段落下标；根节点没有锚点。 */
  paragraphIndex?: number
  /** 节点在段落内的起始字符偏移。 */
  paragraphOffset?: number
  children: MindmapNode[]
  collapsed: boolean
  /** 跨章回顾树里的节点标出所属章节；本章节 树不带它。 */
  chapterId?: string
}

export interface MindmapBuildOptions {
  /** 默认展开到此层级；根为 0，默认展开到句组层（2）。 */
  expandedThroughLevel?: number
  /** 长标签最大显示字符数；不改变原文坐标，只影响节点文案。 */
  maxLabelLength?: number
  /**
   * 首次渲染的节点预算：超过预算就自动把默认展开层级降一级。
   * 160+ 个节点全展开时整棵树又高又窄，缩放到全览只能看到一根细条；
   * 先按段落展开（30 段左右），用户再按需展开感兴趣的段，观感好得多。
   * 传 0 或负数表示不限。
   */
  nodeBudget?: number
}

const DEFAULT_EXPANDED_LEVEL = 2
const DEFAULT_MAX_LABEL_LENGTH = 48
/**
 * 默认首次渲染的节点预算：超过就把展开层级降到段落层。
 * 90 是实测的平衡点：40 段、每段 1~2 句（≈81 节点）仍全展开；
 * 40 段、每段 3 句（161 节点）则先只展开到段落，避免总览缩成一根细条。
 */
const DEFAULT_NODE_BUDGET = 90
const SENTENCE_END = /[。！？!?；;]+/u

/** 节点文案截断：外部拼树（回顾树）也要一份同规则。 */
export function trimMindmapLabel(text: string, maxLength = DEFAULT_MAX_LABEL_LENGTH): string {
  return labelOf(text, maxLength)
}

function labelOf(text: string, maxLength: number): string {
  const compact = text.replace(/\s+/gu, ' ').trim()
  if (compact.length <= maxLength) return compact || '（空段）'
  return `${compact.slice(0, Math.max(1, maxLength - 1))}…`
}

function splitSentenceGroups(text: string): Array<{ text: string; offset: number }> {
  const groups: Array<{ text: string; offset: number }> = []
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    if (!SENTENCE_END.test(text[index]!)) continue
    const end = index + 1
    const value = text.slice(start, end).trim()
    if (value) {
      const leading = text.slice(start, end).search(/\S/u)
      groups.push({ text: value, offset: start + Math.max(0, leading) })
    }
    start = end
  }
  const tail = text.slice(start).trim()
  if (tail) {
    const leading = text.slice(start).search(/\S/u)
    groups.push({ text: tail, offset: start + Math.max(0, leading) })
  }
  return groups
}

function applyDefaultExpansion(node: MindmapNode, expandedThroughLevel: number): void {
  node.collapsed = node.level >= expandedThroughLevel && node.children.length > 0
  for (const child of node.children) applyDefaultExpansion(child, expandedThroughLevel)
}

/** 展开到某层后实际可见的节点数（含根），用来决定要不要再降一层。 */
function visibleNodeCount(node: MindmapNode, expandedThroughLevel: number): number {
  let total = 1
  if (node.level >= expandedThroughLevel) return total
  for (const child of node.children) total += visibleNodeCount(child, expandedThroughLevel)
  return total
}

/** 把展开层级按节点预算逐级下调，直到节点数落进预算（最低到段落层 1）。 */
function resolveExpandedLevel(root: MindmapNode, preferred: number, budget: number): number {
  if (!(budget > 0)) return preferred
  let level = preferred
  while (level > 1 && visibleNodeCount(root, level) > budget) level -= 1
  return level
}

/** 解析建树选项：非法值一律回默认，行为跟旧版逐字对齐。 */
function resolveOptions(options: MindmapBuildOptions): {
  expandedThroughLevel: number
  maxLabelLength: number
  budget: number
} {
  const expandedThroughLevel = Number.isFinite(options.expandedThroughLevel)
    ? Math.max(0, Math.floor(options.expandedThroughLevel as number))
    : DEFAULT_EXPANDED_LEVEL
  const maxLabelLength = Number.isFinite(options.maxLabelLength) && (options.maxLabelLength as number) > 0
    ? Math.floor(options.maxLabelLength as number)
    : DEFAULT_MAX_LABEL_LENGTH
  const budget = Number.isFinite(options.nodeBudget) ? Math.floor(options.nodeBudget as number) : DEFAULT_NODE_BUDGET
  return { expandedThroughLevel, maxLabelLength, budget }
}

/**
 * 对一棵已经拼好的树应用默认展开层级与节点预算（回顾树等外部拼树方复用）。
 * 修改 node.collapsed 就地生效；返回传入的根节点。
 */
export function prepareMindmapTree(root: MindmapNode, options: MindmapBuildOptions = {}): MindmapNode {
  const { expandedThroughLevel, budget } = resolveOptions(options)
  applyDefaultExpansion(root, resolveExpandedLevel(root, expandedThroughLevel, budget))
  return root
}

/** 根据章节标题与原始段落下标构建导图树。 */
export function buildMindmapTree(
  chapterTitle: string,
  paragraphs: readonly string[],
  paragraphIndexes: readonly number[] = paragraphs.map((_, index) => index),
  options: MindmapBuildOptions = {},
): MindmapNode {
  const maxLabelLength = resolveOptions(options).maxLabelLength

  const paragraphNodes: MindmapNode[] = paragraphs.map((text, inputIndex) => {
    const paragraphIndex = paragraphIndexes[inputIndex] ?? inputIndex
    const sentenceNodes = splitSentenceGroups(text).map((sentence, sentenceIndex) => ({
      id: `p${paragraphIndex}-s${sentenceIndex}`,
      label: labelOf(sentence.text, maxLabelLength),
      level: 2,
      paragraphIndex,
      paragraphOffset: sentence.offset,
      children: [],
      collapsed: false,
    }))
    return {
      id: `p${paragraphIndex}`,
      label: labelOf(text, maxLabelLength),
      level: 1,
      paragraphIndex,
      paragraphOffset: 0,
      children: sentenceNodes,
      collapsed: false,
    }
  })

  const root: MindmapNode = {
    id: 'root',
    label: chapterTitle.trim() || '本章',
    level: 0,
    children: paragraphNodes,
    collapsed: false,
  }
  prepareMindmapTree(root, options)
  return root
}

/** 深度优先列出当前未折叠状态下可见的节点（包含根节点）。 */
export function flattenVisibleNodes(root: MindmapNode): MindmapNode[] {
  const nodes: MindmapNode[] = []
  const visit = (node: MindmapNode) => {
    nodes.push(node)
    if (node.collapsed) return
    for (const child of node.children) visit(child)
  }
  visit(root)
  return nodes
}

/** 修改单节点折叠状态；返回是否找到目标。 */
export function setNodeCollapsed(root: MindmapNode, nodeId: string, collapsed: boolean): boolean {
  if (root.id === nodeId) {
    root.collapsed = collapsed && root.children.length > 0
    return true
  }
  for (const child of root.children) {
    if (setNodeCollapsed(child, nodeId, collapsed)) return true
  }
  return false
}

/** 全部展开或全部折叠；根节点始终保持可见，折叠只影响有子节点的节点。 */
export function setAllCollapsed(root: MindmapNode, collapsed: boolean): void {
  const visit = (node: MindmapNode) => {
    node.collapsed = collapsed && node.children.length > 0
    for (const child of node.children) visit(child)
  }
  visit(root)
}

/** 将 infinite-reader 格式的 AI 导图树转为渲染层使用的 MindmapNode 树。 */
export function convertAiMindmapTree(
  aiRoot: AiMindmapNode,
  options: MindmapBuildOptions = {},
): MindmapNode {
  const maxLabelLength = resolveOptions(options).maxLabelLength

  const walk = (node: AiMindmapNode, id: string, level: number): MindmapNode => ({
    id,
    label: labelOf(node.text, maxLabelLength),
    level,
    ...(level > 0 && Number.isSafeInteger(node.paragraphIndex) && node.paragraphIndex! >= 0
      && Number.isSafeInteger(node.paragraphOffset) && node.paragraphOffset! >= 0
      ? { paragraphIndex: node.paragraphIndex, paragraphOffset: node.paragraphOffset }
      : {}),
    children: node.children.map((child, index) => walk(child, `${id}-${index}`, level + 1)),
    collapsed: false,
  })

  const root = walk(aiRoot, 'ai-root', 0)
  prepareMindmapTree(root, options)
  return root
}

/** 节点 → 正文锚点；根节点没有可跳转位置。 */
export function mindmapAnchor(node: MindmapNode): MindmapAnchor | null {
  if (!Number.isSafeInteger(node.paragraphIndex) || node.paragraphIndex! < 0) return null
  return {
    paragraphIndex: node.paragraphIndex!,
    paragraphOffset: Number.isSafeInteger(node.paragraphOffset) && node.paragraphOffset! >= 0
      ? node.paragraphOffset!
      : 0,
    ...(node.chapterId ? { chapterId: node.chapterId } : {}),
  }
}
