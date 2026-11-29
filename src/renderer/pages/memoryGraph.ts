/**
 * 记忆页签「人物关系图」的纯数据层与布局层。
 *
 * 小说记忆里本来就有 `characters` / `relations`，但只有列表这一种出口：读者要顺着
 * 「谁和谁有什么关系」把剧情串起来时，只能一条条读文字。这里把关系表压成图，
 * 只做四件可测的事——归（别名折到主名）、并（同一对人物的同一类关系只留一条边）、
 * 排（按与中心人物的距离分层）、邻（高亮谁）。
 *
 * 刻意不 import Vue、DOM 或 IPC：布局是纯函数，同样的输入必须给出逐字节相同的坐标，
 * 这样才能在无浏览器环境里断言「确定性」，组件也只负责监听事件与画 SVG。
 */
import type { AiCitation, AiMemoryBase, AiMemoryCharacter, AiMemoryFile } from '@shared/types'

export type MemoryAccuracy = AiMemoryBase['accuracy']

export interface MemoryGraphNode {
  /** 归一后的主名，同时是高亮、布局与 SVG data 属性的键。 */
  id: string
  name: string
  /** characters 里有没有这张人物卡；false 表示只在关系里被提到。 */
  known: boolean
  /**
   * 截断**之前**的关联关系条数。
   *
   * 用截断前的数字，节点排序与边的排序才不互相依赖（边按两端 degree 之和降序，
   * 如果 degree 又由截断后的边算，就成了循环定义）。代价是边被 80 条上限截掉时，
   * 少量节点的 degree 会大于画面上看得见的线。
   */
  degree: number
  /** 身份，如「剑修」；只在 characters 里有。 */
  role: string
  /** 自由文本状态，如「主角」「龙套」；组件按哈希映射颜色，不查颜色表。 */
  status: string
  aliases: string[]
  summary: string
  accuracy: MemoryAccuracy
  /**
   * 真名揭晓门：`revealSource` 那一章之前，标签用 `revealAlias`（「黑衣人」）。
   *
   * 切片的返回图会把 `name` 直接换成当时可见的写法，所以组件只需读 name；
   * 这两个字段留着给切片判断用，不必在界面上显示。
   */
  revealAlias?: string
  revealSource?: AiCitation
  /** 揭晓章的序号（annotateMemoryGraphChapters 填）；认不出时省略 = 无法证明可以显示真名。 */
  revealChapterIndex?: number
  /** 当前进度下所属势力（空串表示未写明或还没成立）；切片时按章重放。 */
  faction: string
  factionSource?: AiCitation
  factionChapterIndex?: number
}

export interface MemoryGraphEdge {
  /** 在 graph.edges 里的下标；neighborhoodOf 返回的就是它。 */
  id: number
  from: string
  to: string
  relation: string
  status: string
  summary: string
  accuracy: MemoryAccuracy
  /** 该关系所有来源里最早的一条；没有可用的来源时省略（详情块就不出按钮）。 */
  firstSource?: AiCitation
  /** 该关系所有来源里最晚的一条：读者靠它判断「这条关系现在还成不成立」。 */
  lastSource?: AiCitation
  /** 最早/最晚来源落在第几章（由 annotateMemoryGraphChapters 填，认不出时省略）。 */
  firstChapterIndex?: number
  lastChapterIndex?: number
  /**
   * 到当前进度为止已经发生的演化阶段，按章节升序；`relation` 等于最后一段的说法。
   * 阶段自带章节坐标，所以「读到第 N 章时它是什么关系」是可以逐段重放的。
   */
  stages: MemoryGraphStage[]
  /** 本章（当前进度那一章）刚出现的阶段变化：界面用它高亮「这一章变了」。 */
  changedNow: boolean
  /** 显示用的两端名字（揭晓前是代称）；`from` / `to` 始终是归一后的主名，不拿来显示。 */
  fromLabel: string
  toLabel: string
}

/** 关系演化的一段：第 `chapterIndex` 章时它变成了 `type`。 */
export interface MemoryGraphStage {
  type: string
  chapterTitle: string
  chapterId?: string
  /** 解析出的章序号；认不出时省略，切片时这一段不显示（认不出就当还没发生）。 */
  chapterIndex?: number
}

export interface MemoryGraph {
  /** 恒为 degree 降序；切片后由 sliceMemoryGraph 重新排序，保持这条不变量可用。 */
  nodes: MemoryGraphNode[]
  edges: MemoryGraphEdge[]
}

/**
 * 切片只需要章节表的这三列（ChapterMeta 结构兼容），所以不 import 主进程的 ChapterMeta：
 * 纯数据层不该为了一个 index 把整条进程边界拖进来，测试里三行就能造一本书。
 */
export interface MemoryGraphChapterRef {
  id: string
  index: number
  title: string
}

/**
 * 默认图渲染预算：一次画面最多展示的节点/边数量。
 * 不再作为硬截断；超出时通过分页/聚焦机制导航，UI 需显示总数与可见数。
 */
export const DEFAULT_GRAPH_PAGE_NODES = 24
export const DEFAULT_GRAPH_PAGE_EDGES = 80

/**
 * 图分页/聚焦配置。
 * - pageSize: 每页最多显示的节点数（默认 DEFAULT_GRAPH_PAGE_NODES）
 * - page: 页码（从 1 开始），仅在 focusId 未提供时生效
 * - focusId: 指定要聚焦的人物 ID；提供时会确保该节点在视图内（优先放入第一页或单独页），并包含其一度邻居
 */
export interface MemoryGraphViewOptions {
  pageSize?: number
  page?: number
  focusId?: string
}

/**
 * 图视图返回结果：包含当前页的节点/边、总数、可见数、当前页码、总页数、是否有更多页、聚焦状态。
 */
export interface MemoryGraphView {
  nodes: MemoryGraphNode[]
  edges: MemoryGraphEdge[]
  totalNodes: number
  totalEdges: number
  visibleNodes: number
  visibleEdges: number
  page: number
  totalPages: number
  hasMore: boolean
  focusId?: string
  isFocused: boolean
}

export interface MemoryLayoutOptions {
  width: number
  height: number
  padding: number
  /**
   * 中心人物：他在正中，一度邻居在第一圈，其余人排在外圈。
   * 认不出来（或没传）时退化成「度数最高的人当中心」。
   */
  center?: string | null
}

export interface MemoryLayoutNode extends MemoryGraphNode {
  x: number
  y: number
  radius: number
  /** 与中心人物的距离：0 = 中心，1 = 直接相关，2+ = 再隔一层。 */
  distance: number
}

