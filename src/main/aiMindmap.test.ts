import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateChapterMindmap, MindmapError, MINDMAP_SYSTEM_PROMPT, parseMindmapContent, validateMindmapTree } from './aiMindmap'
import { runAiTaskCompletion } from './ai'
import { renderedParagraphs } from '../shared/aiText'

vi.mock('./ai', () => ({ runAiTaskCompletion: vi.fn() }))
afterEach(() => vi.resetAllMocks())

describe('aiMindmap（剧情梳理与原文来源）', () => {
  const paragraphs = ['   夜色渐深，王林仍然留在山门外。', '张虎交出信物，决定留下。留下。']
  const treeWithSource = (source: unknown) => ({
    text: '山门', children: [{ text: '王林留在山门', source, paragraphIndex: 999, paragraphOffset: 999, children: [] }],
  })

  it('只保留逐字核对的来源，偏移由原文计算，原始空白不丢失', () => {
    const tree = parseMindmapContent(JSON.stringify(treeWithSource({ paragraphIndex: 0, quote: '王林仍然留在山门外' })), paragraphs)
    expect(tree.children[0]).toEqual({ text: '王林留在山门', children: [], paragraphIndex: 0, paragraphOffset: 8 })
    expect(tree).not.toHaveProperty('paragraphIndex')
  })

  it.each([
    { paragraphIndex: 99, quote: '王林仍然留在山门外' },
    { paragraphIndex: -1, quote: '王林仍然留在山门外' },
    { paragraphIndex: 0.5, quote: '王林仍然留在山门外' },
    { paragraphIndex: '0', quote: '王林仍然留在山门外' },
    { paragraphIndex: 1, quote: '王林仍然留在山门外' },
    { paragraphIndex: 0, quote: '王林已经进了山门' },
    { paragraphIndex: 0, quote: '王林' },
    { paragraphIndex: 0, quote: '字'.repeat(161) },
    null,
  ])('不合法的来源不产生跳转坐标：%j', (source) => {
    expect(validateMindmapTree(treeWithSource(source), paragraphs).children[0]).toEqual({ text: '王林留在山门', children: [] })
  })

  it('同一段重复的摘录不猜位置，也不接受根节点的来源', () => {
    const tree = validateMindmapTree({
      ...treeWithSource({ paragraphIndex: 0, quote: '仍在山门外' }),
      source: { paragraphIndex: 0, quote: '仍在山门外' },
    }, ['王林仍在山门外，张虎仍在山门外。'])
    expect(tree.children[0]).not.toHaveProperty('paragraphIndex')
    expect(tree).not.toHaveProperty('paragraphIndex')
  })

  it('没有原文上下文时不接受模型伪造坐标，旧格式导图仍可显示', () => {
    expect(validateMindmapTree(treeWithSource({ paragraphIndex: 0, quote: '王林仍然留在山门外' })).children[0])
      .toEqual({ text: '王林留在山门', children: [] })
  })

  it('生成时发送与正文同源的编号段落，并将验证后的来源保存到结果', async () => {
    const body = '\n\n   夜色渐深，王林仍然留在山门外。\n\n\n张虎交出信物，决定独自下山，众人默默看着他的背影。'
    vi.mocked(runAiTaskCompletion).mockResolvedValue({
      text: JSON.stringify(treeWithSource({ paragraphIndex: 0, quote: '王林仍然留在山门外' })),
      truncated: false,
    })
    const result = await generateChapterMindmap({ baseUrl: 'https://custom.example/v1', model: 'test-model', apiKey: 'test' }, { title: '山门', text: body })
    const [, messages, options] = vi.mocked(runAiTaskCompletion).mock.calls[0]!
    const payload = JSON.parse(messages[1]!.content as string)
    expect(payload.paragraphs).toEqual(renderedParagraphs(body).map((text, paragraphIndex) => ({ text, paragraphIndex })))
    expect(messages[0]!.content).toBe(MINDMAP_SYSTEM_PROMPT)
    expect(options).toMatchObject({ task: 'mindmap', stream: false })
    expect(result.result.tree.children[0]).toMatchObject({ paragraphIndex: 0, paragraphOffset: 8 })
  })

  it('生成截断时不把残缺导图当成成功', async () => {
    vi.mocked(runAiTaskCompletion).mockResolvedValue({ text: '{}', truncated: true })
    await expect(generateChapterMindmap({ baseUrl: 'https://custom.example/v1', model: 'test-model', apiKey: 'test' }, {
      title: '山门', text: '王林来到山门外，望着远处的山峰。他决定留下等待，直到日落时才有人走来。',
    })).rejects.toMatchObject({ code: 'mindmap_truncated' })
  })
})

describe('aiMindmap（infinite-reader 导图解析与校验）', () => {
  it('解析标准 JSON 树并去除首尾空白', () => {
    const tree = parseMindmapContent(JSON.stringify({
      text: ' 第一章 ',
      children: [
        { text: ' 核心冲突 ', children: [{ text: '分支一', children: [] }] },
        { text: ' 人物动机 ', children: [] },
      ],
    }))
    expect(tree).toEqual({
      text: '第一章',
      children: [
        { text: '核心冲突', children: [{ text: '分支一', children: [] }] },
        { text: '人物动机', children: [] },
      ],
    })
  })

  it('兼容 markdown json 代码块和单层 root/mindmap 包装', () => {
    const wrapped = '```json\n{"mindmap":{"title":"章节","children":["要点A",{"label":"要点B"}]}}\n```'
    const tree = parseMindmapContent(wrapped)
    expect(tree).toEqual({
      text: '章节',
      children: [
        { text: '要点A', children: [] },
        { text: '要点B', children: [] },
      ],
    })
  })

  it('拒绝非法 JSON、空分支和超限深度', () => {
    expect(() => parseMindmapContent('{bad json')).toThrowError(MindmapError)
    expect(() => validateMindmapTree({ text: '仅标题', children: [] })).toThrowError(MindmapError)

    let deep: Record<string, unknown> = { text: 'leaf', children: [] }
    for (let i = 0; i < 15; i += 1) deep = { text: `L${i}`, children: [deep] }
    expect(() => validateMindmapTree(deep)).toThrowError(MindmapError)
  })
})
