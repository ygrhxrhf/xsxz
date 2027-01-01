import { describe, expect, it } from 'vitest'
import { chapterImageHeight, chapterImageSrc, chapterImageText, parseChapterImage } from './chapterImages'

describe('chapter image markers', () => {
  it('round-trips file, size and caption', () => {
    const text = chapterImageText({ file: 'c0001-1.png', width: 640, height: 480, caption: '图 1 示意' })
    expect(text).toBe('[图]c0001-1.png|640|480|图 1 示意')
    expect(parseChapterImage(text)).toEqual({ file: 'c0001-1.png', width: 640, height: 480, caption: '图 1 示意' })
  })

  it('accepts a marker without caption and keeps pipes inside the caption', () => {
    expect(parseChapterImage('[图]a.jpg|10|20')).toEqual({ file: 'a.jpg', width: 10, height: 20, caption: '' })
    expect(parseChapterImage('[图]a.jpg|10|20|甲|乙')?.caption).toBe('甲|乙')
  })

  it('rejects non-markers, unsafe names and bad sizes', () => {
    expect(parseChapterImage('普通段落')).toBeNull()
    expect(parseChapterImage('[图]../x.png|10|20')).toBeNull()
    expect(parseChapterImage('[图]a.png|0|20')).toBeNull()
    expect(parseChapterImage('[图]a.png')).toBeNull()
  })

  it('文件名与宽高严格白名单：穿越/隐藏/非图片扩展/伪造尺寸都不认作图片段', () => {
    for (const bad of [
      '[图]..|10|20',
      '[图].hidden.png|10|20',
      '[图]a..png|10|20',
      '[图]a/b.png|10|20',
      '[图]a\\b.png|10|20',
      '[图]a.png.exe|10|20',
      '[图]a.svg|10|20',
      '[图]a.png|10.5|20',
      '[图]a.png|1e3|20',
      '[图]a.png|-10|20',
      '[图]a.png|9999999|20',
      '[图]a.png" onerror="x|10|20',
      '前文[图]a.png|10|20',
    ]) {
      expect(parseChapterImage(bad), bad).toBeNull()
    }
    expect(parseChapterImage('[图]c0001-1.AVIF|10|20')?.file).toBe('c0001-1.AVIF')
    expect(parseChapterImage('[图]a.png|10|20|注\u0007释')?.caption).toBe('注 释')
  })

  it('chapterImageSrc 只给白名单书 id 与文件名拼协议地址', () => {
    expect(chapterImageSrc('book-1', 'c0001-1.png')).toBe('spbf-image://i/book-1/c0001-1.png')
    for (const [bookId, file] of [
      ['..', 'a.png'],
      ['a/b', 'a.png'],
      ['', 'a.png'],
      ['book-1', '../a.png'],
      ['book-1', 'a.svg'],
      ['book-1', ''],
    ]) {
      expect(chapterImageSrc(bookId!, file!), `${bookId}/${file}`).toBe('')
    }
  })

  it('fits the image into the content width and caps the height', () => {
    expect(chapterImageHeight({ file: 'a.png', width: 800, height: 400, caption: '' }, 500, 1000)).toBe(250)
    expect(chapterImageHeight({ file: 'a.png', width: 100, height: 1000, caption: '' }, 500, 600)).toBe(600)
  })
})

describe('chapterImageSpeechText', () => {
  it('合法图片段读图注、无图注读「图片」，非法标记与普通段落原样读', async () => {
    const { chapterImageSpeechText } = await import('./chapterImages')
    expect(chapterImageSpeechText('[图]a.png|640|480|山门全景')).toBe('图片：山门全景')
    expect(chapterImageSpeechText('[图]a.png|640|480')).toBe('图片')
    expect(chapterImageSpeechText('[图]a.png|640|480|  ')).toBe('图片')
    expect(chapterImageSpeechText('[图]../x.png|10|20|坏标记')).toBe('[图]../x.png|10|20|坏标记')
    expect(chapterImageSpeechText('普通段落')).toBe('普通段落')
  })
})
