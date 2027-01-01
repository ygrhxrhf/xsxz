import { readFile } from 'node:fs/promises'
import { readerSurface } from '../testSupport/readerSurface'
import { describe, expect, it } from 'vitest'

describe('Reader dual progress bars', () => {
  it('shows book and chapter fills without leaving the flow', async () => {
    const source = await readerSurface()
    expect(source).toContain(':style="{ width: `${bookPercent}%` }"')
    expect(source).toContain(':style="{ width: `${chapterPercent}%` }"')
    expect(source).toContain('`${bookPercent}%`')
    expect(source).toContain('`${chapterPercent}%`')
    expect(source).toContain('class="reader-progress-fill book"')
    expect(source).toContain('class="reader-progress-fill chapter"')
    expect(source).toContain('bookProgressDetail')
    expect(source).toContain('全书')
    expect(source).toContain('本章')
    expect(source).toContain(':title="bookProgressDetail"')
    expect(source).toContain(':aria-label="bookProgressDetail"')
    expect(source).toContain('全书约 ${bookPercent.value}% · 本章 ${chapterPercent.value}%')
    // 口径文案必须随加权可用性切换（字数统计缺失时走章节等权回退），不许把任何一种写死
    expect(source).toContain("'按字数加权'")
    expect(source).toContain("'按章节估算'")
    expect(source).not.toContain('%（按')
    // 本章剩余阅读时间：进度面板一行与详情尾部共用同一个 computed；不可读章（未下载/失败/空）不显示
    expect(source).toContain('chapterReadable')
    expect(source).toContain('chapterRemainingLabel')
    expect(source).toContain('position: absolute')
    expect(source).toContain('pointer-events: none')
    expect(source.includes('height: 4px') || source.includes('reader-progress-row')).toBe(true)
  })

  it('keeps the chapter scroll formula and does not require new IPC', async () => {
    const helpers = await readFile(new URL('./readerHelpers.ts', import.meta.url), 'utf-8')
    const source = await readerSurface()
    expect(helpers).toContain('return clampRatio(scrollTop / distance)')
    expect(helpers).not.toContain('window.api')
    expect(helpers).not.toContain('ipcRenderer')
    expect(helpers).not.toContain('ipcMain')

    const progressComputed = source.slice(
      source.indexOf('const bookProgressRatio'),
      source.indexOf('const progressSummary'),
    )
    expect(progressComputed).toContain('bookProgressDetail')
    expect(progressComputed).toContain('全书')
    expect(progressComputed).toContain('本章')
    expect(progressComputed).not.toContain('window.api')
    expect(progressComputed).not.toContain('ipcRenderer')

    const trackStart = source.indexOf('class="reader-progress-track"')
    const trackEnd = source.indexOf('<!-- Chapter drawer -->', trackStart)
    expect(trackStart).toBeGreaterThan(-1)
    expect(trackEnd).toBeGreaterThan(trackStart)
    const track = source.slice(trackStart, trackEnd)
    expect(track).toContain('class="reader-progress-fill book"')
    expect(track).toContain('class="reader-progress-fill chapter"')
    expect(track).not.toContain('window.api')
    expect(track).not.toContain('ipcRenderer')
  })

  it('阅读进度只有一个写入口，排期不再各写一遍', async () => {
    const source = await readerSurface()
    // 手搓的滚动定时器不能再出现
    expect(source).not.toContain('scrollTimer')
    expect(source).not.toMatch(/setTimeout\(\s*saveProgress/)
    // 落盘只有 captureProgressWrite 里的一处
    expect(source.match(/window\.api\.library\.setProgress/g)).toHaveLength(1)
    const captureStart = source.indexOf('function captureProgressWrite')
    const captureEnd = source.indexOf('function currentChapterRatio', captureStart)
    const capture = source.slice(captureStart, captureEnd)
    expect(capture).toContain('window.api.library.setProgress')
    expect(capture).toContain('res.ok === false')
    // captureProgressWrite 随滚动/进度域搬到 readerScrollProgress.ts，写入器在接线前创建，故以回调注入。
    expect(source).toContain('createReaderProgressWriter(() => captureProgressWrite(), {')
    // capture 延迟到滚动停稳：schedule 只登记脏标记，上下文键防漏 flush 时串章。
    expect(source).toContain('contextKey: () =>')
    // 切章 / 失活 / 转后台都要 flush 待捕获进度，进度不丢。
    expect(source).toContain("document.addEventListener('visibilitychange', onReaderVisibilityChange)")
    expect(source).toContain('function onReaderVisibilityChange()')
    const activeWatchStart = source.indexOf('watch(readerActive')
    const activeWatch = source.slice(activeWatchStart, source.indexOf('function revealTools(', activeWatchStart))
    expect(activeWatch).toContain('void readerProgress.writeNow()')
    expect(activeWatch).toContain('readerProgress.pending()')

    const scrollStart = source.indexOf('function onScroll')
    const scrollBody = source.slice(scrollStart, source.indexOf('function goBrowseForChapter', scrollStart))
    expect(scrollBody).toContain('readerProgress.schedule()')
    expect(scrollBody).not.toContain('setTimeout')

    // 换章：先把要走的那一章抓走并落盘，再切 currentChapter
    // openChapter 本体仍在 Reader.vue；原切片终点 paragraphTextNodes 已随滚动域搬走，
    // 改从组件本体切到其后第一个顶层声明，避免把拼接的模块源码算进 openChapter。
    const component = await readFile(new URL('./Reader.vue', import.meta.url), 'utf-8')
    const openStart = component.indexOf('async function openChapter')
    const openEnd = component.indexOf('\n// 滚动锚点与进度', openStart)
    expect(openEnd).toBeGreaterThan(openStart)
    const openBlock = component.slice(openStart, openEnd)
    expect(openBlock.indexOf('readerProgress.writeNow()')).toBeGreaterThan(-1)
    expect(openBlock.indexOf('readerProgress.writeNow()')).toBeLessThan(openBlock.indexOf('currentChapter.value = { ...ch'))
    expect(openBlock).toContain('realBookRestoreAnchor.value = pendingRealBookAnchor.value')
    expect(openBlock).toContain('?? (progress && progress.paragraphIndex !== undefined')
    expect(openBlock).toContain(': null')
    expect(openBlock).not.toContain('classicAnchorSnapshot.value')
    for (const site of ['void readerProgress.writeNow()', 'readerProgress.writeNow().then(']) {
      expect(source).toContain(site)
    }
  })
})