export interface MemoryLayoutEdge extends MemoryGraphEdge {
  x1: number
  y1: number
  x2: number
  y2: number
}

/**
 * 同一势力的人在外圈上连成一段弧：人多的时候，靠调布局解决毛线不如靠分组。
 * 角度用弧度，`startAngle` 到 `endAngle` 顺时针增大。
 */
export interface MemoryLayoutSector {
  faction: string
  ring: number
  startAngle: number
  endAngle: number
  radiusX: number
  radiusY: number
  labelX: number
  labelY: number
}

export interface MemoryGraphLayout {
  nodes: MemoryLayoutNode[]
  edges: MemoryLayoutEdge[]
  sectors: MemoryLayoutSector[]
}

/**
 * 自然序比较：数字段按数值比，其余按码点比。
 *
 * 不用 `localeCompare`：结果会随运行环境的 locale/ICU 变，而布局必须可复现。
 * 数字按数值比是为了「第3章」排在「第10章」前面——纯函数拿不到书籍章节表，
 * 只有 chapterTitle 这一列能判断谁在前面。
 */
function naturalCompare(left: string, right: string): number {
  if (left === right) return 0
  const leftParts = left.match(/\d+|\D+/gu) ?? []
  const rightParts = right.match(/\d+|\D+/gu) ?? []
  const shared = Math.min(leftParts.length, rightParts.length)
  for (let index = 0; index < shared; index += 1) {
    const l = leftParts[index]!
    const r = rightParts[index]!
    if (l === r) continue
    if (/^\d+$/u.test(l) && /^\d+$/u.test(r)) {
      const diff = Number(l) - Number(r)
      if (diff !== 0) return diff
      continue
    }
    return l < r ? -1 : 1
  }
  return leftParts.length - rightParts.length
}

/**
 * 来源里最早、最晚的一条：先比章节标题，再比段落下标，最后按原有顺序兜底。
 *
 * 两条都算，是因为它们回答两个不同的问题——「什么时候开始有这层关系」和
 * 「现在还成不成立」；只有 earliest 的时候，去年就散伙的师徒和这一章刚发生的交易
 * 在图上长得一模一样。
 */
function sourceExtremes(sources: readonly AiCitation[] | undefined): {
  first?: AiCitation
  last?: AiCitation
} {
  if (!sources?.length) return {}
  let firstIndex = 0
  let lastIndex = 0
  for (let index = 1; index < sources.length; index += 1) {
    const current = sources[index]!
    const first = sources[firstIndex]!
    const byTitle = naturalCompare(current.chapterTitle, first.chapterTitle)
    if (byTitle < 0 || (byTitle === 0 && current.paragraphIndex < first.paragraphIndex)) firstIndex = index
    const last = sources[lastIndex]!
    const lastByTitle = naturalCompare(current.chapterTitle, last.chapterTitle)
    if (lastByTitle > 0 || (lastByTitle === 0 && current.paragraphIndex > last.paragraphIndex)) lastIndex = index
  }
  return { first: sources[firstIndex], last: sources[lastIndex] }
}

function byDegreeThenName(left: MemoryGraphNode, right: MemoryGraphNode): number {
  if (left.degree !== right.degree) return right.degree - left.degree
  return naturalCompare(left.name, right.name)
}

/**
 * 姓名归一表。
 *
 * 模型抽出来的关系里，同一个人常常换着写法出现（「王林」「小林子」「林哥」），
 * 记忆里虽然收集了 aliases 却只拿去显示，于是同一个人被拆成几个孤点、degree 也被摊薄。
 * 这里把「人物卡名 → 自己」「别名 → 主名」两张表摊平：
 * 别名与某张人物卡的正名撞车时，正名优先——那是另一个人，不是别名。
 */
function characterLookup(characters: readonly AiMemoryCharacter[]): Map<string, AiMemoryCharacter> {
  const byName = new Map<string, AiMemoryCharacter>()
  for (const item of characters) {
    const name = item.name.trim()
    // 同名只认第一张卡：后面的多半是模型重复生成的同一个人。
    if (name && !byName.has(name)) byName.set(name, item)
  }
  return byName
}

function aliasIndex(
  characters: readonly AiMemoryCharacter[],
  byName: ReadonlyMap<string, AiMemoryCharacter>,
): Map<string, string> {
  const alias = new Map<string, string>()
  for (const item of characters) {
    const name = item.name.trim()
    if (!name) continue
    for (const raw of item.aliases) {
      const candidate = raw.trim()
      // 别名等于别人正名时让位：用它会把两个人焊成一个。
      if (!candidate || candidate === name || byName.has(candidate) || alias.has(candidate)) continue
      alias.set(candidate, name)
    }
  }
  return alias
}

interface MergedRelation {
  from: string
  to: string
  relation: string
  status: string
  summary: string
  accuracy: MemoryAccuracy
  sources: AiCitation[]
  stages: MemoryGraphStage[]
  /** 合并了几条原始关系：详情块里可以写「另有 2 次记载」。 */
  occurrences: number
}

/**
 * 人物关系表 → 可画的完整图（不截断、不排除孤点）。
 *
 * 包含所有 characters（即使没有任何关系）以及所有 relations。
 * 关系两端在 characters 里找不到时也建节点（`known: false`）。
 * 返回的图按 degree 降序、同 degree 按名字自然序排序，供分页/聚焦/布局消费。
 */
