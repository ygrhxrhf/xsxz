import { describe, expect, it, vi } from 'vitest'
import {
  buildReaderAgentSystemPrompt,
  buildReaderAgentTools,
  formatReadingCursor,
  MAX_AGENT_HISTORY_CHARS,
  MAX_AGENT_HISTORY_MESSAGES,
  MAX_AGENT_TOOL_RESULT_CHARS,
  trimAgentHistory,
  type AgentReaderToolkit,
} from './aiAgent'

const history = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `第${index}条`,
  }))

describe('阅读游标与系统提示', () => {
  it('把当前位置、选区与防剧透模式写进系统提示', () => {
    const cursor = {
      chapterTitle: '第二章 夜行',
      paragraphIndex: 4,
      characterOffset: 12,
      selection: { chapterTitle: '第二章 夜行', excerpt: '他把灯吹灭了。' },
      spoilerProtected: true,
    }
    const formatted = formatReadingCursor(cursor)
    expect(formatted).toContain('《第二章 夜行》第 5 段第 13 字')
    expect(formatted).toContain('他把灯吹灭了。')
    expect(formatted).toContain('仅限已读进度')

    const prompt = buildReaderAgentSystemPrompt('测试书', '第二章 夜行', 'progress', undefined, cursor)
    expect(prompt).toContain('【阅读坐标（每轮更新，正文由工具读取）】')
    expect(prompt).toContain('read_around')
    expect(prompt).toContain('第 5 段第 13 字')
    expect(buildReaderAgentSystemPrompt('测试书', '第一章')).not.toContain('【阅读坐标')
    // 默认防剧透：不传 recallScope 就是 progress，只有显式 book 才允许聊全书。
    const defaultPrompt = buildReaderAgentSystemPrompt('测试书', '第一章')
    expect(defaultPrompt).toContain('已读范围之外的内容不要编')
    expect(defaultPrompt).not.toContain('此时可以访问全书')
    expect(buildReaderAgentSystemPrompt('测试书', '第一章', 'book')).toContain('此时可以访问全书')
  })

  it('过长选区摘录会截断，避免把整段原文塞进提示词', () => {
    const formatted = formatReadingCursor({
      chapterTitle: '第一章',
      selection: { excerpt: '长'.repeat(500) },
      spoilerProtected: false,
    })
    expect(formatted.length).toBeLessThan(250)
    expect(formatted).toContain('…')
    expect(formatted).toContain('仍不要在读者没问时主动透出')
  })
})

describe('trimAgentHistory', () => {
  it('keeps only the most recent messages', () => {
    const trimmed = trimAgentHistory(history(MAX_AGENT_HISTORY_MESSAGES + 6))
    expect(trimmed).toHaveLength(MAX_AGENT_HISTORY_MESSAGES)
    expect(trimmed[0]!.content).toBe('第6条')
    expect(trimmed.at(-1)!.content).toBe(`第${MAX_AGENT_HISTORY_MESSAGES + 5}条`)
  })

  it('drops a dangling assistant answer whose question fell off', () => {
    const messages = history(5)
    messages.shift()
    const trimmed = trimAgentHistory(messages)
    expect(trimmed[0]!.role).toBe('user')
  })

  it('stops adding messages once the total char budget is exceeded', () => {
    const big = '字'.repeat(4000)
    const trimmed = trimAgentHistory([
      { role: 'user', content: big },
      { role: 'assistant', content: big },
      { role: 'user', content: big },
      { role: 'assistant', content: big },
    ])
    // 四条各 4000 字，预算 12000：先收最新三条，再丢掉开头的悬空 assistant，剩一对 user/assistant。
    expect(trimmed.length).toBe(2)
    expect(trimmed.reduce((sum, item) => sum + item.content.length, 0)).toBeLessThanOrEqual(MAX_AGENT_HISTORY_CHARS)
    expect(trimmed[0]!.role).toBe('user')
  })

  it('truncates a single overlong message', () => {
    const trimmed = trimAgentHistory([{ role: 'assistant', content: '长'.repeat(9000) }])
    expect(trimmed).toHaveLength(1)
    expect(trimmed[0]!.content.length).toBeLessThan(4200)
    expect(trimmed[0]!.content).toContain('历史过长已截断')
  })
})

