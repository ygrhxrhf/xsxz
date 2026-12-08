<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch, type CSSProperties } from 'vue'
import type { ReaderLineGuide } from '@shared/types'
import { nearestReadingLine, readingTextRects } from './readingAidGeometry'

const props = defineProps<{
  mode: ReaderLineGuide
  focus: boolean
  active: boolean
  double?: boolean
  layout?: object
  paragraphFocus?: boolean
}>()
const emit = defineEmits<{ anchor: [number] }>()
const layer = ref<HTMLElement | null>(null)
const geometry = ref<CSSProperties | null>(null)
let host: HTMLElement | null = null
let pointer: { x: number; y: number } | null = null
let frame: number | null = null
let resize: ResizeObserver | undefined
let mutation: MutationObserver | undefined
const paragraphSelector = 'p[data-p]'

function measure() {
  const el = host
  const root = layer.value
  if (!props.active || !el || !root || el.clientHeight <= 0 || el.clientWidth <= 0) return null
  const doc = el.ownerDocument
  if (doc.getSelection()?.isCollapsed === false || typeof doc.elementFromPoint !== 'function') return null
  const box = el.getBoundingClientRect()
  const left = box.left + el.clientLeft
  const top = box.top + el.clientTop
  const right = left + el.clientWidth
  const bottom = top + el.clientHeight
  const y = props.mode === 'pointer' ? pointer?.y : (top + bottom) / 2
  if (y == null || y < top || y >= bottom) return null

  function hit(x: number, atY: number) {
    if (x < left || x >= right || atY < top || atY >= bottom) return null
    const paragraph = doc.elementFromPoint(x, atY)?.closest<HTMLElement>(paragraphSelector)
    return paragraph && el!.contains(paragraph) ? paragraph : null
  }

  let paragraph: HTMLElement | null = null
  if (props.mode === 'pointer') {
    paragraph = pointer ? hit(pointer.x, y) : null
  } else {
    const xs = props.double ? [0.25, 0.75] : [0.5]
    // 优先中线；中线落在段间距、短章页尾时，就近找可见正文，不遍历整章。
    const offsets = [0, -8, 8, -20, 20]
    for (const fraction of [0.1, 0.2, 0.3, 0.4, 0.48]) {
      const step = el.clientHeight * fraction
      offsets.push(-step, step)
    }
    for (const offset of offsets) {
      for (const x of xs) {
        paragraph = hit(left + el.clientWidth * x, y + offset)
        if (paragraph) break
      }
      if (paragraph) break
    }
    // 单行短章可能恰好落在采样点之间；每列二分找最近的可见段，不逐段测量。
    if (!paragraph) {
      const columns = el.querySelectorAll('.rb-sheet-column')
      let distance = Infinity
      for (const column of columns.length ? columns : [el]) {
        const nodes = column.querySelectorAll<HTMLElement>(paragraphSelector)
        let low = 0
        let high = nodes.length
        while (low < high) {
          const mid = (low + high) >>> 1
          if (nodes[mid]!.getBoundingClientRect().top < y) low = mid + 1
          else high = mid
        }
        for (const node of [nodes[low - 1], nodes[low]]) {
          if (!node) continue
          const rect = node.getBoundingClientRect()
          const d = Math.max(rect.top - y, y - rect.bottom, 0)
          if (rect.bottom > top && rect.top < bottom && d < distance) {
            paragraph = node
            distance = d
          }
        }
      }
    }
  }
  if (props.paragraphFocus) emit('anchor', paragraph ? Number(paragraph.dataset.p) : -1)
  if (!paragraph || (props.mode === 'off' && !props.focus)) return null
  const line = nearestReadingLine(readingTextRects(paragraph), y, top, bottom)
  if (!line) return null
  const bounds = paragraph.getBoundingClientRect()
  const lineTop = Math.max(top, line.top - 1)
  const lineBottom = Math.min(bottom, line.bottom + 1)
  const lineLeft = Math.max(left, bounds.left)
  const lineRight = Math.min(right, bounds.right)
  // 双栏网格的段落可能被相邻长段拉高；不要让留白变成鼠标命中区。
  if (props.mode === 'pointer' && (y < lineTop - 8 || y > lineBottom + 8)) return null
  if (lineRight <= lineLeft || lineBottom <= lineTop) return null
  return {
    top: `${el.scrollTop}px`,
    left: `${el.scrollLeft}px`,
    width: `${el.clientWidth}px`,
    height: `${el.clientHeight}px`,
    '--aid-line-top': `${lineTop - top}px`,
    '--aid-line-left': `${lineLeft - left}px`,
    '--aid-line-width': `${lineRight - lineLeft}px`,
    '--aid-line-height': `${lineBottom - lineTop}px`,
  }
}

