<script setup lang="ts">
/**
 * 记忆页签的人物关系图（SVG）。
 *
 * 只消费 `memoryGraph.ts` 的纯模型：不读 IPC、不调模型、不写 v-html。
 *
 * 视图哲学：这张图回答的是「**这个人**身边有谁」，不是「全书有多少人」。
 * 默认以度数最高的人为中心（通常是主角），一度邻居落在内圈，其余人排在外圈；
 * 点任意节点就换成以他为中心。中心放在正中，读者一眼能看出他的圈子有多大。
 *
 * 交互——点节点换中心并在下方给出详情块、hover 高亮邻居、
 * 滚轮/拖动缩放平移、全屏（Esc 只退全屏，不连带关外层抽屉）。
 * 详情块里的出处把引用交给外层（Reader 复用 jumpToMemorySource）。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { AiCitation, AiMemoryFile } from '@shared/types'
import {
  buildMemoryGraph,
  layoutMemoryGraph,
  neighborhoodOf,
  pickMemoryGraphCenter,
  sliceMemoryGraph,
  statusPaintSlot,
  type MemoryGraphChapterRef,
  type MemoryLayoutEdge,
  type MemoryLayoutNode,
} from '../pages/memoryGraph'

const props = withDefaults(defineProps<{
  memory: AiMemoryFile | null
  /**
   * 书籍章节表（只要有 id / index / title）。
   * 不传：画全量关系（与旧行为一致）；传了才能按阅读进度切片。
   */
  chapters?: MemoryGraphChapterRef[] | null
  /** 阅读进度上限：只画 index <= uptoChapterIndex 的章节里成立的关系。 */
  uptoChapterIndex?: number
  /** 想让谁当中心（正文划词、人物卡「在图中查看」都会传）。认不出来就退回度数最高的人。 */
  focus?: string | null
  /** viewBox 的逻辑尺寸；CSS 宽度始终 100%，所以图上按容器宽自适应缩放。 */
  width?: number
  height?: number
}>(), {
  width: 340,
  height: 260,
  focus: null,
})

const emit = defineEmits<{
  (event: 'jump', citation: AiCitation): void
}>()

/**
 * 全量图：不管有没有接进度，记忆本身变了都要重算，顺便给切片当输入。
 *
 * 切片接在 build 之后而不是之前：关系成立的章节是边的属性，
 * 得先把 relation.sources 压成 firstSource/lastSource（buildMemoryGraph 干的活）才判得出来。
 */
const fullGraph = computed(() => buildMemoryGraph(props.memory))
const graph = computed(() => {
  // 没传章节表或进度就是原来的全量行为；sliceMemoryGraph 自己也会退化，这里只省一次计算。
  if (!props.chapters?.length || props.uptoChapterIndex === undefined) return fullGraph.value
  return sliceMemoryGraph(fullGraph.value, props.chapters, props.uptoChapterIndex)
})
/** 是否处在「按进度切片」状态：空图文案要分清「切片后还没关系」与「本来就没关系」。 */
const slicing = computed(() => Boolean(props.chapters?.length)
  && props.uptoChapterIndex !== undefined
  && Number.isFinite(props.uptoChapterIndex))
const emptyText = computed(() => (slicing.value
  ? '读到这一章为止，还没有人物关系'
  : '还没有人物关系，先更新一次记忆'))

const hoveredId = ref<string | null>(null)
const selectedId = ref<string | null>(null)
/** hover 优先于点击：鼠标扫过时不该被之前选中的节点拖住。 */
const activeId = computed(() => hoveredId.value ?? selectedId.value)
const highlight = computed(() => (activeId.value ? neighborhoodOf(graph.value, activeId.value) : null))

function nodeLit(id: string): boolean {
  if (!highlight.value) return true
  return id === activeId.value || highlight.value.nodes.has(id)
}

function edgeLit(id: number): boolean {
  return !highlight.value || highlight.value.edges.has(id)
}

