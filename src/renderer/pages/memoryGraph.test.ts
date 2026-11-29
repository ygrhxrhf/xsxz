import { describe, expect, it } from 'vitest'
import type { AiCitation, AiMemoryCharacter, AiMemoryFile, AiMemoryRelation } from '@shared/types'
import {
  DEFAULT_GRAPH_PAGE_NODES,
  buildMemoryGraph,
  createMemoryGraphView,
  layoutMemoryGraph,
  layoutMemoryGraphRings,
  memoryGraphChapterIndex,
  memoryStatusGroups,
  neighborhoodOf,
  relationPath,
  sliceMemoryGraph,
  statusPaintSlot,
  type MemoryGraphChapterRef,
} from './memoryGraph'

function citation(chapterTitle: string, paragraphIndex = 0): AiCitation {
  return {
    id: `${chapterTitle}-${paragraphIndex}`,
    chapterId: chapterTitle,
    chapterTitle,
    paragraphIndex,
    excerpt: `${chapterTitle} 的原文`,
  }
}

function character(name: string, overrides: Partial<AiMemoryCharacter> = {}): AiMemoryCharacter {
  return {
    id: `char-${name}`,
    name,
    aliases: [],
    role: '剑修',
    status: '主角',
    summary: `${name}的说明`,
    sources: [citation('第1章')],
    accuracy: 'normal',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function relation(
  from: string,
  to: string,
  relationText: string,
  overrides: Partial<AiMemoryRelation> = {},
): AiMemoryRelation {
  return {
    id: `rel-${from}-${to}-${relationText}`,
    from,
    to,
    relation: relationText,
    status: '稳定',
    summary: `${from}与${to}的${relationText}`,
    sources: [citation('第1章')],
    accuracy: 'normal',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function memoryFile(overrides: Partial<AiMemoryFile> = {}): AiMemoryFile {
  return {
    version: 1,
    characters: [],
    relations: [],
    foreshadows: [],
    events: [],
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const LAYOUT = { width: 340, height: 260, padding: 30 }

describe('buildMemoryGraph', () => {
  it('包含所有人物（含无关系孤点）和所有关系', () => {
    const memory = memoryFile({
      characters: [
        character('林小满', { aliases: ['小满'], status: '主角' }),
        character('陈七', { status: '配角', accuracy: 'uncertain' }),
        // 这张卡没进任何关系，现在也应该出现在完整图里（degree=0）。
        character('路人甲'),
      ],
      relations: [relation('林小满', '陈七', '同门')],
    })

    const graph = buildMemoryGraph(memory)
    // 完整图包含所有 3 个人物（林小满、陈七、路人甲）
    expect(graph.nodes.map((node) => node.name)).toEqual(['林小满', '陈七', '路人甲'])
    // 有关系的 known=true，孤点 known=true（有人物卡）但 degree=0
    expect(graph.nodes.map((node) => node.known)).toEqual([true, true, true])
    expect(graph.nodes.map((node) => node.degree)).toEqual([1, 1, 0])
    expect(graph.nodes[0]).toMatchObject({ id: '林小满', aliases: ['小满'], status: '主角', role: '剑修' })
    expect(graph.nodes[1]).toMatchObject({ status: '配角', accuracy: 'uncertain' })
    expect(graph.nodes[2]).toMatchObject({ name: '路人甲', degree: 0 })
    expect(graph.edges).toHaveLength(1)
    expect(graph.edges[0]).toMatchObject({ from: '林小满', to: '陈七', relation: '同门', status: '稳定' })
  })

  it('关系里出现但 characters 没有的名字也建节点，标记 known: false', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('林小满')],
      relations: [relation('林小满', '神秘人', '师徒')],
    }))

    const unknown = graph.nodes.find((node) => node.name === '神秘人')
    expect(unknown).toBeDefined()
    expect(unknown?.known).toBe(false)
    // 没有人物卡就没有身份/别名可写，但节点必须能画出来。
    expect(unknown).toMatchObject({ role: '', aliases: [], status: '', degree: 1 })
  })

  it('degree 统计每个端点的关系条数，自环只算一条', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙'), character('丙')],
      relations: [
        relation('甲', '乙', '同门'),
        relation('甲', '丙', '师徒'),
        relation('乙', '丙', '宿敌'),
        relation('甲', '甲', '执念'),
      ],
    }))

    const degree = new Map(graph.nodes.map((node) => [node.name, node.degree]))
    expect(degree.get('甲')).toBe(3)
    expect(degree.get('乙')).toBe(2)
    expect(degree.get('丙')).toBe(2)
    // 自环保留在边上，但只算一条关联。
    expect(graph.edges.filter((edge) => edge.from === edge.to)).toHaveLength(1)
    // degree 降序；同 degree 按名字的码点升序（不用 locale 排序）：丙 < 乙。
    expect(graph.nodes.map((node) => node.name)).toEqual(['甲', '丙', '乙'])
  })

  it('排序稳定：同 degree 按名字，顺序与输入顺序无关', () => {
    const forward = buildMemoryGraph(memoryFile({
      relations: [relation('丙', '甲', '同门'), relation('乙', '甲', '师徒')],
    }))
    const backward = buildMemoryGraph(memoryFile({
      relations: [relation('乙', '甲', '师徒'), relation('丙', '甲', '同门')],
    }))

    // 甲 degree 最高排第一；丙/乙 同 degree，按码点 丙 在前。两次输入顺序不同，结果相同。
    expect(forward.nodes.map((node) => node.name)).toEqual(['甲', '丙', '乙'])
    expect(backward.nodes.map((node) => node.name)).toEqual(['甲', '丙', '乙'])
  })

  it('别名折到主名：同一个人换个写法不会画成两个点', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('王林', { aliases: ['小林子'] }), character('王浩')],
      relations: [relation('小林子', '王浩', '同门'), relation('王林', '王浩', '同门')],
    }))
    expect(graph.nodes.map((node) => node.name).sort()).toEqual(['王浩', '王林'].sort())
    expect(graph.nodes.find((node) => node.name === '王林')?.degree).toBe(1)
    // 两条原始关系（一条用别名写的）合成了一条边。
    expect(graph.edges).toHaveLength(1)
  })

  it('同一对人物的同一类关系：正反写法合成一条边，来源并在一起', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙')],
      relations: [
        relation('甲', '乙', '师徒', { sources: [citation('第1章')] }),
        relation('乙', '甲', '师徒', { sources: [citation('第9章')] }),
        relation('甲', '乙', ' 师徒 ', { sources: [citation('第3章')] }),
      ],
    }))
    expect(graph.edges).toHaveLength(1)
    expect(graph.nodes.every((node) => node.degree === 1)).toBe(true)
    // 最早 / 最近各取一条：读者要能分清「什么时候开始」和「现在还成不成立」。
    expect(graph.edges[0]?.firstSource?.chapterTitle).toBe('第1章')
    expect(graph.edges[0]?.lastSource?.chapterTitle).toBe('第9章')
  })

  it('边带 firstSource：取章节最靠前的一条，没有来源就省略', () => {
    const graph = buildMemoryGraph(memoryFile({
      relations: [
        relation('甲', '乙', '同门', {
          sources: [citation('第10章', 3), citation('第3章', 7), citation('第3章', 2)],
        }),
        relation('甲', '丙', '师徒', { sources: [] }),
      ],
    }))

    const first = graph.edges.find((edge) => edge.to === '乙')
    const last = graph.edges.find((edge) => edge.to === '丙')
    // 「第3章」要排在「第10章」前面：数字按数值比较，不是字符串比较。
    expect(first?.firstSource).toMatchObject({ chapterTitle: '第3章', paragraphIndex: 2 })
    expect(last && 'firstSource' in last).toBe(false)
  })

  it('不再硬截断：所有人物（含无关系孤点）和所有关系都在完整图里', () => {
    const characters = Array.from({ length: 40 }, (_, index) => character(`人${index}`))
    const relations: AiMemoryRelation[] = []
    // 人0 与其余每人一条，人0 的 degree 最高；剩下的人彼此不相连（degree 都为 1）。
    for (let index = 1; index < 40; index += 1) relations.push(relation('人0', `人${index}`, '同门'))
    // 再给前几个人加一点内部关系，制造高于 1 的 degree。
    for (let index = 1; index < 10; index += 1) relations.push(relation(`人${index}`, `人${index + 1}`, '切磋'))

    const graph = buildMemoryGraph(memoryFile({ characters, relations }))
    // 完整图包含所有 40 个人物（无硬截断）
    expect(graph.nodes).toHaveLength(40)
    // 所有关系都在（39 + 9 = 48 条），不再限制到 80 条内
    expect(graph.edges).toHaveLength(48)
    // 度数最高的人0 必须在，且排在第一位（按 degree 降序）。
    expect(graph.nodes[0]?.name).toBe('人0')
    expect(graph.nodes[0]?.degree).toBe(39)
    // 边的端点都在节点里（完整图自然满足）
    const kept = new Set(graph.nodes.map((node) => node.id))
    expect(graph.edges.every((edge) => kept.has(edge.from) && kept.has(edge.to))).toBe(true)
  })

  it('空记忆、空关系都返回空图', () => {
    expect(buildMemoryGraph(memoryFile())).toEqual({ nodes: [], edges: [] })
    expect(buildMemoryGraph(null)).toEqual({ nodes: [], edges: [] })
    // 端点为空的关系不该造出一个空名节点。
    expect(buildMemoryGraph(memoryFile({ relations: [relation('', '甲', '同门')] }))).toEqual({ nodes: [], edges: [] })
  })
})

