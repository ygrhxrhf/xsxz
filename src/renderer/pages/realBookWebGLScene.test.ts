// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { RealBookWebGLScene } from './realBookWebGLScene'

// 让真实 Three 场景／几何／相机运行；jsdom 仅替换无法建立的 GPU 上下文。
vi.mock('three', async importActual => ({
  ...await importActual<typeof THREE>(),
  WebGLRenderer: class {
    domElement = document.createElement('canvas')
    capabilities = { getMaxAnisotropy: () => 1 }
    shadowMap = {}
    setPixelRatio() {}
    setSize() {}
    render(scene: THREE.Scene) { scene.updateMatrixWorld(true) }
    dispose() {}
  },
}))
vi.mock('./realBookDesk', async () => {
  const { Mesh } = await import('three')
  return { createDesk: () => ({ mesh: new Mesh(), setSurface() {} }) }
})
const raster = vi.hoisted(() => ({ calls: [] as Array<[number, string]> }))
vi.mock('./realBookTextureRasterizer', () => ({
  RealBookTextureRasterizer: class {
    get(_key: string, plan: { pageNumber: number }, style: { side: string }, _scale: number, fallback: unknown) {
      raster.calls.push([plan.pageNumber, style.side])
      return fallback
    }
    dispose() {}
  },
}))

const sceneList: RealBookWebGLScene[] = []
const frameQueue = new Map<number, FrameRequestCallback>()
let time = 0
const advance = (frames: number) => {
  for (let i = 0; i < frames; i++) {
    time += 1000 / 60
    const current = [...frameQueue.values()]
    frameQueue.clear()
    for (const callback of current) callback(time)
  }
}

beforeEach(() => {
  let next = 0
  time = 0
  raster.calls.length = 0
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frameQueue.set(++next, cb); return next })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frameQueue.delete(id))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect() {}, strokeRect() {}, save() {}, restore() {}, scale() {}, translate() {}, drawImage() {},
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 24 }), fillText() {},
  } as unknown as CanvasRenderingContext2D)
})
afterEach(() => {
  sceneList.splice(0).forEach(scene => scene.dispose())
  frameQueue.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function makeScene(rightBound: boolean, turned = 1, open = true, singlePage = false) {
  const host = document.createElement('div')
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 900))
  const scene = new RealBookWebGLScene(host, {
    pages: { left: null, right: null }, pageAt: index => ({ pageNumber: index + 1, chapterTitle: '', items: [] }),
    rightBound, turned, open, singlePage, tiltDeg: 16, zoom: 1, pageCount: 9,
    desk: 'walnut', endpaper: 'ivory', bookTitle: '甲乙丙丁', bookAuthor: '',
    style: { paper: '#fff', ink: '#000', muted: '#666', fontSize: 26, fontFamily: 'serif', lineHeight: 30, paragraphGap: 0 },
  })
  sceneList.push(scene)
  advance(4)
  return scene
}

function outerPoint(scene: RealBookWebGLScene, physicalSide: -1 | 1, logicalSide: 'left' | 'right') {
  const quad = scene.getPageScreenQuad(logicalSide)
  const u = physicalSide === -1 ? 0.03 : 0.97
  const at = (axis: 'x' | 'y') => ((quad[0][axis] + quad[3][axis]) * (1 - u) + (quad[1][axis] + quad[2][axis]) * u) / 2
  return { x: at('x'), y: at('y') }
}

describe('WebGL 右订场景', () => {
  it('逻辑纹理槽仍相同，投影真实反射且页内纸面 X 不倒置', () => {
    const leftBound = makeScene(false)
    raster.calls.length = 0
    const rightBound = makeScene(true)
    expect(raster.calls).toContainEqual([3, 'left']) // index 2: logical right
    expect(raster.calls).toContainEqual([2, 'right']) // index 1: logical left
    for (const side of ['left', 'right'] as const) {
      const before = leftBound.getPageScreenQuad(side)
      const after = rightBound.getPageScreenQuad(side)
      expect(after[0].x).toBeLessThan(after[1].x)
      expect(after[3].x).toBeLessThan(after[2].x)
      expect(after[0].x + before[1].x).toBeCloseTo(1200)
      expect(after[1].x + before[0].x).toBeCloseTo(1200)
      expect(after[0].y).toBeCloseTo(before[1].y)
    }
    rightBound.setPageSource(() => null, 9, false, 0, false)
    expect(rightBound.settledTurned).toBe(0)
    advance(4)
    expect(rightBound.getPageScreenQuad('right')[0].x).toBeGreaterThanOrEqual(599)
  })

  it('左外口点击前进，右外口拖拽后退，取消不改叶序', () => {
    const scene = makeScene(true)
    const left = outerPoint(scene, -1, 'right')
    expect(scene.hoverZoneAt(left.x, left.y)?.side).toBe(-1)
    expect(scene.beginDragAt(left.x, left.y)).toBe(true)
    scene.endDrag(0, false, true)
    advance(70)
    expect(scene.settledTurned).toBe(2)
    const right = outerPoint(scene, 1, 'left')
    expect(scene.hoverZoneAt(right.x, right.y)?.side).toBe(1)
    expect(scene.beginDragAt(right.x, right.y)).toBe(true)
    scene.moveDragAt(left.x, left.y)
    advance(8)
    scene.cancelDrag()
    advance(240)
    expect(scene.settledTurned).toBe(2)
    expect(scene.beginDragAt(right.x, right.y)).toBe(true)
    scene.moveDragAt(left.x, left.y)
    scene.endDrag(-15, true, false)
    advance(240)
    expect(scene.settledTurned).toBe(1)
  })

  it('封面从物理左外口打开，落定不改变页序', () => {
    const scene = makeScene(true, 0, false)
    const rect = scene.getBookScreenRect()
    const x = rect.left + rect.width * 0.2
    const y = rect.top + rect.height * 0.5
    const settled: Array<[number, boolean]> = []
    scene.onSettle = (turned, open) => settled.push([turned, open])
    expect(scene.zoneAt(x, y)).toMatchObject({ zone: 'cover', side: -1 })
    expect(scene.beginDragAt(x, y)).toBe(true)
    scene.endDrag(0, false, true)
    advance(180)
    expect(scene.fullyOpen).toBe(true)
    expect(settled).toEqual([[0, true]])
  })

  it('窄窗保持真实纸面居中，左右外口仍各有翻页方向', () => {
    const scene = makeScene(true, 1, true, true)
    const l = outerPoint(scene, -1, 'right')
    const r = outerPoint(scene, 1, 'right')
    expect((l.x + r.x) / 2).toBeCloseTo(600)
    expect(scene.beginDragAt(l.x, l.y)).toBe(true)
    scene.endDrag(0, false, true)
    advance(35)
    expect(scene.settledTurned).toBe(2)
    expect(scene.beginDragAt(r.x, r.y)).toBe(true)
    scene.endDrag(0, false, true)
    advance(35)
    expect(scene.settledTurned).toBe(1)
    scene.setPageSource(() => null, 9, true, 8)
    expect(scene.canTurn(1)).toBe(false)
  })
})
