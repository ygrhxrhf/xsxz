<script setup lang="ts">
/**
 * 记忆页签的人物关系网（SVG 图 + 人物列表 + 详情）。
 *
 * 只消费 `memoryGraph.ts` 的纯模型：不读 IPC、不调模型、不写 v-html。
 * 交互：列表搜索/分页、列表与图的双向联动、节点 hover/点击高亮邻域、
 * 详情块展示完整人物档案与全部关系条目、出处跳转交给外层。
 *
 * 视图哲学：这张图回答的是「**这个人**身边有谁」，不是「全书有多少人」。
 * 默认以度数最高的人为中心（通常是主角），一度邻居落在内圈，其余人排在外圈；
 * 点任意节点就换成以他为中心。中心放在正中，读者一眼能看出他的圈子有多大。
 *
 * 交互——点节点换中心并在下方给出详情块、hover 高亮邻居、
 * 滚轮/拖动缩放平移、全屏（Esc 只退全屏，不连带关外层抽屉）。
 * 详情块里的出处把引用交给外层（Reader 复用 jumpToMemorySource）。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { AiCitation, AiMemoryFile } from '@shared/types'
import {
  buildMemoryGraph,
  createMemoryGraphView,
  layoutMemoryGraph,
  layoutMemoryGraphRings,
  memoryStatusGroups,
  neighborhoodOf,
  pickMemoryGraphCenter,
  relationPath,
  sliceMemoryGraph,
  statusPaintSlot,
  type MemoryGraphChapterRef,
  type MemoryGraphEdge,
  type MemoryGraphView,
  type MemoryLayoutEdge,
  type MemoryLayoutNode,
  type MemoryRingRing,
  DEFAULT_GRAPH_PAGE_NODES,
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
  /**
   * 布局形态：rings = 多层同心环（人多时向外分层），single = 单环（旧样式，十几个人时最紧凑）。
   * 两者都是确定性的：同一份记忆永远落在同一组坐标上。
   */
  layoutMode?: 'rings' | 'single'
}>(), {
  width: 400,
  height: 360,
  layoutMode: 'rings',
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

/** 进度切片后的图（用于计数显示等） */
const slicedGraph = computed(() => {
  if (!props.chapters?.length || props.uptoChapterIndex === undefined) return fullGraph.value
  return sliceMemoryGraph(fullGraph.value, props.chapters, props.uptoChapterIndex, true)
})

/** 当前视图配置：图谱默认全量显示，只有用户主动聚焦某个人时才收窄。 */
const viewFocusId = ref<string | null>(null)
const searchQuery = ref('')

/**
 * 人物列表（用于列表展示，含孤点人物，不分页）。
 *
 * 防剧透统一生效，与关系图同一套过滤：切片后仍有关系的人物（slicedGraph.nodes）
 * 出现在列表里；全量图中 degree 为 0 的人物（从未有任何关系，无剧透可泄）始终可见；
 * 只在更晚章节才有关系的人物（关系被切片掉）不提前出现。
 * 搜索匹配 name / aliases / role / status 四个字段。
 */
const filteredCharacters = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  const visible = slicedGraph.value.nodes.filter((node) => node.known)
  if (!query) return visible
  return visible.filter((node) =>
    [node.name, ...node.aliases, node.role, node.status].some((value) => value.toLowerCase().includes(query)))
})

/**
 * 用于布局与渲染的图：切片后的图 + 记忆里从未有关系的人物（degree 0 的孤点）。
 *
 * 孤点没有可以剧透的关系，切片删掉它们只会让读者以为记忆漏了人，所以始终画出来。
 */
const baseGraph = slicedGraph

/**
 * 当前视图：全量显示（不分页），只在用户主动聚焦某个人时才收窄到「他 + 一度邻居」。
 *
 * 图谱的价值是「一眼看到全局」；分页会把关系切断成互不相连的几块，反而看不出结构。
 * 人数由画布尺寸与节点间距自然约束（多层同心环会自动往外扩环），不会挤成一团；
 * 真正的收窄需求交给「选一个人 → 只看他周围」。
 */
const graphView = computed((): MemoryGraphView => {
  const graph = baseGraph.value
  return createMemoryGraphView(graph, {
    pageSize: Math.max(DEFAULT_GRAPH_PAGE_NODES, graph.nodes.length),
    page: 1,
    focusId: viewFocusId.value ?? undefined,
  })
})

/** 当前视图用于布局的图 */
const viewGraph = computed(() => ({
  nodes: graphView.value.nodes,
  edges: graphView.value.edges,
}))

/** 是否处在「按进度切片」状态 */
const slicing = computed(() => Boolean(props.chapters?.length)
  && props.uptoChapterIndex !== undefined
  && Number.isFinite(props.uptoChapterIndex))

const emptyText = computed(() => (slicing.value
  ? '读到这一章为止，还没有人物关系'
  : '还没有人物关系，先更新一次记忆'))

const centerId = ref<string | null>(null)
const center = computed(() => pickMemoryGraphCenter(baseGraph.value, centerId.value))
const canvasWidth = computed(() => props.width)
const canvasHeight = computed(() => props.height)

/**
 * 图谱布局：默认多层同心环。
 *
 * nodeSpacing 决定环上相邻点至少留多少弧长，maxRingNodes 决定一个环最多放几个人；
 * 两条一起把「人多」变成「多几层」而不是「挤成一圈」。
 * layoutMode='single' 时退回单环，给「人少、想更紧凑」的场景留一个开关。
 */
const layout = computed(() => {
  if (props.layoutMode === 'single') {
    const single = layoutMemoryGraph(viewGraph.value, {
      width: props.width,
      height: props.height,
      padding: 34,
      center: center.value,
    })
    return { ...single, rings: [] as MemoryRingRing[] }
  }
  return layoutMemoryGraphRings(viewGraph.value, {
    width: props.width,
    height: props.height,
    padding: 46,
    center: center.value,
    nodeSpacing: 30,
    maxRingNodes: 12,
  })
})

/** 环参考线：画出来读者才分得清「内圈是主角层、外圈是边缘人物」。 */
const rings = computed((): MemoryRingRing[] => layout.value.rings)

// ---------------------------------------------------------------------------
// 布局补间：布局变了就把节点平滑地移过去，而不是瞬移
// ---------------------------------------------------------------------------

