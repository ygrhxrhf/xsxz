<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { buildPageTexturePlan, drawPageTexture, type RealBookTexturePage, type RealBookTextureStyle } from './realBookTexture'
import { compareSelectionPoints, orderSelection, verticalCaretAt, verticalSelectionText, type CrossSelectionRange, type VerticalSelectionPoint } from './realBookCrossSelection'
import { verticalPageInteraction } from './realBookTextLayer'
import RealBookVerticalTextLayer from './RealBookVerticalTextLayer.vue'
import { createResizeCoalescer } from '../resizeCoalesce'

const props = defineProps<{
  pages: { side: 'left' | 'right'; page: RealBookTexturePage | null }[]
  styleOptions: RealBookTextureStyle
  bookId: string
  singlePage: boolean
  zoom: number
  degraded: boolean
  paragraphText: (index: number) => string | undefined
}>()
const emit = defineEmits<{
  'edit-note': [id: string]
  'select-range': [range: CrossSelectionRange]
  'clear-selection': []
}>()
const paperEl = ref<HTMLElement | null>(null)
defineExpose({ paperEl })

const images = shallowRef<ReadonlyMap<string, CanvasImageSource>>(new Map())
const pending = new Map<string, HTMLImageElement>()
const imageFiles = computed(() => [...new Set(props.pages.flatMap(({ page }) =>
  page?.items.flatMap((item) => item.kind === 'image' ? [item.file] : []) ?? [],
))])
function resetImages(): void {
  for (const img of pending.values()) img.onload = img.onerror = null
  pending.clear()
  images.value = new Map()
}
watch(() => props.bookId, resetImages)
watch([() => props.bookId, imageFiles], () => {
  if (!props.bookId || typeof Image === 'undefined') return
  const current = new Set(imageFiles.value)
  for (const [file, image] of pending) if (!current.has(file)) {
    image.onload = image.onerror = null
    pending.delete(file)
  }
  if ([...images.value.keys()].some((file) => !current.has(file))) {
    images.value = new Map([...images.value].filter(([file]) => current.has(file)))
  }
  for (const file of current) {
    if (pending.has(file)) continue
    const image = new Image()
    pending.set(file, image)
    image.crossOrigin = 'anonymous'
    image.decoding = 'async'
    image.onload = () => { images.value = new Map(images.value).set(file, image) }
    image.src = `spbf-image://i/${encodeURIComponent(props.bookId)}/${encodeURIComponent(file)}`
  }
}, { immediate: true })
onBeforeUnmount(resetImages)

const plans = computed(() => props.pages.map(({ page, side }) => {
  if (!page) return null
  const style = { ...props.styleOptions, side, images: images.value }
  return drawPageTexture(buildPageTexturePlan(page, style), style)
}))
const canvases = new Map<number, HTMLCanvasElement>()
function paintCanvas(index: number, canvas: HTMLCanvasElement): void {
  const source = plans.value[index]
  if (!source) return
  canvas.width = source.width
  canvas.height = source.height
  canvas.getContext('2d')?.drawImage(source, 0, 0)
}
function setCanvas(el: unknown, index: number): void {
  if (el instanceof HTMLCanvasElement) {
    canvases.set(index, el)
    paintCanvas(index, el)
  } else canvases.delete(index)
}
watch(plans, () => { for (const [index, canvas] of canvases) paintCanvas(index, canvas) }, { flush: 'post' })
const ratio = computed(() => (props.styleOptions.pageWidth ?? 640) / (props.styleOptions.pageHeight ?? 920))
const models = computed(() => props.pages.map(({ page }) => page ? verticalPageInteraction(page, props.styleOptions) : null))
const overlay = ref<HTMLElement | null>(null)
const displayScale = ref(1)
watch(overlay, (el, _old, onCleanup) => {
  if (!el) return
  const resize = () => { displayScale.value = el.getBoundingClientRect().width / (props.styleOptions.pageWidth ?? 640) }
  resize()
  if (typeof ResizeObserver === 'undefined') return
  const coalescer = createResizeCoalescer(resize)
  const observer = new ResizeObserver(coalescer.schedule)
  observer.observe(el)
  onCleanup(() => { observer.disconnect(); coalescer.cancel() })
}, { flush: 'post' })
watch(() => props.styleOptions.pageWidth, () => {
  if (overlay.value) displayScale.value = overlay.value.getBoundingClientRect().width / (props.styleOptions.pageWidth ?? 640)
}, { flush: 'post' })

