import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

/**
 * 透墨强度的接线契约：Reader 面板的「透墨」三档 → realBookLook 持久化 →
 * RealBookStage prop → RealBookWebGLStage → scene → BookModel → 纸材质 uniform。
 * jsdom 没有 WebGL，渲染链路只能到这里为止，逐跳断言接线本身。
 */
describe('真实书籍透墨强度接线', () => {
  it('外观面板挂「透墨」三档，档位写回 realBookLook.showThrough', async () => {
    const source = await readFile(new URL('./Reader.vue', import.meta.url), 'utf-8')
    expect(source).toContain('aria-label="透墨强度"')
    expect(source).toContain('realBookLook.showThrough = item.value')
    expect(source).toContain(':show-through="realBookLook.showThrough"')
    expect(source).toContain('showThroughActive(item.value)')
  })

  it('档位表是 关 0 / 淡 0.05 / 强 0.16，默认淡，三处共用材质常量', async () => {
    const look = await readFile(new URL('./realBookLook.ts', import.meta.url), 'utf-8')
    expect(look).toContain("value: 0, label: '关'")
    expect(look).toContain("value: DEFAULT_INK_SHOW_THROUGH, label: '淡'")
    expect(look).toContain("value: 0.16, label: '强'")
    expect(look).toContain('showThrough: DEFAULT_INK_SHOW_THROUGH')
    expect(look).toContain("from './realBookPaperMaterial'")
    expect(look).toContain('Math.min(1, Math.max(0, parsed.showThrough))')
  })

  it('材质默认透墨压到 0.05，且整条链路都把值传下去', async () => {
    const material = await readFile(new URL('./realBookPaperMaterial.ts', import.meta.url), 'utf-8')
    expect(material).toContain('export const DEFAULT_INK_SHOW_THROUGH = 0.05')
    expect(material).toContain('mix(vec3(1.0), otherInk, uShowThrough)')

    const bookModel = await readFile(new URL('./realBookBookModel.ts', import.meta.url), 'utf-8')
    expect(bookModel).toContain('setShowThrough')
    expect(bookModel).toContain('lm.uniforms.uShowThrough.value = this.showThrough')

    const scene = await readFile(new URL('./realBookWebGLScene.ts', import.meta.url), 'utf-8')
    expect(scene).toContain('setInkShowThrough')
    expect(scene).toContain('book.setShowThrough(this.showThrough)')

    const stage = await readFile(new URL('./RealBookWebGLStage.vue', import.meta.url), 'utf-8')
    expect(stage).toContain('showThrough?: number')
    expect(stage).toContain('scene.setInkShowThrough(props.showThrough)')

    const shell = await readFile(new URL('./RealBookStage.vue', import.meta.url), 'utf-8')
    expect(shell).toContain(':show-through="showThrough"')
  })

  it('窄屏单页仍然强制关透墨（卷页背面自带淡墨，不叠加）', async () => {
    const bookModel = await readFile(new URL('./realBookBookModel.ts', import.meta.url), 'utf-8')
    expect(bookModel).toContain("lm.uniforms.uShowThrough.value = 0; lm.uniforms.uPhone.value = 1")
  })
})
