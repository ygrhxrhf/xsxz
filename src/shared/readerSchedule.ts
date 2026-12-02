import type { ReaderNightSchedule } from './types'

/**
 * 定时夜间的纯逻辑：`"HH:mm"` 解析与「某一时刻是否在窗口内」。
 *
 * 窗口允许跨零点（22:00 → 07:00），这是夜间阅读最常见的写法；
 * 起止同值视为空窗口而不是 24 小时——否则填了两个相同的时刻会把整本书刷成夜间。
 */

/** `"HH:mm"` → 当天第几分钟；非法输入返回 null。 */
export function parseClockMinutes(text: unknown): number | null {
  if (typeof text !== 'string') return null
  const matched = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text.trim())
  if (!matched) return null
  return Number(matched[1]) * 60 + Number(matched[2])
}

/** 规范化成 `"HH:mm"`；非法值回退缺省。 */
export function normalizeClockText(text: unknown, fallback: string): string {
  const minutes = parseClockMinutes(text)
  if (minutes === null) return fallback
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

/**
 * 某一时刻（当天第几分钟）是否落在窗口内：左闭右开。
 * `start < end` 是普通区间；`start > end` 跨零点；两者相等视为空窗口。
 */
export function isWithinNightWindow(minuteOfDay: number, start: string, end: string): boolean {
  const from = parseClockMinutes(start)
  const to = parseClockMinutes(end)
  if (from === null || to === null || from === to) return false
  if (!Number.isFinite(minuteOfDay)) return false
  const at = ((Math.floor(minuteOfDay) % 1440) + 1440) % 1440
  return from < to ? at >= from && at < to : at >= from || at < to
}

/** 当前时刻是否该是夜间：定时未启用、窗口非法都返回 false。 */
export function isNightNow(schedule: ReaderNightSchedule | undefined, date: Date): boolean {
  if (!schedule?.enabled) return false
  return isWithinNightWindow(date.getHours() * 60 + date.getMinutes(), schedule.start, schedule.end)
}
