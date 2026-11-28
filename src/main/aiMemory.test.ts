import { describe, expect, it } from 'vitest'
import { applyAiMemoryExtraction, buildAiMemoryCandidates } from './aiMemory'
import { isAiMemoryFile } from './library'

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { characters: [], relations: [], foreshadows: [], events: [], reviewDecisions: [], ...overrides }
}

const BODY = `${'甲'.repeat(73)}第一段。\n\n${'乙'.repeat(170)}第二段。\n\n${'丙'.repeat(91)}第三段。`

describe('memory evidence candidates', () => {
  it('partitions all normalized chapter text into stable 80–160 code-point citations', () => {
    const candidates = buildAiMemoryCandidates('c0001', '第一章', BODY)
    expect(candidates.length).toBeGreaterThan(1)
    expect(candidates.every((item) => Array.from(item.excerpt).length >= 80 && Array.from(item.excerpt).length <= 160)).toBe(true)
    expect(candidates.map((item) => item.text).join('')).toBe(BODY)
    expect(candidates.every((item) => item.chapterId === 'c0001' && item.chapterTitle === '第一章')).toBe(true)
    expect(new Set(candidates.map((item) => item.id)).size).toBe(candidates.length)
    expect(buildAiMemoryCandidates('c0001', '第一章', BODY)).toEqual(candidates)
  })

  it.each([
    [80, [80]],
    [160, [160]],
    [161, [81, 80]],
    [320, [160, 160]],
    [321, [107, 107, 107]],
  ])('balances %i Unicode characters without invalid chunk lengths', (count, expected) => {
    expect(buildAiMemoryCandidates('c-edge', '边界章', '😀'.repeat(count))
      .map((item) => Array.from(item.excerpt).length)).toEqual(expected)
  })

  it('counts surrogate pairs as one character and omits chapters too short for a valid citation', () => {
    expect(buildAiMemoryCandidates('c0003', '短章', '短'.repeat(79))).toEqual([])
  })

  it('候选段号就是阅读器渲染出来的段号', () => {
    // 渲染规则：body.split(/\n{2,}/).filter(Boolean)，见 useTts.splitIntoParagraphs。
    const spaced = `\n\n   \n\n${'甲'.repeat(120)}第一段。`
    expect(spaced.split(/\n{2,}/).filter(Boolean)).toEqual(['   ', `${'甲'.repeat(120)}第一段。`])
    expect(buildAiMemoryCandidates('c0001', '第一章', spaced)[0]?.paragraphIndex).toBe(1)
    // \r\n\r\n 在渲染层不构成空行，整块仍是第 0 段。
    const crlf = `${'甲'.repeat(60)}\r\n\r\n${'乙'.repeat(60)}第二段。`
    expect(crlf.split(/\n{2,}/).filter(Boolean)).toHaveLength(1)
    expect(buildAiMemoryCandidates('c0002', '第二章', crlf).every((item) => item.paragraphIndex === 0)).toBe(true)
  })
})