/** 补间时长：够慢能看清「谁移到哪」，又不至于让读者干等。 */
const MORPH_MS = 540
/** 入场错峰占总时长的比例：人物从圆心一圈圈依次长出来，而不是整块闪一下。 */
const MORPH_STAGGER = 0.45
/**
 * 系统要求减少动效时不补间：这类用户要的是结果，不是动画。
 * 读一次即可——Windows 的偏好跟随系统设置，运行中改变会由下次挂载生效。
 */
const prefersReducedMotion = typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * 与 CSS `cubic-bezier(0.23, 0.9, 0.32, 1)` 等价的缓动：起步快、落点软，
 * 节点移动收尾时不再「啪」地停住。牛顿迭代把 x 反解成参数 u，再取 y(u)。
 */
function cubicBezierEase(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const curve = (a: number, b: number, u: number): number => {
    const inv = 1 - u
    return 3 * inv * inv * u * a + 3 * inv * u * u * b + u * u * u
  }
  return (t: number): number => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    let u = t
    for (let i = 0; i < 6; i += 1) {
      const error = curve(x1, x2, u) - t
      if (Math.abs(error) < 1e-4) break
      const slope = 3 * (1 - u) * (1 - u) * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u * u * (1 - x2)
      if (Math.abs(slope) < 1e-6) break
      u -= error / slope
    }
    return curve(y1, y2, Math.min(1, Math.max(0, u)))
  }
}

const easeMorph = cubicBezierEase(0.23, 0.9, 0.32, 1)
const clamp01 = (t: number): number => Math.min(1, Math.max(0, t))

interface RenderedNode extends MemoryLayoutNode {
  /** 正在退出视图的人物：半径收缩到 0 之后才从渲染列表里移除。 */
  leaving?: boolean
}

const renderedNodes = ref<RenderedNode[]>([])

/**
 * 边的端点跟着节点走。
 *
 * 节点在补间时位置每帧都在变，线如果还按目标坐标画就会和点脱节，
 * 所以端点一律从当帧的渲染节点里取。
 */
const renderedEdges = computed<MemoryLayoutEdge[]>(() => {
  const positions = new Map(renderedNodes.value.map((node) => [node.id, node]))
  const edges: MemoryLayoutEdge[] = []
  for (const edge of layout.value.edges) {
    const from = positions.get(edge.from)
    const to = positions.get(edge.to)
    if (!from || !to) continue
    edges.push({ ...edge, x1: from.x, y1: from.y, x2: to.x, y2: to.y })
  }
  return edges
})

let morphFrame: number | null = null

function cancelMorph(): void {
  if (morphFrame === null) return
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(morphFrame)
  else clearTimeout(morphFrame)
  morphFrame = null
}

/** jsdom 之类的环境可能没有 rAF：退化到定时器，效果一样，只是精度差一点。 */
function nextFrame(callback: (now: number) => void): number {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
  return setTimeout(() => callback(performance.now()), 16) as unknown as number
}

/**
 * 把节点从当前位置补间到新布局。
 *
 * 切换聚焦、拖动防剧透滑块、缩放窗口都会重新布局；瞬移会让读者分不清
 * 「刚才那个人现在去哪了」，连续移动才留得住空间记忆。
 * 新人物从圆心长出来、离开的人物收缩消失，入场还按顺序错峰。
 */
function morphTo(target: MemoryLayoutNode[]): void {
  cancelMorph()
  const previous = new Map(renderedNodes.value.map((node) => [node.id, node]))
  const centerX = props.width / 2
  const centerY = props.height / 2

  // 首帧或用户要求减少动效：直接落到目标坐标。
  // 入场动画只对「后来出现 / 位置变了」的人物有意义；第一次打开记忆页就让人等半秒看东西飞过来，收益小于代价。
  if (!previous.size || prefersReducedMotion) {
    renderedNodes.value = target.map((node) => ({ ...node }))
    return
  }

  const targetIds = new Set(target.map((node) => node.id))
  // 已经不在目标里的人物再留一拍，收缩到 0 才消失，避免「啪」地凭空不见。
  const visibleIds = new Set(baseGraph.value.nodes.map((node) => node.id))
  const leaving = renderedNodes.value.filter((node) => !targetIds.has(node.id) && visibleIds.has(node.id))

  const enteringCount = Math.max(1, target.filter((node) => !previous.has(node.id)).length)
  let enteringRank = 0
  const frames = [
    ...target.map((node) => {
      const before = previous.get(node.id)
      const entering = !before
      const rank = entering ? (enteringRank += 1) : 0
      return {
        node,
        fromX: before?.x ?? centerX,
        fromY: before?.y ?? centerY,
        fromRadius: before?.radius ?? Math.min(4, node.radius),
        toRadius: node.radius,
        delay: entering ? ((rank - 1) / enteringCount) * MORPH_STAGGER : 0,
        span: entering ? 1 - MORPH_STAGGER : 1,
        leaving: false,
      }
    }),
    ...leaving.map((node) => ({
      node,
      fromX: node.x,
      fromY: node.y,
      fromRadius: node.radius,
      toRadius: 0,
      delay: 0,
      span: 1,
      leaving: true,
    })),
  ]

  const paint = (progress: number): void => {
    renderedNodes.value = frames.map((frame) => {
      const local = clamp01((progress - frame.delay) / frame.span)
      const eased = easeMorph(local)
      return {
        ...frame.node,
        x: frame.fromX + (frame.node.x - frame.fromX) * eased,
        y: frame.fromY + (frame.node.y - frame.fromY) * eased,
        radius: frame.fromRadius + (frame.toRadius - frame.fromRadius) * eased,
        ...(frame.leaving ? { leaving: true } : {}),
      }
    })
  }

  paint(0)
  const started = performance.now()
  const step = (now: number): void => {
    const progress = clamp01((now - started) / MORPH_MS)
    paint(progress)
    morphFrame = progress < 1 ? nextFrame(step) : null
  }
  morphFrame = nextFrame(step)
}

/**
 * 布局每次重算就补间一次；immediate 让首帧立刻有数据（不补间，见 morphTo）。
 */
watch(layout, (next) => {
  if (!next.nodes.length) {
    cancelMorph()
    renderedNodes.value = []
    return
  }
  morphTo(next.nodes)
}, { immediate: true })

/** 图例：按 status（缺省退到 role）分组，让颜色有名字。 */
const legend = computed(() => memoryStatusGroups(viewGraph.value, 6))