/** 记忆刷新后选中的人可能已经不在了，留着会让详情块显示一个空壳。 */
watch(graph, (next) => {
  hoveredId.value = null
  if (selectedId.value && !next.nodes.some((node) => node.id === selectedId.value)) selectedId.value = null
  if (centerId.value && !next.nodes.some((node) => node.id === centerId.value)) centerId.value = null
})

/* ------------------------------------------------------------------ 中心人物 */

/** 读者显式点过的人；null 表示「跟着默认走」（度数最高的人）。 */
const centerId = ref<string | null>(null)

// 切片换了进度、记忆也变了之后，重新认一次「请求的中心」，别名照样能认。
const requestedCenter = computed(() => (props.focus ? pickMemoryGraphCenter(graph.value, props.focus) : null))

/** 外部要求换中心（正文划词、人物卡按钮）时立即生效。 */
watch(requestedCenter, (next) => {
  if (!next) return
  centerId.value = next
  selectedId.value = next
}, { immediate: true })

const center = computed(() => pickMemoryGraphCenter(graph.value, centerId.value))
const centerNode = computed(() => graph.value.nodes.find((node) => node.id === center.value) ?? null)
/** 换人看的下拉：中心候选就是图上所有节点，按度数排好。 */
const centerOptions = computed(() => graph.value.nodes.map((node) => node.name))

function focusOn(id: string): void {
  centerId.value = id
}

function resetCenter(): void {
  centerId.value = null
}

function onCenterPick(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (!value) resetCenter()
  else focusOn(pickMemoryGraphCenter(graph.value, value) ?? value)
}

/* ------------------------------------------------------------------ 尺寸与视图 */

/** 容器实测尺寸：全屏与拖动侧栏宽度都会变，布局得跟着重排，不能钉死 340×260。 */
const stageRef = ref<HTMLElement | null>(null)
const measured = ref({ width: 0, height: 0 })

const canvasWidth = computed(() => measured.value.width || props.width)
const canvasHeight = computed(() => measured.value.height || props.height)
const viewBox = computed(() => `0 0 ${canvasWidth.value} ${canvasHeight.value}`)

let observer: ResizeObserver | null = null
function measure(el: HTMLElement | null): void {
  observer?.disconnect()
  observer = null
  if (!el || typeof ResizeObserver === 'undefined') return
  const update = (): void => {
    // 全屏用 100vh 撑开，量的是内容区；为 0 时退回 props，绝不能让布局算出 0 尺寸。
    const width = Math.round(el.clientWidth)
    const height = Math.round(el.clientHeight)
    measured.value = { width: width > 0 ? width : 0, height: height > 0 ? height : 0 }
  }
  update()
  observer = new ResizeObserver(update)
  observer.observe(el)
}
watch(stageRef, (el) => measure(el), { flush: 'post' })
onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  window.removeEventListener('keydown', onFullscreenKey, true)
})

const layout = computed(() => layoutMemoryGraph(graph.value, {
  width: canvasWidth.value,
  height: canvasHeight.value,
  padding: 34,
  center: center.value,
}))

/** 缩放/平移：只动一层 <g transform>，viewBox 不变，坐标仍是布局层的原值。 */
const MIN_ZOOM = 0.5
const MAX_ZOOM = 3
const view = ref({ scale: 1, x: 0, y: 0 })

function clampScale(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100))
}

function zoomBy(factor: number): void {
  view.value = { ...view.value, scale: clampScale(view.value.scale * factor) }
}

function resetView(): void {
  view.value = { scale: 1, x: 0, y: 0 }
}

const transform = computed(() => `translate(${view.value.x} ${view.value.y}) scale(${view.value.scale})`)

function onWheel(event: WheelEvent): void {
  // 图本身不承担页面滚动，滚轮一律用来缩放。
  event.preventDefault()
  zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12)
}

let dragging: { x: number; y: number; startX: number; startY: number } | null = null

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  const target = event.target as Element | null
  // 点在节点或简介卡上都不该把画布拖走。
  if (target?.closest('[data-node-id]') || target?.closest('.memory-graph-detail')) return
  dragging = { x: event.clientX, y: event.clientY, startX: view.value.x, startY: view.value.y }
  ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging) return
  view.value = {
    ...view.value,
    x: dragging.startX + (event.clientX - dragging.x),
    y: dragging.startY + (event.clientY - dragging.y),
  }
}

