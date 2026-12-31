/**
 * 真实书籍超长章的章内分批窗口（纯函数）。
 *
 * 为什么要有：`RealBookStage` 的竖排页表是同步整章排的，横排 WebGL 也会整章分页；
 * 超长章（几百上千段）会把整章
 * 段落一次性交给排版器，页表与等待时间都随章长线性涨。把当前章切成固定段数的窗口，
 * 只把窗口内的段落喂给舞台，窗口滑动时靠段落锚点回位，就能把单次排版量封顶。
 *
 * 窗口滑动用两段滞回，避免「前移 → 落位在页首 → 立刻后移」来回振荡：
 * - 前移：锚点落在窗口尾部 `REALBOOK_BATCH_LEAD` 段以内（或跳出窗口）才动，
 *   新窗口在锚点前留 `REALBOOK_BATCH_LEAD` 段上下文；
 * - 后移：只在翻到批首页（页 0）时触发，一次回退 `REALBOOK_BATCH_BACK_STEP` 段，
 *   落位后锚点离新窗口尾部仍比前移阈值远一截。
 */

/** 一批最多多少段。约 30～60 页竖排正文，单次排版在几十毫秒量级。 */
export const REALBOOK_BATCH_SIZE = 320
/** 锚点前保留的上下文段数；也是「离窗尾多远开始前移」的阈值。 */
export const REALBOOK_BATCH_LEAD = 24
/** 回翻时一次后移的段数：回位后锚点落在窗内约 3/4 处，离窗尾还差 2×LEAD 段，低于前移阈值。 */
export const REALBOOK_BATCH_BACK_STEP = REALBOOK_BATCH_SIZE - REALBOOK_BATCH_LEAD * 3

export interface RealBookBatchWindow {
  start: number
  end: number
}

/** 把起点夹进合法范围并给出窗口。小章（总段数 ≤ 一批）恒为整章一窗。 */
export function realBookBatchWindow(total: number, start = 0): RealBookBatchWindow {
  if (!Number.isFinite(total) || total <= 0) return { start: 0, end: 0 }
  const count = Math.floor(total)
  if (count <= REALBOOK_BATCH_SIZE) return { start: 0, end: count }
  const maxStart = count - REALBOOK_BATCH_SIZE
  const raw = Number.isFinite(start) ? Math.floor(start) : 0
  const clamped = Math.min(maxStart, Math.max(0, raw))
  return { start: clamped, end: clamped + REALBOOK_BATCH_SIZE }
}

/**
 * 锚点跟随：目标段落在窗口有效区内就不动窗；踩到窗尾阈值或跳出窗口才返回新起点。
 * 返回 `null` 表示窗口不用动（包括已在最后一批）。
 */
export function realBookBatchFollow(start: number, total: number, target: number): number | null {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(target)) return null
  const win = realBookBatchWindow(total, start)
  if (win.end - win.start >= Math.floor(total)) return null
  const t = Math.floor(target)
  if (t < 0) return null
  if (t >= win.start && t < win.end - REALBOOK_BATCH_LEAD) return null
  const next = Math.min(Math.floor(total) - REALBOOK_BATCH_SIZE, Math.max(0, t - REALBOOK_BATCH_LEAD))
  return next === win.start ? null : next
}

/** 翻到批首页时把窗口往回接一批；已在批首（或整章一窗）返回 `null`。 */
export function realBookBatchBack(start: number, total: number): number | null {
  if (!Number.isFinite(total) || total <= 0) return null
  const win = realBookBatchWindow(total, start)
  if (win.end - win.start >= Math.floor(total) || win.start <= 0) return null
  const next = Math.max(0, win.start - REALBOOK_BATCH_BACK_STEP)
  return next === win.start ? null : next
}