/** 一本 10 章的书：index 与标题顺序一致（真实书籍里也会遇到不一致的，切片靠 id 不靠下标）。 */
function chapters(count = 10): MemoryGraphChapterRef[] {
  return Array.from({ length: count }, (_, i) => ({ id: `c${i + 1}`, index: i + 1, title: `第${i + 1}章` }))
}

describe('memoryGraphChapterIndex（每条边最早成立的章节）', () => {
  it('优先用 chapterId 匹配章节 index', () => {
    const graph = buildMemoryGraph(memoryFile({
      relations: [
        // sources 里最早的是第2章，所以这条边算第2章就成立。
        relation('甲', '乙', '同门', { sources: [citation('第9章'), citation('第2章')] }),
        relation('乙', '丙', '师徒', { sources: [citation('第7章')] }),
      ],
    }))
    // 测试用的 citation 里 chapterId 与 chapterTitle 同值，这里换成真实帖子的 id 形式。
    const withIds = graph.edges.map((edge) => (edge.firstSource
      ? { ...edge, firstSource: { ...edge.firstSource, chapterId: `c${edge.firstSource.chapterTitle.slice(1, -1)}` } }
      : edge))

    const index = memoryGraphChapterIndex(withIds, chapters())
    // 按关系名取，不按下标：图的边顺序由 degree 决定，跟这个测试无关。
    const at = (relationText: string) => index.get(withIds.find((edge) => edge.relation === relationText)!.id)
    expect(at('同门')).toBe(2)
    expect(at('师徒')).toBe(7)
  })

  it('chapterId 对不上时按标题兜底（允许空格/前导零差异）', () => {
    const graph = buildMemoryGraph(memoryFile({
      relations: [
        // 书籍重新导入后章节 id 变了，只剩标题还能对上。
        relation('甲', '乙', '同门', {
          sources: [{ ...citation('第 03 章'), chapterId: 'gone' }],
        }),
        // 标题带上了章节名：「第5章 剑气」应归到第5章。
        relation('甲', '丙', '师徒', { sources: [{ ...citation('第5章 剑气'), chapterId: '' }] }),
      ],
    }))

    const index = memoryGraphChapterIndex(graph.edges, chapters())
    const at = (relationText: string) => index.get(graph.edges.find((edge) => edge.relation === relationText)!.id)
    expect(at('同门')).toBe(3)
    expect(at('师徒')).toBe(5)
  })

  it('没有可靠来源的边算 Infinity：无 firstSource、空标题、章节表里根本没有', () => {
    const graph = buildMemoryGraph(memoryFile({
      relations: [
        // 完全没有 sources：关系成立时间未知。
        relation('甲', '乙', '同门', { sources: [] }),
        // 引用了第 900 章，但这本书只有 10 章。
        relation('甲', '丙', '师徒', { sources: [citation('第900章')] }),
      ],
    }))

    const index = memoryGraphChapterIndex(graph.edges, chapters())
    for (const edge of graph.edges) expect(index.get(edge.id)).toBe(Infinity)
    // 没有章节表时一律未知，而不是 0。
    expect(memoryGraphChapterIndex(graph.edges, []).get(0)).toBe(Infinity)
    expect(memoryGraphChapterIndex(graph.edges, null).get(0)).toBe(Infinity)
  })
})