const selection = shallowRef<{ anchor: VerticalSelectionPoint; end: VerticalSelectionPoint } | null>(null)
let pointer: { id: number; x: number; y: number; anchor: VerticalSelectionPoint; moved: boolean } | null = null
function caretAt(e: PointerEvent, strict: boolean): VerticalSelectionPoint | null {
  const panes = paperEl.value?.querySelectorAll<HTMLElement>('.rb-flat-page')
  if (!panes?.length) return null
  let best: { distance: number; point: VerticalSelectionPoint } | null = null
  for (const [index, model] of models.value.entries()) {
    const rect = panes[index]?.getBoundingClientRect()
    if (!model || !rect?.width || !rect.height) continue
    const x = (e.clientX - rect.left) / rect.width * model.width
    const y = (e.clientY - rect.top) / rect.height * model.height
    const distance = Math.hypot(Math.max(-x, x - model.width, 0), Math.max(-y, y - model.height, 0))
    if ((strict && distance > 0) || (best && best.distance <= distance)) continue
    const point = verticalCaretAt(model.runs, x, y, strict)
    if (point) best = { distance, point }
  }
  return best?.point ?? null
}
function startSelection(e: PointerEvent): void {
  if (e.button !== 0 || !e.isPrimary || (e.target as HTMLElement | null)?.closest('button, [role="button"]')) return
  selection.value = null
  const anchor = caretAt(e, true)
  if (!anchor) { emit('clear-selection'); return }
  pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, anchor, moved: false }
  paperEl.value?.setPointerCapture?.(e.pointerId)
}
function moveSelection(e: PointerEvent): void {
  const p = pointer
  if (!p || p.id !== e.pointerId || (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5)) return
  p.moved = true
  const end = caretAt(e, false)
  if (end) selection.value = { anchor: p.anchor, end }
}
let suppressMouseup = false
function finishSelection(e: PointerEvent): void {
  if (!pointer || pointer.id !== e.pointerId) return
  const moved = pointer.moved
  pointer = null
  if (!moved || !selection.value) return
  suppressMouseup = true
  window.setTimeout(() => { suppressMouseup = false }, 0)
  const [from, to] = orderSelection(selection.value.anchor, selection.value.end)
  if (!compareSelectionPoints(from, to)) return
  const start = from as VerticalSelectionPoint
  const end = to as VerticalSelectionPoint
  emit('select-range', { startParagraph: start.sourceParagraph, startOffset: start.offset,
    endParagraph: end.sourceParagraph, endOffset: end.offset, startChapterId: start.chapterId, endChapterId: end.chapterId, x: e.clientX, y: e.clientY })
}
function cancelSelection(): void { pointer = null; selection.value = null }
function protectSelection(e: MouseEvent): void { if (suppressMouseup) e.stopPropagation() }
watch(() => props.pages.map(({ page }) => page?.pageNumber).join(','), cancelSelection)
function copySelection(e: ClipboardEvent): void {
  if (!selection.value || e.defaultPrevented || !e.clipboardData || (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable]')) return
  const text = verticalSelectionText(selection.value.anchor, selection.value.end, props.paragraphText)
  if (text === null) return
  e.clipboardData.setData('text/plain', text)
  e.preventDefault()
}
watch(selection, (selected, _, onCleanup) => {
  if (!selected) return
  document.addEventListener('copy', copySelection)
  onCleanup(() => document.removeEventListener('copy', copySelection))
})
</script>

<template>
  <div class="rb-vertical-flat" :class="{ 'is-single': singlePage }">
    <div
      ref="paperEl"
      class="rb-flat-spread"
      @pointerdown="startSelection"
      @pointermove="moveSelection"
      @pointerup="finishSelection"
      @pointercancel="cancelSelection"
      @mouseup="protectSelection"
      :style="{ '--paper-ratio': ratio, '--paper': styleOptions.paper, '--zoom': zoom, '--pages': singlePage ? 1 : 2 }"
    >
      <section
        v-for="({ page, side }, index) in pages"
        :key="side"
        class="rb-flat-page"
        :class="`rb-flat-${side}`"
        :data-rb-page="page?.pageNumber"
        :aria-label="page ? `第 ${page.pageNumber} 页` : '衬页'"
      >
        <canvas v-if="page" :ref="(el) => setCanvas(el, index)" aria-hidden="true" />
        <div v-if="page && models[index]" :ref="(el) => { if (index === pages.findIndex(({ page }) => !!page)) overlay = el as HTMLElement }" class="rb-flat-overlay">
          <div :style="{ position: 'absolute', inset: 0, transformOrigin: 'top left', transform: `scale(${displayScale})` }">
            <RealBookVerticalTextLayer :model="models[index]!" :selection="selection" show-marks @edit-note="emit('edit-note', $event)" />
          </div>
        </div>
      </section>
    </div>
    <p v-if="degraded" class="rb-flat-status" role="status">已切换为平面显示</p>
  </div>
</template>

<style scoped>
.rb-vertical-flat {
  display: grid;
  place-items: center;
  position: relative;
  width: 100%;
  height: 100%;
  container-type: size;
  overflow: auto;
}
.rb-flat-spread {
  display: grid;
  grid-template-columns: repeat(var(--pages), minmax(0, 1fr));
  grid-template-rows: auto;
  width: calc(min(96cqw, 92cqh * var(--paper-ratio) * var(--pages)) * var(--zoom));
  margin: auto;
  box-shadow: 0 10px 28px #0003;
}
.rb-flat-page {
  position: relative;
  grid-row: 1;
  aspect-ratio: var(--paper-ratio);
  background: var(--paper);
  overflow: hidden;
}
.rb-flat-left { grid-column: 1; }
.rb-flat-right { grid-column: 2; }
.is-single .rb-flat-page { grid-column: 1; }
.rb-flat-page canvas { display: block; width: 100%; height: 100%; }
.rb-flat-overlay { position: absolute; inset: 0; user-select: none; }
.rb-flat-status {
  position: absolute;
  top: 8px;
  right: 16px;
  padding: 4px 9px;
  color: var(--reader-fg, #332b23);
  background: var(--reader-card-bg, #fff9);
  border-radius: 4px;
  z-index: 1;
  pointer-events: none;
  font-size: 12px;
}
</style>
