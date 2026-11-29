// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'

// jsdom 没有真正的 2d canvas：StackBlock 的纸垛断面纹理在构造期就要画两笔，给个最小桩。
class Ctx2dStub {
  fillStyle = '#000'
  fillRect() {}
  fillText() {}
}
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
  return (type === '2d' ? new Ctx2dStub() : null) as unknown as RenderingContext
} as typeof HTMLCanvasElement.prototype.getContext

import { BookModel } from './realBookBookModel'
import type { CoverSet } from './realBookCover'

const cover = (): CoverSet => ({
  outer: new THREE.Texture(),
  outerBump: new THREE.Texture(),
  inner: new THREE.Texture(),
  cloth: new THREE.Color('#333333'),
  glossy: false,
  accent: '#333333',
})

const makeBook = (leafCount = 6) => new BookModel({
  leafCount,
  turned: 0,
  open: true,
  cover: cover(),
  getTexture: () => null as unknown as THREE.Texture,
})

// jumpTo 只标脏；rebuildRest 在 update 里跑，走一步才铺出静态叶。
const settle = (book: BookModel) => {
  for (let i = 0; i < 4; i += 1) book.update(1 / 60)
}

describe('BookModel 透墨强度', () => {
  it('setShowThrough 写到已摊开的叶上，新叶沿用同一值', () => {
    const book = makeBook()
    book.jumpTo(2)
    settle(book)
    const topL = book.pageSurface(-1)
    expect(topL).not.toBeNull()
    expect(topL!.uniforms.uShowThrough.value).toBe(0.05)

    book.setShowThrough(0)
    expect(book.pageSurface(-1)!.uniforms.uShowThrough.value).toBe(0)
    // 再翻一张：新 acquire 的叶（含池里复用的）必须继承当前档位。
    book.jumpTo(3)
    settle(book)
    expect(book.pageSurface(-1)!.uniforms.uShowThrough.value).toBe(0)
    book.setShowThrough(0.16)
    expect(book.pageSurface(-1)!.uniforms.uShowThrough.value).toBe(0.16)
  })

  it('非法值钳制到 [0, 1]；窄屏单页强制 0（卷页背面自带淡墨，不叠加）', () => {
    const book = makeBook()
    book.setShowThrough(9)
    book.jumpTo(1)
    settle(book)
    expect(book.pageSurface(-1)!.uniforms.uShowThrough.value).toBe(1)

    const phone = new BookModel({
      leafCount: 6,
      turned: 0,
      open: true,
          cover: cover(),
      getTexture: () => null as unknown as THREE.Texture,
      singlePage: true,
    })
    phone.setShowThrough(0.16)
    phone.jumpTo(1)
    settle(phone)
    // 窄屏只有右侧一张纸，查右页那片叶。
    expect(phone.pageSurface(1)!.uniforms.uShowThrough.value).toBe(0)
  })
})