describe('sliceMemoryGraph（按阅读进度切片）', () => {
  /**
   * 甲—乙 第2章成立、乙—丙 第6章成立、甲—丁 第9章成立，外加 甲—甲 第4章自环。
   */
  function progressingGraph() {
    return buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙'), character('丙'), character('丁')],
      relations: [
        relation('甲', '乙', '同门', { sources: [citation('第2章')] }),
        relation('乙', '丙', '师徒', { sources: [citation('第6章')] }),
        relation('甲', '丁', '宿敌', { sources: [citation('第9章')] }),
        relation('甲', '甲', '执念', { sources: [citation('第4章')] }),
      ],
    }))
  }

  function byTitle(graph: ReturnType<typeof progressingGraph>, title: string) {
    return graph.edges.filter((edge) => edge.firstSource?.chapterTitle === title)
  }

  it('只保留 chapterIndex <= uptoIndex 的边', () => {
    const graph = progressingGraph()
    const sliced = sliceMemoryGraph(graph, chapters(), 2)
    // 第2章的和它以前的关系才成立；第6/9章的两条关系不该剧透在画面上。
    expect(sliced.edges.map((edge) => edge.relation)).toEqual(['同门'])
    expect(byTitle(graph, '第6章')).toHaveLength(1)
  })

  it('切片后按剩下的边重算 degree，孤立点被删掉，自环节点保留', () => {
    const graph = progressingGraph()
    // 全量：甲 degree 3（乙/丁/自环）、乙 2、丙 1、丁 1。
    expect(new Map(graph.nodes.map((node) => [node.id, node.degree]))).toEqual(
      new Map([['甲', 3], ['乙', 2], ['丙', 1], ['丁', 1]]))

    const sliced = sliceMemoryGraph(graph, chapters(), 4)
    // 第4章只剩 甲—乙 与 甲—甲：丁（第9章）与丙（第6章）的边都没了，两人从图上消失。
    expect(sliced.edges).toHaveLength(2)
    expect(sliced.nodes.map((node) => node.id).sort()).toEqual(['乙', '甲'])
    // degree 是重算的：甲 2（同门 + 自环），乙 1。
    expect(sliced.nodes.map((node) => [node.id, node.degree])).toEqual([['甲', 2], ['乙', 1]])
    // 仍然是 degree 降序，圆环布局和标签取舍都靠这个顺序。
    expect(sliced.nodes[0]?.id).toBe('甲')

    // 只留自环时人还在：自环本身算一条关联，不能被当成孤点删掉。
    const selfOnly = buildMemoryGraph(memoryFile({
      relations: [
        relation('甲', '甲', '执念', { sources: [citation('第4章')] }),
        relation('甲', '乙', '同门', { sources: [citation('第9章')] }),
      ],
    }))
    const selfSliced = sliceMemoryGraph(selfOnly, chapters(), 4)
    expect(selfSliced.edges.map((edge) => edge.relation)).toEqual(['执念'])
    expect(selfSliced.nodes.map((node) => [node.id, node.degree])).toEqual([['甲', 1]])
  })

  it('边 id 重排成新数组下标（neighborhoodOf 按下标高亮）', () => {
    const graph = progressingGraph()
    // 全量顺序按两端 degree 之和降序：自环 6 > 同门 5 > 宿敌 4 > 师徒 3。
    expect(graph.edges.map((edge) => edge.relation)).toEqual(['执念', '同门', '宿敌', '师徒'])

    const sliced = sliceMemoryGraph(graph, chapters(), 2)
    // 同门原本挂在 id 1，切片后它成了唯一的边，id 必须重编成 0。
    expect(sliced.edges.map((edge) => edge.relation)).toEqual(['同门'])
    expect(sliced.edges.map((edge) => edge.id)).toEqual([0])
    // 高亮靠 neighborhoodOf 返回的下标，与 edge.id 对得上才有线可亮。
    const near = neighborhoodOf(sliced, '甲')
    expect([...near.edges]).toEqual([0])
    expect(sliced.edges[0]?.from).toBe('甲')
  })

  it('不修改入参（纯函数）', () => {
    const graph = progressingGraph()
    const snapshot = JSON.parse(JSON.stringify(graph))
    const sliced = sliceMemoryGraph(graph, chapters(), 2)

    expect(graph).toEqual(snapshot)
    expect(sliced).not.toBe(graph)
    expect(sliced.nodes[0]).not.toBe(graph.nodes[0])
    // 改切片结果不能反向影响原图。
    sliced.nodes[0]!.degree = 999
    expect(graph).toEqual(snapshot)
  })

  it('未知章节的边一律不显示（宁缺勿漏）', () => {
    const graph = buildMemoryGraph(memoryFile({
      relations: [
        relation('甲', '乙', '同门', { sources: [] }),
        relation('乙', '丙', '师徒', { sources: [citation('第900章')] }),
      ],
    }))
    // 就算进度拉到最后一章，不知道什么时候成立的边也不出现：宁可少一条，不能提前抖设定。
    const sliced = sliceMemoryGraph(graph, chapters(), 10)
    expect(sliced.edges).toHaveLength(0)
    expect(sliced.nodes).toHaveLength(0)
  })

  it('无章节数据或 uptoIndex 非法时退化为原图', () => {
    const graph = progressingGraph()
    for (const [book, upto] of [
      [undefined, 2],
      [null, 2],
      [[], 2],
      [chapters(), Number.NaN],
      [chapters(), Number.POSITIVE_INFINITY],
      [chapters(), undefined as unknown as number],
    ] as Array<[MemoryGraphChapterRef[] | null | undefined, number]>) {
      // 缺数据时不把图抹掉：多显示一点也比读者以为记忆坏了强。
      expect(sliceMemoryGraph(graph, book, upto)).toEqual(graph)
    }
  })

  it('切片结果接得上布局：被切掉的边不会画出指向虚空的线', () => {
    const sliced = sliceMemoryGraph(progressingGraph(), chapters(), 6)
    const layout = layoutMemoryGraph(sliced, LAYOUT)
    const kept = new Set(layout.nodes.map((node) => node.id))
    expect(layout.edges.every((edge) => kept.has(edge.from) && kept.has(edge.to))).toBe(true)
    expect(layout.edges).toHaveLength(sliced.edges.length)
  })
})

