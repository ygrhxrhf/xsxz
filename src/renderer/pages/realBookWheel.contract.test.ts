import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readerWheelIntent } from './realBookViewGestures'

/**
 * WebGL wheel 双处理回归：子舞台在父层 viewport 内，两边都绑 @wheel 时
 * macOS 无修饰滚轮会子舞台翻一页、冒泡到父层再翻一页。钉住「只父层处理」。
 */
describe('RealBook wheel 只处理一次', () => {
  it('WebGL 子舞台不绑 wheel，父层 viewport 是唯一处理者', async () => {
    const [stage, webgl] = await Promise.all([
      readFile(join(process.cwd(), 'src/renderer/pages/RealBookStage.vue'), 'utf-8'),
      readFile(join(process.cwd(), 'src/renderer/pages/RealBookWebGLStage.vue'), 'utf-8'),
    ])
    expect(webgl).not.toContain('@wheel')
    expect(webgl).not.toContain('readerWheelIntent')
    expect(stage.match(/@wheel=/g)).toHaveLength(1)
    expect(stage).toContain('<div class="real-book-viewport" @wheel="onWheel">')
  })

  it('macOS 无修饰滚轮是翻页（pan），带修饰/非 mac 是缩放', () => {
    const viewport = { clientWidth: 1200, clientHeight: 800 }
    const base = { deltaMode: 0, deltaX: 0, deltaY: 120, ctrlKey: false, metaKey: false }
    expect(readerWheelIntent(base, viewport, 'MacIntel')).toMatchObject({ kind: 'pan', y: 120 })
    expect(readerWheelIntent({ ...base, ctrlKey: true }, viewport, 'MacIntel').kind).toBe('zoom')
    expect(readerWheelIntent(base, viewport, 'Win32').kind).toBe('zoom')
  })
})
