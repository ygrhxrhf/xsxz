import type { ReaderParagraphSpan } from './readerPager'

/**
 * 经典阅读的滚动轴。
 *
 * 横排读纵轴（`scrollTop` / `scrollHeight` / `clientHeight`）；竖排
 * （`writing-mode: vertical-rl`）读横轴，内容起点在纸面右侧、向左侧滚动，
 * Chrome 里 `scrollLeft` 的取值区间是 `[-max, 0]`。阅读器里所有「读到哪儿」的
 * 判断都只该和「位置 / 总长 / 可视长度」这三个标量打交道，具体是哪个轴由
 * `vertical` 决定，免得每处再各写一遍 ± 号。
 */
export interface ReaderAxis {
  /** 从本章起点算起的滚动位置（>= 0） */
  position: number
  /** 本章总长（横排是高度，竖排是宽度） */
  extent: number
  /** 可视长度 */
  viewport: number
}

export interface ReaderScrollMetrics {
  scrollTop: number
  scrollLeft: number
  scrollHeight: number
  scrollWidth: number
  clientHeight: number
  clientWidth: number
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0
}

/** 把滚动容器的度量换成阅读轴上的三个标量。 */
export function readerAxis(metrics: ReaderScrollMetrics, vertical: boolean): ReaderAxis {
  if (vertical) {
    return {
      position: Math.max(0, -finite(metrics.scrollLeft)),
      extent: Math.max(0, finite(metrics.scrollWidth)),
      viewport: Math.max(0, finite(metrics.clientWidth)),
    }
  }
  return {
    position: Math.max(0, finite(metrics.scrollTop)),
    extent: Math.max(0, finite(metrics.scrollHeight)),
    viewport: Math.max(0, finite(metrics.clientHeight)),
  }
}

/** 从正文滚动容器读阅读轴；容器还没挂载时返回 null。 */
export function readerAxisOf(el: HTMLElement | null | undefined, vertical: boolean): ReaderAxis | null {
  if (!el) return null
  return readerAxis(el, vertical)
}

/** 把阅读轴位置写回滚动容器（竖排写负的 scrollLeft，浏览器自己钳制两端）。 */
export function setReaderScroll(
  el: HTMLElement | null | undefined,
  vertical: boolean,
  position: number,
  behavior: ScrollBehavior = 'auto',
): void {
  if (!el) return
  const target = Number.isFinite(position) ? Math.max(0, position) : 0
  if (behavior === 'auto') {
    if (vertical) el.scrollLeft = -target
    else el.scrollTop = target
    return
  }
  el.scrollTo(vertical ? { left: -target, behavior } : { top: target, behavior })
}

/** 沿阅读轴前进 / 后退一段，用于「下一页」的连续滚动。 */
export function scrollReaderBy(
  el: HTMLElement | null | undefined,
  vertical: boolean,
  delta: number,
  behavior: ScrollBehavior = 'auto',
): void {
  if (!el || !Number.isFinite(delta)) return
  if (behavior !== 'auto') {
    el.scrollBy(vertical ? { left: -delta, behavior } : { top: delta, behavior })
    return
  }
  if (vertical) el.scrollLeft -= delta
  else el.scrollTop += delta
}

/**
 * 元素某条边在「正文内容坐标」里的读数。
 *
 * 横排以内容顶为 0（`edge - paneStart + position`）；竖排以内容右端为 0，
 * 越往左读数越大（`paneStart - edge + position`）。
 */
export function readerContentCoordinate(paneStart: number, edge: number, position: number, vertical: boolean): number {
  const offset = vertical ? paneStart - edge : edge - paneStart
  return offset + (Number.isFinite(position) ? position : 0)
}

/** 元素矩形在正文内容坐标里的起止（起 = 阅读先到的一端）。 */
export function readerSpanOfRect(
  rect: { top: number; right: number; width: number; height: number },
  paneRect: { top: number; right: number },
  vertical: boolean,
  position: number,
): ReaderParagraphSpan {
  const paneStart = vertical ? paneRect.right : paneRect.top
  const edge = vertical ? rect.right : rect.top
  const size = vertical ? rect.width : rect.height
  const start = readerContentCoordinate(paneStart, edge, position, vertical)
  return { top: start, bottom: start + size }
}

/** DOM 元素在正文内容坐标里的起止；零尺寸元素返回 null。 */
export function readerSpanOfElement(
  node: Element,
  pane: HTMLElement,
  vertical: boolean,
  position: number,
): ReaderParagraphSpan | null {
  const rect = node.getBoundingClientRect()
  const size = vertical ? rect.width : rect.height
  if (!(size > 0)) return null
  return readerSpanOfRect(rect, pane.getBoundingClientRect(), vertical, position)
}