export function buildMemoryGraph(memory: AiMemoryFile | null | undefined): MemoryGraph {
  const characters = memory?.characters ?? []
  const byName = characterLookup(characters)
  const aliases = aliasIndex(characters, byName)
  const canonical = (raw: string): string => {
    const name = raw.trim()
    if (!name) return ''
    if (byName.has(name)) return name
    return aliases.get(name) ?? name
  }

  const merged = new Map<string, MergedRelation>()
  for (const item of memory?.relations ?? []) {
    const from = canonical(item.from)
    const to = canonical(item.to)
    // 端点为空的关系画不出来，也不该造出一个空名节点。
    if (!from || !to) continue
    // 无向键：A—B 与 B—A 是同一层关系；同一对人之间也只画一条边——
    // 关系的演化（师徒 → 反目）由 stages 表达，不再靠多画一条线。
    const pair = from === to ? from : [from, to].sort(naturalCompare).join('\u0000')
    const stages = (item.stages ?? []).map((stage) => ({
      type: stage.type,
      chapterId: stage.chapterId,
      chapterTitle: stage.chapterTitle,
      paragraphIndex: stage.paragraphIndex,
      excerpt: stage.excerpt,
    }))
    const existing = merged.get(pair)
    if (!existing) {
      merged.set(pair, {
        from,
        to,
        relation: item.relation.trim(),
        status: item.status.trim(),
        summary: item.summary.trim(),
        accuracy: item.accuracy,
        sources: [...item.sources],
        stages,
        occurrences: 1,
      })
      continue
    }
    existing.occurrences += 1
    existing.accuracy = existing.accuracy === 'normal' ? item.accuracy : existing.accuracy
    if (!existing.summary && item.summary.trim()) existing.summary = item.summary.trim()
    if (!existing.status && item.status.trim()) existing.status = item.status.trim()
    for (const stage of stages) {
      if (!existing.stages.some((known) => known.type === stage.type
        && known.chapterId === stage.chapterId && known.chapterTitle === stage.chapterTitle)) {
        existing.stages.push(stage)
      }
    }
    for (const source of item.sources) {
      if (!existing.sources.some((known) => known.id === source.id)) existing.sources.push(source)
    }
  }

  const degree = new Map<string, number>()
  for (const item of merged.values()) {
    // 自环只算一条关联边：它确实是这个人身上的关系，但不是两条。
    degree.set(item.from, (degree.get(item.from) ?? 0) + 1)
    if (item.to !== item.from) degree.set(item.to, (degree.get(item.to) ?? 0) + 1)
  }

  // 所有人物：来自 characters（含无关系的孤点）+ 只出现在关系里的名字
  const allNames = new Set<string>([
    ...byName.keys(),
    ...degree.keys(),
  ])

  const nodes: MemoryGraphNode[] = [...allNames]
    .map((name) => {
      const character = byName.get(name)
      return {
        id: name,
        name,
        known: Boolean(character),
        degree: degree.get(name) ?? 0,
        role: character?.role ?? '',
        status: character?.status ?? '',
        aliases: character?.aliases ?? [],
        summary: character?.summary ?? '',
        // 没有人物卡就没有「准确度」可言，按正常处理；存疑只在卡片上标注。
        accuracy: character?.accuracy ?? ('normal' as MemoryAccuracy),
        ...(character?.reveal
          ? { revealAlias: character.reveal.alias, revealSource: character.reveal.source }
          : {}),
        faction: character?.faction?.name ?? '',
        ...(character?.faction ? { factionSource: character.faction.source } : {}),
      }
    })
    .sort(byDegreeThenName)

  // 完整边集不截断；先合并关系演化，再交给进度切片和分页消费。
  const ranked = [...merged.values()]
    .map((item, index) => ({ ...item, index }))
    .sort((left, right) => {
      const leftWeight = (degree.get(left.from) ?? 0) + (degree.get(left.to) ?? 0)
      const rightWeight = (degree.get(right.from) ?? 0) + (degree.get(right.to) ?? 0)
      if (leftWeight !== rightWeight) return rightWeight - leftWeight
      const byFrom = naturalCompare(left.from, right.from)
      if (byFrom !== 0) return byFrom
      const byTo = naturalCompare(left.to, right.to)
      if (byTo !== 0) return byTo
      // 同一对人物可能有多条关系，用原始顺序兜底，保证排序稳定。
      return left.index - right.index
    })

  const edges: MemoryGraphEdge[] = ranked.map((item, index) => {
    const { first, last } = sourceExtremes(item.sources)
    // 阶段按章节先后排好，当前说法就是最后一段：模型写的 relation 常常停在最初那个词上。
    const stages = [...item.stages].sort((left, right) => naturalCompare(left.chapterTitle, right.chapterTitle))
    return {
      id: index,
      from: item.from,
      to: item.to,
      relation: stages.at(-1)?.type ?? item.relation,
      status: item.status,
      summary: item.summary,
      accuracy: item.accuracy,
      stages: stages.map((stage) => ({
        type: stage.type,
        chapterTitle: stage.chapterTitle,
        ...(stage.chapterId ? { chapterId: stage.chapterId } : {}),
      })),
      changedNow: false,
      fromLabel: item.from,
      toLabel: item.to,
      ...(first ? { firstSource: first } : {}),
      ...(last ? { lastSource: last } : {}),
    }
  })

  return { nodes, edges }
}

/**
 * 从完整图创建分页/聚焦视图。
 *
 * - 未提供 focusId 时：按 pageSize 分页（从 1 开始），返回对应页的节点和仅连接这些节点的边。
 * - 提供 focusId 时：确保该节点在视图内（放入第一页），并包含其一度邻居；pageSize 仍作为上限。
 * - 返回结果包含总数、可见数、页码、总页数、是否有更多页、聚焦状态，供 UI 显示导航指示。
 */
export function createMemoryGraphView(
  graph: MemoryGraph,
  options: MemoryGraphViewOptions = {},
): MemoryGraphView {
  const pageSize = Number.isFinite(options.pageSize)
    ? Math.max(1, Math.floor(options.pageSize!)) : DEFAULT_GRAPH_PAGE_NODES
  const focusId = options.focusId

  let nodes: MemoryGraphNode[]
  let edges: MemoryGraphEdge[]
  let page = 1
  let totalPages = 1
  let isFocused = false

  if (focusId && graph.nodes.some((n) => n.id === focusId)) {
    // 聚焦模式：选中节点 + 其一度邻居
    isFocused = true
    const focusNode = graph.nodes.find((n) => n.id === focusId)!
    const { nodes: neighborIds, edges: neighborEdgeIndices } = neighborhoodOf(graph, focusId)

    // 选中节点 + 邻居
    const focusSet = new Set([focusId, ...neighborIds])
    const focusNodes = graph.nodes.filter((n) => focusSet.has(n.id))
    const focusEdges = graph.edges.filter((_, index) => neighborEdgeIndices.has(index))

    // 如果聚焦集合超出 pageSize，优先保留选中节点和高 degree 邻居
    if (focusNodes.length > pageSize) {
      // 选中节点必在，其余按 degree 降序
      const otherNodes = focusNodes.filter((n) => n.id !== focusId).sort(byDegreeThenName)
      nodes = [focusNode, ...otherNodes.slice(0, pageSize - 1)]
    } else {
      nodes = focusNodes
    }

    // 边：只保留两端都在当前 nodes 内的
    const keptIds = new Set(nodes.map((n) => n.id))
    edges = focusEdges.filter((e) => keptIds.has(e.from) && keptIds.has(e.to))
      .map((e, index) => ({ ...e, id: index }))

    totalPages = 1
    page = 1
  } else {
    // 分页模式
    totalPages = Math.max(1, Math.ceil(graph.nodes.length / pageSize))
    page = Number.isFinite(options.page)
      ? Math.min(Math.max(1, Math.floor(options.page!)), totalPages) : 1

    const start = (page - 1) * pageSize
    const end = start + pageSize
    nodes = graph.nodes.slice(start, end)

    // 边：只保留两端都在当前页 nodes 内的
    const keptIds = new Set(nodes.map((n) => n.id))
    edges = graph.edges
      .filter((e) => keptIds.has(e.from) && keptIds.has(e.to))
      .map((e, index) => ({ ...e, id: index }))
  }

  return {
    nodes,
    edges,
    totalNodes: graph.nodes.length,
    totalEdges: graph.edges.length,
    visibleNodes: nodes.length,
    visibleEdges: edges.length,
    page,
    totalPages,
    hasMore: page < totalPages,
    focusId,
    isFocused,
  }
}