describe('createMemoryGraphView（分页与聚焦）', () => {
  function manyPeople(count = 30): AiMemoryFile {
    const characters = Array.from({ length: count }, (_, index) => character(`人${index}`))
    const relations: AiMemoryRelation[] = []
    // 人0 与其余每人一条，人0 degree 最高；其余互为孤点（degree 0）。
    for (let index = 1; index < count; index += 1) relations.push(relation('人0', `人${index}`, '同门'))
    return memoryFile({ characters, relations })
  }

  it('默认预算分页且非法页大小不会产生空页或无穷页数', () => {
    const graph = buildMemoryGraph(manyPeople(30))
    expect(createMemoryGraphView(graph).visibleNodes).toBe(DEFAULT_GRAPH_PAGE_NODES)
    expect(createMemoryGraphView(graph, { pageSize: 0 }).visibleNodes).toBe(1)
    expect(createMemoryGraphView(graph, { pageSize: NaN, page: NaN }).page).toBe(1)
  })

  it('默认分页：只返回当前页节点，总数/页数/更多状态正确', () => {
    const graph = buildMemoryGraph(manyPeople(30))
    const view = createMemoryGraphView(graph, { pageSize: 10, page: 1 })

    expect(view.totalNodes).toBe(30)
    expect(view.visibleNodes).toBe(10)
    expect(view.totalPages).toBe(3)
    expect(view.page).toBe(1)
    expect(view.hasMore).toBe(true)
    expect(view.isFocused).toBe(false)
    // 第一页包含度数最高的人0
    expect(view.nodes[0]?.name).toBe('人0')
    expect(view.nodes).toHaveLength(10)
  })

  it('翻到最后一页：hasMore 为 false，可见数少于页大小', () => {
    const graph = buildMemoryGraph(manyPeople(30))
    const view = createMemoryGraphView(graph, { pageSize: 10, page: 3 })
    expect(view.page).toBe(3)
    expect(view.visibleNodes).toBe(10)
    expect(view.hasMore).toBe(false)
  })

  it('页码越界被夹到合法范围', () => {
    const graph = buildMemoryGraph(manyPeople(30))
    const clamped = createMemoryGraphView(graph, { pageSize: 10, page: 99 })
    expect(clamped.page).toBe(3)
    const below = createMemoryGraphView(graph, { pageSize: 10, page: 0 })
    expect(below.page).toBe(1)
  })

  it('聚焦模式：选中人物及其一度邻居进入视图，其余节点被排除', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙'), character('丙'), character('丁')],
      relations: [
        relation('甲', '乙', '同门'),
        relation('乙', '丙', '师徒'),
        relation('丁', '丁', '自恋'),
      ],
    }))

    const focused = createMemoryGraphView(graph, { pageSize: 10, focusId: '乙' })
    expect(focused.isFocused).toBe(true)
    expect(focused.focusId).toBe('乙')
    // 乙 的邻居是 甲、丙；丁 不在邻居里（乙-丁 无边）。
    expect(focused.nodes.map((n) => n.id).sort()).toEqual(['丙', '乙', '甲'])
    // 聚焦视图里的边：甲-乙、乙-丙（丁的自环被排除）。
    expect(focused.edges).toHaveLength(2)
    expect(focused.totalNodes).toBe(4)
    expect(focused.visibleNodes).toBe(3)
  })

  it('聚焦孤点人物：只有它自己，无边，明确可选中', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('孤点')],
      relations: [relation('甲', '甲', '自环')],
    }))

    const focused = createMemoryGraphView(graph, { pageSize: 10, focusId: '孤点' })
    expect(focused.isFocused).toBe(true)
    expect(focused.nodes.map((n) => n.id)).toEqual(['孤点'])
    expect(focused.edges).toHaveLength(0)
  })

  it('不存在的 focusId 退化为分页模式', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲')],
      relations: [relation('甲', '甲', '自环')],
    }))
    const view = createMemoryGraphView(graph, { pageSize: 10, focusId: '不存在' })
    expect(view.isFocused).toBe(false)
    expect(view.nodes).toHaveLength(1)
  })

  it('聚焦集合超过 pageSize 时保留选中人物和高 degree 邻居', () => {
    const characters = Array.from({ length: 15 }, (_, index) => character(`人${index}`))
    const relations: AiMemoryRelation[] = []
    for (let index = 1; index < 15; index += 1) relations.push(relation('人0', `人${index}`, '同门'))
    const graph = buildMemoryGraph(memoryFile({ characters, relations }))

    const focused = createMemoryGraphView(graph, { pageSize: 5, focusId: '人0' })
    expect(focused.isFocused).toBe(true)
    // 人0 + 4 个最高 degree 邻居（都是 degree 1，按名字排序取前 4）。
    expect(focused.nodes).toHaveLength(5)
    expect(focused.nodes[0]?.name).toBe('人0')
  })
})

