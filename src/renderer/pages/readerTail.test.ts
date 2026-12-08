import { describe, expect, it } from 'vitest'
import { isSiteTailParagraph, matchSiteTailRule, normalizeTailText, visibleParagraphIndexes } from './readerTail'

describe('整段尾巴净化', () => {
  it('净化只删空白与大小写，不动标点', () => {
    expect(normalizeTailText('最 新 网 址：example.com')).toBe('最新网址：example.com')
    // 全角空格、换行、制表、BOM 都算空白
    expect(normalizeTailText('\u3000a\r\nb\tc\uFEFF')).toBe('abc')
    expect(normalizeTailText('')).toBe('')
    expect(normalizeTailText('请 收 藏')).toBe('请收藏')
  })

  it('R1–R3：整段同时出现两个词才命中', () => {
    expect(matchSiteTailRule('本站请收藏，方便下次阅读')).toBe('R1')
    expect(matchSiteTailRule('请收藏本书网址')).toBe('R2')
    expect(matchSiteTailRule('请收藏本书最新地址')).toBe('R3')
    // 只有一个词不算
    expect(matchSiteTailRule('请收藏本书')).toBeNull()
    expect(matchSiteTailRule('本站声明')).toBeNull()
    // 同一段里分两句各带一个词，按整段判定也算命中
    expect(matchSiteTailRule('请收藏！本站每天更新。')).toBe('R1')
  })

  it('R4：段首词命中，段中不命中', () => {
    expect(matchSiteTailRule('手机用户请到官网阅读')).toBe('R4')
    expect(matchSiteTailRule('本章未完，点击下一页继续')).toBe('R4')
    expect(matchSiteTailRule('这不是最新网址的开头')).toBeNull()
    // R4 的段首词配对词不受大小写影响（normalize 后再 startsWith）
    expect(matchSiteTailRule('最新网址是 example.com')).toBe('R4')
  })

  it('R5：整段就是网址或 www 开头才命中', () => {
    expect(matchSiteTailRule('https://example.com/')).toBe('R5')
    expect(matchSiteTailRule('www.example.com')).toBe('R5')
    expect(matchSiteTailRule('正文里提到 https://example.com/ 链接')).toBeNull()
  })

  it('空段不命中，命中即尾巴', () => {
    expect(matchSiteTailRule('')).toBeNull()
    expect(matchSiteTailRule('   \u3000 ')).toBeNull()
    expect(isSiteTailParagraph('最新网址：example.com')).toBe(true)
    expect(isSiteTailParagraph('他推开门，雨还在下。')).toBe(false)
  })

  it('visibleParagraphIndexes 只删命中段，原始下标保持升序', () => {
    const paragraphs = [
      '他推开门，雨还在下。',
      '本站请收藏，方便下次阅读', // 命中 R1
      '她把伞收了起来。',
      'https://example.com/', // 命中 R5
      '夜色一点点漫上来。',
    ]
    expect(visibleParagraphIndexes(paragraphs)).toEqual([0, 2, 4])
  })

  it('hideTail 关掉时全部段落都保留，坐标体系不受开关影响', () => {
    const paragraphs = ['正文', '最新网址：example.com']
    expect(visibleParagraphIndexes(paragraphs, { hideTail: false })).toEqual([0, 1])
    expect(visibleParagraphIndexes([], {})).toEqual([])
  })
})