/** 图例过滤：点图例只显示该分组的人物；null 表示全部。 */
const legendFilter = ref<string | null>(null)

function legendFilterOf(node: MemoryLayoutNode): string {
  return node.status.trim() || node.role.trim() || '未标注'
}

/** 命中图例筛选的节点才亮：未选图例时全部亮。 */
function nodePassesLegend(node: MemoryLayoutNode): boolean {
  if (legendFilter.value && legendFilterOf(node) !== legendFilter.value) return false
  const query = searchQuery.value.trim().toLowerCase()
  if (!query) return true
  // 搜索也照到图上：不匹配的人调暗，而不是从图里消失（消失会让读者以为记忆漏了人）。
  return node.name.toLowerCase().includes(query)
}

function toggleLegend(label: string): void {
  legendFilter.value = legendFilter.value === label ? null : label
}

// ---------------------------------------------------------------------------
// 画布相机：拖拽平移、滚轮平移 / Ctrl+滚轮缩放
// 图谱是大画布，抽屉只有几百像素宽，必须能拖动和缩放才看得完整。
// ---------------------------------------------------------------------------
const camera = ref({ x: 0, y: 0, scale: 1 })
const panning = ref(false)
let dragOrigin: { x: number; y: number } | null = null
let dragMoved = false
let suppressClick = false

const MIN_ZOOM = 0.3
const MAX_ZOOM = 3
const cameraStyle = computed(() => ({
  transform: `translate(${camera.value.x}px, ${camera.value.y}px) scale(${camera.value.scale})`,
  transformOrigin: '0 0',
}))

/** 势力筛选：只高亮一个门派的人，其余淡出（空串 = 全部）。 */
const factionFilter = ref('')
const factionOptions = computed(() => {
  const names = new Set<string>()
  for (const node of viewGraph.value.nodes) if (node.faction) names.add(node.faction)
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

function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale))
}

/** 以视口某点为不动点缩放，避免缩放时画面「跑走」。 */
function zoomAt(scale: number, pointX: number, pointY: number): void {
  const next = clampScale(scale)
  const ratio = next / camera.value.scale
  camera.value = {
    scale: next,
    x: pointX - (pointX - camera.value.x) * ratio,
    y: pointY - (pointY - camera.value.y) * ratio,
  }
}

function resetCamera(): void {
  camera.value = { x: 0, y: 0, scale: 1 }
}

/** 视口参照：整屏时让整张图铺满可用空间，而不是钉在左上角。 */
const viewportRef = ref<HTMLElement | null>(null)

/** 让整张图适应当前视口并居中（整屏、重置视图都用它）。 */
function fitCamera(): void {
  const box = viewportRef.value
  if (!box) {
    resetCamera()
    return
  }
  const vw = box.clientWidth
  const vh = box.clientHeight
  if (vw <= 0 || vh <= 0) {
    resetCamera()
    return
  }
  const scale = clampScale(Math.min((vw - 24) / props.width, (vh - 24) / props.height))
  camera.value = {
    scale,
    x: (vw - props.width * scale) / 2,
    y: (vh - props.height * scale) / 2,
  }
}

function onWheel(event: WheelEvent): void {
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault()
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    zoomAt(camera.value.scale * Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top)
    return
  }
  event.preventDefault()
  camera.value = { ...camera.value, x: camera.value.x - event.deltaX, y: camera.value.y - event.deltaY }
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  dragOrigin = { x: event.clientX, y: event.clientY }
  dragMoved = false
  panning.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragOrigin || !panning.value) return
  const dx = event.clientX - dragOrigin.x
  const dy = event.clientY - dragOrigin.y
  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true
  dragOrigin = { x: event.clientX, y: event.clientY }
  camera.value = { ...camera.value, x: camera.value.x + dx, y: camera.value.y + dy }
}

function onPointerUp(): void {
  panning.value = false
  suppressClick = dragMoved
  dragOrigin = null
  if (dragMoved) setTimeout(() => { suppressClick = false }, 0)
}

/** 整屏查看：侧栏只有 420px 宽，多环图谱缩在里面根本读不出结构。 */
const fullscreen = ref(false)

function setFullscreen(on: boolean): void {
  if (fullscreen.value === on) return
  fullscreen.value = on
  document.documentElement.style.overflow = on ? 'hidden' : ''
  // 视口尺寸变了：等 DOM 换成整屏尺寸后再重新居中，否则相机还停在侧栏时的位置。
  nextTick(() => {
    if (on) fitCamera()
    else resetCamera()
  })
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!fullscreen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()
  setFullscreen(false)
}

onMounted(() => window.addEventListener('keydown', onWindowKeydown, true))
onUnmounted(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  if (fullscreen.value) document.documentElement.style.overflow = ''
  cancelMorph()
})

const hoveredId = ref<string | null>(null)
const selectedId = ref<string | null>(null)
/** hover 优先于点击：鼠标扫过时不该被之前选中的节点拖住。 */
const activeId = computed(() => hoveredId.value ?? selectedId.value)
const highlight = computed(() => (activeId.value ? neighborhoodOf(viewGraph.value, activeId.value) : null))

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
watch(viewGraph, (next) => {
  hoveredId.value = null
  if (selectedId.value && !next.nodes.some((node) => node.id === selectedId.value)) selectedId.value = null
  if (centerId.value && !next.nodes.some((node) => node.id === centerId.value)) centerId.value = null
})

/* ------------------------------------------------------------------ 中心人物 */

// 切片换了进度、记忆也变了之后，重新认一次「请求的中心」，别名照样能认。
const requestedCenter = computed(() => (props.focus ? pickMemoryGraphCenter(baseGraph.value, props.focus) : null))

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

const centerNode = computed(() => viewGraph.value.nodes.find((node) => node.id === center.value) ?? null)
/** 换人看的下拉：中心候选就是图上所有节点，按度数排好。 */
const centerOptions = computed(() => baseGraph.value.nodes)

function centerOn(id: string): void {
  centerId.value = id
}

function resetCenter(): void {
  centerId.value = null
}

function onCenterPick(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (!value) resetCenter()
  else centerOn(pickMemoryGraphCenter(baseGraph.value, value) ?? value)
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
  return relationPath(viewGraph.value, pathFrom.value, pathTo.value)
})
const pathNodes = computed(() => new Set(path.value?.nodes ?? []))
const pathEdges = computed(() => new Set(path.value?.edges ?? []))

