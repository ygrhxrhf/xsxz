import { describe, expect, it } from 'vitest'
import { GutterFold } from './realBookGutterFold'

describe('书脊柔性弯折（GutterFold）', () => {
  it('theta 非法（<=0 或 >=π）时退化为恒等映射', () => {
    for (const theta of [0, -0.5, Math.PI, Math.PI + 1]) {
      const fold = new GutterFold(theta, 1)
      const p = fold.point(0.5, 0.2)
      expect(p.x).toBeCloseTo(0.5)
      expect(p.z).toBeCloseTo(0.2)
    }
  })

  it('铰链高度处的纸面不动（dx = 0）', () => {
    const fold = new GutterFold(Math.PI / 3, 1.4)
    const p = fold.point(0.4, 1.4)
    expect(p.x).toBeCloseTo(0.4)
    expect(p.z).toBeCloseTo(1.4)
  })

  it('|x| >= 0.8 的纸面完全不受弯折影响', () => {
    const fold = new GutterFold(Math.PI / 2, 1)
    for (const x of [0.8, 1.2, -0.8, -1.5]) {
      const p = fold.point(x, 0.3)
      expect(p.x).toBeCloseTo(x)
      expect(p.z).toBeCloseTo(0.3)
    }
  })

  it('弯折只发生在书脊附近：0 < |x| < 0.8 偏移方向朝书脊，且随距离衰减', () => {
    const fold = new GutterFold(Math.PI / 2, 1)
    const near = fold.point(0.2, 0)
    const mid = fold.point(0.5, 0)
    // 铰链 z=1、纸面 z=0：dx 与 sin 同号（theta=π/2 时 cos=0，纯 z 向修正）
    expect(near.z).toBeGreaterThan(0)
    // 平滑缓动（smoothstep）：中点的权重小于近点
    expect(Math.abs(mid.z)).toBeLessThan(Math.abs(near.z))
    // 反向 x 的弯折对称
    expect(fold.point(-0.2, 0).z).toBeCloseTo(near.z)
  })

  it('theta=π/2 时 x 不变（cos=0），只推 z', () => {
    const fold = new GutterFold(Math.PI / 2, 2)
    const p = fold.point(0.3, 0)
    expect(p.x).toBeCloseTo(0.3)
    expect(p.z).toBeGreaterThan(0)
  })

  it('连续输入给出连续输出（同一 x 上 z 邻域变化平滑）', () => {
    const fold = new GutterFold(Math.PI / 3, 1)
    let previous = fold.point(0.3, 0).z
    for (let z = 0.05; z <= 0.95; z += 0.05) {
      const current = fold.point(0.3, z).z
      expect(Math.abs(current - previous)).toBeLessThan(0.06)
      previous = current
    }
  })
})
