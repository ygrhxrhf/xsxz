// @vitest-environment jsdom
import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import ClassicChapterImage from './ClassicChapterImage.vue'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 经典模式图片段：真图/alt/图注、失败占位、换图清失败态、图注纯文本。 */
function mount(props: { src: string; width: number; height: number; caption: string }) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const state = ref(props)
  const app = createApp({ render: () => h(ClassicChapterImage, state.value) })
  app.mount(host)
  return { app, state }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ClassicChapterImage（经典模式章内图片）', () => {
  it('渲染 img 走 spbf-image 协议，alt 与图注取 caption，宽高比预留', () => {
    const { app } = mount({ src: 'spbf-image://i/book-1/c0001-1.png', width: 640, height: 360, caption: '图 1 示意' })
    const img = document.querySelector<HTMLImageElement>('.classic-chapter-image img')
    expect(img?.getAttribute('src')).toBe('spbf-image://i/book-1/c0001-1.png')
    expect(img?.getAttribute('alt')).toBe('图 1 示意')
    expect(img?.style.aspectRatio).toBe('640 / 360')
    expect(document.querySelector('.classic-chapter-image figcaption')?.textContent).toBe('图 1 示意')
    app.unmount()
  })

  it('无图注时 alt 兜底且不渲染 figcaption', () => {
    const { app } = mount({ src: 'spbf-image://i/book-1/a.png', width: 10, height: 20, caption: '' })
    expect(document.querySelector('img')?.getAttribute('alt')).toBe('章节配图')
    expect(document.querySelector('figcaption')).toBeNull()
    app.unmount()
  })

  it('加载失败换占位（带 aria 说明），换 src 后恢复真图', async () => {
    const { app, state } = mount({ src: 'spbf-image://i/book-1/missing.png', width: 640, height: 360, caption: '山景' })
    document.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(document.querySelector('img')).toBeNull()
    const fallback = document.querySelector('.classic-chapter-image-fallback')
    expect(fallback?.textContent).toContain('图片加载失败')
    expect(fallback?.getAttribute('aria-label')).toBe('山景（图片加载失败）')
    expect(document.querySelector('figcaption')?.textContent).toBe('山景')

    state.value = { src: 'spbf-image://i/book-1/ok.png', width: 640, height: 360, caption: '山景' }
    await nextTick()
    expect(document.querySelector('img')?.getAttribute('src')).toBe('spbf-image://i/book-1/ok.png')
    app.unmount()
  })

  it('src 为空（未过白名单）直接占位，不拼任何地址', () => {
    const { app } = mount({ src: '', width: 10, height: 10, caption: '' })
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('.classic-chapter-image-fallback')).not.toBeNull()
    app.unmount()
  })

  it('图注按纯文本渲染，HTML 记号不生效', () => {
    const caption = '<img src=x onerror=alert(1)>'
    const { app } = mount({ src: 'spbf-image://i/book-1/a.png', width: 10, height: 10, caption })
    expect(document.querySelectorAll('img')).toHaveLength(1)
    expect(document.querySelector('figcaption')?.textContent).toBe(caption)
    expect(document.querySelector('img')?.getAttribute('alt')).toBe(caption)
    app.unmount()
  })
  it('失败占位与 img 同盒（同宽同宽高比、无 min-height 撑高）不跳版', async () => {
    const { app } = mount({ src: 'spbf-image://i/book-1/small.png', width: 80, height: 40, caption: '' })
    const img = document.querySelector<HTMLImageElement>('img')!
    const imgBox = { width: img.style.width, aspectRatio: img.style.aspectRatio }
    img.dispatchEvent(new Event('error'))
    await nextTick()
    const fallback = document.querySelector<HTMLElement>('.classic-chapter-image-fallback')!
    expect({ width: fallback.style.width, aspectRatio: fallback.style.aspectRatio }).toEqual(imgBox)
    const source = readFileSync(join(process.cwd(), 'src/renderer/pages/ClassicChapterImage.vue'), 'utf-8')
    const fallbackCss = source.slice(source.indexOf('.classic-chapter-image-fallback {'))
    expect(fallbackCss.slice(0, fallbackCss.indexOf('}'))).not.toContain('min-height')
    app.unmount()
  })

  it('图片 src 按正文所属书快照拼，换书过渡期不串新书同名图', () => {
    const stage = readFileSync(join(process.cwd(), 'src/renderer/pages/readerPagedStage.ts'), 'utf-8')
    expect(stage).toContain('chapterImageSrc(chapterBookId.value, image.file)')
    expect(stage).not.toContain('chapterImageSrc(book.value')
    const reader = readFileSync(join(process.cwd(), 'src/renderer/pages/Reader.vue'), 'utf-8')
    expect(reader).toContain('chapterBookId.value = openingBookId')
  })
})