/**
 * 章节标题比较用的归一形式：去掉所有空白，
 * 因为「第 3 章」「第3章」「第03章」在记忆和章节表里往往写得不一样，
 * 但它们指的是同一章，按字面比较会把所有边都判成未知章节。
 */
function normalizeChapterTitle(title: string): string {
  return title.replace(/\s+/gu, '').trim()
}

/**
 * 一条来源「落在」的章节 index，未知是 Infinity。
 *
 * 先认 chapterId（唯一可靠），再退一步按标题比（老记忆里的引用可能没写 chapterId，
 * 或者书籍重新导入后章节 id 变了，标题却还是那个标题），都认不出来就是 Infinity。
 */
function chapterIndexOfSource(
  source: AiCitation | undefined,
  byId: ReadonlyMap<string, number>,
  byTitle: ReadonlyMap<string, number>,
  chapters: readonly MemoryGraphChapterRef[],
): number {
  if (!source) return Infinity
  const bySourceId = source.chapterId ? byId.get(source.chapterId) : undefined
  if (bySourceId !== undefined) return bySourceId

  const title = normalizeChapterTitle(source.chapterTitle ?? '')
  if (!title) return Infinity
  const exact = byTitle.get(title)
  if (exact !== undefined) return exact

  // 还认不出来就做两次模糊比较，都只取最靠前的那一章，同一序号命中多条时结果也不变：
  // 1. 数字段按数值相等：「第3章」= 「第03章」；
  // 2. 互相包含：「第5章 剑气」↔ 「第5章」。
  // 两条规则都要求标题至少 2 个字：太短的标题（比如「序」）互相包含的概率太高，
  // 一旦误认成早期章节，本该隐藏的边就会提前画出来，所以宁可当未知（Infinity）。
  if (title.length < 2) return Infinity
  let matched = Infinity
  for (const chapter of chapters) {
    const candidate = normalizeChapterTitle(chapter.title)
    if (candidate.length < 2) continue
    const same = naturalCompare(candidate, title) === 0
    const partial = !same && (candidate.includes(title) || title.includes(candidate))
    if (!same && !partial) continue
    if (chapter.index < matched) matched = chapter.index
  }
  return matched
}

function chapterLookups(chapters: readonly MemoryGraphChapterRef[] | null | undefined): {
  byId: Map<string, number>
  byTitle: Map<string, number>
  list: readonly MemoryGraphChapterRef[]
} {
  const byId = new Map<string, number>()
  const byTitle = new Map<string, number>()
  const list = chapters ?? []
  for (const chapter of list) {
    // 同一个 id / 标题重复出现时只认第一个：章节表里重复本身就是脏数据，
    // 取哪一个都不影响切片正确性，固定取第一个才能可测。
    if (chapter.id && !byId.has(chapter.id)) byId.set(chapter.id, chapter.index)
    const title = normalizeChapterTitle(chapter.title)
    if (title && !byTitle.has(title)) byTitle.set(title, chapter.index)
  }
  return { byId, byTitle, list }
}

/**
 * 每条边最早成立的章节序号（Map：边 id → 章节 index）。
 *
 * 用 Map 而不是数组：MemoryGraphEdge.id 才是边的权威键，
 * 调用方已经可能把边复制并重新编号（sliceMemoryGraph 就这么干），按下标对位迟早错位。
 *
 * 返回 Infinity 的边就是「不知道它什么时候成立」的边。这种边在切片时一律不显示：
 * 关系图是给读者看到当前进度为止的信息，猜错一个等于提前抖出一个设定。
 */
export function memoryGraphChapterIndex(
  edges: readonly MemoryGraphEdge[],
  chapters: readonly MemoryGraphChapterRef[] | null | undefined,
): Map<number, number> {
  const { byId, byTitle, list } = chapterLookups(chapters)
  const result = new Map<number, number>()
  for (const edge of edges) {
    result.set(edge.id, chapterIndexOfSource(edge.firstSource, byId, byTitle, list))
  }
  return result
}

/**
 * 给边补上「最早 / 最晚来源在第几章」、给每个阶段和身份揭晓补上章序号，返回新对象（不改入参）。
 *
 * 组件拿它决定边的深浅（最近还在发生的关系更亮）与详情块的「第 N 章起」；
 * 切片用它判断一条关系在读者当前进度上成不成立、当前说法是哪一段。
 * 认不出的章节不进字段——认不出就当「还没发生」，宁可少显示也不提前抖设定。
 */
export function annotateMemoryGraphChapters(
  graph: MemoryGraph,
  chapters: readonly MemoryGraphChapterRef[] | null | undefined,
): MemoryGraph {
  const { byId, byTitle, list } = chapterLookups(chapters)
  if (!list.length) return graph
  const edges = graph.edges.map((edge) => {
    const first = chapterIndexOfSource(edge.firstSource, byId, byTitle, list)
    const last = chapterIndexOfSource(edge.lastSource, byId, byTitle, list)
    const stages = edge.stages.map((stage) => {
      const at = chapterIndexOfSource(
        { id: '', chapterId: stage.chapterId ?? '', chapterTitle: stage.chapterTitle, paragraphIndex: 0, excerpt: '' },
        byId, byTitle, list,
      )
      return { ...stage, ...(Number.isFinite(at) ? { chapterIndex: at } : {}) }
    })
    const { firstChapterIndex: _first, lastChapterIndex: _last, stages: _stages, ...rest } = edge
    return {
      ...rest,
      stages,
      ...(Number.isFinite(first) ? { firstChapterIndex: first } : {}),
      ...(Number.isFinite(last) ? { lastChapterIndex: last } : {}),
    }
  })
  const nodes = graph.nodes.map((node) => {
    const { revealChapterIndex: _old, factionChapterIndex: _faction, ...rest } = node
    const revealAt = node.revealSource ? chapterIndexOfSource(node.revealSource, byId, byTitle, list) : Infinity
    const factionAt = node.factionSource ? chapterIndexOfSource(node.factionSource, byId, byTitle, list) : Infinity
    return {
      ...rest,
      ...(Number.isFinite(revealAt) ? { revealChapterIndex: revealAt } : {}),
      ...(Number.isFinite(factionAt) ? { factionChapterIndex: factionAt } : {}),
    }
  })
  return { nodes, edges }
}