describe('势力分组', () => {
  const threeChapters = [
    { id: 'c1', index: 1, title: '第1章' },
    { id: 'c2', index: 2, title: '第2章' },
    { id: 'c3', index: 3, title: '第3章' },
  ]

  function clan() {
    return buildMemoryGraph(memoryFile({
      characters: [
        character('甲', { faction: { name: '灵溪宗', source: citation('第1章') } }),
        character('乙', { faction: { name: '灵溪宗', source: citation('第1章') } }),
        character('戊', { faction: { name: '灵溪宗', source: citation('第1章') } }),
        character('丙', { faction: { name: '血河教', source: citation('第2章') } }),
        character('丁'),
      ],
      relations: [
        relation('甲', '乙', '同门'),
        relation('甲', '戊', '同门'),
        relation('甲', '丙', '敌对'),
        relation('甲', '丁', '相识'),
      ],
    }))
  }

  it('加入势力的那一章没读到，就不进分组', () => {
    const graph = clan()
    expect(sliceMemoryGraph(graph, threeChapters, 1).nodes.find((node) => node.id === '丙')?.faction).toBe('')
    expect(sliceMemoryGraph(graph, threeChapters, 2).nodes.find((node) => node.id === '丙')?.faction).toBe('血河教')
  })

  it('同势力的人在圈上连成一段弧，扇区带势力名', () => {
    const layout = layoutMemoryGraph(sliceMemoryGraph(clan(), threeChapters, 3), LAYOUT)
    const sectors = layout.sectors.map((sector) => sector.faction).sort()
    expect(sectors).toEqual(['灵溪宗'])
    // 段内两人的角度必须在同一段连续弧上。
    const members = layout.nodes.filter((node) => node.faction === '灵溪宗' && node.distance === 1)
    expect(members).toHaveLength(2)
    const sector = layout.sectors[0]!
    for (const node of members) {
      const angle = Math.atan2(node.y - LAYOUT.height / 2, node.x - LAYOUT.width / 2)
      expect(angle).toBeGreaterThanOrEqual(sector.startAngle - 0.7)
      expect(angle).toBeLessThanOrEqual(sector.endAngle + 0.7)
    }
  })
})

