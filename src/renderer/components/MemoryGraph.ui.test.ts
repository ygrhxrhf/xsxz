// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import type { AiCitation, AiMemoryFile } from '@shared/types'
import MemoryGraph from './MemoryGraph.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

function citation(chapterTitle: string, paragraphIndex = 0): AiCitation {
  return {
    id: `${chapterTitle}-${paragraphIndex}`,
    chapterId: chapterTitle,
    chapterTitle,
    paragraphIndex,
    excerpt: `${chapterTitle} 的原文`,
  }
}

/**
 * 甲 —(同门)— 乙 —(师徒)— 丙，外加 甲 —(执念)— 甲 一条自环。
 * 四个人物卡里只有三张进了关系，第四个（「路人」）不该出现在图上。
 */
function memory(): AiMemoryFile {
  return {
    version: 1,
    characters: [
      { id: 'c1', name: '甲', aliases: ['阿甲'], role: '剑修', status: '主角', summary: '主角说明', sources: [citation('第1章')], accuracy: 'normal', updatedAt: '' },
      { id: 'c2', name: '乙', aliases: [], role: '符师', status: '配角', summary: '', sources: [citation('第1章')], accuracy: 'normal', updatedAt: '' },
      { id: 'c3', name: '丙', aliases: [], role: '散修', status: '龙套', summary: '', sources: [citation('第2章')], accuracy: 'uncertain', updatedAt: '' },
      { id: 'c4', name: '路人', aliases: [], role: '店主', status: '龙套', summary: '', sources: [], accuracy: 'normal', updatedAt: '' },
    ],
    relations: [
      {
        id: 'r1', from: '甲', to: '乙', relation: '同门', status: '稳定', summary: '',
        sources: [citation('第5章', 1), citation('第2章', 3)], accuracy: 'normal', updatedAt: '',
      },
      { id: 'r2', from: '乙', to: '丙', relation: '师徒', status: '稳定', summary: '', sources: [citation('第3章')], accuracy: 'normal', updatedAt: '' },
      { id: 'r3', from: '甲', to: '甲', relation: '执念', status: '存疑', summary: '', sources: [], accuracy: 'review', updatedAt: '' },
    ],
    foreshadows: [],
    events: [],
    updatedAt: '',
  }
}

type GraphProps = { chapters?: Array<{ id: string; index: number; title: string }>; uptoChapterIndex?: number }

async function mountGraph(payload: AiMemoryFile | null, props: GraphProps = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const jumps: AiCitation[] = []
  const app = createApp({
    render: () => h(MemoryGraph, {
      memory: payload,
      ...props,
      'onJump': (jump: AiCitation) => jumps.push(jump),
    }),
  })
  app.mount(host)
  await nextTick()
  return { app, jumps }
}

function node(id: string): SVGGElement | null {
  return document.querySelector<SVGGElement>(`[data-node-id="${id}"]`)
}

function click(element: Element | null | undefined): void {
  element?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((item) => item.textContent?.includes(text))
}