/**
 * 按阅读进度切片：只留 uptoIndex 之前（含）成立的边与阶段，再按剩下的边重算 degree。
 *
 * 这是「按章重放」而不是「按章过滤」：同一对人物的关系在 5 章是师徒、40 章反目，
 * 画到第 20 章时它就该显示「师徒」，而不是模型最后一次写下的词。
 * 身份揭晓门同理——真名在揭晓章之前一律换成当时的代称。
 *
 * 为什么不直接改 buildMemoryGraph：切片是「视图」问题，跟记忆本身无关。
 * 记忆永远是全量的（纠错、搜索、时间线都要全量），只是这张图一次只看一段。
 *
 * 纯函数：不改入参，节点/边都是新对象，调用方可以拿着全量图反复切不同进度。
 */
export function sliceMemoryGraph(
  graph: MemoryGraph,
  chapters: readonly MemoryGraphChapterRef[] | null | undefined,
  uptoIndex: number,
  includeIsolated = false,
): MemoryGraph {
  // 没有章节表或进度非法时不切片，原图返回：
  // 宁可多显示，也不能因为缺数据把整张图抹成空白（那看起来就像记忆坏了）。
  if (!chapters?.length || !Number.isFinite(uptoIndex)) return graph

  const annotated = annotateMemoryGraphChapters(graph, chapters)
  // 先定显示名：两侧的边标签、详情块、布局都得用同一个名字，否则会出现
  // 「这里是黑衣人、边上写着顾清」这种把真名漏出去的情况。
  const shownNames = new Map<string, string>()
  for (const node of annotated.nodes) {
    const revealAt = node.revealChapterIndex
    // 认不出揭晓章（undefined）同样按「还没揭晓」处理：证明不了，就不要显示。
    const hidden = node.revealAlias !== undefined && (revealAt === undefined || revealAt > uptoIndex)
    shownNames.set(node.id, hidden ? node.revealAlias! : node.name)
  }

  const edges: MemoryGraphEdge[] = []
  for (const edge of annotated.edges) {
    const at = edge.firstChapterIndex ?? Infinity
    if (at > uptoIndex) continue
    // 最晚出处也不能超过读者进度：颜色深浅只描述「已经看到的部分」。
    const last = edge.lastChapterIndex === undefined ? undefined : Math.min(edge.lastChapterIndex, uptoIndex)
    const stages = edge.stages.filter((stage) => (stage.chapterIndex ?? Infinity) <= uptoIndex)
    // 有阶段但一段都还没发生：这条线的「说法」此时还不可知，给一个中性词，而不是未来那个词。
    const relation = stages.at(-1)?.type ?? (edge.stages.length ? '关系' : edge.relation)
    // id 必须是新数组的下标：neighborhoodOf 返回的是下标，组件又拿 edge.id 去比，
    // 过滤后不重编号，点一个人就不会高亮任何线。
    edges.push({
      ...edge,
      lastSource: (edge.lastChapterIndex ?? Infinity) <= uptoIndex ? edge.lastSource : undefined,
      summary: edge.stages.some((stage) => (stage.chapterIndex ?? Infinity) > uptoIndex) ? '' : edge.summary,
      id: edges.length,
      stages,
      relation,
      changedNow: stages.some((stage) => stage.chapterIndex === uptoIndex),
      fromLabel: shownNames.get(edge.from) ?? edge.from,
      toLabel: shownNames.get(edge.to) ?? edge.to,
      ...(last === undefined ? {} : { lastChapterIndex: last }),
    })
  }

  // 自环只算一条关联，与 buildMemoryGraph 的口径一致。
  const degree = new Map<string, number>()
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1)
    if (edge.to !== edge.from) degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1)
  }

  const nodes = annotated.nodes
    // 边被切掉的人不该以孤点形式留在图上：孤点没有信息，只占位置。
    // 自环节点这里自然会被保住（自环自身算一条关联），不会误删。
    .filter((node) => (degree.get(node.id) ?? 0) > 0 || (includeIsolated && node.degree === 0))
    .map((node) => ({
      ...node,
      // 人物卡是全量记忆：揭晓前不能从别名、身份、简介绕过显示名的门。
      ...(node.revealAlias !== undefined && (node.revealChapterIndex ?? Infinity) > uptoIndex
        ? { aliases: [], role: '', status: '', summary: '', faction: '' }
        : {}),
      name: shownNames.get(node.id) ?? node.name,
      degree: degree.get(node.id) ?? 0,
      // 加入势力的那一章还没读到，就不该出现在「门派」分组里。
      faction: (node.factionChapterIndex ?? Infinity) <= uptoIndex
        && !(node.revealAlias !== undefined && (node.revealChapterIndex ?? Infinity) > uptoIndex) ? node.faction : '',
    }))
    // 还原「degree 降序」不变量：切完度数会变，圆环布局与标签取舍都靠这个顺序。
    .sort(byDegreeThenName)

  return { nodes, edges }
}

/** 保留一位小数，顺便把 -0 归一成 0：-0 会让深比较和快照对不上。 */
function round1(value: number): number {
  const rounded = Math.round(value * 10) / 10
  return rounded === 0 ? 0 : rounded
}

/**
 * 度数决定点的粗细：社交中心明显一点，龙套小一点。
 *
 * 下限与上限都比「能看见就行」更粗一档：抽屉里画布宽 300 出头，20 个人分一圈时
 * 半径 5px 的点看着像散落的灰尘，读者先感到「空」而不是「有关系」。
 */
function nodeRadius(degree: number): number {
  return round1(Math.min(16, 7 + degree * 1.6))
}

