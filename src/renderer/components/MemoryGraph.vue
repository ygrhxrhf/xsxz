<script setup lang="ts">
/**
 * 记忆页签的人物关系网（SVG 图 + 人物列表 + 详情）。
 *
 * 只消费 `memoryGraph.ts` 的纯模型：不读 IPC、不调模型、不写 v-html。
 * 交互：列表搜索/分页、列表与图的双向联动、节点 hover/点击高亮邻域、
 * 详情块展示完整人物档案与全部关系条目、出处跳转交给外层。
 *
 * 传了 chapters + uptoChapterIndex 就只画「读到这一章为止」的关系（防剧透），
 * 这两个 prop 都是可选的，不传时行为与之前完全一样。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { AiCitation, AiMemoryFile, AiMemoryCharacter } from '@shared/types'
import {
  buildMemoryGraph,
  createMemoryGraphView,
  layoutMemoryGraph,
  layoutMemoryGraphRings,
  memoryStatusGroups,
  neighborhoodOf,
  sliceMemoryGraph,
  statusPaintSlot,
  type MemoryGraphChapterRef,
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
})

const emit = defineEmits<{
  (event: 'jump', citation: AiCitation): void
}>()

/**
 * 全量图：不管有没有接进度，记忆本身变了都要重算，顺便给切片当输入。
 *
 * 切片接在 build 之后而不是之前：关系成立的章节是边的属性，
 * 得先把 relation.sources 压成 edge.firstSource（buildMemoryGraph 干的活）才判得出来。
 */
const fullGraph = computed(() => buildMemoryGraph(props.memory))

