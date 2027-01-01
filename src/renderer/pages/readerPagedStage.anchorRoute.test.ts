import { describe, expect, it } from 'vitest'
import { createRealBookAnchorRouteGuard, REALBOOK_ANCHOR_ROUTE_SUPPRESS_MS } from './readerPagedStage'

/**
 * 横排长章换章竞态：分批超长章批尾=章末翻页 openChapter 到短章后连排激活，
 * 舞台重排落位前回报上一章陈旧锚点。守卫必须拦住这次反向路由，
 * 同时不能把合法连排跨章（往前/往回/连跨）一并关掉。
 */
describe('createRealBookAnchorRouteGuard（连排锚点路由守卫）', () => {
  it('外部换章后、落位前：上一章陈旧锚点不得把 currentChapter 路由回去', () => {
    const guard = createRealBookAnchorRouteGuard()
    // 读者在第一章（分批），批尾翻页 openChapter 第二章。
    guard.noteChapterChange('c2')
    // 连排激活、舞台重排途中回报第一章旧页锚点：抑制。
    expect(guard.canRoute('c2')).toBe(false)
    guard.observeAnchor('c1', 'c2')
    expect(guard.canRoute('c2')).toBe(false)
  })

  it('舞台回报新章锚点落位后：往回翻跨章锚点正常路由', () => {
    const guard = createRealBookAnchorRouteGuard()
    guard.noteChapterChange('c2')
    guard.observeAnchor('c2', 'c2')
    expect(guard.canRoute('c2')).toBe(true)
  })

  it('落位后往前跨章同样正常路由', () => {
    const guard = createRealBookAnchorRouteGuard()
    guard.noteChapterChange('c1')
    guard.observeAnchor('c1', 'c1')
    expect(guard.canRoute('c1')).toBe(true)
  })

  it('锚点路由触发的换章不抑制下一次跨章（快速连跨两章）', () => {
    const guard = createRealBookAnchorRouteGuard()
    guard.noteChapterChange('c1')
    guard.observeAnchor('c1', 'c1')
    // 翻页跨到 c2：锚点路由换章。
    guard.noteAnchorRoute('c2')
    guard.noteChapterChange('c2')
    // 还没等到 c2 的后续锚点就继续翻到 c3：不得被当成陈旧锚点拦下。
    expect(guard.canRoute('c2')).toBe(true)
    guard.noteAnchorRoute('c3')
    guard.noteChapterChange('c3')
    expect(guard.canRoute('c3')).toBe(true)
  })

  it('搜索跳转换章：落位锚点到章后跨章恢复，落位前陈旧锚点被拦', () => {
    const guard = createRealBookAnchorRouteGuard()
    guard.noteChapterChange('c5')
    expect(guard.canRoute('c5')).toBe(false)
    guard.observeAnchor('c5', 'c5')
    expect(guard.canRoute('c5')).toBe(true)
  })

  it('无章节锚点（单章路径）不解除抑制，也不误拦已落位状态', () => {
    const guard = createRealBookAnchorRouteGuard()
    guard.noteChapterChange('c2')
    guard.observeAnchor(undefined, 'c2')
    expect(guard.canRoute('c2')).toBe(false)
    guard.observeAnchor('c2', 'c2')
    guard.observeAnchor(undefined, 'c2')
    expect(guard.canRoute('c2')).toBe(true)
  })

  it('连续外部换章以最后一次为准', () => {
    const guard = createRealBookAnchorRouteGuard()
    guard.noteChapterChange('c2')
    guard.noteChapterChange('c3')
    guard.observeAnchor('c2', 'c3')
    expect(guard.canRoute('c3')).toBe(false)
    guard.observeAnchor('c3', 'c3')
    expect(guard.canRoute('c3')).toBe(true)
  })

  it('落位锚点永不来（空章/用户已翻走）：超时放行，不永久冻结', () => {
    let t = 1000
    const guard = createRealBookAnchorRouteGuard(() => t)
    guard.noteChapterChange('c2')
    expect(guard.canRoute('c2')).toBe(false)
    t += REALBOOK_ANCHOR_ROUTE_SUPPRESS_MS + 1
    expect(guard.canRoute('c2')).toBe(true)
  })

  it('外部换章使旧路由令牌失效：日后外部换到同 id 章仍设防', () => {
    const guard = createRealBookAnchorRouteGuard()
    guard.noteAnchorRoute('c2')
    guard.noteChapterChange('c3')
    guard.observeAnchor('c3', 'c3')
    guard.noteChapterChange('c2')
    expect(guard.canRoute('c2')).toBe(false)
  })

  it('状态失同步时 fail-safe：pending 与当前章不一致也抑制', () => {
    const guard = createRealBookAnchorRouteGuard()
    guard.noteChapterChange('c2')
    expect(guard.canRoute('c9')).toBe(false)
  })
})