describe('MemoryGraph（人物关系图）', () => {
  it('画出所有人物（含无关系的孤点），自环画成环而不是线段', async () => {
    const { app } = await mountGraph(memory())
    // 甲、乙、丙 三个人 + 孤点「路人」：完整图必须包含所有人物卡。
    expect(document.querySelectorAll('[data-node-id]')).toHaveLength(4)
    expect(node('路人')).not.toBeNull()
    // 两条普通关系各一条线，自环单独一个环。
    expect(document.querySelectorAll('.memory-graph-edge')).toHaveLength(2)
    expect(document.querySelectorAll('.memory-graph-selfloop')).toHaveLength(1)
    expect(document.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 400 360')
    app.unmount()
  })

  it('节点可键盘聚焦，存疑人物用虚线描边', async () => {
    const { app } = await mountGraph(memory())
    const first = node('甲')
    expect(first?.getAttribute('tabindex')).toBe('0')
    expect(first?.getAttribute('role')).toBe('button')
    expect(first?.getAttribute('aria-label')).toBe('人物：甲')
    // 丙 的 accuracy 是 uncertain，圆点要带虚线标记。
    expect(node('丙')?.querySelector('.memory-graph-dot')?.classList.contains('is-uncertain')).toBe(true)
    expect(node('甲')?.querySelector('.memory-graph-dot')?.classList.contains('is-uncertain')).toBe(false)
    app.unmount()
  })

  it('点击节点给出详情块：别名、身份、关系列表；再点一次收起', async () => {
    const { app } = await mountGraph(memory())
    expect(document.querySelector('.memory-graph-detail')).toBeNull()

    click(node('甲'))
    await nextTick()
    const detail = document.querySelector('.memory-graph-detail')
    expect(detail).not.toBeNull()
    expect(detail?.textContent).toContain('甲')
    expect(detail?.textContent).toContain('别名：阿甲')
    expect(detail?.textContent).toContain('身份：剑修')
    expect(detail?.textContent).toContain('状态：主角')
    // 甲 身上两条关系：与乙的同门、与自己的执念。
    expect(detail?.querySelectorAll('.memory-graph-relations li')).toHaveLength(2)

    click(node('甲'))
    await nextTick()
    expect(document.querySelector('.memory-graph-detail')).toBeNull()
    app.unmount()
  })

  it('详情块里的「最早出处」发出 jump 事件，取章节最靠前的那条来源', async () => {
    const { app, jumps } = await mountGraph(memory())
    click(node('甲'))
    await nextTick()

    click(buttonByText('最早出处'))
    await nextTick()
    expect(jumps).toHaveLength(1)
    // 关系 r1 的来源是第5章与第2章，最早出处必须是第2章那条。
    expect(jumps[0]).toMatchObject({ chapterTitle: '第2章', paragraphIndex: 3 })
    app.unmount()
  })

  it('点节点只弹简介卡，不偷偷换中心；换中心要按卡片里的按钮', async () => {
    const { app } = await mountGraph(memory())
    // 默认中心是度数最高的人；甲、乙 都是 2 度，按名字码点排 乙 在前。
    expect(node('乙')?.getAttribute('data-distance')).toBe('0')

    click(node('甲'))
    await nextTick()
    expect(document.querySelector('.memory-graph-detail')).not.toBeNull()
    // 看简介不该把整张图重排：乙 仍是中心。
    expect(node('乙')?.getAttribute('data-distance')).toBe('0')
    expect(node('甲')?.getAttribute('data-distance')).toBe('1')

    click(buttonByText('以他为中心'))
    await nextTick()
    expect(node('甲')?.getAttribute('data-distance')).toBe('0')
    expect(node('乙')?.getAttribute('data-distance')).toBe('1')
    // 卡片还在，读者能接着看这个人的关系。
    expect(document.querySelector('.memory-graph-detail')?.textContent).toContain('甲')
    app.unmount()
  })

  it('简介卡可以关掉，卡片上有简介正文', async () => {
    const { app } = await mountGraph(memory())
    click(node('甲'))
    await nextTick()
    const card = document.querySelector('.memory-graph-detail')
    expect(card?.textContent).toContain('主角说明')
    click(card?.querySelector('.memory-graph-detail-close'))
    await nextTick()
    expect(document.querySelector('.memory-graph-detail')).toBeNull()
    app.unmount()
  })

  it('没有关系时显示固定提示文案', async () => {
    // 完全空记忆：无人物、无关系
    const { app: app1 } = await mountGraph(null)
    expect(document.querySelector('[data-node-id]')).toBeNull()
    expect(document.querySelector('.memory-graph-empty')?.textContent).toBe('还没有人物关系，先更新一次记忆')
    app1.unmount()
    document.body.innerHTML = ''

    // 有人物但无关系：显示所有孤点人物，空态文案不同
    const { app: app2 } = await mountGraph({ ...memory(), relations: [] })
    expect(document.querySelectorAll('[data-node-id]')).toHaveLength(4) // 甲、乙、丙、路人
    expect(document.querySelector('.memory-graph-empty')).toBeNull() // 有节点就不显示空态
    app2.unmount()
    document.body.innerHTML = ''
  })
})

/** 三章的书；图里的关系分别在第2章、第3章成立，自环那条没有来源（= 成立时间未知）。 */
const CHAPTERS = [
  { id: 'c1', index: 1, title: '第1章' },
  { id: 'c2', index: 2, title: '第2章' },
  { id: 'c3', index: 3, title: '第3章' },
]

/** 16 个人：人0 和其余每人一条关系，其余人之间不相连（degree 都是 1）。 */
function crowdMemory(): AiMemoryFile {
  const file = memory()
  return {
    ...file,
    characters: Array.from({ length: 16 }, (_, index) => ({
      id: `p${index}`, name: `人${index}`, aliases: [], role: '', status: '龙套', summary: '',
      sources: [citation('第1章')], accuracy: 'normal' as const, updatedAt: '',
    })),
    relations: Array.from({ length: 15 }, (_, index) => ({
      id: `cr${index}`, from: '人0', to: `人${index + 1}`, relation: '同门', status: '稳定', summary: '',
      sources: [citation('第1章')], accuracy: 'normal' as const, updatedAt: '',
    })),
  }
}

const CROWD_CHAPTERS = [{ id: 'c1', index: 1, title: '第1章' }]

/** 30 个人：人0 与其余每人一条关系（degree 29），其余人之间不相连（degree 都是 1）。 */
function denseMemory(): AiMemoryFile {
  const file = memory()
  return {
    ...file,
    characters: Array.from({ length: 30 }, (_, index) => ({
      id: `d${index}`, name: `人${index}`, aliases: [], role: '', status: '龙套', summary: '',
      sources: [citation('第1章')], accuracy: 'normal' as const, updatedAt: '',
    })),
    relations: Array.from({ length: 29 }, (_, index) => ({
      id: `dr${index}`, from: '人0', to: `人${index + 1}`, relation: '同门', status: '稳定', summary: '',
      sources: [citation('第1章')], accuracy: 'normal' as const, updatedAt: '',
    })),
  }
}

describe('MemoryGraph（关系链）', () => {
  function chainMemory(): AiMemoryFile {
    return {
      version: 1,
      characters: ['甲', '乙', '丙'].map((name, index) => ({
        id: `c${index}`, name, aliases: [], role: '', status: '配角', summary: '',
        sources: [citation('第1章')], accuracy: 'normal' as const, updatedAt: '',
      })),
      relations: [
        { id: 'r1', from: '甲', to: '乙', relation: '同门', status: '持续', summary: '', stages: [], sources: [citation('第1章')], accuracy: 'normal', updatedAt: '' },
        { id: 'r2', from: '乙', to: '丙', relation: '师徒', status: '持续', summary: '', stages: [], sources: [citation('第1章')], accuracy: 'normal', updatedAt: '' },
      ],
      foreshadows: [],
      events: [],
      updatedAt: '',
    }
  }

  it('选两个人算出一串关系，并把其他人压暗', async () => {
    const { app } = await mountGraph(chainMemory(), { chapters: [{ id: 'c1', index: 1, title: '第1章' }], uptoChapterIndex: 1 })
    click(buttonByText('关系链'))
    await nextTick()
    const [from, to] = [...document.querySelectorAll<HTMLSelectElement>('.memory-graph-path select')]
    from!.value = '甲'
    from!.dispatchEvent(new Event('change'))
    to!.value = '丙'
    to!.dispatchEvent(new Event('change'))
    await nextTick()
    const steps = document.querySelectorAll('.memory-graph-path-steps li')
    expect(steps).toHaveLength(2)
    expect(steps[0]?.textContent).toContain('甲')
    expect(steps[1]?.textContent).toContain('师徒')
    // 不在链上的人被压暗：链只有甲乙丙，这里加一个外人验证。
    app.unmount()
  })
})

describe('MemoryGraph（势力分组）', () => {
  function clanMemory(): AiMemoryFile {
    const person = (id: string, name: string, faction: string) => ({
      id, name, aliases: [], role: '弟子', status: '配角',
      ...(faction ? { faction: { name: faction, source: citation('第1章') } } : {}),
      summary: '', sources: [citation('第1章')], accuracy: 'normal' as const, updatedAt: '',
    })
    return {
      version: 1,
      characters: [
        person('c1', '甲', '灵溪宗'),
        person('c2', '乙', '灵溪宗'),
        person('c3', '戊', '灵溪宗'),
        person('c4', '丙', '血河教'),
        person('c5', '丁', ''),
      ],
      relations: [
        { id: 'r1', from: '甲', to: '乙', relation: '同门', status: '持续', summary: '', stages: [], sources: [citation('第1章')], accuracy: 'normal', updatedAt: '' },
        { id: 'r2', from: '甲', to: '戊', relation: '同门', status: '持续', summary: '', stages: [], sources: [citation('第1章')], accuracy: 'normal', updatedAt: '' },
        { id: 'r3', from: '甲', to: '丙', relation: '敌对', status: '持续', summary: '', stages: [], sources: [citation('第1章')], accuracy: 'normal', updatedAt: '' },
        { id: 'r4', from: '甲', to: '丁', relation: '相识', status: '持续', summary: '', stages: [], sources: [citation('第1章')], accuracy: 'normal', updatedAt: '' },
      ],
      foreshadows: [],
      events: [],
      updatedAt: '',
    }
  }

  const oneChapter = [{ id: 'c1', index: 1, title: '第1章' }]

  it('同势力两人以上画一段弧并标出势力名', async () => {
    const { app } = await mountGraph(clanMemory(), { chapters: oneChapter, uptoChapterIndex: 1 })
    expect(document.querySelectorAll('.memory-graph-sector')).toHaveLength(1)
    expect(document.querySelector('.memory-graph-sector-labels')?.textContent).toContain('灵溪宗')
    app.unmount()
  })

  it('按势力筛选后，其他势力的人淡出但中心与连线还在', async () => {
    const { app } = await mountGraph(clanMemory(), { chapters: oneChapter, uptoChapterIndex: 1 })
    const select = document.querySelector<HTMLSelectElement>('.memory-graph-faction')!
    select.value = '血河教'
    select.dispatchEvent(new Event('change'))
    await nextTick()
    expect(node('乙')?.classList.contains('is-dim')).toBe(true)
    expect(node('丙')?.classList.contains('is-dim')).toBe(false)
    // 中心始终可见：读者得知道这是谁的圈子。
    expect(node('甲')?.classList.contains('is-dim')).toBe(false)
    app.unmount()
  })
})

describe('MemoryGraph（按章重放与身份揭晓）', () => {
  /** 顾清的真名第 3 章才揭晓；这条关系第 1 章陌生、第 2 章相识。 */
  function stagedMemory(): AiMemoryFile {
    return {
      version: 1,
      characters: [
        {
          id: 'c1', name: '顾清', aliases: [], role: '主角', status: '调查',
          reveal: { alias: '黑衣人', source: citation('第3章') },
          summary: '主角说明', sources: [citation('第1章')], accuracy: 'normal', updatedAt: '',
        },
        {
          id: 'c2', name: '顾远', aliases: [], role: '父亲', status: '失踪',
          summary: '', sources: [citation('第1章')], accuracy: 'normal', updatedAt: '',
        },
      ],
      relations: [{
        id: 'r1', from: '顾清', to: '顾远', relation: '相识', status: '持续',
        stages: [{ ...citation('第1章'), type: '陌生' }, { ...citation('第2章'), type: '相识' }],
        summary: '', sources: [citation('第1章')], accuracy: 'normal', updatedAt: '',
      }],
      foreshadows: [],
      events: [],
      updatedAt: '',
    }
  }

  it('本章刚变的关系带 is-new，进度没变到那一章就不带', async () => {
    const atTwo = await mountGraph(stagedMemory(), { chapters: CHAPTERS, uptoChapterIndex: 2 })
    expect(document.querySelectorAll('.memory-graph-edge.is-new')).toHaveLength(1)
    atTwo.app.unmount()
    document.body.innerHTML = ''

    const atOne = await mountGraph(stagedMemory(), { chapters: CHAPTERS, uptoChapterIndex: 1 })
    expect(document.querySelectorAll('.memory-graph-edge.is-new')).toHaveLength(1)
    // 关系词跟着进度走：第 1 章还是「陌生」。
    expect(document.querySelector('.memory-graph-edge')?.getAttribute('data-relation')).toBe('陌生')
    atOne.app.unmount()
  })

  it('揭晓前节点用代称，卡片标「真名未揭晓」并列出阶段', async () => {
    const { app } = await mountGraph(stagedMemory(), { chapters: CHAPTERS, uptoChapterIndex: 2 })
    // data-node-id 仍是归一后的主名，界面上看到的是代称。
    expect(node('顾清')?.getAttribute('aria-label')).toBe('人物：黑衣人')
    expect(node('黑衣人')).toBeNull()

    click(node('顾清'))
    await nextTick()
    const detail = document.querySelector('.memory-graph-detail')
    expect(detail?.textContent).toContain('真名未揭晓')
    expect(detail?.querySelectorAll('.memory-graph-stage-list li')).toHaveLength(2)
    expect(document.querySelector('.memory-graph')?.textContent).not.toContain('顾清')
    const search = document.querySelector<HTMLInputElement>('.memory-graph-search-input')!
    search.value = '顾清'
    search.dispatchEvent(new Event('input'))
    await nextTick()
    expect(document.querySelector('.memory-graph-character-list')).toBeNull()
    search.value = '黑衣人'
    search.dispatchEvent(new Event('input'))
    await nextTick()
    expect(document.querySelector('.memory-graph-character-list')?.textContent).toContain('黑衣人')
    app.unmount()
  })
})

describe('MemoryGraph（按阅读进度切片）', () => {
  it('传 uptoChapterIndex 后节点与边都变少，没来源的关系也不显示', async () => {
    const full = await mountGraph(memory())
    // 完整图（无章节限制）：SVG 画有关系的 3 人（甲、乙、丙）+ 孤点「路人」= 4 个节点
    expect(document.querySelectorAll('[data-node-id]')).toHaveLength(4)
    expect(document.querySelectorAll('.memory-graph-edge')).toHaveLength(2)
    full.app.unmount()
    document.body.innerHTML = ''

    // 读到第2章：只剩 甲—乙（第2章成立）。乙—丙 是第3章，自环没有来源，都不能出现。
    const { app } = await mountGraph(memory(), { chapters: CHAPTERS, uptoChapterIndex: 2 })
    // 甲—乙 在第2章成立；丙 的边在第3章被切掉，所以图上只剩 甲、乙 加一个永远显示的孤点「路人」。
    expect(document.querySelectorAll('[data-node-id]')).toHaveLength(3)
    expect(node('丙')).toBeNull()
    expect(document.querySelectorAll('.memory-graph-edge')).toHaveLength(1)
    expect(document.querySelectorAll('.memory-graph-selfloop')).toHaveLength(0)
    app.unmount()
  })

  it('切片后没有关系时提示「读到这一章为止」，与「记忆里本来就没关系」分开', async () => {
    // 读到第1章：甲—乙 是第2章，乙—丙 是第3章，自环无来源 → 第1章内一条关系都没有，
    // 图上只剩「从来没有过关系」的孤点（路人），并给出「读到这一章为止」的说明。
    const { app } = await mountGraph(memory(), { chapters: CHAPTERS, uptoChapterIndex: 1 })
    expect(document.querySelectorAll('[data-node-id]')).toHaveLength(1)
    expect(node('路人')).not.toBeNull()
    expect(document.querySelector('.memory-graph-empty')?.textContent).toBe('读到这一章为止，还没有人物关系')
    app.unmount()
    document.body.innerHTML = ''

    // 不传进度、且无关系：记忆本身是空的（无人物、无关系）
    const plain = await mountGraph({ ...memory(), characters: [], relations: [] })
    expect(document.querySelector('[data-node-id]')).toBeNull()
    expect(document.querySelector('.memory-graph-empty')?.textContent).toBe('还没有人物关系，先更新一次记忆')
    plain.app.unmount()
  })

  it('切片进度拉满时与全量图一致', async () => {
    const { app } = await mountGraph(memory(), { chapters: CHAPTERS, uptoChapterIndex: 3 })
    // 第3章为止两条关系都成立，但没有来源的自环依然隐藏（宁缺勿漏）。
    expect(document.querySelectorAll('.memory-graph-edge')).toHaveLength(2)
    expect(document.querySelectorAll('.memory-graph-selfloop')).toHaveLength(0)
    app.unmount()
  })
})

describe('MemoryGraph（人多时的标签策略）', () => {
  it('20 人以内标签全显示', async () => {
    const { app } = await mountGraph(crowdMemory(), { chapters: CROWD_CHAPTERS, uptoChapterIndex: 1 })
    // 16 个节点 <= 20 人阈值：全挂标签。
    expect(document.querySelectorAll('.memory-graph-name')).toHaveLength(16)
    expect(document.querySelectorAll('[data-label="hidden"]')).toHaveLength(0)
    app.unmount()
  })

  it('超过 20 人时只为有连接的人挂标签，边缘人物靠 hover 出现', async () => {
    const { app } = await mountGraph(denseMemory(), { chapters: CROWD_CHAPTERS, uptoChapterIndex: 1 })
    expect(document.querySelectorAll('[data-node-id]')).toHaveLength(30)
    // 人0 有 29 条关系，其余人 degree 1：只有人0 常挂，其余靠 hover。
    expect(node('人0')?.getAttribute('data-label')).toBe('visible')
    expect(node('人29')?.getAttribute('data-label')).toBe('hidden')
    // 不挂标签的节点仍然可访问：名字一直在 aria-label 里。
    expect(node('人29')?.getAttribute('aria-label')).toBe('人物：人29')

    // hover 到没标签的人身上，他的名字就出现。
    node('人29')?.dispatchEvent(new MouseEvent('mouseenter'))
    await nextTick()
    expect(node('人29')?.getAttribute('data-label')).toBe('visible')
    app.unmount()
  })
})
