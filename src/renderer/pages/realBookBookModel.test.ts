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


describe('BookModel 右订', () => {
  function fixture(rightBound: boolean, turned = 1, open = true) {
    const textures = Array.from({ length: 12 }, () => new THREE.Texture())
    const boards = cover()
    const book = new BookModel({ rightBound, leafCount: 6, turned, open, cover: boards, getTexture: n => textures[n] })
    settle(book)
    return { book, textures, boards }
  }

  it('页序、纸厚与正背纹理不变，纸叶、书口和板材都反射到另一真实纸侧', () => {
    const standard = fixture(false)
    const rebound = fixture(true)
    const sample = (book: BookModel, side: 1 | -1, u: number) => {
      const page = book.pageSurface(side)!
      page.mesh.updateWorldMatrix(true, false)
      return page.pointAt(u, 0.5, new THREE.Vector3()).applyMatrix4(page.mesh.matrixWorld)
    }
    expect(rebound.book.settledTurned).toBe(1)
    expect(rebound.book.pageSurface(1)!.uniforms.uFront.value).toBe(rebound.textures[2])
    expect(rebound.book.pageSurface(-1)!.uniforms.uBack.value).toBe(rebound.textures[1])
    for (const side of [1, -1] as const) {
      const a = sample(standard.book, side, 1)
      const b = sample(rebound.book, side, 1)
      expect(b.x).toBeCloseTo(-a.x)
      expect(b.z).toBeCloseTo(a.z)
    }
    expect(rebound.book.stackTop(1)).toBeGreaterThan(rebound.book.stackTop(-1))
    const winding = (book: BookModel) => {
      const signs: number[] = []
      book.group.updateMatrixWorld(true)
      book.group.traverse(object => {
        if (object instanceof THREE.Mesh) signs.push(Math.sign(object.matrixWorld.determinant()))
      })
      return signs
    }
    expect(winding(rebound.book)).toEqual(winding(standard.book).map(sign => -sign))
    standard.book.dispose()
    rebound.book.dispose()
  })

  it('中缝保留在原 UV 起点，正面、背面及透墨反向采样，封面 UV 回正', () => {
    const { book, boards } = fixture(true, 0, false)
    const leaf = book.pageSurface(1)!
    const shader = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <begin_vertex>',
      fragmentShader: '#include <common>\n#include <map_fragment>\n#include <opaque_fragment>',
    } as Parameters<typeof leaf.material.onBeforeCompile>[0]
    leaf.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('uvF = vec2(1.0 - vPUv.x, vPUv.y)')
    expect(shader.fragmentShader).toContain('gl_FrontFacing ? texture2D(uFront, uvF).rgb : texture2D(uBack, vec2(1.0 - uvF.x, uvF.y))')
    expect(shader.fragmentShader).toContain('gl_FrontFacing ? texture2D(uBack, vec2(1.0 - uvF.x, uvF.y), 2.2)')
    expect(shader.fragmentShader).toContain('exp(-vPUv.x * 14.0)')
    const covers: THREE.Mesh[] = []
    book.group.traverse(object => {
      if (object instanceof THREE.Mesh && Array.isArray(object.material) && (object.material[5] as THREE.MeshStandardMaterial | undefined)?.map === boards.outer) covers.push(object)
    })
    const front = covers[0]!
    expect(front).toBeDefined()
    front.updateWorldMatrix(true, false)
    const { position, normal, uv } = front.geometry.attributes
    const samples = Array.from({ length: uv.count }, (_, i) => i)
      .filter(i => normal.getZ(i) < -0.99)
      .map(i => ({ x: new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(front.matrixWorld).x, u: uv.getX(i) }))
      .sort((a, b) => a.x - b.x)
    expect(samples[0]!.u).toBeLessThan(samples.at(-1)!.u)
    expect(book.group.position.x).toBeGreaterThan(0)
    book.dispose()
  })

  it('飞叶翻出、落定与回翻仍只回报逻辑叶序', () => {
    const { book, textures } = fixture(true, 1)
    const settled: number[] = []
    book.onSettle = turned => settled.push(turned)
    expect(book.turn(1, 1, 'quick')).toBe(1)
    settle(book)
    const flying = book.group.children.find(child => child instanceof THREE.Mesh)!
    expect(flying).toBeDefined()
    flying.updateWorldMatrix(true, false)
    expect(flying.matrixWorld.determinant()).toBeLessThan(0)
    for (let i = 0; i < 50; i++) book.update(1 / 60)
    expect(settled).toEqual([2])
    expect(book.pageSurface(-1)!.uniforms.uBack.value).toBe(textures[3])
    expect(book.turn(-1, 1, 'quick')).toBe(1)
    for (let i = 0; i < 50; i++) book.update(1 / 60)
    expect(settled).toEqual([2, 1])
    book.dispose()
  })
})