/** 关系链的文字版：每跳「谁 —关系→ 谁（第几章）」，和图上高亮一一对应。 */
const pathSteps = computed(() => {
  const found = path.value
  if (!found) return []
  const byId = new Map(viewGraph.value.edges.map((edge) => [edge.id, edge]))
  const names = new Map(viewGraph.value.nodes.map((node) => [node.id, node.name]))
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

/* ------------------------------------------------------------------ 详情块 */

const selectedNode = computed(() => baseGraph.value.nodes.find((node) => node.id === selectedId.value) ?? null)
const selectedRelations = computed(() => {
  if (!selectedId.value) return []
  return slicedGraph.value.edges.filter((edge) => edge.from === selectedId.value || edge.to === selectedId.value)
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

/** 聚焦：只看这个人 + 他的一度邻居；由详情块里的按钮显式触发。 */
function focusOn(id: string): void {
  selectedId.value = id
  viewFocusId.value = id
}

/** 拖拽结束的那次 click 不该选中节点：平移过程中指针常常正好停在某个点上。 */
function onNodeClick(id: string): void {
  if (suppressClick) return
  select(id)
}

/** 聚焦模式：只看这个人 + 他的一度邻居（在大图谱里从全局切到局部）。 */
function clearFocus(): void {
  viewFocusId.value = null
}

function jump(citation: AiCitation | undefined): void {
  if (citation) emit('jump', citation)
}

function onSearch(): void {
  viewFocusId.value = null
}

function onSelectFromList(name: string): void {
  select(name)
}

/** 关系另一端的人：详情块里点他直接换中心。 */
function otherSide(edge: MemoryGraphEdge): string {
  return edge.from === selectedId.value ? edge.to : edge.from
}

/**
 * 标签策略：图谱是全量渲染，节点多时只为「有连接的人」（degree >= 2）常挂名字，
 * 边缘人物靠 hover 出现；其余时刻完整名字仍在 aria-label 与详情块里。
 */
const DENSE_NODE_THRESHOLD = 20
const labeledIds = computed(() => {
  const nodes = viewGraph.value.nodes
  if (nodes.length <= DENSE_NODE_THRESHOLD) return new Set(nodes.map((node) => node.id))
  const hub = nodes.filter((node) => node.degree >= 2)
  // 保证至少挂出度数最高的若干个，避免「全都 degree 1」时一个标签都没有。
  const fallback = nodes.slice(0, 8)
  return new Set([...hub, ...fallback].map((node) => node.id))
})
/** 没在名单里的人，名字只在悬停/选中（activeId）时出现。 */
function labelShown(node: MemoryLayoutNode): boolean {
  return labeledIds.value.has(node.id) || node.id === activeId.value
}

/** 名字长度按挂出的标签数收紧：挂满了就收短，只挂几个时可以全写。 */
function displayName(node: MemoryLayoutNode): string {
  const limit = labeledIds.value.size <= 12 ? 8 : 5
  return node.name.length > limit ? `${node.name.slice(0, limit - 1)}…` : node.name
}

/* ------------------------------------------------------------------ 边 */

/** 保留一位小数：SVG 路径里多余的小数位只会让 diff 变长。 */
function round1(value: number): number {
  return Math.round(value * 10) / 10
}

const arrowId = `mg-arrow-${Math.random().toString(36).slice(2, 8)}`

/** 自环单独画成半圆，两端重合的曲线什么也看不见；直线组里也不该出现它们。 */
const straightEdges = computed(() => renderedEdges.value.filter((edge) => edge.from !== edge.to))
const nodeById = computed(() => new Map(renderedNodes.value.map((node) => [node.id, node])))

interface EdgeCurve {
  d: string
  labelX: number
  labelY: number
  angle: number
}

/** 人物关系数遵循进度切片，列表读取不受聚焦限制。 */
const relationCountMap = computed(() => {
  const counts = new Map<string, number>()
  for (const edge of slicedGraph.value.edges) {
    counts.set(edge.from, (counts.get(edge.from) ?? 0) + 1)
    if (edge.to !== edge.from) counts.set(edge.to, (counts.get(edge.to) ?? 0) + 1)
  }
  return counts
})

function getRelationCount(name: string): number {
  return relationCountMap.value.get(name) ?? 0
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
function relationSpan(edge: MemoryGraphEdge): string {
  const from = edge.firstChapterIndex
  const to = edge.lastChapterIndex
  if (from === undefined) return '成立章节未知'
  if (to === undefined || to === from) return `第 ${from} 章`
  return `第 ${from}–${to} 章`
}
</script>

<template>
  <Teleport to="body" :disabled="!fullscreen">
  <section class="memory-graph" :class="{ 'is-fullscreen': fullscreen }" aria-label="人物关系网">
    <!-- 顶部工具条：搜索 + 全屏 + 缩放 -->
    <div class="memory-graph-toolbar">
      <select class="memory-graph-center" :value="center ?? ''" aria-label="选择关系图的中心人物" @change="onCenterPick">
        <option value="">自动（关系最多的人）</option>
        <option v-for="person in centerOptions" :key="person.id" :value="person.id">{{ person.name }}</option>
      </select>
      <span v-if="centerNode" class="subtle memory-graph-center-meta">关联 {{ centerNode.degree }} 条</span>
      <select v-if="factionOptions.length" v-model="factionFilter" class="memory-graph-center memory-graph-faction" aria-label="按势力筛选">
        <option value="">全部势力</option>
        <option v-for="name in factionOptions" :key="name" :value="name">{{ name }}</option>
      </select>
      <button class="memory-graph-tool" type="button" :aria-pressed="pathOpen" @click="pathOpen = !pathOpen; clearFocus()">关系链</button>
      <button class="memory-graph-tool" type="button" @click="resetCenter">回到主角</button>
      <input
        v-model="searchQuery"
        type="search"
        class="memory-graph-search-input"
        placeholder="搜索人物（姓名、别名、身份、状态）"
        aria-label="搜索人物"
        @input="onSearch"
      />
      <button type="button" class="memory-graph-tool" aria-label="缩小" :disabled="camera.scale <= MIN_ZOOM" @click="zoomAt(camera.scale / 1.25, width / 2, height / 2)">−</button>
      <span class="memory-graph-zoom">{{ Math.round(camera.scale * 100) }}%</span>
      <button type="button" class="memory-graph-tool" aria-label="放大" :disabled="camera.scale >= MAX_ZOOM" @click="zoomAt(camera.scale * 1.25, width / 2, height / 2)">＋</button>
      <button type="button" class="memory-graph-tool" aria-label="适应窗口" @click="fitCamera">适应</button>
      <button
        type="button"
        class="memory-graph-tool memory-graph-fullscreen-toggle"
        :aria-label="fullscreen ? '退出全屏' : '全屏查看'"
        :aria-pressed="fullscreen"
        @click="setFullscreen(!fullscreen)"
      >{{ fullscreen ? '退出全屏' : '全屏' }}</button>
    </div>

    <div v-if="pathOpen" class="memory-graph-path">
      <label class="memory-graph-path-pick">从
        <select v-model="pathFrom" aria-label="关系链起点">
          <option value="">选一个人</option>
          <option v-for="person in viewGraph.nodes" :key="person.id" :value="person.id">{{ person.name }}</option>
        </select>
      </label>
      <span aria-hidden="true">→</span>
      <label class="memory-graph-path-pick">到
        <select v-model="pathTo" aria-label="关系链终点">
          <option value="">选一个人</option>
          <option v-for="person in viewGraph.nodes" :key="person.id" :value="person.id">{{ person.name }}</option>
        </select>
      </label>
      <p v-if="pathStatus" class="memory-graph-path-status">{{ pathStatus }}</p>
      <ol v-if="pathSteps.length" class="memory-graph-path-steps">
        <li v-for="step in pathSteps" :key="step.id">{{ step.from }} — {{ step.relation }} → {{ step.to }} <span class="memory-graph-edge-span">{{ step.span }}</span></li>
      </ol>
    </div>

    <!-- 分类图例：颜色有了名字，点一下只看这一类 -->
    <div v-if="legend.length" class="memory-graph-legend" role="group" aria-label="人物分类图例">
      <button
        v-for="group in legend"
        :key="group.label"
        type="button"
        class="memory-graph-legend-item"
        :class="[`is-slot-${group.slot}`, { 'is-active': legendFilter === group.label }]"
        :aria-pressed="legendFilter === group.label"
        @click="toggleLegend(group.label)"
      >
        <span class="memory-graph-legend-dot" aria-hidden="true"></span>
        <span>{{ group.label }}</span>
        <span class="memory-graph-legend-count">{{ group.count }}</span>
      </button>
    </div>

    <div v-if="graphView.nodes.length" class="memory-graph-stats">
      <span>共 {{ graphView.totalNodes }} 人 / {{ graphView.totalEdges }} 条关系</span>
      <span v-if="graphView.isFocused">· 聚焦 {{ selectedNode?.name }}（{{ graphView.visibleNodes }} 人）</span>
      <button v-if="graphView.isFocused" type="button" class="memory-graph-clear-focus" @click="clearFocus">
        退出聚焦
      </button>
      <span class="memory-graph-hint">拖拽平移 · Ctrl+滚轮缩放</span>
    </div>

    <p v-if="slicing && !layout.edges.length && layout.nodes.length" class="subtle memory-graph-empty">{{ emptyText }}</p>
    <p v-if="!layout.nodes.length" class="subtle memory-graph-empty">{{ emptyText }}</p>
    <template v-else>
      <div
        ref="viewportRef"
        class="memory-graph-viewport"
        :class="{ 'is-fullscreen': fullscreen }"
        :role="fullscreen ? 'dialog' : undefined"
        :aria-modal="fullscreen ? 'true' : undefined"
        @wheel="onWheel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
      >
        <div class="memory-graph-canvas" :style="cameraStyle">
          <!-- 内层 wrapper 承担入场缩放，不与相机 inline transform 冲突 -->
          <div class="memory-graph-canvas-inner">
            <svg
              class="memory-graph-svg"
              :viewBox="`0 0 ${width} ${height}`"
              :style="{ width: `${width}px`, height: `${height}px` }"
              role="group"
              aria-label="人物关系图"
              @mouseleave="hoveredId = null"
            >
            <!--
              光晕与高光用 SVG 径向渐变表达：比 filter/blur 便宜得多，
              中低端设备也能稳住帧率，颜色仍跟随主题 token。
            -->
            <defs>
              <radialGradient
                v-for="slot in 4"
                :id="`mg-halo-${slot - 1}`"
                :key="`mg-halo-${slot}`"
                :class="`memory-graph-tint-${slot - 1}`"
                cx="50%"
                cy="50%"
                r="50%"
              >
                <stop class="mg-halo-core" offset="0%" stop-opacity="0.5" />
                <stop class="mg-halo-mid" offset="55%" stop-opacity="0.2" />
                <stop class="mg-halo-edge" offset="100%" stop-opacity="0" />
              </radialGradient>
              <radialGradient
                v-for="slot in 4"
                :id="`mg-dot-${slot - 1}`"
                :key="`mg-dot-${slot}`"
                :class="`memory-graph-tint-${slot - 1}`"
                cx="34%"
                cy="28%"
                r="75%"
              >
                <stop class="mg-dot-hi" offset="0%" />
                <stop class="mg-dot-base" offset="100%" />
              </radialGradient>
              <marker :id="arrowId" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path class="memory-graph-arrow-head" d="M1 1.6 L8.4 5 L1 8.4 Z" />
              </marker>
            </defs>
            <!-- 同心环参考线：让「内圈近、外圈远」的层次看得出来 -->
            <g class="memory-graph-rings" aria-hidden="true">
              <ellipse
                v-for="ring in rings"
                :key="ring.index"
                :cx="width / 2"
                :cy="height / 2"
                :rx="ring.radiusX"
                :ry="ring.radiusY"
                fill="none"
                :style="{ animationDelay: `${ring.index * 70}ms` }"
              />
            </g>
            <g class="memory-graph-edges" :class="{ 'is-focused': highlight }">
              <template v-for="edge in renderedEdges" :key="edge.id">
                <path
                  v-if="edge.from !== edge.to"
                  class="memory-graph-edge"
                  :d="curves.get(edge.id)?.d"
                  :marker-end="`url(#${arrowId})`"
                  :data-edge-id="edge.id"
                  :data-from="edge.from"
                  :data-to="edge.to"
                  :data-relation="edge.relation"
                  :class="[recencyClass(edge), { 'is-dim': !edgeLit(edge.id), 'is-new': edge.changedNow }]"
                />
                <!-- 自环没有线段可画，用一个套在节点外的细环表示「自己跟自己的关系」。 -->
                <circle
                  v-else
                  class="memory-graph-selfloop"
                  :cx="edge.x1"
                  :cy="edge.y1"
                  :r="(renderedNodes.find((node) => node.id === edge.from)?.radius ?? 8) + 5"
                  :data-edge-id="edge.id"
                  :class="{ 'is-dim': !edgeLit(edge.id) }"
                />
              </template>
            </g>
            <g class="memory-graph-sectors" aria-hidden="true">
              <path v-for="arc in sectorArcs" :key="`${arc.faction}-${arc.ring}`" class="memory-graph-sector" :class="`memory-graph-sector-${arc.slot}`" :d="arc.d" />
            </g>
            <g class="memory-graph-sector-labels" aria-hidden="true">
              <text v-for="arc in sectorArcs" :key="`${arc.faction}-${arc.ring}-label`" :x="arc.labelX" :y="arc.labelY" text-anchor="middle">{{ arc.faction }}</text>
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
            <!--
              节点层：半径与位置都在补间里，所以描边不会随半径一起被缩放——
              用 vector-effect 让线宽恒定，人物从圆心长出来时形状才不变形。
            -->
            <g class="memory-graph-nodes">
              <g
                v-for="node in renderedNodes"
                :key="node.id"
                class="memory-graph-node"
                :class="{
                  'is-dim': !nodeLit(node.id) || !nodePassesLegend(node),
                  'is-selected': node.id === activeId,
                  'is-leaving': node.leaving,
                  'is-center': node.distance === 0,
                }"
                :data-distance="node.distance"
                :data-node-id="node.leaving ? undefined : node.id"
                :data-label="labelShown(node) ? 'visible' : 'hidden'"
                :role="node.leaving ? undefined : 'button'"
                :tabindex="node.leaving ? undefined : 0"
                :aria-hidden="node.leaving ? 'true' : undefined"
                :aria-label="node.leaving ? undefined : `人物：${node.name}`"
                @mouseenter="hoveredId = node.id"
                @focus="hoveredId = node.id"
                @blur="hoveredId = null"
                @click="onNodeClick(node.id)"
                @keydown.enter.prevent="select(node.id)"
                @keydown.space.prevent="select(node.id)"
              >
                <!-- 选中/悬停时的光晕：比实心点大一圈的柔光，让人一眼看到当前焦点。 -->
                <circle
                  v-if="node.id === activeId && !node.leaving"
                  :cx="node.x"
                  :cy="node.y"
                  :r="node.radius + 9"
                  class="memory-graph-halo"
                  :fill="`url(#mg-halo-${statusPaintSlot(node.status)})`"
                  :class="`memory-graph-halo-${statusPaintSlot(node.status)}`"
                  aria-hidden="true"
                />
                <circle
                  :cx="node.x"
                  :cy="node.y"
                  :r="node.radius"
                  class="memory-graph-dot"
                  :fill="`url(#mg-dot-${statusPaintSlot(node.status)})`"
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
                  v-if="labelShown(node) && node.radius > 0"
                  class="memory-graph-name"
                  :x="node.x + node.radius + 6"
                  :y="node.y + 4"
                  text-anchor="start"
                >{{ displayName(node) }}</text>
              </g>
            </g>
            </svg>
          </div>
        </div>
      </div>
    </template>

    <!-- 人物列表（含搜索过滤结果，所有人物都可选中） -->
    <div v-if="filteredCharacters.length" class="memory-graph-character-list">
      <h4 class="memory-graph-list-title">人物列表</h4>
      <p v-if="searchQuery" class="subtle">找到 {{ filteredCharacters.length }} 位人物</p>
      <ul>
        <li
          v-for="character in filteredCharacters"
          :key="character.id"
          class="memory-graph-list-item"
          :class="{ 'is-selected': selectedId === character.id }"
          @click="onSelectFromList(character.id)"
        >
          <strong>{{ character.name }}</strong>
          <span v-if="character.aliases.length" class="subtle">（{{ character.aliases.join('、') }}）</span>
          <span v-if="character.role || character.status" class="subtle"> · {{ character.role }}{{ character.status ? ` ${character.status}` : '' }}</span>
          <span class="subtle"> · {{ getRelationCount(character.id) }} 条关系</span>
        </li>
      </ul>
    </div>
    <p v-else-if="searchQuery" class="subtle memory-graph-empty">没有找到匹配的人物</p>

    <div v-if="selectedNode" class="memory-graph-detail">
      <div class="memory-graph-detail-head">
        <strong>{{ selectedNode.name }}</strong>
        <span v-if="selectedNode.revealAlias !== undefined && selectedNode.name === selectedNode.revealAlias" class="memory-graph-detail-tag is-quiet">真名未揭晓</span>
        <button class="memory-graph-detail-close" type="button" aria-label="收起人物简介" @click="selectedId = null">×</button>
        <span v-if="!selectedNode.known" class="subtle">记忆里还没有这张人物卡</span>
        <span v-if="selectedNode.accuracy !== 'normal'" class="memory-graph-detail-tag">
          {{ selectedNode.accuracy === 'review' ? '待复核' : '存疑' }}
        </span>
        <button
          type="button"
          class="memory-graph-clear-focus"
          :class="{ 'is-on': viewFocusId === selectedNode.id }"
          @click="viewFocusId === selectedNode.id ? clearFocus() : focusOn(selectedNode.id)"
        >{{ viewFocusId === selectedNode.id ? '退出聚焦' : '只看他和他的关系' }}</button>
      </div>
      <p v-if="selectedNode.aliases.length" class="subtle">别名：{{ selectedNode.aliases.join('、') }}</p>
      <p v-if="selectedNode.role" class="subtle">身份：{{ selectedNode.role }}</p>
      <p v-if="selectedNode.status" class="subtle">状态：{{ selectedNode.status }} · 关联 {{ selectedRelations.length }} 条关系</p>
      <p v-else class="subtle">关联 {{ selectedRelations.length }} 条关系</p>
      <p v-if="selectedNode.summary">{{ selectedNode.summary }}</p>
      <p v-if="selectedRelations.length === 0" class="subtle">这个人物还没有任何关系。</p>
      <ul v-else class="memory-graph-relations">
        <li v-for="edge in selectedRelations" :key="edge.id">
          <span>{{ edge.fromLabel }} — {{ edge.toLabel }}：{{ edge.relation }}</span>
          <span class="memory-graph-edge-span">{{ relationSpan(edge) }}</span>
          <span v-if="edge.changedNow" class="memory-graph-detail-tag is-fresh">本章变化</span>
          <ol v-if="edge.stages.length > 1" class="memory-graph-stage-list">
            <li v-for="stage in edge.stages" :key="`${stage.type}-${stage.chapterTitle}`">{{ stage.chapterTitle }} · {{ stage.type }}</li>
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
          <button v-if="edge.lastSource && edge.lastSource.id !== edge.firstSource?.id" class="memory-graph-source" type="button" @click="jump(edge.lastSource)">最近一次 · {{ edge.lastSource.chapterTitle }}</button>
          <button v-if="otherSide(edge) !== center" class="memory-graph-source memory-graph-center-jump" type="button" @click="centerOn(otherSide(edge))">以 {{ edge.from === selectedId ? edge.toLabel : edge.fromLabel }} 为中心</button>
        </li>
      </ul>
      <footer v-if="selectedNode.id !== center" class="memory-graph-detail-actions">
        <button class="memory-graph-tool" type="button" @click="centerOn(selectedNode.id)">以他为中心</button>
      </footer>
    </div>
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
  /*
   图谱自己的动效 token：全局 --motion-easing 是默认 ease，曲线偏硬；
   这里的动画要「起步快、落点软」，所以在组件根上局部覆盖，不波及别的组件。
  */
  --mg-dur: 180ms;
  --mg-ease: cubic-bezier(0.23, 0.9, 0.32, 1);
  /* 面板底色与语法：图放在抽屉的记忆页里，底色比页面略深一点才不会糊成一片。 */
  --mg-ink: var(--r-fg, #2b2f28);
  --mg-muted: var(--r-muted, #828a7c);
  --mg-line: var(--r-line, #dedfd5);
  --mg-surface: var(--r-surface, #f3f3ee);
  --mg-accent: var(--r-focus, #5f7f14);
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

/* 顶部工具条：搜索占满剩余宽度，右侧是缩放/全屏小按钮。 */
.memory-graph-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}

.memory-graph-search-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 6px 10px;
  border: 1px solid var(--r-line, #dedfd5);
  border-radius: 8px;
  background: var(--r-surface, #f3f3ee);
  color: inherit;
  font: inherit;
  font-size: 12px;
}

.memory-graph-tool {
  flex: none;
  padding: 4px 8px;
  border: 1px solid var(--r-line, #dedfd5);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.memory-graph-tool:disabled {
  opacity: 0.4;
  cursor: default;
}

.memory-graph-tool[aria-pressed='true'] {
  border-color: var(--r-focus, #5f7f14);
  color: var(--r-focus, #5f7f14);
}

.memory-graph-zoom {
  flex: none;
  min-width: 40px;
  text-align: center;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--r-muted, #828a7c);
}

/* 图例：每个分组一个小圆点 + 名字 + 计数，点一下只看这一类。 */
.memory-graph-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.memory-graph-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border: 1px solid var(--r-line, #dedfd5);
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.memory-graph-legend-item.is-active {
  border-color: currentColor;
  background: color-mix(in srgb, currentColor 12%, transparent);
}

.memory-graph-legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.memory-graph-legend-item.is-slot-0 { color: var(--mg-slot-0); }
.memory-graph-legend-item.is-slot-1 { color: var(--mg-slot-1); }
.memory-graph-legend-item.is-slot-2 { color: var(--mg-slot-2); }
.memory-graph-legend-item.is-slot-3 { color: var(--mg-slot-3); }
.memory-graph-legend-item .memory-graph-legend-dot { background: currentColor; }
.memory-graph-legend-item > span:not(.memory-graph-legend-dot) {
  color: var(--r-ink, #3b4237);
}
.memory-graph-legend-count {
  color: var(--r-muted, #828a7c);
  font-variant-numeric: tabular-nums;
}

.memory-graph-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 11px;
  color: var(--r-muted, #828a7c);
}

.memory-graph-hint {
  margin-left: auto;
  opacity: 0.7;
}

.memory-graph-clear-focus {
  padding: 2px 8px;
  border: 1px solid var(--r-line, #dedfd5);
  border-radius: 6px;
  background: transparent;
  color: var(--r-focus, #5f7f14);
  font-size: 11px;
  cursor: pointer;
}

/* 画布视口：可拖拽平移、Ctrl+滚轮缩放；固定高度避免全量图谱把侧栏撑爆。 */
.memory-graph-viewport {
  position: relative;
  height: 380px;
  overflow: hidden;
  border: 1px solid var(--r-line, #dedfd5);
  border-radius: 12px;
  /*
   中心一点极淡的光：同心环图谱看起来像从正中发亮，空间纵深更强。
   静态径向渐变只做一次绘制，不像 filter 那样每帧重算。
  */
  background:
    radial-gradient(ellipse 60% 55% at 50% 44%, color-mix(in srgb, var(--r-focus, #5f7f14) 7%, transparent), transparent 70%),
    var(--r-surface, #f3f3ee);
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.memory-graph-viewport.is-fullscreen {
  flex: 1 1 auto;
  min-height: 240px;
  height: auto;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.28);
  background: var(--r-surface, #f3f3ee);
}

.memory-graph-viewport:active {
  cursor: grabbing;
}

.memory-graph-canvas {
  position: absolute;
  top: 0;
  left: 0;
}

/*
  入场缩放放在内层：外层 .memory-graph-canvas 承载相机的 inline transform，
  动画若也写 transform 会在动画期间把相机顶掉，画面先跳到原点。
*/
.memory-graph-canvas-inner {
  transform-origin: 50% 50%;
  animation: memory-canvas-in 480ms var(--mg-ease) both;
}

@keyframes memory-canvas-in {
  from { opacity: 0; transform: scale(0.96); }
  to { opacity: 1; transform: scale(1); }
}

.memory-graph-character-list {
  margin-top: 8px;
  padding: 8px 10px;
  border: 1px solid rgba(124, 92, 255, 0.2);
  border-radius: 10px;
  background: rgba(124, 92, 255, 0.04);
}

.memory-graph-list-title {
  margin: 0 0 4px;
  font-size: 12px;
}

.memory-graph-character-list ul {
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 220px;
  overflow-y: auto;
}

.memory-graph-list-item {
  padding: 4px 6px;
  font-size: 12px;
  cursor: pointer;
  border-radius: 6px;
}

.memory-graph-list-item:hover {
  background: rgba(124, 92, 255, 0.1);
}

.memory-graph-list-item.is-selected {
  background: rgba(124, 92, 255, 0.15);
  outline: 1px solid rgba(124, 92, 255, 0.4);
}

.memory-graph-svg {
  display: block;
  overflow: visible;
  background: transparent;
}

/* 同心环参考线：比连线更浅，只做层次提示，不抢人物的视觉重量。
   环随视图变化重绘时有一拍淡入，读者能感觉到「重新分层了」。 */
.memory-graph-rings ellipse {
  stroke: var(--r-line, #dedfd5);
  stroke-width: 1;
  stroke-dasharray: 4 4;
  opacity: 0.55;
  /* 按 fill-box 缩放，椭圆以自己的圆心为原点，不会偏离画布中心。 */
  transform-box: fill-box;
  transform-origin: center;
  /* 由内向外错峰：内圈先亮，外圈跟上，层次是一层层展开而不是一下全亮。 */
  animation: memory-ring-in 420ms var(--mg-ease) both;
}

@keyframes memory-ring-in {
  from { opacity: 0; transform: scale(0.92); }
  to { opacity: 0.55; transform: scale(1); }
}

/* 连线：悬停时用柔和的粗细变化回应，而不是硬切。 */
.memory-graph-edges line {
  stroke: var(--r-line, #dedfd5);
  stroke-width: 1;
  transition:
    opacity var(--mg-dur) var(--mg-ease),
    stroke var(--mg-dur) var(--mg-ease),
    stroke-width var(--mg-dur) var(--mg-ease);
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

/* 邻域高亮时把相关的边稍微提亮、加粗一点，读者才分得清「这条线属于当前焦点」。 */
.memory-graph-edges line:not(.is-dim) {
  stroke: color-mix(in srgb, var(--r-focus, #5f7f14) 34%, var(--r-line, #dedfd5));
}

.memory-graph-edges.is-focused line:not(.is-dim) {
  stroke-width: 1.6;
}

.memory-graph-edge-labels text {
  fill: var(--r-muted, #828a7c);
  font-size: 9px;
  pointer-events: none;
  animation: memory-label-in 200ms var(--mg-ease) both;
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
  /*
   上浮用独立的 translate 属性：transform 属性上是沿边旋转，
   写进 keyframes 会把 rotate 顶掉，标签就永远横着了。
  */
  animation: memory-label-in 200ms var(--mg-ease) both;
}

@keyframes memory-label-in {
  from { opacity: 0; translate: 0 3px; }
  to { opacity: 1; translate: 0 0; }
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
  transition: opacity var(--mg-dur) var(--mg-ease);
}

.memory-graph-node.is-dim {
  opacity: 0.26;
}

/* 正在收缩离场的人物：整体淡出，半径由补间负责。 */
.memory-graph-node.is-leaving {
  opacity: 0;
  pointer-events: none;
}

.memory-graph-node:focus-visible {
  outline: 2px solid var(--r-focus, #5f7f14);
  outline-offset: 2px;
}

/* 圆点用渐变高光，描边随半径保持恒定宽度。 */
.memory-graph-dot {
  stroke: var(--r-surface, #f3f3ee);
  stroke-width: 1.5;
  /* 半径被补间改写时描边宽度不随之缩放，形状才不会在成长过程中变形。 */
  vector-effect: non-scaling-stroke;
  transition: stroke var(--mg-dur) var(--mg-ease), stroke-width var(--mg-dur) var(--mg-ease);
}

/* 悬停/选中时点亮节点：一圈柔光 + 轻微的描边加强，不需要重排布局。 */
.memory-graph-node:hover .memory-graph-dot {
  stroke: var(--r-focus, #5f7f14);
  stroke-width: 2;
}

/* 选中/悬停的光晕：填充的是 defs 里的径向渐变（亮→透明），自然形成一圈柔光。 */
.memory-graph-halo {
  stroke: none;
  pointer-events: none;
  /* 呼吸缩放以自己的圆心为原点，否则会以画布原点为圆心飞出去。 */
  transform-box: fill-box;
  transform-origin: center;
  animation: memory-halo-pulse 2.4s ease-in-out infinite;
}

@keyframes memory-halo-pulse {
  0%, 100% { opacity: 0.6; transform: scale(1); }
  50% { opacity: 1; transform: scale(1.12); }
}

/* 渐变颜色走 CSS 的 stop-color：presentation attribute 里的 var() 不可靠。 */
.memory-graph-tint-0 { color: var(--mg-slot-0); }
.memory-graph-tint-1 { color: var(--mg-slot-1); }
.memory-graph-tint-2 { color: var(--mg-slot-2); }
.memory-graph-tint-3 { color: var(--mg-slot-3); }

.mg-halo-core,
.mg-halo-mid,
.mg-halo-edge {
  stop-color: currentColor;
}

/* 圆点用偏心径向高光：左上角亮、右下收白，球面感不会跟纯色块一模一样。 */
.mg-dot-hi { stop-color: color-mix(in srgb, currentColor 55%, white); }
.mg-dot-base { stop-color: currentColor; }

/*
  圆点颜色来自 radialGradient（fill="url(#mg-dot-N)"）这个属性填充，
  CSS 里不能再声明 fill，否则属性会被样式盖掉、渐变就不生效。
  halo 同理，只保留状态类做色相分组。
*/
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
  transition: fill var(--mg-dur) var(--mg-ease), opacity var(--mg-dur) var(--mg-ease);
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
  position: relative;
  display: flex;
  gap: 10px;
  padding: 3px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--mg-surface) 82%, transparent);
  color: var(--mg-muted);
  font-size: 10px;
  pointer-events: auto;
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
  position: relative;
  z-index: 2;
  box-sizing: border-box;
  max-height: 320px;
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

/*
 * 减少动效偏好：布局补间本身在脚本里跑，这里先把 CSS 动画与过渡关掉；
 * 补间仍会执行但时长被下面的 .is-reduced 分支按 0 处理，读者只看到最终结果。
 */
@media (prefers-reduced-motion: reduce) {
  .memory-graph-canvas-inner,
  .memory-graph-rings ellipse,
  .memory-graph-edge-labels text,
  .memory-graph-halo {
    animation: none;
  }
  .memory-graph-node,
  .memory-graph-dot,
  .memory-graph-edges line {
    transition: none;
  }
}
</style>