function schedule() {
  if (frame != null || !props.active) return
  frame = requestAnimationFrame(() => {
    frame = null
    geometry.value = measure()
  })
}
function move(event: PointerEvent) {
  if (props.mode !== 'pointer' || event.pointerType === 'touch') return
  pointer = { x: event.clientX, y: event.clientY }
  schedule()
}
function leave() {
  pointer = null
  if (props.mode === 'pointer') schedule()
}

watch(() => [props.active, props.mode, props.focus, props.double, props.layout, props.paragraphFocus], () => {
  if (!props.active || props.mode === 'pointer') geometry.value = null
  if (!props.active) pointer = null
  schedule()
}, { flush: 'post' })

onMounted(() => {
  host = layer.value?.parentElement ?? null
  if (!host) return
  host.addEventListener('pointermove', move, { passive: true })
  host.addEventListener('pointerleave', leave)
  host.addEventListener('scroll', schedule, { passive: true })
  document.addEventListener('selectionchange', schedule)
  document.fonts?.addEventListener?.('loadingdone', schedule)
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(schedule)
    resize.observe(host)
  }
  mutation = new MutationObserver(records => {
    if (records.some(record => !layer.value?.contains(record.target))) schedule()
  })
  mutation.observe(host, { childList: true, subtree: true, characterData: true })
  schedule()
})
onBeforeUnmount(() => {
  if (frame != null) cancelAnimationFrame(frame)
  resize?.disconnect()
  mutation?.disconnect()
  host?.removeEventListener('pointermove', move)
  host?.removeEventListener('pointerleave', leave)
  host?.removeEventListener('scroll', schedule)
  document.removeEventListener('selectionchange', schedule)
  document.fonts?.removeEventListener?.('loadingdone', schedule)
})
</script>

<template>
  <div ref="layer" v-show="geometry" class="reading-line-aid" :style="geometry ?? undefined" aria-hidden="true">
    <div class="reading-line-band" :class="{ 'is-guide': mode !== 'off', 'is-focus': focus }" />
  </div>
</template>

<style scoped>
.reading-line-aid {
  position: absolute;
  overflow: clip;
  z-index: 1;
  pointer-events: none;
  user-select: none;
}
.reading-line-band {
  position: absolute;
  top: var(--aid-line-top);
  left: var(--aid-line-left);
  width: var(--aid-line-width);
  height: var(--aid-line-height);
  border-radius: 3px;
}
.reading-line-band.is-guide {
  background: color-mix(in srgb, var(--reader-paper-text, currentColor) 7%, transparent);
  box-shadow: inset 2px 0 color-mix(in srgb, var(--reader-paper-text, currentColor) 35%, transparent);
}
.reading-line-band.is-focus {
  box-shadow: 0 0 0 200vmax color-mix(in srgb, var(--reader-paper, #fff) 57%, transparent);
}
.reading-line-band.is-guide.is-focus {
  box-shadow: 0 0 0 200vmax color-mix(in srgb, var(--reader-paper, #fff) 57%, transparent),
    inset 2px 0 color-mix(in srgb, var(--reader-paper-text, currentColor) 35%, transparent);
}
</style>