/**
 * 默认看谁：传了中心且这人还在图上就用他，否则取度数最高的那个人。
 *
 * 读者一进记忆页，最想知道的通常是主角/主要角色身边有谁；度数最高的人几乎总是他。
 * nodes 恒为 degree 降序（buildMemoryGraph 与 sliceMemoryGraph 都排过），取第一个即可。
 */
export function pickMemoryGraphCenter(graph: MemoryGraph, preferred?: string | null): string | null {
  if (preferred) {
    const hit = graph.nodes.find((node) => node.id === preferred)
      // 读者可能点的是别名（「小林子」），归一到主名再找。
      ?? graph.nodes.find((node) => node.aliases.some((alias) => alias.trim() === preferred))
    if (hit) return hit.id
  }
  return graph.nodes[0]?.id ?? null
}

/**
 * 以「中心人物」为原点的分层布局。
 *
 * 为什么不是力导向：它要迭代、要随机种子，同样的记忆两次打开会画出两张不同的图，
 * 既没法测、读者也会失去空间记忆。分层布局只依赖「谁离中心几跳」，唯一确定：
 * 中心固定在正中，一度邻居均匀落在内圈，其余人排在外圈。
 *
 * 为什么不是全员圆环：圆环把每个人当成平等的点，读者看不出「这是谁的圈子」。
 * 关系图真正要回答的问题是「王林现在身边有谁」，所以中心必须只有一个。
 */
export function layoutMemoryGraph(graph: MemoryGraph, options: MemoryLayoutOptions): MemoryGraphLayout {
  const ordered = [...graph.nodes].sort(byDegreeThenName)
  if (!ordered.length) return { nodes: [], edges: [], sectors: [] }

  const centerId = pickMemoryGraphCenter({ nodes: ordered, edges: graph.edges }, options.center)
  const neighbors = new Map<string, Set<string>>()
  for (const edge of graph.edges) {
    if (!neighbors.has(edge.from)) neighbors.set(edge.from, new Set())
    if (!neighbors.has(edge.to)) neighbors.set(edge.to, new Set())
    if (edge.from !== edge.to) {
      neighbors.get(edge.from)!.add(edge.to)
      neighbors.get(edge.to)!.add(edge.from)
    }
  }

  // BFS：距离只在图上算一次，之后所有坐标都只是「第几圈 + 圈内第几个」。
  const distance = new Map<string, number>()
  if (centerId) {
    distance.set(centerId, 0)
    let frontier = [centerId]
    while (frontier.length) {
      const next: string[] = []
      for (const id of frontier) {
        const step = (distance.get(id) ?? 0) + 1
        for (const other of neighbors.get(id) ?? []) {
          if (distance.has(other)) continue
          distance.set(other, step)
          next.push(other)
        }
      }
      frontier = next
    }
  }
  for (const node of ordered) if (!distance.has(node.id)) distance.set(node.id, 2)

  const width = Math.max(1, options.width)
  const height = Math.max(1, options.height)
  const padding = Math.max(0, Math.min(options.padding, Math.min(width, height) / 2))
  // 画布比 padding 还窄时上下界会翻转，用中点兜住，避免出现 NaN 或越界坐标。
  const lowX = Math.min(padding, width / 2)
  const highX = Math.max(width - padding, width / 2)
  const lowY = Math.min(padding, height / 2)
  const highY = Math.max(height - padding, height / 2)
  const centerX = width / 2
  const centerY = height / 2
  const radiusX = (highX - lowX) / 2
  const radiusY = (highY - lowY) / 2

  // 圈半径：内圈 0.62、外圈 1.0。两层就够——三层以上在 340px 宽里已经分不清。
  const rings = new Map<number, MemoryGraphNode[]>()
  for (const node of ordered) {
    const step = Math.min(2, distance.get(node.id) ?? 2)
    if (!rings.has(step)) rings.set(step, [])
    rings.get(step)!.push(node)
  }

  const nodes: MemoryLayoutNode[] = []
  const place = (node: MemoryGraphNode, step: number, angle: number): void => {
    if (step === 0) {
      nodes.push({ ...node, x: round1(centerX), y: round1(centerY), radius: round1(nodeRadius(node.degree) + 2), distance: 0 })
      return
    }
    const scale = step === 1 ? INNER_RING_SCALE : 1
    const x = centerX + Math.cos(angle) * radiusX * scale
    const y = centerY + Math.sin(angle) * radiusY * scale
    nodes.push({
      ...node,
      x: round1(Math.min(highX, Math.max(lowX, x))),
      y: round1(Math.min(highY, Math.max(lowY, y))),
      radius: nodeRadius(node.degree),
      distance: step,
    })
  }

  const sectors: MemoryLayoutSector[] = []
  for (const [step, ring] of [...rings.entries()].sort((left, right) => left[0] - right[0])) {
    if (step === 0) {
      place(ring[0]!, 0, 0)
      continue
    }
    // 从 12 点开始顺时针均分；起始角固定，不随机、不随插入顺序变。
    const start = -Math.PI / 2
    const stepAngle = (Math.PI * 2) / ring.length
    const scale = step === 1 ? INNER_RING_SCALE : 1
    let index = 0
    for (const group of groupRingByFaction(ring)) {
      const from = index
      group.nodes.forEach((node) => {
        place(node, step, start + index * stepAngle)
        index += 1
      })
      // 只有同势力两人以上才画扇区：一个点连成一段弧反而像噪声。
      if (!group.faction || group.nodes.length < 2) continue
      const midAngle = start + ((from + index - 1) / 2) * stepAngle
      sectors.push({
        faction: group.faction,
        ring: step,
        startAngle: round3(start + (from - 0.5) * stepAngle),
        endAngle: round3(start + (index - 0.5) * stepAngle),
        radiusX: round1(radiusX * scale),
        radiusY: round1(radiusY * scale),
        labelX: round1(Math.min(highX, Math.max(lowX, centerX + Math.cos(midAngle) * radiusX * scale * 1.08))),
        labelY: round1(Math.min(highY, Math.max(lowY, centerY + Math.sin(midAngle) * radiusY * scale * 1.08))),
      })
    }
  }

  const positions = new Map(nodes.map((node) => [node.id, node]))
  const edges: MemoryLayoutEdge[] = []
  for (const edge of graph.edges) {
    const from = positions.get(edge.from)
    const to = positions.get(edge.to)
    if (!from || !to) continue
    edges.push({ ...edge, x1: from.x, y1: from.y, x2: to.x, y2: to.y })
  }

  return { nodes, edges, sectors }
}

/** 内圈半径系数：与中心留出标签与柔光的余量，又不至于和外圈挤在一起。 */
const INNER_RING_SCALE = 0.62

