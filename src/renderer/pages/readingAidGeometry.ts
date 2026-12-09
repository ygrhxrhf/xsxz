type LineRect = Pick<DOMRectReadOnly, 'top' | 'bottom' | 'width'>

/** 搜索命中、划线会把同一行切成多个文本片段。用实际换行的几何位置合并。 */
export function nearestReadingLine(rects: Iterable<LineRect>, y: number, top: number, bottom: number) {
  const lines: { top: number; bottom: number }[] = []
  const sorted = [...rects]
    .filter(r => r.width > 0 && r.bottom > r.top && r.bottom > top && r.top < bottom)
    .sort((a, b) => a.top - b.top)
  for (const r of sorted) {
    const last = lines.at(-1)
    const overlap = last ? Math.min(last.bottom, r.bottom) - r.top : 0
    if (last && overlap > Math.min(last.bottom - last.top, r.bottom - r.top) / 2) {
      last.bottom = Math.max(last.bottom, r.bottom)
    } else {
      lines.push({ top: r.top, bottom: r.bottom })
    }
  }
  let best: (typeof lines)[number] | undefined
  let distance = Infinity
  for (const line of lines) {
    const d = Math.abs((line.top + line.bottom) / 2 - y)
    if (d < distance) {
      distance = d
      best = line
    }
  }
  return best
}

export function readingTextRects(paragraph: HTMLElement): DOMRect[] {
  const rects: DOMRect[] = []
  const range = paragraph.ownerDocument.createRange()
  for (const node of paragraph.childNodes) {
    // 不测量朗读按钮、批注锚点和徽章，也不插入影响选区偏移的正文节点。
    if (node.nodeType !== Node.TEXT_NODE && !(node instanceof HTMLElement && node.matches('mark'))) continue
    range.selectNodeContents(node)
    rects.push(...range.getClientRects())
  }
  return rects
}