describe('strict memory extraction whitelist and merge', () => {
  const candidates = buildAiMemoryCandidates('c0001', '第一章', BODY)
  const first = candidates[0]!
  const second = candidates[1]!

  it('resolves all four memory kinds only through request-local citation ids', () => {
    const result = applyAiMemoryExtraction(null, raw({
      characters: [{ name: '顾清', aliases: ['阿清'], role: '主角', status: '调查中', summary: '顾清返回旧宅。', citationIds: [first.id] }],
      relations: [{ from: '顾清', to: '顾远', relation: '父女', status: '失联', summary: '父亲失踪。', citationIds: [first.id] }],
      foreshadows: [{ desc: '旧账册', status: 'open', summary: '账册尚未找到。', citationIds: [second.id] }],
      events: [{ title: '返回旧宅', participants: ['顾清'], result: '开始调查', summary: '顾清开始调查。', citationIds: [first.id, second.id] }],
    }), candidates, { uptoChapterId: 'c0001', updatedAt: '2026-01-01T00:00:00.000Z' })
    expect(result.memory.characters).toHaveLength(1)
    expect(result.memory.relations).toHaveLength(1)
    expect(result.memory.foreshadows).toHaveLength(1)
    expect(result.memory.events).toHaveLength(1)
    expect(result.memory.events[0]?.sources.map((item) => item.id)).toEqual([first.id, second.id])
    expect(result.memory.events[0]?.sources[0]).not.toHaveProperty('text')
    expect(result.memory.uptoChapterId).toBe('c0001')
    expect(isAiMemoryFile(result.memory)).toBe(true)
    expect(result.changedItems).toBe(4)
  })

  it('rejects duplicate candidate ids before resolving model references', () => {
    expect(() => applyAiMemoryExtraction(null, raw(), [first, { ...second, id: first.id }]))
      .toThrow('记忆候选来源 ID 重复，原有记忆未改变')
  })

  it('rejects an item with any unknown citation but keeps independently valid items', () => {
    const result = applyAiMemoryExtraction(null, raw({
      characters: [
        { name: '虚构者', aliases: [], role: '未知', status: '未知', summary: '无真实来源。', citationIds: ['ev-fake'] },
        { name: '顾清', aliases: [], role: '主角', status: '调查中', summary: '有真实来源。', citationIds: [first.id] },
      ],
    }), candidates)
    expect(result.memory.characters.map((item) => item.name)).toEqual(['顾清'])
    expect(result.acceptedItems).toBe(1)
    expect(result.rejectedItems).toBe(1)
  })

  it('fails the entire extraction when every returned entry has an invalid source', () => {
    expect(() => applyAiMemoryExtraction(null, raw({
      events: [{ title: '虚构事件', participants: [], result: '无', summary: '无真实来源。', citationIds: ['ev-unread-p1'] }],
    }), candidates)).toThrow('模型返回的记忆来源均无效，原有记忆未改变')
  })

  it('缺摘要/别名/身份的关系与人物照样收下，用自身字段兜底而不是丢条', () => {
    const result = applyAiMemoryExtraction(null, raw({
      characters: [{ name: '顾清', citationIds: [first.id] }],
      relations: [{ from: '顾清', relation: '父女', citationIds: [first.id] }],
    }), candidates)
    // 关系少了 to，画不出边，仍然要丢——但人物不缺字段，不该丢。
    expect(result.memory.characters).toHaveLength(1)
    expect(result.memory.characters[0]).toMatchObject({ name: '顾清', aliases: [], role: '', status: '' })
    expect(result.memory.relations).toHaveLength(0)
    expect(result.rejectedItems).toBe(1)

    const loose = applyAiMemoryExtraction(null, raw({
      characters: [{ name: '王林', role: '修士', status: '主角', citationIds: [first.id] }],
      relations: [{ from: '王林', to: '王浩', relation: '同门', citationIds: [first.id] }],
    }), candidates)
    expect(loose.rejectedItems).toBe(0)
    expect(loose.memory.characters[0]?.summary).toBe('修士 · 主角')
    expect(loose.memory.relations[0]?.summary).toBe('王林 · 王浩 · 同门')
  })

  it('关系阶段按章节落成 stages，当前说法取最后一段', () => {
    const result = applyAiMemoryExtraction(null, raw({
      relations: [{
        from: '顾清', to: '顾远', relation: '陌生', status: '持续',
        stages: [
          { type: '陌生', citationId: first.id },
          { type: '父女', citationId: second.id },
        ],
        summary: '两人关系从陌生到确认父女。', citationIds: [first.id, second.id],
      }],
    }), candidates)
    const relation = result.memory.relations[0]!
    expect(relation.relation).toBe('父女')
    expect(relation.stages?.map((stage) => stage.type)).toEqual(['陌生', '父女'])
    expect(relation.stages?.[0]?.chapterId).toBe('c0001')
    // 阶段是章节安全的：每段都带自己的出处，界面才能按进度重放。
    expect(relation.stages?.every((stage) => stage.id && stage.excerpt)).toBe(true)
    expect(isAiMemoryFile(result.memory)).toBe(true)
  })

  it('阶段里引用无效的那一段被跳过，其余照常收下', () => {
    const result = applyAiMemoryExtraction(null, raw({
      relations: [{
        from: '顾清', to: '顾远', relation: '父女', status: '持续',
        stages: [{ type: '陌生', citationId: 'ev-fake' }, { type: '父女', citationId: first.id }],
        summary: '', citationIds: [first.id],
      }],
    }), candidates)
    expect(result.memory.relations[0]?.stages?.map((stage) => stage.type)).toEqual(['父女'])
  })

  it('人物真名揭晓门：解析成功、缺证据时丢弃但保留人物', () => {
    const result = applyAiMemoryExtraction(null, raw({
      characters: [
        { name: '顾清', aliases: [], role: '主角', status: '调查', reveal: { alias: '黑衣人', citationId: first.id }, citationIds: [first.id] },
        { name: '顾远', aliases: [], role: '父亲', status: '失踪', reveal: { alias: '蒙面人', citationId: 'ev-fake' }, citationIds: [second.id] },
      ],
    }), candidates)
    expect(result.memory.characters[0]?.reveal).toMatchObject({ alias: '黑衣人', source: { chapterId: 'c0001' } })
    expect(result.memory.characters[1]?.reveal).toBeUndefined()
    expect(result.memory.characters[1]?.name).toBe('顾远')
    expect(isAiMemoryFile(result.memory)).toBe(true)
  })

  it('所属势力带章节出处，后续轮次没提时保留旧的', () => {
    const round1 = applyAiMemoryExtraction(null, raw({
      characters: [{ name: '王林', aliases: [], role: '修士', status: '外门弟子', faction: { name: '恒岳派', citationId: first.id }, citationIds: [first.id] }],
    }), candidates, { updatedAt: '2026-01-01T00:00:00.000Z' })
    expect(round1.memory.characters[0]?.faction).toMatchObject({ name: '恒岳派', source: { chapterId: 'c0001' } })
    const round2 = applyAiMemoryExtraction(round1.memory, raw({
      characters: [{ name: '王林', aliases: [], role: '修士', status: '内门弟子', summary: '升入内门。', citationIds: [second.id] }],
    }), candidates, { updatedAt: '2026-01-02T00:00:00.000Z' })
    expect(round2.memory.characters[0]?.faction?.name).toBe('恒岳派')
    expect(round2.memory.characters[0]?.status).toBe('内门弟子')
    expect(isAiMemoryFile(round2.memory)).toBe(true)
  })

  it('两轮抽取的阶段取并集去重，已确定的揭晓门不被空轮次抹掉', () => {
    const firstRound = applyAiMemoryExtraction(null, raw({
      characters: [{ name: '顾清', aliases: [], role: '主角', status: '调查', reveal: { alias: '黑衣人', citationId: first.id }, citationIds: [first.id] }],
      relations: [{ from: '顾清', to: '顾远', relation: '陌生', status: '持续', stages: [{ type: '陌生', citationId: first.id }], summary: '', citationIds: [first.id] }],
    }), candidates, { updatedAt: '2026-01-01T00:00:00.000Z' })
    const secondRound = applyAiMemoryExtraction(firstRound.memory, raw({
      characters: [{ name: '顾清', aliases: [], role: '主角', status: '调查', summary: '补充说明。', citationIds: [second.id] }],
      relations: [{ from: '顾清', to: '顾远', relation: '父女', status: '持续', stages: [{ type: '父女', citationId: second.id }], summary: '确认父女。', citationIds: [second.id] }],
    }), candidates, { updatedAt: '2026-01-02T00:00:00.000Z' })
    expect(secondRound.memory.characters[0]?.reveal?.alias).toBe('黑衣人')
    expect(secondRound.memory.relations[0]?.stages?.map((stage) => stage.type)).toEqual(['陌生', '父女'])
  })

  it('merges same-key duplicates locally, preserves the first stable id and unions real sources', () => {
    const result = applyAiMemoryExtraction(null, raw({
      characters: [
        { name: ' 顾清 ', aliases: ['阿清'], role: '主角', status: '归来', summary: '先归来。', citationIds: [first.id] },
        { name: '顾清', aliases: ['清姐'], role: '主角', status: '调查', summary: '后调查。', citationIds: [second.id] },
      ],
    }), candidates, { updatedAt: '2026-01-01T00:00:00.000Z' })
    expect(result.memory.characters).toHaveLength(1)
    expect(result.memory.characters[0]?.id).toContain('character-')
    expect(result.memory.characters[0]?.sources.map((item) => item.id)).toEqual([first.id, second.id])
    expect(result.memory.characters[0]?.aliases).toEqual(['阿清', '清姐'])
    expect(result.memory.characters[0]?.summary).toBe('后调查。')
    expect(result.changedItems).toBe(1)
  })

  it('does not count a semantically identical merge as changed or rewrite its timestamp', () => {
    const extraction = raw({
      characters: [{ name: '顾清', aliases: [], role: '主角', status: '归来', summary: '旧摘要。', citationIds: [first.id] }],
    })
    const initial = applyAiMemoryExtraction(null, extraction, candidates, {
      updatedAt: '2026-01-01T00:00:00.000Z',
    }).memory
    const repeated = applyAiMemoryExtraction(initial, extraction, candidates, {
      updatedAt: '2026-02-01T00:00:00.000Z',
    })
    expect(repeated.changedItems).toBe(0)
    expect(repeated.memory.characters[0]?.updatedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('does not let ordinary model items overwrite review or uncertain accuracy', () => {
    const initial = applyAiMemoryExtraction(null, raw({
      characters: [{ name: '顾清', aliases: [], role: '主角', status: '归来', summary: '旧摘要。', citationIds: [first.id] }],
    }), candidates).memory
    initial.characters[0]!.accuracy = 'review'
    const reviewed = applyAiMemoryExtraction(initial, raw({
      characters: [{ name: '顾清', aliases: [], role: '主角', status: '调查', summary: '新摘要。', citationIds: [second.id] }],
    }), candidates)
    expect(reviewed.memory.characters[0]?.accuracy).toBe('review')
    initial.characters[0]!.accuracy = 'uncertain'
    const uncertain = applyAiMemoryExtraction(initial, raw({
      characters: [{ name: '顾清', aliases: [], role: '主角', status: '调查', summary: '新摘要。', citationIds: [second.id] }],
    }), candidates)
    expect(uncertain.memory.characters[0]?.accuracy).toBe('uncertain')
  })

  it('accepts review decisions only for the explicit review whitelist', () => {
    const initial = applyAiMemoryExtraction(null, raw({
      characters: [{ name: '顾清', aliases: [], role: '主角', status: '归来', summary: '旧摘要。', citationIds: [first.id] }],
    }), candidates).memory
    const id = initial.characters[0]!.id
    initial.characters[0]!.accuracy = 'review'
    const confirmed = applyAiMemoryExtraction(initial, raw({
      reviewDecisions: [{ itemId: id, confirmed: true }, { itemId: 'character-fake', confirmed: false }],
    }), candidates, { reviewItemIds: new Set([id]), updatedAt: '2026-01-02T00:00:00.000Z' })
    expect(confirmed.memory.characters[0]?.accuracy).toBe('normal')
    expect(confirmed.reviewedItemIds).toEqual([id])
    expect(confirmed.rejectedItems).toBe(1)
  })

  it('rejects malformed top-level JSON without changing the input memory', () => {
    const initial = applyAiMemoryExtraction(null, raw(), candidates).memory
    expect(() => applyAiMemoryExtraction(initial, { characters: [] }, candidates))
      .toThrow('模型返回的记忆 JSON 无法识别，原有记忆未改变')
    expect(initial.characters).toEqual([])
  })
})