function toolkit(overrides: Partial<AgentReaderToolkit> = {}): AgentReaderToolkit {
  return {
    listChapters: async () => [{ id: 'c1', index: 0, title: '第一章', readRatio: 0, readLabel: '读到第 3 段' }],
    readChapter: async () => ({ title: '第一章', body: '正文', full: false, offset: 0, totalChars: 2 }),
    readAround: async () => ({
      title: '第一章',
      window: {
        startParagraph: 1,
        endParagraph: 3,
        centerParagraph: 2,
        text: '〔第2段〕甲\n\n〔第3段〕乙\n\n〔第4段〕丙',
        truncated: true,
        hasBefore: true,
        hasAfter: true,
      },
    }),
    searchReadText: async () => [],
    memoryDigest: async () => '记忆',
    chapterNotesDigest: async () => '笔记',
    ...overrides,
  }
}

async function toolByName(name: string, overrides: Partial<AgentReaderToolkit> = {}) {
  const state = { toolCalls: 0, citations: [] as import('../shared/types').AiCitation[] }
  const tools = await buildReaderAgentTools(toolkit(overrides), state)
  const tool = tools.find((item) => item.name === name)
  if (!tool) throw new Error(`missing tool ${name}`)
  return { tool, state }
}

describe('buildReaderAgentTools', () => {
  it('registers read_around and lets list_chapters use readLabel', async () => {
    const { tool } = await toolByName('list_chapters')
    const result = await (tool.execute as any)('call-1', {})
    expect(String(result.content[0].text)).toContain('读到第 3 段')
    const names = (await buildReaderAgentTools(toolkit(), { toolCalls: 0, citations: [] })).map((item) => item.name)
    expect(names).toContain('read_around')
    expect(names).toContain('read_chapter')
  })

  it('forwards offset/maxChars to read_chapter and surfaces nextOffset', async () => {
    const readChapter = vi.fn(async () => ({
      title: '第一章',
      body: '后半段正文',
      full: false,
      offset: 120,
      totalChars: 400,
      nextOffset: 240,
    }))
    const { tool } = await toolByName('read_chapter', { readChapter })
    const result = await (tool.execute as any)('call-1', { chapterId: 'c1', offset: 120, maxChars: 5000 })
    expect(readChapter).toHaveBeenCalledWith('c1', { offset: 120, maxChars: 5000 })
    const text = String(result.content[0].text)
    expect(text).toContain('从第 120 字开始')
    expect(text).toContain('offset=240')
    expect(text).toContain('只到读者已读位置')
  })

  it('forwards read_around parameters and prints continuation hints', async () => {
    const readAround = vi.fn(async () => ({
      title: '第一章',
      window: {
        startParagraph: 1,
        endParagraph: 3,
        centerParagraph: 2,
        text: '〔第2段〕甲',
        truncated: true,
        hasBefore: true,
        hasAfter: true,
      },
    }))
    const { tool } = await toolByName('read_around', { readAround })
    const result = await (tool.execute as any)('call-1', {
      chapterId: 'c1',
      paragraphIndex: 2,
      centerOffset: 4,
      before: 1,
      after: 3,
      maxChars: 3000,
    })
    expect(readAround).toHaveBeenCalledWith({
      chapterId: 'c1',
      paragraphIndex: 2,
      centerOffset: 4,
      before: 1,
      after: 3,
      maxChars: 3000,
    })
    const text = String(result.content[0].text)
    expect(text).toContain('第 2–4 段（目标第 3 段）')
    expect(text).toContain('paragraphIndex=0')
    expect(text).toContain('paragraphIndex=4')
  })

  it('caps oversized tool output and tells the model to continue reading', async () => {
    const { tool } = await toolByName('get_memory', {
      memoryDigest: async () => '字'.repeat(MAX_AGENT_TOOL_RESULT_CHARS + 100),
    })
    const result = await (tool.execute as any)('call-1', {})
    const text = String(result.content[0].text)
    expect(text.length).toBeLessThan(MAX_AGENT_TOOL_RESULT_CHARS + 200)
    expect(text).toContain('已截断')
  })
})