function onPointerUp(): void {
  dragging = null
}

/** 全屏：让这张图占满窗口，Esc 只退全屏（外层抽屉的 Esc 不该被连带触发）。 */
const fullscreen = ref(false)

function onFullscreenKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !fullscreen.value) return
  event.stopPropagation()
  event.preventDefault()
  fullscreen.value = false
}

function toggleFullscreen(): void {
  fullscreen.value = !fullscreen.value
  if (fullscreen.value) window.addEventListener('keydown', onFullscreenKey, true)
  else window.removeEventListener('keydown', onFullscreenKey, true)
  resetView()
}

watch(fullscreen, (on) => {
  if (!on) window.removeEventListener('keydown', onFullscreenKey, true)
})

/* ------------------------------------------------------------------ 详情块 */

const selectedNode = computed(() => graph.value.nodes.find((node) => node.id === selectedId.value) ?? null)
const selectedRelations = computed(() => {
  if (!selectedId.value) return []
  return graph.value.edges.filter((edge) => edge.from === selectedId.value || edge.to === selectedId.value)
})

/**
 * 点节点 = 弹出这个人的简介卡；再点同一个（或卡片右上角）收起。
 *
 * 刻意不在点击时换中心：读者的意图是「看看他是谁」，不是「整张图重排」。
 * 想以他为中心，卡片里有明确的按钮，动作和结果一一对应。
 */
function select(id: string): void {
  selectedId.value = selectedId.value === id ? null : id
}

function jump(citation: AiCitation | undefined): void {
  if (citation) emit('jump', citation)
}

/** 关系另一端的人：详情块里点他直接换中心。 */
function otherSide(edge: MemoryLayoutEdge): string {
  return edge.from === selectedId.value ? edge.to : edge.from
}

/* ------------------------------------------------------------------ 标签与描边 */

/**
 * 人多时不挂标签：切片后节点超过 12 个，就只给度数最高的 6 个挂名字。
 *
 * 为什么不是继续缩字数：以前的做法是人越多名字越短（24 人时只剩 2 个字），
 * 但 24 个人均分一圈本来就只有不到 31px 的横向空间，2 个字照样叠在一起，
 * 读者看到的是一圈看不清的字。改为「少数人挂标签」：
 * 真正需要一眼认出来的是社交中心，其余人的名字 hover/选中时出现，
 * 完整名字还一直在 aria-label 和详情块里。
 * 切片后人数通常已经变少了，所以现在只在仍然拥挤时才取舍。
 */
const DENSE_NODE_THRESHOLD = 12
const DENSE_LABEL_COUNT = 6
const labeledIds = computed(() => {
  const nodes = graph.value.nodes
  // graph.nodes 恒为 degree 降序（buildMemoryGraph 与 sliceMemoryGraph 都排过），
  // 直接取前 N 就是「度数前 6」，不用在这里重算一遍排序。
  const kept = nodes.length > DENSE_NODE_THRESHOLD ? nodes.slice(0, DENSE_LABEL_COUNT) : nodes
  return new Set(kept.map((node) => node.id))
})
/** 没在名单里的人，名字只在悬停/选中（activeId）时出现。 */
function labelShown(node: MemoryLayoutNode): boolean {
  return labeledIds.value.has(node.id) || node.id === activeId.value
}

/**
 * 名字长度上限按「实际挂出来的标签数」收紧：
 * 十多个人各自一个标签时，6 个字会互相压，收成 4 个字；
 * 密集模式最多挂 6 个标签，位置充足，不必再把名字砍成 2 个字。
 * 完整名字始终在详情块与 aria-label 里。
 */
function labelLimit(count: number): number {
  if (count <= 10) return 6
  return 4
}

const shownLabels = computed(() => layout.value.nodes.filter((node) => labelShown(node)))
const nameLimit = computed(() => labelLimit(shownLabels.value.length))