describe('按章重放与身份揭晓门', () => {
  const CHAPTERS_THREE = [
    { id: 'c1', index: 1, title: '第1章' },
    { id: 'c2', index: 2, title: '第2章' },
    { id: 'c3', index: 3, title: '第3章' },
  ]

  function staged() {
    return buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙')],
      relations: [relation('甲', '乙', '反目', {
        stages: [
          { ...citation('第1章'), type: '陌生' },
          { ...citation('第2章'), type: '师徒' },
          { ...citation('第3章'), type: '反目' },
        ],
      })],
    }))
  }

  it('读到第 N 章时关系显示的是当时那个说法，不是模型最后写的词', () => {
    const graph = staged()
    expect(sliceMemoryGraph(graph, CHAPTERS_THREE, 1).edges[0]?.relation).toBe('陌生')
    expect(sliceMemoryGraph(graph, CHAPTERS_THREE, 2).edges[0]?.relation).toBe('师徒')
    expect(sliceMemoryGraph(graph, CHAPTERS_THREE, 3).edges[0]?.relation).toBe('反目')
    // 阶段本身就是「到这一章为止发生了什么」，所以进度不到的阶段不能出现。
    expect(sliceMemoryGraph(graph, CHAPTERS_THREE, 2).edges[0]?.stages.map((stage) => stage.type))
      .toEqual(['陌生', '师徒'])
  })

  it('只有「这一章正好发生」的阶段才算本章变化', () => {
    expect(sliceMemoryGraph(staged(), CHAPTERS_THREE, 2).edges[0]?.changedNow).toBe(true)
    // 阶段只落在第 1 章的线，读到第 2 章时没有新变化。
    const once = buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙')],
      relations: [relation('甲', '乙', '师徒', { stages: [{ ...citation('第1章'), type: '师徒' }] })],
    }))
    expect(sliceMemoryGraph(once, CHAPTERS_THREE, 1).edges[0]?.changedNow).toBe(true)
    expect(sliceMemoryGraph(once, CHAPTERS_THREE, 2).edges[0]?.changedNow).toBe(false)
  })

  it('身份揭晓门：揭晓章之前标签用代称，连边上的名字一起换', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [
        character('顾清', { reveal: { alias: '黑衣人', source: citation('第3章') } }),
        character('顾远'),
      ],
      relations: [relation('顾清', '顾远', '父女')],
    }))
    const before = sliceMemoryGraph(graph, CHAPTERS_THREE, 2)
    expect(before.nodes.find((node) => node.id === '顾清')?.name).toBe('黑衣人')
    expect(before.edges[0]?.fromLabel).toBe('黑衣人')
    expect(before.edges[0]?.toLabel).toBe('顾远')
    const after = sliceMemoryGraph(graph, CHAPTERS_THREE, 3)
    expect(after.nodes.find((node) => node.id === '顾清')?.name).toBe('顾清')
    expect(after.edges[0]?.fromLabel).toBe('顾清')
  })

  it('同一对人物的新旧两条记录合成一条边，阶段并在一起', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙')],
      relations: [
        relation('甲', '乙', '师徒', { stages: [{ ...citation('第1章'), type: '师徒' }] }),
        relation('乙', '甲', '反目', { stages: [{ ...citation('第3章'), type: '反目' }] }),
      ],
    }))
    expect(graph.edges).toHaveLength(1)
    expect(sliceMemoryGraph(graph, CHAPTERS_THREE, 1).edges[0]?.relation).toBe('师徒')
    expect(sliceMemoryGraph(graph, CHAPTERS_THREE, 3).edges[0]?.relation).toBe('反目')
  })
})

describe('layoutMemoryGraph', () => {
  function sampleGraph() {
    return buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙'), character('丙')],
      relations: [
        relation('甲', '乙', '同门'),
        relation('甲', '丙', '师徒'),
        relation('乙', '丙', '宿敌'),
      ],
    }))
  }

  it('相同输入得到完全相同的输出', () => {
    const graph = sampleGraph()
    const first = layoutMemoryGraph(graph, LAYOUT)
    const second = layoutMemoryGraph(graph, LAYOUT)
    expect(second).toEqual(first)
    // 连重新构建一次图（同样的记忆）也必须落在同样的坐标上。
    expect(layoutMemoryGraph(sampleGraph(), LAYOUT)).toEqual(first)
  })

  it('坐标夹在 padding 内，且保留一位小数', () => {
    const layout = layoutMemoryGraph(sampleGraph(), LAYOUT)
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(LAYOUT.padding)
      expect(node.x).toBeLessThanOrEqual(LAYOUT.width - LAYOUT.padding)
      expect(node.y).toBeGreaterThanOrEqual(LAYOUT.padding)
      expect(node.y).toBeLessThanOrEqual(LAYOUT.height - LAYOUT.padding)
      expect(Math.round(node.x * 10)).toBeCloseTo(node.x * 10, 6)
      expect(Math.round(node.y * 10)).toBeCloseTo(node.y * 10, 6)
    }
    // 边的坐标直接用两端节点的坐标，不能自己再算一遍。
    for (const edge of layout.edges) {
      const from = layout.nodes.find((node) => node.id === edge.from)!
      const to = layout.nodes.find((node) => node.id === edge.to)!
      expect([edge.x1, edge.y1, edge.x2, edge.y2]).toEqual([from.x, from.y, to.x, to.y])
    }
  })

  it('以度数最高的人为中心分层：中心在正中，邻居落在内圈', () => {
    const layout = layoutMemoryGraph(sampleGraph(), LAYOUT)
    // 三个人的 degree 都是 2，按名字码点排：丙、乙、甲；第一个就是默认中心。
    expect(layout.nodes.map((node) => node.name)).toEqual(['丙', '乙', '甲'])
    const center = layout.nodes[0]!
    expect(center.distance).toBe(0)
    expect([center.x, center.y]).toEqual([LAYOUT.width / 2, LAYOUT.height / 2])
    // 其余两人与中心直接相连 → 距离 1，落在内圈而不是正中。
    for (const node of layout.nodes.slice(1)) {
      expect(node.distance).toBe(1)
      expect(node.x === center.x && node.y === center.y).toBe(false)
    }
  })

  it('传了中心就换人当中心，认别名也认', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲', { aliases: ['小甲'] }), character('乙'), character('丙')],
      relations: [relation('甲', '乙', '同门'), relation('乙', '丙', '师徒')],
    }))
    const byAlias = layoutMemoryGraph(graph, { ...LAYOUT, center: '小甲' })
    expect(byAlias.nodes.find((node) => node.distance === 0)?.id).toBe('甲')
    // 甲—乙相连、甲不认识丙，所以丙只能落在更外一圈。
    expect(byAlias.nodes.find((node) => node.id === '乙')?.distance).toBe(1)
    expect(byAlias.nodes.find((node) => node.id === '丙')?.distance).toBe(2)
  })

  it('单节点放中心，空图返回空数组', () => {
    const single = buildMemoryGraph(memoryFile({
      characters: [character('甲')],
      relations: [relation('甲', '甲', '执念')],
    }))
    const layout = layoutMemoryGraph(single, LAYOUT)
    expect(layout.nodes).toHaveLength(1)
    expect(layout.nodes[0]).toMatchObject({ x: LAYOUT.width / 2, y: LAYOUT.height / 2 })
    // 自环保留成一条边，但只画一个节点。
    expect(layout.edges).toHaveLength(1)
    expect(layout.edges[0]).toMatchObject({ x1: layout.nodes[0]!.x, x2: layout.nodes[0]!.x })

    expect(layoutMemoryGraph({ nodes: [], edges: [] }, LAYOUT)).toEqual({ nodes: [], edges: [], sectors: [] })
  })
})