/** 弧坐标保留三位小数：两位在半径 200px 时会有肉眼可见的折角。 */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * 同一圈里把同势力的人排在一起。
 *
 * 排序依据是「组里最活跃的那个人」，因此大势力的扇区先出现、位置稳定；
 * 没有势力的散人统一排在末尾，不会被夹在门派中间割裂扇区。
 */
function groupRingByFaction(ring: readonly MemoryGraphNode[]): Array<{ faction: string; nodes: MemoryGraphNode[] }> {
  const groups = new Map<string, MemoryGraphNode[]>()
  for (const node of ring) {
    const key = node.faction
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(node)
  }
  return [...groups.entries()]
    .sort((left, right) => {
      if (!left[0] || !right[0]) {
        if (!left[0] && !right[0]) return 0
        return left[0] ? -1 : 1
      }
      const leftBest = Math.max(...left[1].map((node) => node.degree))
      const rightBest = Math.max(...right[1].map((node) => node.degree))
      if (leftBest !== rightBest) return rightBest - leftBest
      return naturalCompare(left[0], right[0])
    })
    .map(([faction, nodes]) => ({ faction, nodes }))
}

export interface MemoryGraphPath {
  /** 依次经过的人物 id。 */
  nodes: string[]
  /** 依次经过的边 id。 */
  edges: number[]
}

/**
 * 两个人是怎么扯上关系的：无权最短路（BFS），只走当前进度上已经成立的边。
 *
 * 图上「顺藤摸瓜」是读者最常问的问题（王林和王卓到底怎么认识的），
 * 而关系图本身只能回答一跳；两跳以上的链条必须算出来。
 * 邻居按边的顺序遍历，所以同样的图每次给出同一条路径，不会两次打开两个答案。
 */
export function relationPath(graph: MemoryGraph, from: string, to: string): MemoryGraphPath | null {
  const known = new Set(graph.nodes.map((node) => node.id))
  if (!known.has(from) || !known.has(to)) return null
  if (from === to) return { nodes: [from], edges: [] }

  const adjacency = new Map<string, Array<{ node: string; edge: number }>>()
  const link = (fromId: string, toId: string, edge: number): void => {
    if (!adjacency.has(fromId)) adjacency.set(fromId, [])
    adjacency.get(fromId)!.push({ node: toId, edge })
  }
  for (const edge of graph.edges) {
    // 自环不能帮人走到别人，只会在路径里插一段空转。
    if (edge.from === edge.to) continue
    link(edge.from, edge.to, edge.id)
    link(edge.to, edge.from, edge.id)
  }

  const cameFrom = new Map<string, { node: string; edge: number }>()
  const seen = new Set([from])
  let frontier = [from]
  while (frontier.length) {
    const next: string[] = []
    for (const id of frontier) {
      for (const step of adjacency.get(id) ?? []) {
        if (seen.has(step.node)) continue
        seen.add(step.node)
        cameFrom.set(step.node, { node: id, edge: step.edge })
        if (step.node === to) {
          const nodes = [to]
          const edges: number[] = []
          let cursor = to
          while (cursor !== from) {
            const back = cameFrom.get(cursor)!
            edges.unshift(back.edge)
            nodes.unshift(back.node)
            cursor = back.node
          }
          return { nodes, edges }
        }
        next.push(step.node)
      }
    }
    frontier = next
  }
  return null
}

/** 多层同心环布局的参数：比单环多一个环间距（节点沿环排布时每个点占的弧长）。 */
export interface MemoryRingLayoutOptions extends MemoryLayoutOptions {
  /** 每个节点在环上占的弧长（px）；越大环数越多、点越稀。 */
  nodeSpacing?: number
  /** 单环最多放多少人。人物中等多时靠它把点分成几层，才看得出「中心 / 外围」。 */
  maxRingNodes?: number
}

export interface MemoryRingRing {
  index: number
  radiusX: number
  radiusY: number
  count: number
}

export interface MemoryRingLayout extends MemoryGraphLayout {
  rings: MemoryRingRing[]
}

/** 椭圆周长（Ramanujan 近似）：环形容量要按真实周长算，否则外环会空、内环会挤爆。 */
function ellipseCircumference(a: number, b: number): number {
  return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)))
}

/**
 * 多层同心环布局（人物图谱）。
 *
 * 与单环布局的分工：单环适合十几个人（一屏看得完），人物一多就挤成一圈看不清。
 * 这里按 degree 降序把人从内环往外环铺：社交中心在中心附近，边缘人物落在最外环，
 * 和参考图谱的「中心密、外围疏」一致；每一环的容量由椭圆周长除以环间距得出，
 * 所以同一套输入永远给出同一组坐标（仍然没有随机、没有迭代收敛）。
 */