function displayName(node: MemoryLayoutNode): string {
  const limit = nameLimit.value
  return node.name.length > limit ? `${node.name.slice(0, limit)}…` : node.name
}

/* ------------------------------------------------------------------ 简介卡片 */

/**
 * 卡片贴着节点浮出，而不是排在画布下面。
 *
 * 图是「看关系」的，卡片是「看这个人」的：两者必须同时可见，读者才能一边看他的简介
 * 一边顺着线往回看。排到画布下方会把它挤出视野，抽屉里尤其明显。
 *
 * 位置用节点元素的真实矩形算，所以缩放、平移、全屏、拖动侧栏宽度都不需要单独处理——
 * 只要在布局变化后重新量一次。
 */
const nodeRefs = new Map<string, SVGGElement>()
const detailStyle = ref<Record<string, string>>({})

function bindNode(id: string, el: SVGGElement | null): void {
  if (el) nodeRefs.set(id, el)
  else nodeRefs.delete(id)
}

function placeDetail(): void {
  const stage = stageRef.value
  const id = selectedId.value
  const el = id ? nodeRefs.get(id) : null
  if (!stage || !el) {
    detailStyle.value = {}
    return
  }
  const stageRect = stage.getBoundingClientRect()
  const rect = el.getBoundingClientRect()
  if (!stageRect.width || !rect.width) {
    // jsdom / 尚未布局：保留可读的默认位置（顶部居中），不抛错也不藏卡片。
    detailStyle.value = { left: '8px', top: '8px' }
    return
  }
  const width = Math.min(260, Math.max(180, stageRect.width - 16))
  const centerX = rect.left + rect.width / 2 - stageRect.left
  const left = Math.max(8, Math.min(stageRect.width - width - 8, centerX - width / 2))
  const nodeTop = rect.top - stageRect.top
  // 节点上方放不下就翻到下方；翻下去也放不下时贴住画布底边。
  const above = nodeTop > stageRect.height * 0.45
  detailStyle.value = above
    ? { left: `${Math.round(left)}px`, top: `${Math.round(nodeTop - 10)}px`, width: `${width}px`, transform: 'translateY(-100%)' }
    : { left: `${Math.round(left)}px`, top: `${Math.round(rect.bottom - stageRect.top + 10)}px`, width: `${width}px` }
}

watch([selectedId, layout, view, fullscreen], () => { void nextTick(placeDetail) }, { flush: 'post' })

/* ------------------------------------------------------------------ 边 */

const arrowId = `mg-arrow-${Math.random().toString(36).slice(2, 8)}`

/** 自环单独画成半圆，两端重合的直线什么也看不见；直线组里也不该出现它们。 */
const straightEdges = computed(() => layout.value.edges.filter((edge) => edge.from !== edge.to))

const selfLoops = computed(() => layout.value.nodes
  .filter((node) => layout.value.edges.some((edge) => edge.from === node.id && edge.to === node.id))
  .map((node) => ({ node })))

/** 关系词只在「这条边挨着当前看的人」时出现：全挂出来就是一圈字。 */
const labeledEdges = computed<Array<MemoryLayoutEdge & { x: number; y: number; angle: number }>>(() => {
  if (!activeId.value) return []
  return layout.value.edges
    .filter((edge) => (edge.from === activeId.value || edge.to === activeId.value) && edge.from !== edge.to)
    .map((edge) => {
      const x = (edge.x1 + edge.x2) / 2
      const y = (edge.y1 + edge.y2) / 2
      let angle = Math.atan2(edge.y2 - edge.y1, edge.x2 - edge.x1) * 180 / Math.PI
      // 文字不要倒着读。
      if (angle > 90 || angle < -90) angle += 180
      return { ...edge, x, y, angle }
    })
})

/**
 * 边的深浅 = 最近一次出现的章节离读者进度有多近。
 *
 * 只按「最早出处」上色时，去年就散伙的师徒和这一章刚发生的交易长得一模一样；
 * 读者想知道的其实是「哪层关系还热着」。没有章节表的全量模式下统一按「未知」处理。
 */