describe('relationPath', () => {
  function chain() {
    return buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙'), character('丙'), character('丁')],
      relations: [
        relation('甲', '乙', '同门'),
        relation('乙', '丙', '师徒'),
        relation('丙', '丁', '敌对'),
      ],
    }))
  }

  it('给出最短的一串关系，端点对调也走同一条链', () => {
    const graph = chain()
    const forward = relationPath(graph, '甲', '丙')!
    expect(forward.nodes).toEqual(['甲', '乙', '丙'])
    expect(forward.edges).toHaveLength(2)
    // 端点对调走同一条链，方向反过来。
    const backward = relationPath(graph, '丙', '甲')!
    expect(backward.nodes).toEqual(['丙', '乙', '甲'])
    expect([...backward.edges].reverse()).toEqual(forward.edges)
    expect(relationPath(graph, '甲', '甲')).toEqual({ nodes: ['甲'], edges: [] })
  })

  it('走不到的人、图上没有的人都返回 null', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙'), character('孤')],
      relations: [relation('甲', '乙', '同门'), relation('孤', '孤', '执念')],
    }))
    expect(relationPath(graph, '甲', '孤')).toBeNull()
    expect(relationPath(graph, '甲', '无名')).toBeNull()
  })
})

describe('layoutMemoryGraphRings（多层同心环）', () => {
  function manyGraph(count: number) {
    const characters = Array.from({ length: count }, (_, index) => character(`人${index}`))
    const relations: AiMemoryRelation[] = []
    for (let index = 1; index < count; index += 1) relations.push(relation('人0', `人${index}`, '同门'))
    return buildMemoryGraph(memoryFile({ characters, relations }))
  }

  it('切片、聚焦与多环分组可以串接，边编号和最短链一致', () => {
    const members = ['甲', '乙', '丙', '丁'].map((name) => character(name, {
      faction: { name: '灵溪宗', source: citation('第1章') },
    }))
    const graph = sliceMemoryGraph(buildMemoryGraph(memoryFile({
      characters: members,
      relations: [relation('甲', '乙', '同门'), relation('甲', '丙', '同门'), relation('甲', '丁', '同门', { sources: [citation('第3章')] })],
    })), chapters(), 1)
    const focused = createMemoryGraphView(graph, { focusId: '甲' })
    const layout = layoutMemoryGraphRings(focused, { ...LAYOUT, center: '甲' })
    expect(layout.nodes.find((node) => node.distance === 0)?.id).toBe('甲')
    expect(layout.nodes.some((node) => node.id === '丁')).toBe(false)
    expect(layout.sectors.map((sector) => sector.faction)).toEqual(['灵溪宗'])
    expect(relationPath(focused, '乙', '丙')?.nodes).toEqual(['乙', '甲', '丙'])
    expect(layout.edges.map((edge) => edge.id)).toEqual([0, 1])
  })

  it('相同输入得到完全相同的输出', () => {
    const graph = manyGraph(30)
    const first = layoutMemoryGraphRings(graph, LAYOUT)
    expect(layoutMemoryGraphRings(graph, LAYOUT)).toEqual(first)
  })

  it('人多时向外扩出多个环，每环的容量按椭圆周长算', () => {
    const layout = layoutMemoryGraphRings(manyGraph(30), LAYOUT)
    expect(layout.nodes).toHaveLength(30)
    expect(layout.rings.length).toBeGreaterThan(1)
    // 环半径依次递增，外环装的人数不少于内环。
    for (let index = 1; index < layout.rings.length; index += 1) {
      const prev = layout.rings[index - 1]!
      const cur = layout.rings[index]!
      expect(cur.radiusX).toBeGreaterThan(prev.radiusX)
      expect(cur.count).toBeGreaterThanOrEqual(1)
    }
    expect(layout.rings.reduce((sum, ring) => sum + ring.count, 0)).toBe(29)
    expect(layout.nodes.filter((node) => node.distance === 0)).toHaveLength(1)
  })

  it('度数最高的人落在最内环，边缘人物落在外环', () => {
    const layout = layoutMemoryGraphRings(manyGraph(30), LAYOUT)
    const centerX = LAYOUT.width / 2
    const centerY = LAYOUT.height / 2
    const distance = (id: string) => {
      const node = layout.nodes.find((item) => item.id === id)!
      return Math.hypot(node.x - centerX, node.y - centerY)
    }
    // 人0（degree 29）必须比一个 degree 1 的边缘人物离圆心更近。
    expect(distance('人0')).toBeLessThan(distance('人20'))
  })

  it('坐标不越出 padding，边端点与节点坐标一致', () => {
    const layout = layoutMemoryGraphRings(manyGraph(24), LAYOUT)
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(LAYOUT.padding)
      expect(node.x).toBeLessThanOrEqual(LAYOUT.width - LAYOUT.padding)
      expect(node.y).toBeGreaterThanOrEqual(LAYOUT.padding)
      expect(node.y).toBeLessThanOrEqual(LAYOUT.height - LAYOUT.padding)
    }
    for (const edge of layout.edges) {
      const from = layout.nodes.find((node) => node.id === edge.from)!
      const to = layout.nodes.find((node) => node.id === edge.to)!
      expect([edge.x1, edge.y1, edge.x2, edge.y2]).toEqual([from.x, from.y, to.x, to.y])
    }
  })

  it('单节点放正中心、空图返回空数组', () => {
    const single = buildMemoryGraph(memoryFile({ characters: [character('甲')] }))
    const layout = layoutMemoryGraphRings(single, LAYOUT)
    expect(layout.nodes).toHaveLength(1)
    expect(layout.nodes[0]).toMatchObject({ x: LAYOUT.width / 2, y: LAYOUT.height / 2 })
    expect(layout.rings).toEqual([])
    expect(layoutMemoryGraphRings({ nodes: [], edges: [] }, LAYOUT)).toEqual({ nodes: [], edges: [], sectors: [], rings: [] })
  })
})