/** 进度切片后的图（用于计数显示等） */
const slicedGraph = computed(() => {
  if (!props.chapters?.length || props.uptoChapterIndex === undefined) return fullGraph.value
  return sliceMemoryGraph(fullGraph.value, props.chapters, props.uptoChapterIndex)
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
const filteredCharacters = computed((): AiMemoryCharacter[] => {
  const chars = props.memory?.characters ?? []
  const query = searchQuery.value.trim().toLowerCase()

  // 切片后仍在图中的名字（有 >= 1 条 <= uptoIndex 的关联关系）
  const visibleNames = new Set(slicedGraph.value.nodes.map((n) => n.id))
  // 全量图中 degree 为 0 的人物 = 孤点，从未有关系，不剧透，始终显示
  const fullDegree = new Map(fullGraph.value.nodes.map((n) => [n.id, n.degree]))

  const visibleChars = chars.filter((c) => {
    const degree = fullDegree.get(c.name) ?? 0
    return degree === 0 || visibleNames.has(c.name)
  })

  if (!query) return visibleChars
  return visibleChars.filter((c) =>
    c.name.toLowerCase().includes(query) ||
    c.aliases.some((a) => a.toLowerCase().includes(query)) ||
    c.role.toLowerCase().includes(query) ||
    c.status.toLowerCase().includes(query)
  )
})

/**
 * 用于布局与渲染的图：切片后的图 + 记忆里从未有关系的人物（degree 0 的孤点）。
 *
 * 孤点没有可以剧透的关系，切片删掉它们只会让读者以为记忆漏了人，所以始终画出来。
 */
const baseGraph = computed(() => {
  const sliced = slicedGraph.value
  const isolated = fullGraph.value.nodes.filter((node) =>
    node.degree === 0 && !sliced.nodes.some((item) => item.id === node.id))
  if (!isolated.length) return { nodes: sliced.nodes, edges: sliced.edges }
  return { nodes: [...sliced.nodes, ...isolated], edges: sliced.edges }
})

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
    focusId: viewFocusId.value,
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
    })
    return { ...single, rings: [] as MemoryRingRing[] }
  }
  return layoutMemoryGraphRings(viewGraph.value, {
    width: props.width,
    height: props.height,
    padding: 46,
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
  cancelAnimationFrame(morphFrame)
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
  const leaving = renderedNodes.value.filter((node) => !targetIds.has(node.id))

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
  if (!highlight.value) return true
  return id === activeId.value || highlight.value.nodes.has(id)
}

function edgeLit(id: number): boolean {
  return !highlight.value || highlight.value.edges.has(id)
}

/** 记忆刷新后选中的人可能已经不在了，留着会让详情块显示一个空壳。 */
watch(viewGraph, (next) => {
  hoveredId.value = null
  if (selectedId.value && !next.nodes.some((node) => node.id === selectedId.value)) selectedId.value = null
})

/** 选中的节点（来自当前视图） */
const selectedNode = computed(() => viewGraph.value.nodes.find((node) => node.id === selectedId.value) ?? null)

/** 选中人物的全部关系（从完整切片图获取，不受分页限制） */
const selectedRelations = computed(() => {
  if (!selectedId.value) return []
  return slicedGraph.value.edges.filter((edge) => edge.from === selectedId.value || edge.to === selectedId.value)
})

/** 选中人物的人物卡详情（从原始 memory 获取） */
const selectedCharacter = computed((): AiMemoryCharacter | null => {
  if (!selectedId.value) return null
  return props.memory?.characters.find((c) => c.name === selectedId.value) ?? null
})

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

function edgeMidpoint(edge: MemoryLayoutEdge): { x: number; y: number; angle: number } {
  const x = (edge.x1 + edge.x2) / 2
  const y = (edge.y1 + edge.y2) / 2
  const angle = (Math.atan2(edge.y2 - edge.y1, edge.x2 - edge.x1) * 180) / Math.PI
  return { x, y, angle }
}

const labeledEdges = computed(() => {
  if (!highlight.value) return []
  return renderedEdges.value
    .filter((edge) => edge.from !== edge.to && highlight.value!.edges.has(edge.id))
    .map((edge) => ({ id: edge.id, relation: edge.relation, ...edgeMidpoint(edge) }))
})

/**
 * 人物 → 关系数的预计算 Map（尊重防剧透切片：只数 uptoIndex 以内的关系）。
 * 一次遍历建好，列表渲染时 O(1) 取数，避免 O(人数 × 边数)。
 * 自环只算一条，与 buildMemoryGraph 的 degree 口径一致。
 */
const relationCountMap = computed(() => {
  const counts = new Map<string, number>()
  for (const edge of slicedGraph.value.edges) {
    counts.set(edge.from, (counts.get(edge.from) ?? 0) + 1)
    if (edge.to !== edge.from) counts.set(edge.to, (counts.get(edge.to) ?? 0) + 1)
  }
  return counts
})

function getRelationCount(name: string): number {
  if (!props.memory) return 0
  return relationCountMap.value.get(name) ?? 0
}
</script>

<template>
  <section class="memory-graph" aria-label="人物关系网">
    <!-- 顶部工具条：搜索 + 全屏 + 缩放 -->
    <div class="memory-graph-toolbar">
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
                <line
                  v-if="edge.from !== edge.to"
                  :x1="edge.x1"
                  :y1="edge.y1"
                  :x2="edge.x2"
                  :y2="edge.y2"
                  :data-edge-id="edge.id"
                  :class="{ 'is-dim': !edgeLit(edge.id) }"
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
                }"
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
          :key="character.name"
          class="memory-graph-list-item"
          :class="{ 'is-selected': selectedId === character.name }"
          @click="onSelectFromList(character.name)"
        >
          <strong>{{ character.name }}</strong>
          <span v-if="character.aliases.length" class="subtle">（{{ character.aliases.join('、') }}）</span>
          <span v-if="character.role || character.status" class="subtle"> · {{ character.role }}{{ character.status ? ` ${character.status}` : '' }}</span>
          <span class="subtle"> · {{ getRelationCount(character.name) }} 条关系</span>
        </li>
      </ul>
    </div>
    <p v-else-if="searchQuery" class="subtle memory-graph-empty">没有找到匹配的人物</p>

    <div v-if="selectedNode" class="memory-graph-detail">
      <div class="memory-graph-detail-head">
        <strong>{{ selectedNode.name }}</strong>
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
          <span>{{ edge.from }} — {{ edge.to }}：{{ edge.relation }}</span>
          <span v-if="edge.accuracy !== 'normal'" class="memory-graph-detail-tag">
            {{ edge.accuracy === 'review' ? '待复核' : '存疑' }}
          </span>
          <button
            v-if="edge.firstSource"
            class="memory-graph-source"
            type="button"
            @click="jump(edge.firstSource)"
          >最早出处 · {{ edge.firstSource.chapterTitle }}</button>
        </li>
      </ul>
    </div>
  </section>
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
  display: block;
  color: inherit;
  font: inherit;
}

.memory-graph-empty {
  margin: 6px 0 0;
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
  position: fixed;
  inset: 16px;
  z-index: 3000;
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

.memory-graph-edges line.is-dim {
  opacity: 0.25;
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

.memory-graph-selfloop {
  fill: none;
  stroke: var(--r-muted, #828a7c);
  stroke-width: 1;
  stroke-dasharray: 2 2;
}

.memory-graph-node {
  cursor: pointer;
  transition: opacity var(--mg-dur) var(--mg-ease);
}

.memory-graph-node.is-dim {
  opacity: 0.28;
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
  transition: fill var(--mg-dur) var(--mg-ease), opacity var(--mg-dur) var(--mg-ease);
}

.memory-graph-node.is-selected .memory-graph-name {
  fill: var(--r-focus, #5f7f14);
}

.memory-graph-detail {
  padding: 10px 12px;
  margin-top: 8px;
  border: 1px solid rgba(124, 92, 255, 0.25);
  border-left: 3px solid #7c5cff;
  border-radius: 10px;
  background: linear-gradient(135deg, rgba(124, 92, 255, 0.1), rgba(14, 165, 233, 0.05));
}

.memory-graph-detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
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