function recencyClass(edge: MemoryLayoutEdge): string {
  const upto = props.uptoChapterIndex
  const last = edge.lastChapterIndex
  if (upto === undefined || last === undefined) return 'is-age-unknown'
  const gap = upto - last
  if (gap <= 1) return 'is-age-fresh'
  if (gap <= 5) return 'is-age-warm'
  if (gap <= 20) return 'is-age-cool'
  return 'is-age-cold'
}

/** 关系「成立到最近一次出现」的章节范围，详情块用。 */
function relationSpan(edge: MemoryLayoutEdge): string {
  const from = edge.firstChapterIndex
  const to = edge.lastChapterIndex
  if (from === undefined) return '成立章节未知'
  if (to === undefined || to === from) return `第 ${from} 章`
  return `第 ${from}–${to} 章`
}
</script>

<template>
  <Teleport to="body" :disabled="!fullscreen">
    <section
      class="memory-graph"
      :class="{ 'is-fullscreen': fullscreen }"
      aria-label="人物关系图"
    >
      <header class="memory-graph-toolbar">
        <label class="memory-graph-center-label" :for="`mg-center-${arrowId}`">看谁</label>
        <select
          :id="`mg-center-${arrowId}`"
          class="memory-graph-center"
          :value="center ?? ''"
          aria-label="选择关系图的中心人物"
          @change="onCenterPick"
        >
          <option value="">自动（关系最多的人）</option>
          <option v-for="name in centerOptions" :key="name" :value="name">{{ name }}</option>
        </select>
        <span v-if="centerNode" class="subtle memory-graph-center-meta">关联 {{ centerNode.degree }} 条</span>
        <span class="memory-graph-toolbar-spacer" />
        <button class="memory-graph-tool" type="button" title="回到默认中心（关系最多的人）" @click="resetCenter">回到主角</button>
        <button class="memory-graph-tool" type="button" aria-label="放大" @click="zoomBy(1.2)">＋</button>
        <button class="memory-graph-tool" type="button" aria-label="缩小" @click="zoomBy(1 / 1.2)">－</button>
        <button class="memory-graph-tool" type="button" title="复位缩放与位置" @click="resetView">复位</button>
        <button class="memory-graph-tool" type="button" :aria-pressed="fullscreen" @click="toggleFullscreen">{{ fullscreen ? '退出全屏' : '全屏' }}</button>
      </header>

      <div ref="stageRef" class="memory-graph-stage">
        <svg
          class="memory-graph-svg"
          :viewBox="viewBox"
          role="group"
          aria-label="人物关系图"
          @wheel="onWheel"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointerleave="onPointerUp"
        >
          <defs>
            <!-- 箭头表示模型给出的 from→to：谁主动/谁在上，读起来比一条无向线有信息。 -->
            <marker
              :id="arrowId"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L8 4 L0 8 z" class="memory-graph-arrow-head" />
            </marker>
          </defs>
          <g :transform="transform">
            <g class="memory-graph-edges">
              <line
                v-for="edge in straightEdges"
                :key="edge.id"
                :class="[recencyClass(edge), { 'is-dim': !edgeLit(edge.id) }]"
                :x1="edge.x1"
                :y1="edge.y1"
                :x2="edge.x2"
                :y2="edge.y2"
                :data-edge-id="edge.id"
                :data-from="edge.from"
                :data-to="edge.to"
                :data-relation="edge.relation"
                :marker-end="`url(#${arrowId})`"
              />
            </g>
            <g class="memory-graph-selfloops" aria-hidden="true">
              <circle
                v-for="loop in selfLoops"
                :key="loop.node.id"
                class="memory-graph-selfloop"
                :cx="loop.node.x"
                :cy="loop.node.y - loop.node.radius - 8"
                :r="Math.max(5, loop.node.radius)"
              />
            </g>
            <g class="memory-graph-edge-labels" aria-hidden="true">
              <text
                v-for="edge in labeledEdges"
                :key="edge.id"
                :x="edge.x"
                :y="edge.y - 4"
                :transform="`rotate(${edge.angle} ${edge.x} ${edge.y})`"
                text-anchor="middle"
              >{{ edge.relation }}</text>
            </g>
            <g
              v-for="node in layout.nodes"
              :key="node.id"
              :ref="(el: any) => bindNode(node.id, (el as SVGGElement | null) ?? null)"
              class="memory-graph-node"
              :class="{
                'is-dim': !nodeLit(node.id),
                'is-selected': node.id === activeId,
                'is-center': node.distance === 0,
                'is-outer': node.distance > 1,
              }"
              :data-node-id="node.id"
              :data-distance="node.distance"
              :data-label="labelShown(node) ? 'visible' : 'hidden'"
              role="button"
              tabindex="0"
              :aria-label="`人物：${node.name}`"
              @mouseenter="hoveredId = node.id"
              @focus="hoveredId = node.id"
              @blur="hoveredId = null"
              @click="select(node.id)"
              @keydown.enter.prevent="select(node.id)"
              @keydown.space.prevent="select(node.id)"
            >
              <circle
                :cx="node.x"
                :cy="node.y"
                :r="node.radius"
                class="memory-graph-dot"
                :class="[
                  `memory-graph-status-${statusPaintSlot(node.status)}`,
                  { 'is-uncertain': node.accuracy !== 'normal', 'is-unknown': !node.known },
                ]"
              />
              <!--
                不挂标签的节点不是「没办法访问」：名字仍在 aria-label 里，
                鼠标悬停/键盘聚焦时也会把标签画出来（labelShown 看 activeId）。
              -->
              <text
                v-if="labelShown(node)"
                class="memory-graph-name"
                :x="node.x"
                :y="node.y + node.radius + 12"
                text-anchor="middle"
              >{{ displayName(node) }}</text>
            </g>
          </g>
        </svg>

        <div
          v-if="selectedNode"
          class="memory-graph-detail"
          :style="detailStyle"
          role="dialog"
          :aria-label="`人物简介：${selectedNode.name}`"
        >
          <header class="memory-graph-detail-head">
            <strong>{{ selectedNode.name }}</strong>
            <span v-if="!selectedNode.known" class="subtle">记忆里还没有这个人</span>
            <span v-if="selectedNode.accuracy !== 'normal'" class="memory-graph-detail-tag">
              {{ selectedNode.accuracy === 'review' ? '待复核' : '存疑' }}
            </span>
            <button
              class="memory-graph-detail-close"
              type="button"
              title="收起"
              aria-label="收起人物简介"
              @click="selectedId = null"
            >×</button>
          </header>
          <p v-if="selectedNode.aliases.length" class="subtle">别名：{{ selectedNode.aliases.join('、') }}</p>
          <p v-if="selectedNode.role" class="subtle">身份：{{ selectedNode.role }}</p>
          <p v-if="selectedNode.status" class="subtle">状态：{{ selectedNode.status }} · 关联 {{ selectedNode.degree }} 条关系</p>
          <p v-else class="subtle">关联 {{ selectedNode.degree }} 条关系</p>
          <p v-if="selectedNode.summary" class="memory-graph-summary">{{ selectedNode.summary }}</p>
          <ul class="memory-graph-relations">
            <li v-for="edge in selectedRelations" :key="edge.id">
              <span>{{ edge.from }} — {{ edge.to }}：{{ edge.relation }}</span>
              <span class="memory-graph-edge-span">{{ relationSpan(edge) }}</span>
              <span v-if="edge.accuracy !== 'normal'" class="memory-graph-detail-tag">
                {{ edge.accuracy === 'review' ? '待复核' : '存疑' }}
              </span>
              <button
                v-if="edge.firstSource"
                class="memory-graph-source"
                type="button"
                @click="jump(edge.firstSource)"
              >最早出处 · {{ edge.firstSource.chapterTitle }}</button>
              <button
                v-if="edge.lastSource && edge.lastSource.id !== edge.firstSource?.id"
                class="memory-graph-source"
                type="button"
                @click="jump(edge.lastSource)"
              >最近一次 · {{ edge.lastSource.chapterTitle }}</button>
              <button
                v-if="otherSide(edge) !== center"
                class="memory-graph-source memory-graph-center-jump"
                type="button"
                @click="focusOn(otherSide(edge))"
              >以 {{ otherSide(edge) }} 为中心</button>
            </li>
          </ul>
          <footer v-if="selectedNode.id !== center" class="memory-graph-detail-actions">
            <button class="memory-graph-tool" type="button" @click="focusOn(selectedNode.id)">以他为中心</button>
          </footer>
        </div>
      </div>

      <p v-if="!layout.nodes.length" class="memory-graph-empty">{{ emptyText }}</p>

    </section>
  </Teleport>
