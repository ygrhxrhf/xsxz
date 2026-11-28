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
  relationPath,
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

/** 势力筛选：只高亮一个门派的人，其余淡出（空串 = 全部）。 */
const factionFilter = ref('')
const factionOptions = computed(() => {
  const names = new Set<string>()
  for (const node of graph.value.nodes) if (node.faction) names.add(node.faction)
  return [...names].sort((left, right) => left.localeCompare(right, 'zh-CN'))
})

function inFaction(node: MemoryLayoutNode): boolean {
  if (!factionFilter.value) return true
  return node.faction === factionFilter.value || node.id === center.value
}

/**
 * 同势力的人连成一段弧：人多的时候，分组比调布局更能解决「一团毛线」。
 * 弧画在节点外一点点，不压字也不穿圆。
 */
const sectorArcs = computed(() => layout.value.sectors.map((sector) => {
  const centerX = canvasWidth.value / 2
  const centerY = canvasHeight.value / 2
  const radiusX = sector.radiusX * 1.12
  const radiusY = sector.radiusY * 1.12
  const x0 = round1(centerX + Math.cos(sector.startAngle) * radiusX)
  const y0 = round1(centerY + Math.sin(sector.startAngle) * radiusY)
  const x1 = round1(centerX + Math.cos(sector.endAngle) * radiusX)
  const y1 = round1(centerY + Math.sin(sector.endAngle) * radiusY)
  const largeArc = sector.endAngle - sector.startAngle > Math.PI ? 1 : 0
  return {
    ...sector,
    d: `M ${x0} ${y0} A ${round1(radiusX)} ${round1(radiusY)} 0 ${largeArc} 1 ${x1} ${y1}`,
    slot: statusPaintSlot(sector.faction),
  }
}))

const hoveredId = ref<string | null>(null)
const selectedId = ref<string | null>(null)
/** hover 优先于点击：鼠标扫过时不该被之前选中的节点拖住。 */
const activeId = computed(() => hoveredId.value ?? selectedId.value)
const highlight = computed(() => (activeId.value ? neighborhoodOf(graph.value, activeId.value) : null))

function nodeLit(id: string): boolean {
  // 势力筛选是「一直生效的过滤」，和 hover 高亮是两件事：没有悬停时它也得压暗别人。
  const node = layout.value.nodes.find((item) => item.id === id)
  if (node && !inFaction(node)) return false
  // 关系链是更强的过滤：算出来的那一串之外的人都该退到背景里。
  if (path.value) return pathNodes.value.has(id)
  if (!highlight.value) return true
  if (id === activeId.value) return true
  return highlight.value.nodes.has(id)
}

/** 边只要有一端在筛选的势力里就保留：否则选中门派后，它和外人的关系会整片消失。 */
function edgeInFaction(edge: MemoryLayoutEdge): boolean {
  if (!factionFilter.value) return true
  const from = layout.value.nodes.find((node) => node.id === edge.from)
  const to = layout.value.nodes.find((node) => node.id === edge.to)
  return Boolean(from?.faction === factionFilter.value || to?.faction === factionFilter.value)
}