describe('memoryStatusGroups（图例分组）', () => {
  it('按 status 分组，数量多的在前，slot 与点的颜色一致', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [
        character('甲', { status: '主角' }),
        character('乙', { status: '主角' }),
        character('丙', { status: '配角' }),
        character('丁', { status: '' , role: '剑修' }),
      ],
    }))
    const groups = memoryStatusGroups(graph)
    // 同计数时按名字码点排序：剑(0x5251) < 配(0x914D)，所以「剑修」排在「配角」前。
    expect(groups.map((group) => group.label)).toEqual(['主角', '剑修', '配角'])
    expect(groups.map((group) => group.count)).toEqual([2, 1, 1])
    // slot 与节点上色用同一个哈希，图例颜色才能和点对得上。
    for (const group of groups) expect(group.slot).toBe(statusPaintSlot(group.label))
  })

  it('超过 maxGroups 时把长尾合并成「其他」', () => {
    const characters = ['甲', '乙', '丙', '丁', '戊', '己', '庚'].map((name, index) =>
      character(name, { status: `身份${index}` }),
    )
    const groups = memoryStatusGroups(buildMemoryGraph(memoryFile({ characters })), 4)
    expect(groups).toHaveLength(4)
    expect(groups[groups.length - 1]?.label).toBe('其他')
    // 计数守恒：所有分组加回来还是总人数。
    expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(7)
  })
})

describe('neighborhoodOf', () => {
  it('只返回直接邻居和相邻边', () => {
    const graph = buildMemoryGraph(memoryFile({
      characters: [character('甲'), character('乙'), character('丙')],
      relations: [relation('甲', '乙', '同门'), relation('乙', '丙', '师徒')],
    }))

    const near = neighborhoodOf(graph, '乙')
    expect([...near.nodes].sort()).toEqual(['丙', '甲'].sort())
    expect(near.edges.size).toBe(2)
    // 隔一层的丙和甲之间没有边，不该把它们的边也算进来。
    const far = neighborhoodOf(graph, '甲')
    expect([...far.nodes]).toEqual(['乙'])
    expect(far.edges.size).toBe(1)
    // 不存在的 id 不给任何东西。
    expect(neighborhoodOf(graph, '无名').nodes.size).toBe(0)

    const selfLoop = buildMemoryGraph(memoryFile({ relations: [relation('甲', '甲', '执念')] }))
    const selfNear = neighborhoodOf(selfLoop, '甲')
    expect(selfNear.edges.size).toBe(1)
    // 自环只说明「跟自己有关系」，邻居集合不包含自身，所以这里是空的。
    expect(selfNear.nodes.size).toBe(0)
  })
})

describe('statusPaintSlot', () => {
  it('同一个状态永远同一个槽位，槽位只有 4 个', () => {
    expect(statusPaintSlot('主角')).toBe(statusPaintSlot('主角'))
    expect(statusPaintSlot('')).toBe(0)
    for (const status of ['主角', '配角', '龙套', '反派', '主角']) {
      expect(statusPaintSlot(status)).toBeGreaterThanOrEqual(0)
      expect(statusPaintSlot(status)).toBeLessThanOrEqual(3)
    }
  })
})
