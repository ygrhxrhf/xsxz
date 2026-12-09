// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { canPageFrom, pageKeyDirection } from './realBookReaderKeyboard'

describe('真实书籍翻页键', () => {
  it.each([
    ['ArrowLeft', false, -1, 1], ['ArrowRight', false, 1, -1],
    ['PageUp', false, -1, -1], ['PageDown', false, 1, 1],
    [' ', false, 1, 1], [' ', true, -1, -1], ['Escape', false, null, null],
  ] as const)('%s（Shift=%s）只改变左右物理键', (key, shift, horizontal, vertical) => {
    expect(pageKeyDirection(key, shift)).toBe(horizontal)
    expect(pageKeyDirection(key, shift, true)).toBe(vertical)
  })

  it('输入框、滑块、弹窗与空格激活按钮保留按键', () => {
    const dialog = document.createElement('dialog')
    const child = dialog.appendChild(document.createElement('span'))
    const slider = document.createElement('div')
    slider.setAttribute('role', 'slider')
    for (const control of [document.createElement('input'), slider, child]) {
      expect(canPageFrom(control, 'ArrowLeft')).toBe(false)
    }
    expect(canPageFrom(document.createElement('button'), ' ')).toBe(false)
    expect(canPageFrom(document.createElement('div'), 'ArrowLeft')).toBe(true)
  })
})
