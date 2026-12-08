import { describe, expect, it } from 'vitest'
import { isNightNow, isWithinNightWindow, normalizeClockText, parseClockMinutes } from './readerSchedule'

describe('parseClockMinutes', () => {
  it('解析 24 小时制 HH:mm', () => {
    expect(parseClockMinutes('00:00')).toBe(0)
    expect(parseClockMinutes('22:30')).toBe(22 * 60 + 30)
    expect(parseClockMinutes('23:59')).toBe(23 * 60 + 59)
    expect(parseClockMinutes(' 07:05 ')).toBe(7 * 60 + 5)
  })

  it('拒绝非法写法', () => {
    for (const bad of ['24:00', '7:00', '07:60', '0700', '22:5', '', null, 22, '07:00:00']) {
      expect(parseClockMinutes(bad)).toBeNull()
    }
  })
})

describe('normalizeClockText', () => {
  it('合法值原样保留，非法值回退', () => {
    expect(normalizeClockText('9:00', '22:00')).toBe('22:00')
    expect(normalizeClockText('09:00', '22:00')).toBe('09:00')
    expect(normalizeClockText(undefined, '07:00')).toBe('07:00')
  })
})

describe('isWithinNightWindow', () => {
  it('普通区间左闭右开', () => {
    expect(isWithinNightWindow(0, '00:00', '06:00')).toBe(true)
    expect(isWithinNightWindow(6 * 60, '00:00', '06:00')).toBe(false)
    expect(isWithinNightWindow(5 * 60 + 59, '00:00', '06:00')).toBe(true)
  })

  it('跨零点按「晚于开始或早于结束」判断', () => {
    const start = '22:00'
    const end = '07:00'
    expect(isWithinNightWindow(23 * 60, start, end)).toBe(true)
    expect(isWithinNightWindow(0, start, end)).toBe(true)
    expect(isWithinNightWindow(6 * 60 + 59, start, end)).toBe(true)
    expect(isWithinNightWindow(7 * 60, start, end)).toBe(false)
    expect(isWithinNightWindow(12 * 60, start, end)).toBe(false)
    expect(isWithinNightWindow(21 * 60 + 59, start, end)).toBe(false)
  })

  it('起止同值是空窗口，不是整天', () => {
    expect(isWithinNightWindow(12 * 60, '09:00', '09:00')).toBe(false)
  })

  it('非法时间或 NaN 一律不在窗口内', () => {
    expect(isWithinNightWindow(12 * 60, 'bad', '07:00')).toBe(false)
    expect(isWithinNightWindow(Number.NaN, '22:00', '07:00')).toBe(false)
  })
})

describe('isNightNow', () => {
  const at = (hour: number, minute: number) => new Date(2026, 11, 2, hour, minute, 0)

  it('未启用时永远不是夜间', () => {
    expect(isNightNow({ enabled: false, start: '22:00', end: '07:00' }, at(23, 0))).toBe(false)
    expect(isNightNow(undefined, at(23, 0))).toBe(false)
  })

  it('启用后按本机时刻判断，跨零点可用', () => {
    const schedule = { enabled: true, start: '22:00', end: '07:00' }
    expect(isNightNow(schedule, at(23, 30))).toBe(true)
    expect(isNightNow(schedule, at(3, 0))).toBe(true)
    expect(isNightNow(schedule, at(15, 0))).toBe(false)
  })
})
