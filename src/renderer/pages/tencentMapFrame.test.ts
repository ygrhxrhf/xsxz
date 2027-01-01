import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAP_FRAME_SANDBOX, MAP_FRAME_SRC, isMapFrameEvent, parseMapFrameMessage } from './tencentMapFrame'

const ROOT = join(__dirname, '..', '..', '..')

function read(relative: string): string {
  return readFileSync(join(ROOT, relative), 'utf8')
}

function rendererSources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...rendererSources(path))
    else if (/\.(ts|vue)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(path)
  }
  return out
}

describe('tencentMapFrame 协议白名单', () => {
  it('只认带来源标记的白名单消息', () => {
    expect(parseMapFrameMessage({ source: 'spbf-tencent-map-frame', type: 'boot' })).toEqual({
      type: 'boot',
    })
    expect(parseMapFrameMessage({ source: 'spbf-tencent-map-frame', type: 'ready' })).toEqual({
      type: 'ready',
    })
    expect(parseMapFrameMessage({ source: 'spbf-tencent-map-frame', type: 'jump', placeId: 'p1' })).toEqual({
      type: 'jump',
      placeId: 'p1',
    })
    // 来源不对、类型不在白名单、字段形状不对：一律丢弃。
    expect(parseMapFrameMessage({ source: 'evil', type: 'ready' })).toBeNull()
    expect(parseMapFrameMessage({ source: 'spbf-tencent-map-frame', type: 'eval' })).toBeNull()
    expect(parseMapFrameMessage({ source: 'spbf-tencent-map-frame', type: 'jump' })).toBeNull()
    expect(
      parseMapFrameMessage({
        source: 'spbf-tencent-map-frame',
        type: 'jump',
        placeId: 'x'.repeat(201),
      }),
    ).toBeNull()
    expect(parseMapFrameMessage(null)).toBeNull()
    expect(parseMapFrameMessage('ready')).toBeNull()
  })

  it('error 消息截断，不把帧内任意长文本带进界面', () => {
    const parsed = parseMapFrameMessage({
      source: 'spbf-tencent-map-frame',
      type: 'error',
      message: '错'.repeat(500),
    })
    expect(parsed?.type).toBe('error')
    if (parsed?.type === 'error') expect(parsed.message).toHaveLength(200)
  })

  it('入站事件必须来自本帧且为 opaque origin', () => {
    const frameWindow = {} as Window
    expect(isMapFrameEvent({ source: frameWindow, origin: 'null' }, frameWindow)).toBe(true)
    expect(isMapFrameEvent({ source: frameWindow, origin: 'https://evil.example' }, frameWindow)).toBe(false)
    expect(isMapFrameEvent({ source: {} as Window, origin: 'null' }, frameWindow)).toBe(false)
    expect(isMapFrameEvent({ source: frameWindow, origin: 'null' }, null)).toBe(false)
  })

  it('sandbox 只给 allow-scripts', () => {
    expect(MAP_FRAME_SANDBOX).toBe('allow-scripts')
    expect(MAP_FRAME_SRC).toBe('map-frame.html')
  })
})

describe('腾讯地图隔离契约（主渲染进程不加载远程脚本）', () => {
  it('渲染层源码里没有腾讯脚本地址，也没有动态注入 script', () => {
    for (const path of rendererSources(join(ROOT, 'src/renderer'))) {
      const source = readFileSync(path, 'utf8')
      expect(source, path).not.toContain('map.qq.com')
      expect(source, path).not.toMatch(/createElement\(['"]script['"]\)/)
    }
  })

  it('远程脚本只在隔离页里，隔离页不引用 window.api / preload', () => {
    const frame = read('src/renderer/map-frame.html')
    expect(frame).toContain('https://map.qq.com/api/js')
    // 注释里会提这两个词；钉的是代码不调用它们。
    expect(frame).not.toMatch(/window\.api\s*[.(]/)
    expect(frame).not.toMatch(/<script[^>]+src=/)
    // 隔离页自带 CSP：脚本只放行腾讯域。
    expect(frame).toContain("script-src 'unsafe-inline' https://map.qq.com")
    expect(frame).toContain("default-src 'none'")
    // 出站全收紧到腾讯域：connect/img/frame 不许裸 https:（帧内脚本不能
    // 把 Key 或地名外带到任意域）。瓦片域同为 *.qq.com/*.gtimg.com。
    for (const directive of ['connect-src', 'img-src', 'frame-src', 'child-src', 'font-src']) {
      const line = new RegExp(`${directive} ([^;]+);`).exec(frame)?.[1] ?? ''
      expect(line, directive).not.toMatch(/(^| )https:( |$)/)
      expect(line, directive).toContain('https://*.qq.com')
    }
  })

  it('主 CSP 不放宽：script-src 仍 self，frame-src 只 self', () => {
    const config = read('electron.vite.config.ts')
    expect(config).toContain(`"script-src 'self'"`)
    expect(config).toContain(`"frame-src 'self'"`)
    expect(config).not.toMatch(/script-src[^"]*https:/)
    // 隔离页作为独立入口产出，且不叠主 CSP。
    expect(config).toContain('map-frame.html')
  })

  it('地图页用 sandbox iframe 装隔离页，不再 import 旧加载器', () => {
    const page = read('src/renderer/pages/BookMapPage.vue')
    expect(page).toContain('<iframe')
    expect(page).toContain(':sandbox="MAP_FRAME_SANDBOX"')
    expect(page).not.toContain('tencentMapLoader')
    expect(page).not.toContain('loadTencentMap')
  })
})
