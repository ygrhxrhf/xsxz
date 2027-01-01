import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ shell: { openExternal: vi.fn(async () => {}) } }))

import {
  assertAllowedRemoteUrl,
  guardHiddenRemoteView,
  guardMainWindow,
  guardSessionDownloads,
  isAllowedRemoteUrl,
  registerBrowseWebContents,
} from './remoteViewGuards'
import { isSafeUserRegex, rejectedCleanPatternLines } from './regexSafety'

function fakeWc(url = 'https://example.com/chapter') {
  const handlers = new Map<string, (...args: never[]) => void>()
  let windowOpen: ((details: { url: string }) => { action: string }) | null = null
  return {
    handlers,
    get windowOpen() {
      return windowOpen
    },
    wc: {
      getURL: () => url,
      setWindowOpenHandler: (fn: (details: { url: string }) => { action: string }) => {
        windowOpen = fn
      },
      on: (event: string, fn: (...args: never[]) => void) => handlers.set(event, fn),
    },
  }
}

describe('远程视图守卫', () => {
  it('隐藏视图弹窗一律拒绝，非 http(s) 导航被拦', () => {
    const { wc, handlers } = fakeWc()
    guardHiddenRemoteView(wc as never)
    const navigate = handlers.get('will-navigate') as (e: { preventDefault: () => void }, url: string) => void
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'spbf-image://x']) {
      const event = { preventDefault: vi.fn() }
      navigate(event, bad)
      expect(event.preventDefault).toHaveBeenCalled()
    }
    for (const good of ['https://example.com/a', 'http://example.com', 'about:blank']) {
      const event = { preventDefault: vi.fn() }
      navigate(event, good)
      expect(event.preventDefault).not.toHaveBeenCalled()
    }
    expect(isAllowedRemoteUrl('HTTPS://EXAMPLE.COM')).toBe(true)
  })

  it('主窗口不许被导航到远程页，同文件导航放行', () => {
    const { wc, handlers } = fakeWc('file:///app/out/renderer/index.html')
    guardMainWindow(wc as never)
    const navigate = handlers.get('will-navigate') as (e: { preventDefault: () => void }, url: string) => void
    const remote = { preventDefault: vi.fn() }
    navigate(remote, 'https://evil.example/')
    expect(remote.preventDefault).toHaveBeenCalled()
    const local = { preventDefault: vi.fn() }
    navigate(local, 'file:///app/out/renderer/index.html#/library')
    expect(local.preventDefault).not.toHaveBeenCalled()
  })

  it('隐藏视图重定向到非 http(s) 同样被拦，入口白名单拒绝非 http(s)', () => {
    const { wc, handlers } = fakeWc()
    guardHiddenRemoteView(wc as never)
    const redirect = handlers.get('will-redirect') as (e: { preventDefault: () => void }, url: string) => void
    const bad = { preventDefault: vi.fn() }
    redirect(bad, 'file:///etc/passwd')
    expect(bad.preventDefault).toHaveBeenCalled()
    const good = { preventDefault: vi.fn() }
    redirect(good, 'https://example.com/next')
    expect(good.preventDefault).not.toHaveBeenCalled()
    expect(() => assertAllowedRemoteUrl('javascript:alert(1)')).toThrow()
    expect(() => assertAllowedRemoteUrl('https://example.com')).not.toThrow()
  })

  it('守卫对缺方法的测试桩容错，不打挂调用方', () => {
    expect(() => guardHiddenRemoteView({} as never)).not.toThrow()
    expect(() => guardMainWindow({} as never)).not.toThrow()
    expect(() => guardSessionDownloads({} as never)).not.toThrow()
  })

  it('主窗口 file: 只放行当前 index.html，同目录其它文件被拦', () => {
    const { wc, handlers } = fakeWc('file:///app/out/renderer/index.html')
    guardMainWindow(wc as never)
    const navigate = handlers.get('will-navigate') as (e: { preventDefault: () => void }, url: string) => void
    const other = { preventDefault: vi.fn() }
    navigate(other, 'file:///app/out/renderer/other.html')
    expect(other.preventDefault).toHaveBeenCalled()
    const passwd = { preventDefault: vi.fn() }
    navigate(passwd, 'file:///etc/passwd')
    expect(passwd.preventDefault).toHaveBeenCalled()
  })

  it('下载按来源区分：浏览 View 附件放行，隐藏视图取消', () => {
    const on = vi.fn()
    guardSessionDownloads({ on } as never)
    const handler = on.mock.calls[0][1] as (
      e: { preventDefault: () => void },
      item: unknown,
      wc: { id: number },
    ) => void
    registerBrowseWebContents({ id: 4242, once: vi.fn() } as never)
    const browseDownload = { preventDefault: vi.fn() }
    handler(browseDownload, {}, { id: 4242 })
    expect(browseDownload.preventDefault).not.toHaveBeenCalled()
    const hiddenDownload = { preventDefault: vi.fn() }
    handler(hiddenDownload, {}, { id: 9999 })
    expect(hiddenDownload.preventDefault).toHaveBeenCalled()
  })

  it('会话下载拦截只装一次', () => {
    const on = vi.fn()
    const ses = { on }
    guardSessionDownloads(ses as never)
    guardSessionDownloads(ses as never)
    expect(on).toHaveBeenCalledTimes(1)
    const handler = on.mock.calls[0][1] as (e: { preventDefault: () => void }) => void
    const event = { preventDefault: vi.fn() }
    handler(event)
    expect(event.preventDefault).toHaveBeenCalled()
  })
})

describe('站点规则正则防护', () => {
  it('正常噪音正则放行', () => {
    for (const ok of [
      '请记住本站域名',
      '第\\d+页',
      '(本章未完|未完待续)',
      '[（(]求收藏[）)]',
      'www\\.[a-z]+\\.com',
      '(收藏|推荐|月票)',
      '求(收藏|推荐|月票)+',
      '.*本站.*',
      '[a-z]+[0-9]+',
      '(?:第\\d+章)\\s*',
    ]) {
      expect(isSafeUserRegex(ok)).toBe(true)
    }
  })

  it('灾难性回溯形状与超长、非法正则拒绝', () => {
    for (const bad of [
      '(a+)+$',
      '(\\d+\\s?)*$',
      '(a|aa)+$',
      '(a|a)*',
      '(.)\\1+',
      'x'.repeat(201),
      '([',
      // 审查绕过样本：多层括号、{1,} / {20} 外层、相邻重叠量词、嵌套分支量词
      '((a+))+$',
      '(((a*)))*$',
      '(a+){1,}$',
      '(a+){20}$',
      '((a|aa))+$',
      '(a|b+)+$',
      'a*a*a*a*b',
      '.*.*.*x',
      '\\d+\\d+\\d+$',
      '[a-z]*[a-z]*$',
      '(a?)+$',
      '(a|)+$',
      'x+x+$',
    ]) {
      expect(isSafeUserRegex(bad)).toBe(false)
    }
  })
})

describe('被拒噪音正则行提示', () => {
  it('逐行列出被安全门拒绝的行，正常行不报', () => {
    expect(rejectedCleanPatternLines('(收藏|推荐|月票)\n((a+))+\n请记住本站')).toEqual(['((a+))+'])
    expect(rejectedCleanPatternLines(undefined)).toEqual([])
  })
})