</template>

<style scoped>
.memory-graph {
  /* 四个槽位采用宝石四色（星光紫 / 流光青 / 琥珀金 / 翡翠绿），让人物关系图一眼区分阵营与状态。 */
  --mg-slot-0: #7c5cff;
  --mg-slot-1: #0ea5e9;
  --mg-slot-2: #f59e0b;
  --mg-slot-3: #10b981;
  display: block;
  color: inherit;
  font: inherit;
}

/* 全屏：直接挂到 body 上铺满窗口；z-index 高过阅读器抽屉（抽屉是 20xx 档）。 */
.memory-graph.is-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 3200;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  padding: 12px 16px 16px;
  background: var(--r-surface, #f3f3ee);
  color: var(--r-fg, #2b2f28);
}

.memory-graph-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.memory-graph-center-label {
  color: var(--r-muted, #828a7c);
}

.memory-graph-center {
  max-width: 132px;
  padding: 2px 4px;
  border: 1px solid var(--r-line, #dedfd5);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
}

.memory-graph-center-meta {
  font-size: 11px;
}

.memory-graph-toolbar-spacer {
  flex: 1 1 auto;
}

.memory-graph-tool {
  padding: 2px 8px;
  border: 1px solid var(--r-line, #dedfd5);
  border-radius: 999px;
  background: transparent;
  color: var(--r-muted, #828a7c);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.memory-graph-tool:hover {
  color: var(--r-focus, #5f7f14);
  border-color: currentColor;
}

.memory-graph-stage {
  /* 抽屉里固定高宽比，全屏里撑满剩余空间；宽高比与 min-height 保持不变，卡片浮在上面。 */
  position: relative;
  aspect-ratio: 340 / 260;
  min-height: 200px;
  overflow: visible;
  touch-action: none;
}

.is-fullscreen .memory-graph-stage {
  flex: 1 1 auto;
  aspect-ratio: auto;
  min-height: 0;
}

.memory-graph-empty {
  margin: 6px 0 0;
}

.memory-graph-svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
  cursor: grab;
}

.memory-graph-svg:active {
  cursor: grabbing;
}

.memory-graph-arrow-head {
  fill: var(--r-line, #dedfd5);
}

.memory-graph-edges line {
  stroke: var(--r-line, #dedfd5);
  stroke-width: 1;
  transition: opacity var(--motion-duration, 150ms) var(--motion-easing, ease);
}

/* 最近活跃度：越近越亮、越粗。读者一眼能分出「还在发生」与「早断了」。 */
.memory-graph-edges line.is-age-fresh {
  stroke: var(--mg-slot-1);
  stroke-width: 1.9;
  stroke-opacity: 0.95;
}

.memory-graph-edges line.is-age-warm {
  stroke: var(--mg-slot-1);
  stroke-width: 1.4;
  stroke-opacity: 0.62;
}

.memory-graph-edges line.is-age-cool {
  stroke: var(--r-line, #dedfd5);
  stroke-width: 1.1;
  stroke-opacity: 0.85;
}

.memory-graph-edges line.is-age-cold {
  stroke: var(--r-line, #dedfd5);
  stroke-width: 0.9;
  stroke-opacity: 0.5;
  stroke-dasharray: 3 2;
}

.memory-graph-edges line.is-dim {
  opacity: 0.22;
}

.memory-graph-edge-labels text {
  fill: var(--r-muted, #828a7c);
  font-size: 9px;
  pointer-events: none;
}

.memory-graph-selfloop {
  fill: none;
  stroke: var(--r-muted, #828a7c);
  stroke-width: 1;
  stroke-dasharray: 2 2;
}

.memory-graph-node {
  cursor: pointer;
  transition: opacity var(--motion-duration, 150ms) var(--motion-easing, ease);
}

.memory-graph-node.is-dim {
  opacity: 0.28;
}

/* 外圈的人再淡一点：他们不在中心的圈子里，但仍可点进去。 */
.memory-graph-node.is-outer:not(.is-selected) {
  opacity: 0.72;
}

.memory-graph-node:focus-visible {
  outline: 2px solid var(--r-focus, #5f7f14);
  outline-offset: 2px;
}

.memory-graph-dot {
  stroke: var(--r-surface, #f3f3ee);
  stroke-width: 1.5;
}

.memory-graph-status-0 { fill: var(--mg-slot-0); }
.memory-graph-status-1 { fill: var(--mg-slot-1); }
.memory-graph-status-2 { fill: var(--mg-slot-2); }
.memory-graph-status-3 { fill: var(--mg-slot-3); }

/* 存疑/待复核的人物用虚线描边区分，与记忆列表里的「存疑」标签同一套语义。 */
.memory-graph-dot.is-uncertain {
  stroke: var(--warning-text, #7d5f14);
  stroke-dasharray: 3 2;
}

/* 只出现在关系里、没有人物卡的名字画成空心圈：它连身份都不知道。 */
.memory-graph-dot.is-unknown {
  fill-opacity: 0.25;
}

.memory-graph-node.is-selected .memory-graph-dot {
  stroke: var(--r-focus, #5f7f14);
  stroke-width: 2.5;
}

.memory-graph-name {
  fill: var(--r-muted, #828a7c);
  font-size: 10px;
  pointer-events: none;
  user-select: none;
}

.memory-graph-node.is-center .memory-graph-name {
  fill: var(--r-fg, #2b2f28);
  font-size: 11px;
  font-weight: 600;
}

.memory-graph-node.is-selected .memory-graph-name {
  fill: var(--r-focus, #5f7f14);
}

/* 简介卡：贴着节点浮出，所以绝对定位、随布局重新量位置（见 placeDetail）。 */
.memory-graph-detail {
  position: absolute;
  z-index: 2;
  box-sizing: border-box;
  max-height: 46%;
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid rgba(124, 92, 255, 0.25);
  border-left: 3px solid #7c5cff;
  border-radius: 10px;
  background: var(--r-surface, #f3f3ee);
  box-shadow: 0 6px 18px rgba(20, 24, 18, 0.14);
}

.is-fullscreen .memory-graph-detail {
  max-height: 34vh;
}

.memory-graph-detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
}

.memory-graph-detail-close {
  margin-left: auto;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--r-muted, #828a7c);
  font: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.memory-graph-detail-close:hover {
  color: var(--r-fg, #2b2f28);
}

.memory-graph-summary {
  color: var(--r-fg, #2b2f28);
}

.memory-graph-detail-actions {
  margin-top: 6px;
}

.memory-graph-detail-tag {
  color: var(--warning-text, #7d5f14);
  font-size: 11px;
}

.memory-graph-detail p {
  margin: 4px 0;
  font-size: 12px;
}

.memory-graph-relations {
  margin: 6px 0 0;
  padding-left: 16px;
  font-size: 12px;
}

.memory-graph-relations li {
  margin-bottom: 4px;
}

.memory-graph-edge-span {
  margin-left: 6px;
  color: var(--r-muted, #828a7c);
  font-size: 11px;
}

.memory-graph-edge-summary {
  display: block;
  margin-top: 2px;
  color: var(--r-muted, #828a7c);
  font-size: 11px;
}

.memory-graph-source {
  display: block;
  margin-top: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--r-focus, #5f7f14);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
  text-decoration: underline;
}

.memory-graph-center-jump {
  color: var(--mg-slot-1);
}
</style>