function edgeLit(id: number): boolean {
  const edge = layout.value.edges.find((item) => item.id === id)
  if (edge && !edgeInFaction(edge)) return false
  if (path.value) return pathEdges.value.has(id)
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

/**
 * 外部要求换中心（正文划词、人物条目按钮）时立即生效。
 *
 * 只换中心、不弹卡片：读者从正文点进来是想看「他和谁有关系」，
 * 卡片一上来就盖住半个画布，反而把图挡了——要看简介点节点即可。
 */
watch(requestedCenter, (next) => {
  if (!next) return
  centerId.value = next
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

/* ------------------------------------------------------------------ 关系链 */

/**
 * 「他俩怎么认识的」：选两个人，算出当前进度上最短的一串关系并高亮。
 *
 * 图只能回答一跳；读者真正会问的是两跳以上（王林和王卓之间隔着谁）。
 * 这是图谱类产品最有价值的一次查询，而且不需要任何新数据。
 */
const pathOpen = ref(false)
const pathFrom = ref('')
const pathTo = ref('')
const path = computed(() => {
  if (!pathFrom.value || !pathTo.value || pathFrom.value === pathTo.value) return null
  return relationPath(graph.value, pathFrom.value, pathTo.value)
})
const pathNodes = computed(() => new Set(path.value?.nodes ?? []))
const pathEdges = computed(() => new Set(path.value?.edges ?? []))

/** 关系链的文字版：每跳「谁 —关系→ 谁（第几章）」，和图上高亮一一对应。 */
const pathSteps = computed(() => {
  const found = path.value
  if (!found) return []
  const byId = new Map(graph.value.edges.map((edge) => [edge.id, edge]))
  const names = new Map(graph.value.nodes.map((node) => [node.id, node.name]))
  return found.edges.map((edgeId, index) => {
    const edge = byId.get(edgeId)
    if (!edge) return null
    const from = names.get(found.nodes[index]!) ?? found.nodes[index]!
    const to = names.get(found.nodes[index + 1]!) ?? found.nodes[index + 1]!
    return { id: edgeId, from, to, relation: edge.relation, span: relationSpan(edge) }
  }).filter((step): step is NonNullable<typeof step> => step !== null)
})

const pathStatus = computed(() => {
  if (!pathFrom.value || !pathTo.value) return ''
  if (pathFrom.value === pathTo.value) return '选两个不同的人'
  return path.value ? '' : '当前进度上连不起来（可能是还没读到中间那个人）'
})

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

/* ------------------------------------------------------------------ 配色 */

/**
 * 四个槽位是人物状态的哈希色，不是主题色：同一部书里「主角/配角/反派」要有稳定区分，
 * 而主题会随阅读器换肤变，所以这里写死一组宝石色，靠渐变把平面圆点做出体积。
 */
const SLOT_COLORS = [
  { light: '#beb2ff', base: '#6d5ae6', glow: '#7c6cf0' },
  { light: '#a6ecff', base: '#0f9ed0', glow: '#22b8e6' },
  { light: '#ffdca6', base: '#dd8f0d', glow: '#f0a92a' },
  { light: '#a3f5d5', base: '#12a173', glow: '#2fbf8f' },
] as const

function slotColor(node: MemoryLayoutNode): (typeof SLOT_COLORS)[number] {
  return SLOT_COLORS[statusPaintSlot(node.status)]
}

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

/** 保留一位小数：SVG 路径里多余的小数位只会让 diff 变长。 */
function round1(value: number): number {
  return Math.round(value * 10) / 10
}

const arrowId = `mg-arrow-${Math.random().toString(36).slice(2, 8)}`

/** 自环单独画成半圆，两端重合的曲线什么也看不见；直线组里也不该出现它们。 */
const straightEdges = computed(() => layout.value.edges.filter((edge) => edge.from !== edge.to))

const selfLoops = computed(() => layout.value.nodes
  .filter((node) => layout.value.edges.some((edge) => edge.from === node.id && edge.to === node.id))
  .map((node) => {
    const lift = node.radius + 9
    return {
      node,
      path: `M ${round1(node.x - node.radius * 0.72)} ${round1(node.y - node.radius * 0.7)} `
        + `A ${round1(lift)} ${round1(lift)} 0 1 1 ${round1(node.x + node.radius * 0.72)} ${round1(node.y - node.radius * 0.7)}`,
    }
  }))

const nodeById = computed(() => new Map(layout.value.nodes.map((node) => [node.id, node])))

interface EdgeCurve {
  d: string
  labelX: number
  labelY: number
  angle: number
}

/**
 * 一条关系画成二次贝塞尔，而不是两点直连。
 *
 * 直线在人一多的时候会全部穿过中心，画面像蜘蛛网；轻微弓起、并且按边的奇偶
 * 弓向两侧，同一对人物之间的多层关系就不会叠成一根粗线，读起来也像星座连线。
 * 两端从圆边起笔：压在圆下面的线段既看不见，又会把箭头污染成半截。
 */
function curveOf(edge: MemoryLayoutEdge): EdgeCurve {
  const from = nodeById.value.get(edge.from)
  const to = nodeById.value.get(edge.to)
  if (!from || !to) return { d: '', labelX: 0, labelY: 0, angle: 0 }
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy) || 1
  const ux = dx / length
  const uy = dy / length
  const startX = from.x + ux * (from.radius + 1)
  const startY = from.y + uy * (from.radius + 1)
  // 末端多让 5px 给箭头，箭头才不会顶到圆里。
  const endX = to.x - ux * (to.radius + 5)
  const endY = to.y - uy * (to.radius + 5)
  const bow = Math.min(26, length * 0.13) * (edge.id % 2 === 0 ? 1 : -1)
  const controlX = (startX + endX) / 2 - uy * bow
  const controlY = (startY + endY) / 2 + ux * bow
  // 二次贝塞尔 t=0.5 就是「起点 1/4 + 控制点 1/2 + 终点 1/4」，关系词正好落在弧顶。
  const labelX = (startX + 2 * controlX + endX) / 4
  const labelY = (startY + 2 * controlY + endY) / 4
  let angle = Math.atan2(endY - startY, endX - startX) * 180 / Math.PI
  // 文字不要倒着读。
  if (angle > 90 || angle < -90) angle += 180
  return {
    d: `M ${round1(startX)} ${round1(startY)} Q ${round1(controlX)} ${round1(controlY)} ${round1(endX)} ${round1(endY)}`,
    labelX: round1(labelX),
    labelY: round1(labelY),
    angle,
  }
}

/** 一条边一条路径：按边 id 缓存，标签、描边、命中区都用同一份几何。 */
const curves = computed(() => {
  const map = new Map<number, EdgeCurve>()
  for (const edge of straightEdges.value) map.set(edge.id, curveOf(edge))
  return map
})

/** 关系词只在「这条边挨着当前看的人」时出现：全挂出来就是一圈字。 */
const labeledEdges = computed<Array<MemoryLayoutEdge & { x: number; y: number; angle: number }>>(() => {
  if (!activeId.value) return []
  const edges: Array<MemoryLayoutEdge & { x: number; y: number; angle: number }> = []
  for (const edge of straightEdges.value) {
    if (edge.from !== activeId.value && edge.to !== activeId.value) continue
    const curve = curves.value.get(edge.id)
    if (!curve) continue
    edges.push({ ...edge, x: curve.labelX, y: curve.labelY, angle: curve.angle })
  }
  return edges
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
        <select
          v-if="factionOptions.length"
          class="memory-graph-center memory-graph-faction"
          :value="factionFilter"
          aria-label="按势力筛选"
          @change="factionFilter = ($event.target as HTMLSelectElement).value"
        >
          <option value="">全部势力</option>
          <option v-for="name in factionOptions" :key="name" :value="name">{{ name }}</option>
        </select>
        <span class="memory-graph-toolbar-spacer" />
        <button class="memory-graph-tool" type="button" :aria-pressed="pathOpen" title="看两个人之间隔着谁" @click="pathOpen = !pathOpen">关系链</button>
        <button class="memory-graph-tool" type="button" title="回到默认中心（关系最多的人）" @click="resetCenter">回到主角</button>
        <button class="memory-graph-tool" type="button" aria-label="放大" @click="zoomBy(1.2)">＋</button>
        <button class="memory-graph-tool" type="button" aria-label="缩小" @click="zoomBy(1 / 1.2)">－</button>
        <button class="memory-graph-tool" type="button" title="复位缩放与位置" @click="resetView">复位</button>
        <button class="memory-graph-tool" type="button" :aria-pressed="fullscreen" @click="toggleFullscreen">{{ fullscreen ? '退出全屏' : '全屏' }}</button>
      </header>

      <div v-if="pathOpen" class="memory-graph-path">
        <label class="memory-graph-path-pick">从
          <select :value="pathFrom" aria-label="关系链起点" @change="pathFrom = ($event.target as HTMLSelectElement).value">
            <option value="">选一个人</option>
            <option v-for="node in layout.nodes" :key="node.id" :value="node.id">{{ node.name }}</option>
          </select>
        </label>
        <span class="memory-graph-path-arrow" aria-hidden="true">→</span>
        <label class="memory-graph-path-pick">到
          <select :value="pathTo" aria-label="关系链终点" @change="pathTo = ($event.target as HTMLSelectElement).value">
            <option value="">选一个人</option>
            <option v-for="node in layout.nodes" :key="node.id" :value="node.id">{{ node.name }}</option>
          </select>
        </label>
        <p v-if="pathStatus" class="memory-graph-path-status">{{ pathStatus }}</p>
        <ol v-if="pathSteps.length" class="memory-graph-path-steps">
          <li v-for="step in pathSteps" :key="step.id">
            {{ step.from }} — {{ step.relation }} → {{ step.to }}
            <span class="memory-graph-edge-span">{{ step.span }}</span>
          </li>
        </ol>
      </div>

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
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path class="memory-graph-arrow-head" d="M1 1.6 L8.4 5 L1 8.4 Z" />
            </marker>
            <!-- 每个状态槽位一枚径向渐变：亮心 + 沉底，圆点才有宝石的体积感。 -->
            <radialGradient
              v-for="(color, index) in SLOT_COLORS"
              :id="`${arrowId}-fill-${index}`"
              :key="index"
              cx="38%"
              cy="30%"
              r="78%"
            >
              <stop offset="0%" :stop-color="color.light" />
              <stop offset="100%" :stop-color="color.base" />
            </radialGradient>
            <radialGradient :id="`${arrowId}-wash`" cx="50%" cy="8%" r="86%">
              <stop offset="0%" stop-color="#7c6cf0" stop-opacity="0.12" />
              <stop offset="65%" stop-color="#7c6cf0" stop-opacity="0.03" />
              <stop offset="100%" stop-color="#7c6cf0" stop-opacity="0" />
            </radialGradient>
            <pattern :id="`${arrowId}-dots`" width="18" height="18" patternUnits="userSpaceOnUse">
              <circle class="memory-graph-dotgrid" cx="1.1" cy="1.1" r="1" />
            </pattern>
            <filter :id="`${arrowId}-glow`" x="-70%" y="-70%" width="240%" height="240%">
              <feGaussianBlur stdDeviation="3.4" />
            </filter>
          </defs>

          <!-- 底纹挂在视图坐标里，不跟着缩放平移走：拖动时背景不该一起滑。 -->
          <rect
            class="memory-graph-backdrop"
            x="0"
            y="0"
            :width="canvasWidth"
            :height="canvasHeight"
            :fill="`url(#${arrowId}-dots)`"
          />
          <rect x="0" y="0" :width="canvasWidth" :height="canvasHeight" :fill="`url(#${arrowId}-wash)`" />

          <g :transform="transform">
            <!-- 势力扇区：同一门派的人在圈上连成一段弧，人多时靠分组读结构。 -->
            <g class="memory-graph-sectors" aria-hidden="true">
              <path
                v-for="arc in sectorArcs"
                :key="`${arc.faction}-${arc.ring}`"
                class="memory-graph-sector"
                :class="`memory-graph-sector-${arc.slot}`"
                :d="arc.d"
              />
            </g>
            <g class="memory-graph-edges">
              <path
                v-for="edge in straightEdges"
                :key="edge.id"
                class="memory-graph-edge"
                :class="[recencyClass(edge), { 'is-dim': !edgeLit(edge.id), 'is-new': edge.changedNow }]"
                :d="curves.get(edge.id)?.d"
                :data-edge-id="edge.id"
                :data-from="edge.from"
                :data-to="edge.to"
                :data-relation="edge.relation"
                :marker-end="`url(#${arrowId})`"
              />
            </g>
            <g class="memory-graph-selfloops" aria-hidden="true">
              <path
                v-for="loop in selfLoops"
                :key="loop.node.id"
                class="memory-graph-selfloop"
                :d="loop.path"
              />
            </g>
            <g class="memory-graph-sector-labels" aria-hidden="true">
              <text
                v-for="arc in sectorArcs"
                :key="`${arc.faction}-${arc.ring}-label`"
                :x="arc.labelX"
                :y="arc.labelY"
                text-anchor="middle"
              >{{ arc.faction }}</text>
            </g>
            <g class="memory-graph-edge-labels" aria-hidden="true">
              <text
                v-for="edge in labeledEdges"
                :key="edge.id"
                :x="edge.x"
                :y="edge.y - 5"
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
              :style="{ transform: `translate(${node.x}px, ${node.y}px)` }"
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
              <!-- 柔光：同一枚色相的模糊圆垫在下面，节点才像有光而不是贴纸。 -->
              <circle
                class="memory-graph-halo"
                :r="node.radius + 5"
                :fill="slotColor(node).glow"
                :filter="`url(#${arrowId}-glow)`"
              />
              <circle
                :r="node.radius"
                class="memory-graph-dot"
                :fill="`url(#${arrowId}-fill-${statusPaintSlot(node.status)})`"
                :class="{ 'is-uncertain': node.accuracy !== 'normal', 'is-unknown': !node.known }"
              />
              <!-- 中心人物多一圈细环：一眼看出这是「谁的圈子」。 -->
              <circle
                v-if="node.distance === 0"
                class="memory-graph-center-ring"
                :r="node.radius + 6.5"
                :stroke="slotColor(node).glow"
              />
              <!--
                不挂标签的节点不是「没办法访问」：名字仍在 aria-label 里，
                鼠标悬停/键盘聚焦时也会把标签画出来（labelShown 看 activeId）。
              -->
              <text
                v-if="labelShown(node)"
                class="memory-graph-name"
                :y="node.radius + 13"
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
            <span v-if="selectedNode.revealAlias && selectedNode.name === selectedNode.revealAlias" class="memory-graph-detail-tag is-quiet">
              真名未揭晓
            </span>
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
              <span v-if="edge.changedNow" class="memory-graph-detail-tag is-fresh">本章变化</span>
              <!-- 关系的演化线：读者要能看出它是从「陌生」一路变成「反目」的。 -->
              <ol v-if="edge.stages.length > 1" class="memory-graph-stage-list">
                <li v-for="stage in edge.stages" :key="`${stage.type}-${stage.chapterTitle}`">
                  {{ stage.chapterTitle }} · {{ stage.type }}
                </li>
              </ol>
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


      <!-- 线的深浅不是装饰：它表示这层关系最近还在不在。没有进度切片时不显示（全量模式统一按未知上色）。 -->
      <div v-if="slicing && layout.nodes.length" class="memory-graph-legend" aria-hidden="true">
        <span><i class="is-new" />本章变化</span>
        <span><i class="is-fresh" />最近</span>
        <span><i class="is-warm" />近几章</span>
        <span><i class="is-cold" />早先</span>
      </div>
      <p v-if="!layout.nodes.length" class="memory-graph-empty">{{ emptyText }}</p>

    </section>
  </Teleport>
</template>

<style scoped>
.memory-graph {
  /* 面板底色与语法：图放在抽屉的记忆页里，底色比页面略深一点才不会糊成一片。 */
  --mg-ink: var(--r-fg, #2b2f28);
  --mg-muted: var(--r-muted, #828a7c);
  --mg-line: var(--r-line, #dedfd5);
  --mg-surface: var(--r-surface, #f3f3ee);
  --mg-accent: var(--r-focus, #5f7f14);
  --mg-slot-0: #7c6cf0;
  --mg-slot-1: #22b8e6;
  --mg-slot-2: #f0a92a;
  --mg-slot-3: #2fbf8f;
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
  gap: 10px;
  box-sizing: border-box;
  padding: 16px 20px 20px;
  /* 用主题面 + 一点点槽位色起晕，深色主题下才不会突然白一片。 */
  background: radial-gradient(120% 80% at 50% 0%, color-mix(in srgb, var(--mg-slot-0) 9%, var(--mg-surface)) 0%, var(--mg-surface) 60%);
  color: var(--mg-ink);
}

/* ---------------------------------------------------------------- 工具条 */

.memory-graph-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 5px 6px 5px 10px;
  border: 1px solid var(--mg-line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--mg-surface) 88%, transparent);
  font-size: 12px;
}

.memory-graph-center-label {
  color: var(--mg-muted);
  font-size: 11px;
  letter-spacing: 0.04em;
}

.memory-graph-center {
  max-width: 138px;
  padding: 3px 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mg-ink);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.memory-graph-center:hover {
  background: color-mix(in srgb, var(--mg-slot-0) 10%, transparent);
}

.memory-graph-center:focus-visible {
  outline: 2px solid var(--mg-accent);
  outline-offset: 1px;
}

.memory-graph-center-meta {
  color: var(--mg-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.memory-graph-toolbar-spacer {
  flex: 1 1 auto;
}

.memory-graph-tool {
  padding: 3px 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--mg-muted);
  font: inherit;
  font-size: 11px;
  line-height: 1.6;
  cursor: pointer;
  transition: color 140ms ease, background 140ms ease, border-color 140ms ease;
}

.memory-graph-tool:hover {
  border-color: var(--mg-line);
  background: var(--mg-surface);
  color: var(--mg-ink);
}

.memory-graph-tool:focus-visible {
  outline: 2px solid var(--mg-accent);
  outline-offset: 1px;
}

.memory-graph-tool[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--mg-slot-0) 45%, transparent);
  background: color-mix(in srgb, var(--mg-slot-0) 12%, transparent);
  color: var(--mg-slot-0);
}

/* ---------------------------------------------------------------- 关系链 */

.memory-graph-path {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border: 1px dashed var(--mg-line);
  border-radius: 12px;
  background: color-mix(in srgb, var(--mg-surface) 92%, transparent);
  font-size: 12px;
}

.memory-graph-path-pick {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--mg-muted);
  font-size: 11px;
}

.memory-graph-path-pick select {
  max-width: 120px;
  padding: 2px 4px;
  border: 1px solid var(--mg-line);
  border-radius: 8px;
  background: transparent;
  color: var(--mg-ink);
  font: inherit;
  font-size: 12px;
}

.memory-graph-path-arrow {
  color: var(--mg-muted);
}

.memory-graph-path-status {
  flex: 1 1 100%;
  margin: 0;
  color: var(--mg-muted);
  font-size: 11px;
}

.memory-graph-path-steps {
  flex: 1 1 100%;
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
  color: var(--mg-ink);
  font-size: 12px;
}

.memory-graph-path-steps li {
  padding: 2px 0;
}

/* ---------------------------------------------------------------- 画布 */

.memory-graph-stage {
  /* 抽屉里固定高宽比，全屏里撑满剩余空间；宽高比与 min-height 保持不变，卡片浮在上面。 */
  position: relative;
  aspect-ratio: 340 / 260;
  min-height: 200px;
  overflow: visible;
  border: 1px solid var(--mg-line);
  border-radius: 14px;
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--mg-surface) 90%, var(--mg-ink)) 0%,
    var(--mg-surface) 100%
  );
  touch-action: none;
}

.is-fullscreen .memory-graph-stage {
  flex: 1 1 auto;
  aspect-ratio: auto;
  min-height: 0;
}

.memory-graph-empty {
  margin: 6px 0 0;
  color: var(--mg-muted);
  font-size: 12px;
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

.memory-graph-backdrop {
  /* 点阵只是底噪，别抢节点的戏：亮到能看出纸面质感，又淡到不吸走注意力。 */
  opacity: 0.3;
}

.memory-graph-dotgrid {
  fill: var(--mg-line);
}

/* ---------------------------------------------------------------- 关系线 */

.memory-graph-arrow-head {
  fill: color-mix(in srgb, var(--mg-muted) 80%, transparent);
}

.memory-graph-edge {
  fill: none;
  stroke: var(--mg-line);
  stroke-width: 1;
  stroke-linecap: round;
  transition: stroke 160ms ease, opacity 160ms ease;
}

/* 最近活跃度：越近越亮、越粗。读者一眼能分出「还在发生」与「早断了」。 */
.memory-graph-edge.is-age-fresh {
  stroke: var(--mg-slot-1);
  stroke-width: 2.4;
  stroke-opacity: 0.95;
}

.memory-graph-edge.is-age-warm {
  stroke: var(--mg-slot-1);
  stroke-width: 1.9;
  stroke-opacity: 0.7;
}

.memory-graph-edge.is-age-cool {
  stroke: var(--mg-muted);
  stroke-width: 1.4;
  stroke-opacity: 0.72;
}

.memory-graph-edge.is-age-cold {
  stroke: var(--mg-muted);
  stroke-width: 1.1;
  stroke-opacity: 0.45;
  stroke-dasharray: 3 3;
}

.memory-graph-edge.is-age-unknown {
  stroke: var(--mg-line);
  stroke-opacity: 0.9;
}

.memory-graph-edge.is-dim {
  opacity: 0.16;
}

/* 本章刚变的关系：换成琥珀色压在活跃度色之上，读者一眼看到「这一章发生了什么」。 */
.memory-graph-edge.is-new {
  stroke: var(--mg-slot-2);
  stroke-width: 2.4;
  stroke-opacity: 0.95;
}

.memory-graph-legend i.is-new {
  height: 3px;
  background: var(--mg-slot-2);
}


/* 势力弧用状态槽位的色相，但只画一条细线：它是分组的骨架，不是主角。 */
.memory-graph-sector {
  fill: none;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-opacity: 0.5;
}

.memory-graph-sector-0 { stroke: var(--mg-slot-0); }
.memory-graph-sector-1 { stroke: var(--mg-slot-1); }
.memory-graph-sector-2 { stroke: var(--mg-slot-2); }
.memory-graph-sector-3 { stroke: var(--mg-slot-3); }

.memory-graph-sector-labels text {
  fill: var(--mg-muted);
  font-size: 10px;
  letter-spacing: 0.04em;
  paint-order: stroke;
  stroke: var(--mg-surface);
  stroke-width: 3px;
  pointer-events: none;
}

.memory-graph-faction {
  font-weight: 400;
  color: var(--mg-muted);
}

.memory-graph-selfloop {
  fill: none;
  stroke: var(--mg-muted);
  stroke-width: 1;
  stroke-dasharray: 3 3;
  stroke-opacity: 0.6;
}

.memory-graph-edge-labels text {
  fill: var(--mg-muted);
  font-size: 9.5px;
  letter-spacing: 0.02em;
  paint-order: stroke;
  stroke: var(--mg-surface);
  stroke-width: 3px;
  stroke-linejoin: round;
  pointer-events: none;
}

/* ---------------------------------------------------------------- 节点 */

.memory-graph-node {
  cursor: pointer;
  transition: opacity 160ms ease;
}

/* 换中心时节点滑到新位置，而不是瞬间跳过去：读者能跟上「谁变成了中心」。 */
@media (prefers-reduced-motion: no-preference) {
  .memory-graph-node {
    transition: transform 360ms cubic-bezier(0.22, 0.61, 0.36, 1), opacity 160ms ease;
  }
}

.memory-graph-node.is-dim {
  opacity: 0.26;
}

/* 外圈的人再淡一点：他们不在中心的圈子里，但仍可点进去。 */
.memory-graph-node.is-outer:not(.is-selected) {
  opacity: 0.7;
}

.memory-graph-node:focus-visible .memory-graph-dot {
  outline: 2px solid var(--mg-accent);
  outline-offset: 2px;
}

.memory-graph-halo {
  opacity: 0.28;
  transition: opacity 180ms ease;
}

.memory-graph-node:hover .memory-graph-halo,
.memory-graph-node.is-selected .memory-graph-halo {
  opacity: 0.5;
}

.memory-graph-dot {
  stroke: var(--mg-surface);
  stroke-width: 1.6;
  transition: transform 180ms ease;
  transform-box: fill-box;
  transform-origin: center;
}

.memory-graph-node:hover .memory-graph-dot {
  transform: scale(1.12);
}

/* 存疑/待复核的人物用虚线描边区分，与记忆列表里的「存疑」标签同一套语义。 */
.memory-graph-dot.is-uncertain {
  stroke: var(--warning-text, #7d5f14);
  stroke-width: 2;
  stroke-dasharray: 3 2;
}

/* 只出现在关系里、没有人物卡的名字画成半透明：它连身份都不知道。 */
.memory-graph-dot.is-unknown {
  fill-opacity: 0.55;
  stroke-dasharray: 1 2;
}

.memory-graph-center-ring {
  fill: none;
  stroke-width: 1.2;
  opacity: 0.55;
}

.memory-graph-node.is-selected .memory-graph-center-ring {
  opacity: 0.9;
}

.memory-graph-name {
  fill: var(--mg-muted);
  font-size: 11px;
  paint-order: stroke;
  stroke: var(--mg-surface);
  stroke-width: 3px;
  stroke-linejoin: round;
  pointer-events: none;
  user-select: none;
  transition: fill 160ms ease;
}

.memory-graph-node.is-center .memory-graph-name {
  fill: var(--mg-ink);
  font-size: 12.5px;
  font-weight: 600;
}

.memory-graph-node.is-selected .memory-graph-name {
  fill: var(--mg-accent);
  font-weight: 600;
}


/* ---------------------------------------------------------------- 图例 */

.memory-graph-legend {
  position: absolute;
  right: 10px;
  bottom: 8px;
  z-index: 1;
  display: flex;
  gap: 10px;
  padding: 3px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--mg-surface) 82%, transparent);
  color: var(--mg-muted);
  font-size: 10px;
  pointer-events: none;
}

.memory-graph-legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.memory-graph-legend i {
  display: inline-block;
  width: 14px;
  height: 2px;
  border-radius: 2px;
  background: var(--mg-muted);
}

.memory-graph-legend i.is-fresh {
  height: 3px;
  background: var(--mg-slot-1);
}

.memory-graph-legend i.is-warm {
  background: color-mix(in srgb, var(--mg-slot-1) 60%, var(--mg-muted));
}

.memory-graph-legend i.is-cold {
  height: 2px;
  background: var(--mg-line);
}

/* ---------------------------------------------------------------- 简介卡 */

/* 卡片贴着节点浮出，所以绝对定位、随布局重新量位置（见 placeDetail）。 */
.memory-graph-detail {
  position: absolute;
  z-index: 2;
  box-sizing: border-box;
  max-height: 46%;
  overflow: auto;
  padding: 12px 14px 10px;
  border: 1px solid var(--mg-line);
  border-radius: 14px;
  background: var(--mg-surface);
  box-shadow: 0 12px 30px rgba(24, 22, 48, 0.16), 0 1px 0 rgba(255, 255, 255, 0.9) inset;
}

.memory-graph-detail::-webkit-scrollbar {
  width: 6px;
}

.memory-graph-detail::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: var(--mg-line);
}

/* 卡片是「贴着某个节点」的，纵向位移由 placeDetail 用内联样式给，
   所以不做位移动画——和它抢 transform 会让卡片先错位再归位。 */

.is-fullscreen .memory-graph-detail {
  max-height: 34vh;
}

.memory-graph-detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  margin-bottom: 2px;
}