export function layoutMemoryGraphRings(
  graph: MemoryGraph,
  options: MemoryRingLayoutOptions,
): MemoryRingLayout {
  const ordered = [...graph.nodes].sort(byDegreeThenName)
  if (!ordered.length) return { nodes: [], edges: [], sectors: [], rings: [] }
  const centerId = pickMemoryGraphCenter(graph, options.center)
  const distances = new Map(layoutMemoryGraph(graph, options).nodes.map((node) => [node.id, node.distance]))
  const centerNode = ordered.find((node) => node.id === centerId)!
  const surrounding = ordered.filter((node) => node.id !== centerId)

  const width = Math.max(1, options.width)
  const height = Math.max(1, options.height)
  const padding = Math.max(0, Math.min(options.padding, Math.min(width, height) / 2))
  const nodeSpacing = Math.max(14, options.nodeSpacing ?? 38)
  const lowX = Math.min(padding, width / 2)
  const highX = Math.max(width - padding, width / 2)
  const lowY = Math.min(padding, height / 2)
  const highY = Math.max(height - padding, height / 2)
  const centerX = width / 2
  const centerY = height / 2
  const radiusX = (highX - lowX) / 2
  const radiusY = (highY - lowY) / 2

  // 单人物放正中间：任何环上都只有一个点，摆圆心比贴在圆周更像「图谱中心」。
  if (ordered.length === 1) {
    const only = ordered[0]!
    return {
      nodes: [{ ...only, x: round1(centerX), y: round1(centerY), radius: nodeRadius(only.degree), distance: 0 }],
      edges: graph.edges.map((edge) => ({ ...edge, x1: round1(centerX), y1: round1(centerY), x2: round1(centerX), y2: round1(centerY) })),
      sectors: [],
      rings: [],
    }
  }

  // 环半径的径向比例用平方根而非等分：等分会让最内环小得只能塞几个点，
  // 人一多就只能挤在一起；平方根把半径拉开，内外环的点间距接近，读数才舒服。
  const ringRatio = (index: number, total: number): number => Math.sqrt((index + 1) / total)

  // 找最小的环数，让各环容量之和能装下所有人物；还要满足「每环不超过 maxRingNodes」，
  // 否则 20 个人会挤在同一个环上，明明能分层却看不出中心与外围。
  const maxRingNodes = Math.max(4, options.maxRingNodes ?? 14)
  let ringCount = 1
  let capacities: number[] = []
  while (ringCount <= ordered.length) {
    capacities = []
    let total = 0
    for (let index = 0; index < ringCount; index += 1) {
      const ratio = ringRatio(index, ringCount)
      const rx = radiusX * ratio
      const ry = radiusY * ratio
      const capacity = Math.min(
        maxRingNodes,
        Math.max(4, Math.floor(ellipseCircumference(rx, ry) / nodeSpacing)),
      )
      capacities.push(capacity)
      total += capacity
    }
    if (total >= surrounding.length) break
    ringCount += 1
  }

  const nodes: MemoryLayoutNode[] = [{ ...centerNode, x: round1(centerX), y: round1(centerY), radius: nodeRadius(centerNode.degree) + 2, distance: 0 }]
  const rings: MemoryRingRing[] = []
  const sectors: MemoryLayoutSector[] = []
  let cursor = 0
  for (let index = 0; index < ringCount && cursor < surrounding.length; index += 1) {
    const ratio = ringRatio(index, ringCount)
    const rx = radiusX * ratio
    const ry = radiusY * ratio
    const count = Math.min(capacities[index] ?? 0, surrounding.length - cursor)
    if (count <= 0) continue
    // 保留多环容量与交错节奏，在每一环内把相同势力排成连续的弧。
    const offset = (index % 2 === 0 ? 0 : Math.PI / count)
    const start = -Math.PI / 2 + offset
    const stepAngle = Math.PI * 2 / count
    let slot = 0
    for (const group of groupRingByFaction(surrounding.slice(cursor, cursor + count))) {
      const firstSlot = slot
      for (const node of group.nodes) {
        const angle = start + slot * stepAngle
        nodes.push({
          ...node,
          x: round1(Math.min(highX, Math.max(lowX, centerX + Math.cos(angle) * rx))),
          y: round1(Math.min(highY, Math.max(lowY, centerY + Math.sin(angle) * ry))),
          radius: nodeRadius(node.degree),
          distance: distances.get(node.id) ?? 2,
        })
        slot += 1
      }
      if (!group.faction || group.nodes.length < 2) continue
      const mid = start + (firstSlot + slot - 1) / 2 * stepAngle
      sectors.push({
        faction: group.faction,
        ring: index,
        startAngle: round3(start + (firstSlot - 0.5) * stepAngle),
        endAngle: round3(start + (slot - 0.5) * stepAngle),
        radiusX: round1(rx),
        radiusY: round1(ry),
        labelX: round1(centerX + Math.cos(mid) * rx * 1.08),
        labelY: round1(centerY + Math.sin(mid) * ry * 1.08),
      })
    }
    rings.push({ index, radiusX: round1(rx), radiusY: round1(ry), count })
    cursor += count
  }

  const positions = new Map(nodes.map((node) => [node.id, node]))
  const edges: MemoryLayoutEdge[] = []
  for (const edge of graph.edges) {
    const from = positions.get(edge.from)
    const to = positions.get(edge.to)
    if (!from || !to) continue
    edges.push({ ...edge, x1: from.x, y1: from.y, x2: to.x, y2: to.y })
  }

  return { nodes, edges, sectors, rings }
}

export interface MemoryStatusGroup {
  /** 分组用的原始文本（status / role / 空）。 */
  label: string
  count: number
  slot: 0 | 1 | 2 | 3
}

/**
 * 图例分组：按人物的 status（没有就退到 role）统计，数量多的排前面。
 *
 * 不写死「主角/配角/反派」这类枚举：status 是模型自由写的文本，
 * 按实际出现的值分组才不会把没见过的身份整批塞进「其他」。
 * `maxGroups` 之后的长尾合并成「其他」，图例才不会变成一堵标签墙。
 */
export function memoryStatusGroups(graph: MemoryGraph, maxGroups = 6): MemoryStatusGroup[] {
  const counts = new Map<string, number>()
  for (const node of graph.nodes) {
    const label = node.status.trim() || node.role.trim() || '未标注'
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const groups = [...counts.entries()]
    .map(([label, count]) => ({ label, count, slot: statusPaintSlot(label) }))
    .sort((left, right) => {
      if (left.count !== right.count) return right.count - left.count
      return naturalCompare(left.label, right.label)
    })
  if (groups.length <= maxGroups) return groups
  const kept = groups.slice(0, Math.max(1, maxGroups - 1))
  const rest = groups.slice(Math.max(1, maxGroups - 1))
  const restCount = rest.reduce((sum, group) => sum + group.count, 0)
  return [...kept, { label: '其他', count: restCount, slot: statusPaintSlot('其他') }]
}

/**
 * 一个节点的直接邻居与相邻边（边用 graph.edges 的下标，与 MemoryGraphEdge.id 相同）。
 *
 * 不含自身：调用方要高亮「自己和邻居」时自己并上被选中的 id 即可，
 * 而图上做「只给直接邻居加亮」这类判断时，集合里混进自身反而要多写一次排除。
 */
export function neighborhoodOf(graph: MemoryGraph, id: string): { nodes: Set<string>; edges: Set<number> } {
  const nodes = new Set<string>()
  const edges = new Set<number>()
  graph.edges.forEach((edge, index) => {
    if (edge.from !== id && edge.to !== id) return
    edges.add(index)
    if (edge.from !== id) nodes.add(edge.from)
    if (edge.to !== id) nodes.add(edge.to)
  })
  return { nodes, edges }
}

/**
 * status 是模型写的自由文本（「主角」「配角」「龙套」「反派」……），没有固定的枚举，
 * 所以不能写颜色表：用码点之和哈希到 4 个现有主题色槽位，同一个词永远同一个颜色。
 */
export function statusPaintSlot(status: string): 0 | 1 | 2 | 3 {
  let hash = 0
  for (let index = 0; index < status.length; index += 1) {
    hash = (hash + status.charCodeAt(index)) % 4096
  }
  return (hash % 4) as 0 | 1 | 2 | 3
}
