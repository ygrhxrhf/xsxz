import { describe, expect, it } from 'vitest'
import {
  REALBOOK_BATCH_BACK_STEP,
  REALBOOK_BATCH_LEAD,
  REALBOOK_BATCH_SIZE,
  realBookBatchBack,
  realBookBatchFollow,
  realBookBatchWindow,
} from './realBookBatchWindow'

const TOTAL = 2000

describe('realBookBatchWindow 窗口边界', () => {
  it('小章恒为整章一窗，负数与越界起点不炸', () => {
    expect(realBookBatchWindow(0)).toEqual({ start: 0, end: 0 })
    expect(realBookBatchWindow(-5, 99)).toEqual({ start: 0, end: 0 })
    expect(realBookBatchWindow(REALBOOK_BATCH_SIZE, 500)).toEqual({ start: 0, end: REALBOOK_BATCH_SIZE })
    expect(realBookBatchWindow(TOTAL, -10)).toEqual({ start: 0, end: REALBOOK_BATCH_SIZE })
    expect(realBookBatchWindow(TOTAL, TOTAL + 100)).toEqual({ start: TOTAL - REALBOOK_BATCH_SIZE, end: TOTAL })
  })

  it('非法输入返回空窗而不是抛异常', () => {
    expect(realBookBatchWindow(Number.NaN)).toEqual({ start: 0, end: 0 })
    expect(realBookBatchWindow(Number.NaN, 50)).toEqual({ start: 0, end: 0 })
    expect(realBookBatchWindow(TOTAL, Number.NaN)).toEqual({ start: 0, end: REALBOOK_BATCH_SIZE })
  })
})

describe('realBookBatchFollow 锚点跟随', () => {
  it('锚点在窗内且未踩到窗尾阈值：不动窗', () => {
    expect(realBookBatchFollow(0, TOTAL, 0)).toBeNull()
    expect(realBookBatchFollow(0, TOTAL, REALBOOK_BATCH_SIZE - REALBOOK_BATCH_LEAD - 1)).toBeNull()
    expect(realBookBatchFollow(500, TOTAL, 700)).toBeNull()
  })

  it('踩到窗尾阈值：前移一批，锚点前留 LEAD 段上下文', () => {
    const target = REALBOOK_BATCH_SIZE - REALBOOK_BATCH_LEAD
    expect(realBookBatchFollow(0, TOTAL, target)).toBe(target - REALBOOK_BATCH_LEAD)
    // 目标在最后一批的尾部：起点夹到最后一批开头，锚点仍在窗内。
    expect(realBookBatchFollow(0, TOTAL, 5000)).toBe(TOTAL - REALBOOK_BATCH_SIZE)
  })

  it('锚点跳出窗口（搜索/划线跳转）：一次迁到位', () => {
    expect(realBookBatchFollow(0, TOTAL, 800)).toBe(800 - REALBOOK_BATCH_LEAD)
    expect(realBookBatchFollow(1500, TOTAL, 100)).toBe(100 - REALBOOK_BATCH_LEAD)
    expect(realBookBatchFollow(0, TOTAL, 1800)).toBe(TOTAL - REALBOOK_BATCH_SIZE)
  })

  it('最后一批内前移不再动窗（含整章一窗恒不动）', () => {
    const lastStart = TOTAL - REALBOOK_BATCH_SIZE
    expect(realBookBatchFollow(lastStart, TOTAL, TOTAL - 1)).toBeNull()
    expect(realBookBatchFollow(0, REALBOOK_BATCH_SIZE, REALBOOK_BATCH_SIZE - 1)).toBeNull()
  })

  it('非法目标返回 null', () => {
    expect(realBookBatchFollow(0, TOTAL, -1)).toBeNull()
    expect(realBookBatchFollow(0, TOTAL, Number.NaN)).toBeNull()
    expect(realBookBatchFollow(0, 0, 0)).toBeNull()
  })
})

describe('realBookBatchBack 批首回翻', () => {
  it('批首页回翻：后移一个回退步，锚点回位后离窗尾比前移阈值远', () => {
    const start = 400
    const next = realBookBatchBack(start, TOTAL)
    expect(next).toBe(start - REALBOOK_BATCH_BACK_STEP)
    // 回位后锚点（原窗口起点）落在新窗内的位置：
    const offset = start - next!
    // 必须低于前移阈值（SIZE - LEAD），否则会立刻又前移、来回振荡。
    expect(offset).toBeLessThan(REALBOOK_BATCH_SIZE - REALBOOK_BATCH_LEAD)
  })

  it('已在批首、整章一窗、非法输入：不动窗', () => {
    expect(realBookBatchBack(0, TOTAL)).toBeNull()
    expect(realBookBatchBack(0, REALBOOK_BATCH_SIZE)).toBeNull()
    expect(realBookBatchBack(Number.NaN, TOTAL)).toBeNull()
    expect(realBookBatchBack(0, 0)).toBeNull()
  })

  it('回退步越过头时收到 0，不再负起点', () => {
    expect(realBookBatchBack(REALBOOK_BATCH_BACK_STEP - 10, TOTAL)).toBe(0)
  })
})

describe('前后移动来回振荡防护', () => {
  it('前移 → 回翻 → 前移的往复不会把窗口弹回去', () => {
    let start = 0
    // 前移：锚点踩到窗尾阈值
    let anchor = REALBOOK_BATCH_SIZE - REALBOOK_BATCH_LEAD
    const moved = realBookBatchFollow(start, TOTAL, anchor)
    expect(moved).not.toBeNull()
    start = moved!
    // 回翻到批首页：锚点≈新窗起点
    const back = realBookBatchBack(start, TOTAL)
    expect(back).not.toBeNull()
    start = back!
    anchor = start + REALBOOK_BATCH_BACK_STEP
    // 前移阈值检查：不能触发
    expect(realBookBatchFollow(start, TOTAL, anchor)).toBeNull()
  })
})