.memory-graph-detail-head strong {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.01em;
}

.memory-graph-detail-close {
  margin-left: auto;
  padding: 0 3px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--mg-muted);
  font: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.memory-graph-detail-close:hover {
  background: color-mix(in srgb, var(--mg-line) 45%, transparent);
  color: var(--mg-ink);
}

.memory-graph-summary {
  color: var(--mg-ink);
}

.memory-graph-detail-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}

.memory-graph-detail-actions .memory-graph-tool {
  border-color: var(--mg-line);
}

.memory-graph-detail-tag.is-quiet {
  background: color-mix(in srgb, var(--mg-line) 55%, transparent);
  color: var(--mg-muted);
}

.memory-graph-detail-tag.is-fresh {
  background: color-mix(in srgb, var(--mg-slot-2) 18%, transparent);
  color: var(--mg-slot-2);
}

.memory-graph-stage-list {
  margin: 4px 0 2px;
  padding: 0 0 0 8px;
  border-left: 1px dashed var(--mg-line);
  list-style: none;
  color: var(--mg-muted);
  font-size: 11px;
}

.memory-graph-stage-list li {
  padding: 1px 0;
  border: 0;
}

.memory-graph-detail-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--warning-text, #7d5f14) 14%, transparent);
  color: var(--warning-text, #7d5f14);
  font-size: 10.5px;
}

.memory-graph-detail p {
  margin: 3px 0;
  color: var(--mg-muted);
  font-size: 12px;
  line-height: 1.55;
}

.memory-graph-relations {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  font-size: 12px;
}

.memory-graph-relations li {
  padding: 6px 0;
  border-top: 1px solid color-mix(in srgb, var(--mg-line) 60%, transparent);
}

.memory-graph-relations li > span:first-child {
  color: var(--mg-ink);
}

.memory-graph-edge-span {
  margin-left: 6px;
  color: var(--mg-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.memory-graph-edge-summary {
  display: block;
  margin-top: 2px;
  color: var(--mg-muted);
  font-size: 11px;
}

.memory-graph-source {
  display: block;
  margin-top: 3px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--mg-accent);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
  text-decoration: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 2px;
}

.memory-graph-source:hover {
  opacity: 0.75;
}

.memory-graph-center-jump {
  color: var(--mg-slot-1);
}
</style>
