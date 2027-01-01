<script setup lang="ts">
/**
 * 章节思维导图视图层（移植自 infinite-reader 的 MindmapDialog / useMindmapCanvas /
 * MindmapConnections / MindmapThemePicker，渲染层改写为 Vue）。
 *
 * 只消费 `readerMindmap.ts` 的纯树模型，不调用 AI、不读 IPC、不使用 v-html。
 * 布局：根节点居中、一级分支向左右两侧对称展开（双面放射），层级越高卡片越轻，
 * 视觉重心落在章节标题与段落上；连线按层级收细，远看是一棵树而不是一束面条。
 * 交互：5 套主题、拖拽平移、滚轮平移 / Ctrl+滚轮缩放、双指捏合、适应视口、
 * 语义缩放（缩得很小时自动隐藏文字只留色块）、整屏查看（Esc 退出）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createResizeCoalescer, type ResizeCoalescer } from '../resizeCoalesce'
import {
  flattenVisibleNodes,
  mindmapAnchor,
  setAllCollapsed,
  setNodeCollapsed,
  type MindmapAnchor,
  type MindmapNode,
} from '../pages/readerMindmap'
import {
  MAX_MAP_ZOOM,
  MIN_MAP_ZOOM,
  cameraTransform,
  fitCamera,
  panCamera,
  pointDistance,
  pointMiddle,
  wheelIntent,
  zoomCameraAt,
  type Camera,
  type Point,
} from '../pages/readerMindmapCanvas'
import {
  MINDMAP_THEMES,
  findMindmapTheme,
  loadMindmapThemeId,
  mindmapThemeStyle,
  saveMindmapThemeId,
  type MindmapThemeId,
} from '../pages/readerMindmapThemes'
import { RECAP_CHAPTER_LIMIT } from '../pages/readerMindmapRecap'

const props = withDefaults(defineProps<{
  root: MindmapNode | null
  /** 画布最小宽度，超出面板时由外层滚动 */
  minWidth?: number
  /** 当前导图来源：ai（AI 提炼）或 local（按段落句组切分）。 */
  mode?: 'ai' | 'local'
  /** AI 导图是否正在生成。 */
  loading?: boolean
  /** AI 导图生成失败时的提示（此时画布仍可展示本地切分导图）。 */
  error?: string
  /** 是否显示「AI 提炼 / 重新生成」按钮。 */
  canGenerate?: boolean
  /** 前情回顾模式：树是跨章聚合的，占位章节点单击用来现场生成。 */
  recap?: boolean
}>(), {
  minWidth: 720,
  mode: 'local',
  loading: false,
  error: '',
  canGenerate: false,
  recap: false,
})

const emit = defineEmits<{
  (event: 'select', anchor: MindmapAnchor | null, node: MindmapNode): void
  (event: 'generate', force: boolean): void
  /** 全屏状态变化：外层用它禁掉抽屉自己的 Esc 关闭，否则一按 Esc 连抽屉一起关。 */
  (event: 'fullscreen', on: boolean): void
}>()

const tree = ref<MindmapNode | null>(props.root)

// -------------------------------------------------------------------------
// 几何常量：三档卡片尺度，文字宽度决定折行，层级越高卡片越轻
//
// 参考 markmap / simple-mind-map / mind-elixir 的共同做法：
//   根 = 实心块；一级 = 白底彩边；**二级及以下不画盒子，只留文字**。
// 之前给每个句子节点都刷彩色填充卡片，160 个节点全展开时就是一片彩块，
// 叠上每节点一根色条，就成了“乱”的根源。
// -------------------------------------------------------------------------
const NODE_WIDTH = [216, 208, 176] as const
const recapWindow = RECAP_CHAPTER_LIMIT
const NODE_RADIUS = [20, 12, 8] as const
const NODE_PAD_X = [20, 16, 8] as const
const NODE_PAD_Y = [16, 10, 5] as const
const NODE_FONT_SIZE = [15, 13, 12] as const
const NODE_LINE_HEIGHT = [20, 18, 17] as const
const NODE_LINE_UNITS = [11, 12, 13] as const
const NODE_MAX_LINES = [3, 2, 2] as const
/**
 * 纵向节奏参考 markmap（spacingVertical 5、nodeMinHeight 16）：
 * 之前一级 68px 一个，40 段就被拉成 2700px 的竖条，适应窗口只能缩到 15%。
 * 一级 52px、叶子 34px，同屏能多装一倍。
 */
const CHILD_GAP = [0, 14, 8] as const
const COLUMN_GAP = 56
const canvasPadding = 48
const DETAIL_ZOOM = 0.55
/** 根节点保持紧凑，两侧各一条主脊串起全部分支。 */
const ROOT_ATTACH_INSET = 22
/** 折线的圆角半径：simple-mind-map 用 5、mind-elixir 用 12，这里取 8 更柔和。 */
const ELBOW_RADIUS = 8
/** 二级（叶子层）不画盒子，只留文字，但要给左边留出折线接进来的余量。 */
const LEAF_INDENT = 6

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0
  return Math.min(2, Math.max(0, Math.floor(level)))
}

function levelX(level: number): number {
  let x = 0
  for (let index = 0; index < level; index += 1) x += NODE_WIDTH[index]! + COLUMN_GAP
  return x
}

function childGapOf(level: number): number {
  return CHILD_GAP[Math.min(2, Math.max(0, Math.floor(level) + 1))]!
}

const themeId = ref<MindmapThemeId>(loadMindmapThemeId())
const theme = computed(() => findMindmapTheme(themeId.value))
const themeStyle = computed(() => mindmapThemeStyle(theme.value))
const themePanelOpen = ref(false)
const themeRoot = ref<HTMLElement | null>(null)
const themeTrigger = ref<HTMLButtonElement | null>(null)

function chooseTheme(id: MindmapThemeId): void {
  themeId.value = id
  saveMindmapThemeId(id)
}

/**
 * 主题面板的关闭方式与参考实现一致：点面板外或按 Esc 收起，焦点回到触发器。
 * 监听挂在 document 捕获阶段，否则第一次点别处会被画布的 pointerdown 抢先消费。
 */
function onThemeOutsidePointer(event: PointerEvent): void {
  if (!themePanelOpen.value) return
  if (event.target instanceof Node && !themeRoot.value?.contains(event.target)) themePanelOpen.value = false
}

function onThemeEscape(event: KeyboardEvent): void {
  if (!themePanelOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  themePanelOpen.value = false
  themeTrigger.value?.focus()
}

interface PositionedNode {
  node: MindmapNode
  x: number
  y: number
  width: number
  height: number
  lines: string[]
  /** 所属一级分支下标（根为 -1），决定连线与描边颜色。 */
  branch: number
  /** 根为 0；右侧分支 1；左侧分支 -1。 */
  side: -1 | 0 | 1
}

interface MindmapLink {
  key: string
  x1: number
  y1: number
  x2: number
  y2: number
  branch: number
  depth: number
  /** spine = 一级分支主脊；spine-stub = 根接主脊；trunk = 层内竖主干；stub = 肘形支线；curve = 主脊到一级分支。 */
  kind: 'spine' | 'spine-stub' | 'trunk' | 'stub' | 'curve'
}

/**
 * 按显示宽度折行：全角字记 1 个单位，ASCII 记 0.55，超过行宽就换行，
 * 行数上限按层级不同，放不下的部分用省略号收尾（完整文案仍留在节点
 * 的 title / aria-label 里）。
 */
function wrapLabel(label: string, level: number): string[] {
  const units = NODE_LINE_UNITS[clampLevel(level)]!
  const maxLines = NODE_MAX_LINES[clampLevel(level)]!
  const chars = [...label]
  const lines: string[] = []
  let current = ''
  let used = 0
  for (const char of chars) {
    const weight = char.charCodeAt(0) < 0x80 ? 0.55 : 1
    if (current && used + weight > units) {
      lines.push(current)
      current = ''
      used = 0
      if (lines.length === maxLines) {
        lines[maxLines - 1] = `${lines[maxLines - 1]!.trimEnd()}…`
        return lines
      }
    }
    current += char
    used += weight
  }
  if (current) lines.push(current)
  return lines.length ? lines : ['（空段）']
}

function nodeHeight(lines: number, level: number): number {
  const tier = clampLevel(level)
  return NODE_PAD_Y[tier]! * 2 + NODE_LINE_HEIGHT[tier]! * lines
}

interface MeasuredNode {
  node: MindmapNode
  lines: string[]
  height: number
  branch: number
  children: MeasuredNode[]
  /** 整棵子树占用的垂直高度（含子节点之间的间距）。 */
  span: number
}

function measure(node: MindmapNode, branch: number): MeasuredNode {
  const level = clampLevel(node.level)
  const lines = wrapLabel(node.label, level)
  const expanded = !node.collapsed && node.children.length > 0
  const height = nodeHeight(lines.length, level)
  const children = expanded ? node.children.map((child, index) => measure(child, node.level === 0 ? index : branch)) : []
  const gap = childGapOf(level)
  const block = children.reduce((sum, child) => sum + child.span, 0) + gap * Math.max(0, children.length - 1)
  return { node, lines, height, branch, children, span: Math.max(height, block) }
}

function childBlockHeight(item: MeasuredNode): number {
  const gap = childGapOf(item.node.level)
  return item.children.reduce((sum, child) => sum + child.span, 0) + gap * Math.max(0, item.children.length - 1)
}

/** 一级分支的垂直主干：同一个父节点的子节点共用一条竖线，再用横线接出去（肘形）。 */
const TRUNK_INSET = 26

/**
 * 双面布局（根居中的肘形树）：
 * - 一级分支按子树高度轮流分给右、左两侧（哪边矮放哪边），两侧高度接近；
 * - 根卡片做成「书脊」：高度随分支数增长（有上限），每条分支从不同高度水平伸出，
 *   避免 40 条线挤在同一个点像一束面条；
 * - 分支内部用「竖主干 + 横支线」的肘形连线，比一堆平行曲线好读得多。
 */
function layoutTree(root: MindmapNode): { nodes: PositionedNode[]; links: MindmapLink[]; width: number; height: number } {
  const links: MindmapLink[] = []
  const measured = measure(root, -1)

  const placeItem = (item: MeasuredNode, top: number, side: 1 | -1, nodes: PositionedNode[]): PositionedNode => {
    const level = clampLevel(item.node.level)
    const width = NODE_WIDTH[level]!
    const x = side * levelX(level)
    const gap = childGapOf(level)
    const block = childBlockHeight(item)
    const blockTop = top + (item.span - block) / 2
    const y = item.children.length ? blockTop + (block - item.height) / 2 : top + (item.span - item.height) / 2
    const placed: PositionedNode = { node: item.node, x, y, width, height: item.height, lines: item.lines, branch: item.branch, side }
    nodes.push(placed)

    const parentY = y + item.height / 2
    const parentEdge = side > 0 ? x + width : x
    const trunkX = parentEdge + side * TRUNK_INSET
    const childCenter = (child: PositionedNode) => child.y + child.height / 2
    const children: PositionedNode[] = []
    let cursor = blockTop
    for (const child of item.children) {
      children.push(placeItem(child, cursor, side, nodes))
      cursor += child.span + gap
    }

    if (children.length === 1) {
      // 独子：一条弧线就够，不需要竖主干 + 两段肘形
      const child = children[0]!
      links.push({
        key: `${item.node.id}->${child.node.id}`.replace('->', '->only'),
        x1: parentEdge, y1: parentY,
        x2: side > 0 ? child.x : child.x + child.width, y2: childCenter(child),
        branch: child.branch, depth: child.node.level, kind: 'curve',
      })
    } else if (children.length > 1) {
      const first = childCenter(children[0]!)
      const last = childCenter(children[children.length - 1]!)
      // 竖主干：覆盖首尾子节点与父接点，父接点必在其中
      links.push({
        key: `${item.node.id}->trunk`,
        x1: trunkX, y1: Math.min(first, last, parentY),
        x2: trunkX, y2: Math.max(first, last, parentY),
        branch: item.branch, depth: item.node.level, kind: 'trunk',
      })
      // 父卡片 → 主干
      links.push({
        key: `${item.node.id}->stem`,
        x1: parentEdge, y1: parentY, x2: trunkX, y2: parentY,
        branch: item.branch, depth: item.node.level, kind: 'stub',
      })
      for (const child of children) {
        links.push({
          key: `${item.node.id}->${child.node.id}`,
          x1: trunkX, y1: childCenter(child),
          x2: side > 0 ? child.x : child.x + child.width, y2: childCenter(child),
          branch: child.branch, depth: child.node.level, kind: 'stub',
        })
      }
    }
    return placed
  }

  const placeSide = (items: MeasuredNode[], side: 1 | -1) => {
    const nodes: PositionedNode[] = []
    const roots: PositionedNode[] = []
    let cursor = 0
    const gap = childGapOf(0)
    for (const item of items) {
      roots.push(placeItem(item, cursor, side, nodes))
      cursor += item.span + gap
    }
    return { nodes, roots, span: Math.max(0, cursor - gap) }
  }

  // 一级分支在左右之间分配：先右后左，按累计高度取矮的一侧，顺序不变
  const rightItems: MeasuredNode[] = []
  const leftItems: MeasuredNode[] = []
  let rightHeight = 0
  let leftHeight = 0
  const rootGap = childGapOf(0)
  for (const child of measured.children) {
    const cost = child.span + rootGap
    if (rightHeight <= leftHeight) {
      rightItems.push(child)
      rightHeight += cost
    } else {
      leftItems.push(child)
      leftHeight += cost
    }
  }

  const right = placeSide(rightItems, 1)
  const left = placeSide(leftItems, -1)

  const totalHeight = Math.max(right.span, left.span, measured.height)
  for (const node of right.nodes) node.y += (totalHeight - right.span) / 2
  for (const node of left.nodes) node.y += (totalHeight - left.span) / 2

  // 根卡片保持紧凑，垂直居中；两侧各一条「主脊」竖线把所有一级分支串起来
  const rootNode: PositionedNode = {
    node: measured.node,
    x: 0,
    y: (totalHeight - measured.height) / 2,
    width: NODE_WIDTH[0],
    height: measured.height,
    lines: measured.lines,
    branch: -1,
    side: 0,
  }

  const rootY = rootNode.y + rootNode.height / 2
  const spine = (roots: PositionedNode[], side: 1 | -1) => {
    if (!roots.length) return
    const spineX = (side > 0 ? rootNode.x + rootNode.width : rootNode.x) + side * TRUNK_INSET
    const centers = roots.map((child) => child.y + child.height / 2)
    const top = Math.min(rootY, ...centers)
    const bottom = Math.max(rootY, ...centers)
    // 主脊：根与全部分支共用的一根竖线，代替从同一点扇出的几十条曲线
    links.push({
      key: `${measured.node.id}->spine-${side}`,
      x1: spineX, y1: top, x2: spineX, y2: bottom,
      branch: -1, depth: 1, kind: 'spine',
    })
    // 根卡片 → 主脊
    links.push({
      key: `${measured.node.id}->root-stem-${side}`,
      x1: side > 0 ? rootNode.x + rootNode.width : rootNode.x, y1: rootY,
      x2: spineX, y2: rootY,
      branch: -1, depth: 1, kind: 'spine-stub',
    })
    for (const child of roots) {
      const center = child.y + child.height / 2
      links.push({
        key: `${measured.node.id}->${child.node.id}`,
        x1: spineX, y1: center,
        x2: side > 0 ? child.x : child.x + child.width, y2: center,
        branch: child.branch, depth: 1, kind: 'curve',
      })
    }
  }
  spine(right.roots, 1)
  spine(left.roots, -1)

  const all = [rootNode, ...right.nodes, ...left.nodes]
  const minX = Math.min(...all.map((item) => item.x))
  const maxX = Math.max(...all.map((item) => item.x + item.width))
  const shiftX = canvasPadding - minX
  const shiftY = canvasPadding
  for (const item of all) {
    item.x += shiftX
    item.y += shiftY
  }
  for (const link of links) {
    link.x1 += shiftX
    link.x2 += shiftX
    link.y1 += shiftY
    link.y2 += shiftY
  }

  return {
    nodes: all,
    links,
    width: maxX - minX + canvasPadding * 2,
    height: totalHeight + canvasPadding * 2,
  }
}

const positioned = computed(() => tree.value ? layoutTree(tree.value) : { nodes: [], links: [], width: 0, height: 0 })
const visibleCount = computed(() => tree.value ? flattenVisibleNodes(tree.value).length : 0)
const locatedCount = computed(() => tree.value ? flattenVisibleNodes(tree.value).filter((node) => mindmapAnchor(node)).length : 0)

function branchVar(branch: number): string {
  return branch < 0 ? 'var(--map-root)' : `var(--map-branch-${branch % 6})`
}

function branchColor(branch: number): string {
  if (branch < 0) return theme.value.root
  const branches = theme.value.branches
  return branches[branch % branches.length]!
}

function nodeStyle(item: PositionedNode): Record<string, string> {
  return { '--node-color': branchColor(item.branch) }
}

/**
 * 圆角折线（simple-mind-map 的 lineStyle:'straight' + lineRadius、
 * mind-elixir 的贝塞尔圆角，思路一致）：直角太硬，纯曲线太软，
 * 水平 → 圆弧 → 垂直 → 圆弧 → 水平，8px 半径刚刚好。
 */
function elbowPath(x1: number, y1: number, x2: number, y2: number, radius: number): string {
  const dx = x2 - x1
  const dy = y2 - y1
  if (Math.abs(dy) < 0.5 || Math.abs(dx) < 0.5) return `M ${x1} ${y1} L ${x2} ${y2}`
  const direction = dx > 0 ? 1 : -1
  const r = Math.min(radius, Math.abs(dx) / 2, Math.abs(dy) / 2)
  const approachY = y2 - Math.sign(dy) * r
  return `M ${x1} ${y1} L ${x2 - direction * r} ${y1} Q ${x2} ${y1} ${x2} ${approachY} L ${x2} ${y2}`
}

function linkPath(link: MindmapLink): string {
  // 主脊/主干是竖线；肘形支线走圆角折线；只有「主脊 → 一级分支」用一条大弧
  if (link.kind === 'spine' || link.kind === 'spine-stub' || link.kind === 'trunk') {
    return `M ${link.x1} ${link.y1} L ${link.x2} ${link.y2}`
  }
  if (link.kind === 'stub') {
    return elbowPath(link.x1, link.y1, link.x2, link.y2, ELBOW_RADIUS)
  }
  const bend = Math.max(16, Math.abs(link.x2 - link.x1) * 0.5)
  const direction = link.x2 > link.x1 ? 1 : -1
  return `M ${link.x1} ${link.y1} C ${link.x1 + bend * direction} ${link.y1}, ${link.x2 - bend * direction} ${link.y2}, ${link.x2} ${link.y2}`
}

function labelBaseline(index: number, level: number, item?: PositionedNode): number {
  const tier = clampLevel(level)
  const lineHeight = NODE_LINE_HEIGHT[tier]!
  const count = item?.lines.length ?? 1
  // 根是「书脊」：文案垂直居中，而不是贴着顶端
  const top = tier === 0 && item
    ? (item.height - count * lineHeight) / 2
    : NODE_PAD_Y[tier]!
  return top + NODE_FONT_SIZE[tier]! * 0.86 + index * lineHeight
}

/**
 * 文字的 x：根居中；一级在盒子里左右内边距；叶子层朝外对齐。
 * 左侧分支的叶子文字靠右（text-anchor=end），圆点在它右边，
 * 这样文字总是从树往外读，不会和折线抢位置。
 */
function textX(item: PositionedNode): number {
  const level = item.node.level
  if (level === 0) return item.width / 2
  if (clampLevel(level) >= 2) {
    const inset = LEAF_INDENT + 8
    return item.side < 0 ? item.width - inset : inset
  }
  return NODE_PAD_X[clampLevel(level)]!
}

/** 左侧分支靠右对齐，文字永远从树往外读，不会和折线抢位置。 */
function textAnchor(item: PositionedNode): string {
  if (item.node.level === 0) return 'middle'
  return item.side < 0 && clampLevel(item.node.level) >= 2 ? 'end' : 'start'
}

function nodeRadius(level: number): number {
  return NODE_RADIUS[clampLevel(level)]!
}

// ---------------------------------------------------------------------------
// 画布相机：拖拽平移、滚轮平移 / Ctrl+滚轮缩放、双指捏合
// ---------------------------------------------------------------------------
const viewport = ref<HTMLElement | null>(null)
const camera = ref<Camera>({ x: 0, y: 0, scale: 1 })
const panning = ref(false)
/** 自动视图：fit = 整树进框；focus = 读到可读比例（长章节打开时不至于缩成一根线）；null = 用户接管。 */
const autoView = ref<'fit' | 'focus' | null>('focus')
const settling = ref(false)
const zoomPercent = computed(() => `${Math.round(camera.value.scale * 100)}%`)
const canvasTransform = computed(() => cameraTransform(camera.value))

/** 语义缩放：缩得太小时文字必然糊成一团，干脆只留色块与连线，远看仍是一棵彩色树。 */
const lod = computed(() => {
  const scale = camera.value.scale
  if (scale >= 0.55) return 'detail'
  if (scale >= 0.2) return 'compact'
  return 'overview'
})

const DRAG_THRESHOLD = 5
const pointers = new Map<number, Point>()
let dragOrigin: Point | null = null
let dragMoved = false
/** 拖拽/捏合结束后的那一次 click 不能落到节点上；下一次 pointerdown 时才复位。 */
let suppressClick = false
let settleTimer: ReturnType<typeof setTimeout> | undefined

function settle(): void {
  settling.value = true
  if (settleTimer) clearTimeout(settleTimer)
  settleTimer = setTimeout(() => { settling.value = false }, 260)
}

function viewportCenter(): Point {
  const el = viewport.value
  return { x: (el?.clientWidth ?? 0) / 2, y: (el?.clientHeight ?? 0) / 2 }
}

function localPoint(event: { clientX: number; clientY: number }): Point {
  const rect = viewport.value?.getBoundingClientRect()
  return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) }
}

function zoomBy(factor: number, point: Point = viewportCenter()): void {
  autoView.value = null
  settling.value = false
  camera.value = zoomCameraAt(camera.value, camera.value.scale * factor, point)
}

/** 回到 100%：以视口中心为不动点，地图不会跳走。 */
function resetView(): void {
  autoView.value = null
  settle()
  camera.value = zoomCameraAt(camera.value, 1, viewportCenter())
}

function fitView(): void {
  const el = viewport.value
  if (!el) return
  autoView.value = 'fit'
  settle()
  camera.value = fitCamera(
    { width: el.clientWidth, height: el.clientHeight },
    { width: positioned.value.width, height: positioned.value.height },
  )
}

/**
 * 打开时的落点：整棵树如果已经够清楚，直接全览；否则以根节点为中心放到可读比例。
 * 40 段的长章节全览只有 5%~6%，画布看上去就是一片空白 —— 这才是"观感不行"的根源。
 */
function focusView(): void {
  const el = viewport.value
  if (!el) return
  autoView.value = 'focus'
  const width = el.clientWidth
  const height = el.clientHeight
  if (width <= 0 || height <= 0) return
  const content = { width: positioned.value.width, height: positioned.value.height }
  const fit = fitCamera({ width, height }, content)
  settle()
  if (fit.scale >= DETAIL_ZOOM) {
    camera.value = fit
    return
  }
  const rootNode = positioned.value.nodes.find((item) => item.node.level === 0)
  if (!rootNode) {
    camera.value = fit
    return
  }
  const centerX = rootNode.x + rootNode.width / 2
  const centerY = rootNode.y + rootNode.height / 2
  camera.value = {
    scale: DETAIL_ZOOM,
    x: width / 2 - centerX * DETAIL_ZOOM,
    y: height / 2 - centerY * DETAIL_ZOOM,
  }
}

function applyAutoView(): void {
  if (autoView.value === 'fit') fitView()
  else if (autoView.value === 'focus') focusView()
}

function onWheel(event: WheelEvent): void {
  event.preventDefault()
  autoView.value = null
  settling.value = false
  const intent = wheelIntent(event)
  if (intent.kind === 'zoom') zoomBy(intent.factor, localPoint(event))
  else camera.value = panCamera(camera.value, intent.dx, intent.dy)
}

function onViewportDblClick(): void {
  if (suppressClick) return
  fitView()
}

function onPointerDown(event: PointerEvent): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  if (pointers.size >= 2) return
  if (pointers.size === 0) {
    suppressClick = false
    dragMoved = false
    dragOrigin = localPoint(event)
  }
  pointers.set(event.pointerId, localPoint(event))
  // 两指落下即视为手势：之后抬起不能当作节点点击。
  if (pointers.size === 2) {
    dragMoved = true
    suppressClick = true
  }
}

function onPointerMove(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) return
  const before = [...pointers.values()]
  const current = localPoint(event)
  pointers.set(event.pointerId, current)
  const after = [...pointers.values()]

  if (pointers.size === 2) {
    // 捏合：以两指中点为不动点同时缩放和平移，中点移动时画面跟着走。
    const [a0, b0] = before as [Point, Point]
    const [a1, b1] = after as [Point, Point]
    const oldCenter = pointMiddle(a0, b0)
    const newCenter = pointMiddle(a1, b1)
    const previous = camera.value
    const scale = Math.min(MAX_MAP_ZOOM, Math.max(MIN_MAP_ZOOM,
      previous.scale * pointDistance(a1, b1) / Math.max(1, pointDistance(a0, b0))))
    const ratio = scale / previous.scale
    autoView.value = null
    settling.value = false
    camera.value = {
      scale,
      x: newCenter.x - (oldCenter.x - previous.x) * ratio,
      y: newCenter.y - (oldCenter.y - previous.y) * ratio,
    }
    panning.value = true
    event.preventDefault()
    return
  }

  if (!dragOrigin) return
  if (!dragMoved && pointDistance(current, dragOrigin) < DRAG_THRESHOLD) return
  if (!dragMoved) {
    dragMoved = true
    suppressClick = true
    panning.value = true
    autoView.value = null
    settling.value = false
    try { viewport.value?.setPointerCapture(event.pointerId) } catch { /* 合成事件没有可捕获的指针 */ }
  }
  const previousPoint = before[0] ?? current
  camera.value = panCamera(camera.value, current.x - previousPoint.x, current.y - previousPoint.y)
}

function endPointer(event: PointerEvent): void {
  pointers.delete(event.pointerId)
  try { if (viewport.value?.hasPointerCapture(event.pointerId)) viewport.value.releasePointerCapture(event.pointerId) } catch { /* 已释放 */ }
  if (pointers.size === 0) {
    dragOrigin = null
    dragMoved = false
    panning.value = false
  }
}

/**
 * 拖拽 / 捏合之后浏览器仍会补发一次 click，它会落到节点上误触折叠或跳转。
 * 在捕获阶段把它吃掉；键盘激活（detail === 0）保持可用。
 */
function onViewportClick(event: MouseEvent): void {
  if (suppressClick && event.detail !== 0) {
    event.preventDefault()
    event.stopPropagation()
  }
  // 与上游一致：只在新一次 pointerdown 时复位，拖拽后的 dblclick 也不会误触定位。
}

function onViewportKeydown(event: KeyboardEvent): void {
  if (event.target !== viewport.value) return
  const step = 48
  if (event.key === '+' || event.key === '=') zoomBy(1.2)
  else if (event.key === '-') zoomBy(1 / 1.2)
  else if (event.key === '0') fitView()
  else if (event.key === 'ArrowLeft') camera.value = panCamera(camera.value, step, 0)
  else if (event.key === 'ArrowRight') camera.value = panCamera(camera.value, -step, 0)
  else if (event.key === 'ArrowUp') camera.value = panCamera(camera.value, 0, step)
  else if (event.key === 'ArrowDown') camera.value = panCamera(camera.value, 0, -step)
  else return
  event.preventDefault()
}

// ---------------------------------------------------------------------------
// 整屏查看：抽屉最宽只有 560px，长章节整棵树缩到 10%~20% 根本读不出来
// ---------------------------------------------------------------------------
const fullscreen = ref(false)
const fullscreenButton = ref<HTMLButtonElement | null>(null)
const rootEl = ref<HTMLElement | null>(null)

function setFullscreen(on: boolean): void {
  if (fullscreen.value === on) return
  fullscreen.value = on
  document.documentElement.style.overflow = on ? 'hidden' : ''
  // 全屏是看细节的场景：以根为中心落到可读比例（55%），而不是把整棵树硬塞进屏幕。
  // 15% 的全貌看起来就是一根竖线，想看全貌用户自己点「适应窗口」。
  autoView.value = 'focus'
  emit('fullscreen', on)
  void nextTick(() => {
    applyAutoView()
    fullscreenButton.value?.focus()
  })
}

function toggleFullscreen(): void {
  setFullscreen(!fullscreen.value)
}

/**
 * 全屏时 Esc 只退出全屏：抽屉自己也监听 Esc 关闭（Naive UI 的 drawer 挂在 document 上），
 * 这里在 window 的捕获阶段最先把事件吃掉，否则一按 Esc 连抽屉带导图一起关掉。
 * 没有全屏时完全不插手，Esc 照旧关抽屉。
 */
function onWindowKeydown(event: KeyboardEvent): void {
  if (!fullscreen.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    setFullscreen(false)
    return
  }
  if (event.key !== 'Tab') return
  const root = rootEl.value
  if (!root) return
  const focusables = [...root.querySelectorAll<HTMLElement>(
    'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
  )]
  if (!focusables.length) return
  const first = focusables[0]!
  const last = focusables[focusables.length - 1]!
  const active = document.activeElement as HTMLElement | null
  if (!active || !root.contains(active)) {
    event.preventDefault()
    first.focus()
  } else if (event.shiftKey && active === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
  document.addEventListener('pointerdown', onThemeOutsidePointer, true)
  document.addEventListener('keydown', onThemeEscape, true)
  void nextTick(applyAutoView)
})
onBeforeUnmount(() => {
  if (fullscreen.value) {
    fullscreen.value = false
    emit('fullscreen', false)
  }
  window.removeEventListener('keydown', onWindowKeydown, true)
  document.removeEventListener('pointerdown', onThemeOutsidePointer, true)
  document.removeEventListener('keydown', onThemeEscape, true)
  viewport.value?.removeEventListener('wheel', onWheel)
  resizeObserver?.disconnect()
  resizeCoalescer?.cancel()
  if (settleTimer) clearTimeout(settleTimer)
  document.documentElement.style.overflow = ''
})

// wheel 必须是非 passive 才能 preventDefault，Vue 的 @wheel 默认是 passive，所以手动绑定。
// 画布元素只在有章节树时才渲染，树可能晚于挂载到达（或中途被清空再出现），
// 所以不能只在 onMounted 绑定一次：用函数式 ref，元素出现时绑定、替换/消失时解绑。
let resizeObserver: ResizeObserver | null = null
let resizeCoalescer: ResizeCoalescer | null = null

function setViewport(el: unknown): void {
  const next = el instanceof HTMLElement ? el : null
  const previous = viewport.value
  if (previous === next) return
  previous?.removeEventListener('wheel', onWheel)
  resizeObserver?.disconnect()
  resizeCoalescer?.cancel()
  resizeCoalescer = null
  viewport.value = next
  if (next) {
    next.addEventListener('wheel', onWheel, { passive: false })
    if (typeof ResizeObserver !== 'undefined') {
      resizeCoalescer = createResizeCoalescer(() => { applyAutoView() })
      resizeObserver = new ResizeObserver(resizeCoalescer.schedule)
      resizeObserver.observe(next)
    }
    void nextTick(applyAutoView)
  }
}

watch(() => props.root, (root) => {
  tree.value = root
  autoView.value = 'focus'
  void nextTick(applyAutoView)
}, { deep: false })

// ---------------------------------------------------------------------------
// 节点交互
// ---------------------------------------------------------------------------
function toggle(node: MindmapNode): void {
  if (!tree.value || !node.children.length) return
  setNodeCollapsed(tree.value, node.id, !node.collapsed)
}

function all(collapsed: boolean): void {
  if (!tree.value) return
  setAllCollapsed(tree.value, collapsed)
}

function select(node: MindmapNode): void {
  // 占位章节点没有正文锚点：外层（回顾模式）靠 null + node.chapterId 触发现场生成。
  emit('select', mindmapAnchor(node), node)
}

function onNodeClick(node: MindmapNode): void {
  if (suppressClick) return
  if (node.children.length) toggle(node)
  else select(node)
}

/** 有子节点的节点单击折叠/展开；「定位」按钮或双击才跳转正文，避免父节点无法跳转。 */
function onNodeLocate(node: MindmapNode): void {
  if (suppressClick) return
  select(node)
}

function onNodeKeydown(event: KeyboardEvent, node: MindmapNode): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  if (event.altKey && event.key === 'Enter') {
    onNodeLocate(node)
    return
  }
  if (node.children.length) toggle(node)
  else select(node)
}

function nodeClass(item: PositionedNode): string {
  const level = `mindmap-node-level-${clampLevel(item.node.level)}`
  const side = item.side < 0 ? ' is-left-side' : item.side > 0 ? ' is-right-side' : ''
  const missing = props.recap && item.node.level === 1 && !item.node.children.length ? ' is-recap-missing' : ''
  return `${level}${side}${missing}`
}

function linkClass(link: MindmapLink): string {
  if (link.kind === 'spine') return 'reader-mindmap-link-spine'
  if (link.kind === 'spine-stub') return 'reader-mindmap-link-spine-stub'
  if (link.kind === 'trunk') return 'reader-mindmap-link-trunk'
  if (link.kind === 'curve') return link.depth <= 1 ? 'reader-mindmap-link-curve is-root' : 'reader-mindmap-link-curve'
  return link.depth <= 1 ? 'reader-mindmap-link-stub is-root' : 'reader-mindmap-link-stub'
}
</script>

<template>
  <Teleport to="body" :disabled="!fullscreen">
  <section
    ref="rootEl"
    class="reader-mindmap"
    :class="{ 'is-fullscreen': fullscreen }"
    :data-map-theme="theme.id"
    :data-map-lod="lod"
    :style="themeStyle"
    :role="fullscreen ? 'dialog' : undefined"
    :aria-modal="fullscreen ? 'true' : undefined"
    aria-label="章节思维导图"
  >
    <div class="reader-mindmap-toolbar">
      <span class="reader-mindmap-count">{{ visibleCount }} 个节点</span>
      <span v-if="recap" class="reader-mindmap-badge">前情回顾</span>
      <span v-else-if="mode === 'ai'" class="reader-mindmap-badge">AI 提炼</span>
      <button
        v-if="canGenerate"
        type="button"
        class="reader-mindmap-control reader-mindmap-ai-trigger"
        :disabled="loading"
        :aria-label="mode === 'ai' ? '重新生成 AI 导图' : 'AI 提炼导图'"
        @click="emit('generate', mode === 'ai')"
      >{{ loading ? '生成中…' : (mode === 'ai' ? '重新生成' : 'AI 提炼') }}</button>
      <span v-if="error" class="reader-mindmap-error" role="alert">{{ error }}</span>
      <span class="reader-mindmap-spacer"></span>
      <div class="reader-mindmap-group">
        <button type="button" class="reader-mindmap-control" aria-label="全部展开" @click="all(false)">全部展开</button>
        <button type="button" class="reader-mindmap-control" aria-label="全部折叠" @click="all(true)">全部折叠</button>
      </div>
      <div class="reader-mindmap-group">
        <button type="button" class="reader-mindmap-control" aria-label="缩小" :disabled="camera.scale <= MIN_MAP_ZOOM" @click="zoomBy(1 / 1.2)">−</button>
        <button type="button" class="reader-mindmap-control reader-mindmap-zoom" aria-label="重置缩放" @click="resetView">{{ zoomPercent }}</button>
        <button type="button" class="reader-mindmap-control" aria-label="放大" :disabled="camera.scale >= MAX_MAP_ZOOM" @click="zoomBy(1.2)">＋</button>
        <button type="button" class="reader-mindmap-control" aria-label="适应窗口" @click="fitView">适应</button>
        <button
          ref="fullscreenButton"
          type="button"
          class="reader-mindmap-control reader-mindmap-fullscreen-toggle"
          :aria-label="fullscreen ? '退出全屏' : '全屏查看'"
          :aria-pressed="fullscreen"
          @click="toggleFullscreen"
        >{{ fullscreen ? '退出全屏' : '全屏' }}</button>
      </div>
      <div ref="themeRoot" class="reader-mindmap-theme">
        <button
          ref="themeTrigger"
          type="button"
          class="reader-mindmap-control reader-mindmap-theme-trigger"
          :aria-expanded="themePanelOpen"
          :aria-label="`思维导图主题：${theme.name}`"
          @click="themePanelOpen = !themePanelOpen"
        >{{ theme.name }} ▾</button>
        <div v-if="themePanelOpen" class="reader-mindmap-theme-panel" role="group" aria-label="选择主题">
          <button
            v-for="option in MINDMAP_THEMES"
            :key="option.id"
            type="button"
            class="reader-mindmap-theme-option"
            :data-mindmap-theme-option="option.id"
            :aria-pressed="option.id === theme.id"
            @click="chooseTheme(option.id)"
          >
            <span class="reader-mindmap-theme-swatch" aria-hidden="true">
              <i v-for="color in option.branches.slice(0, 4)" :key="color" :style="{ background: color }"></i>
            </span>
            <span class="reader-mindmap-theme-name">{{ option.name }}<template v-if="option.id === theme.id"> ✓</template></span>
            <small>{{ option.description }}</small>
          </button>
        </div>
      </div>
    </div>
    <p v-if="recap && tree" class="reader-mindmap-hint" data-mindmap-recap-note>
      最近 {{ recapWindow }} 章已缓存的 AI 剧情导图聚成这棵回顾树。虚线章是还没生成的：单击就地在后台补这一章（花你自己的 API 额度）；其余剧情节点双击或 Alt+Enter 直达原文。
    </p>
    <p v-else-if="mode === 'ai' && tree" class="reader-mindmap-hint" data-mindmap-plot-note>
      本章剧情梳理 · 包含本章全文，可能透露尚未读到的情节。当前可见 {{ locatedCount }} 个节点可回原文；有来源的节点可双击或按 Alt+Enter 定位。摘录位置已核对，剧情解读仍需结合原文。
      <span v-if="!locatedCount">当前结果没有可定位来源，可点击「重新生成」尝试补充剧情结构与原文来源。</span>
    </p>
    <div v-if="!tree" class="reader-mindmap-empty" role="status">当前章节还没有可生成的结构。</div>
    <div
      v-else
      :ref="setViewport"
      class="reader-mindmap-viewport"
      :class="{ 'is-panning': panning, 'is-settling': settling }"
      tabindex="0"
      aria-label="导图画布：拖拽平移，Ctrl+滚轮缩放，双击空白处适应窗口"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="endPointer"
      @pointercancel="endPointer"
      @click.capture="onViewportClick"
      @dblclick="onViewportDblClick"
      @keydown="onViewportKeydown"
    >
      <div class="reader-mindmap-stage" :style="{ width: `${positioned.width}px`, height: `${positioned.height}px`, transform: canvasTransform }">
        <svg
          class="reader-mindmap-svg"
          :width="positioned.width"
          :height="positioned.height"
          :viewBox="`0 0 ${positioned.width} ${positioned.height}`"
          role="tree"
          :aria-label="tree.label"
        >
          <g class="reader-mindmap-links" aria-hidden="true">
            <path
              v-for="link in positioned.links"
              :key="link.key"
              :class="linkClass(link)"
              :d="linkPath(link)"
              :stroke="branchVar(link.branch)"
            />
          </g>
          <g
            v-for="item in positioned.nodes"
            :key="item.node.id"
            class="reader-mindmap-node"
            :class="nodeClass(item)"
            :data-node-id="item.node.id"
            :data-node-width="item.width"
            :data-node-height="item.height"
            :data-has-source="Boolean(mindmapAnchor(item.node))"
            :style="nodeStyle(item)"
            :transform="`translate(${item.x}, ${item.y})`"
            role="treeitem"
            :tabindex="0"
            :aria-label="`${item.node.label}${item.node.children.length ? (item.node.collapsed ? '，已折叠' : '，已展开') : ''}${mindmapAnchor(item.node) ? '，有原文来源，Alt+Enter 定位' : ''}`"
            :aria-expanded="item.node.children.length ? !item.node.collapsed : undefined"
            @keydown="onNodeKeydown($event, item.node)"
            @click="onNodeClick(item.node)"
            @dblclick.stop="onNodeLocate(item.node)"
          >
            <title>{{ item.node.label }}{{ mindmapAnchor(item.node) ? `\n原文 · 第 ${item.node.paragraphIndex! + 1} 段（双击或 Alt+Enter 定位）` : '' }}</title>
            <!-- 只给根和一级画盒子：叶子层只有文字，这是 markmap / simple-mind-map 的共识，
                 160 个彩色小方块叠在一起就是一片噪点。 -->
            <rect
              v-if="item.node.level <= 1"
              class="reader-mindmap-card"
              :width="item.width"
              :height="item.height"
              :rx="nodeRadius(item.node.level)"
            />
            <!-- 一级节点在靠近根的一侧留一条分支色条，一眼看出这段属于哪一支。 -->
            <rect
              v-if="item.node.level === 1"
              class="reader-mindmap-accent"
              :x="item.side < 0 ? item.width - 3 : 0"
              y="6"
              width="3"
              :height="Math.max(6, item.height - 12)"
              rx="1.5"
            />
            <!-- 叶子层：左侧一个小圆点当作锚点，代替整块卡片 -->
            <circle
              v-if="item.node.level >= 2"
              class="reader-mindmap-dot"
              :cx="item.side < 0 ? item.width - LEAF_INDENT : LEAF_INDENT"
              :cy="item.height / 2"
              r="2.5"
            />
            <text
              v-for="(line, index) in item.lines"
              :key="index"
              :x="textX(item)"
              :y="labelBaseline(index, item.node.level, item)"
              :text-anchor="textAnchor(item)"
              class="reader-mindmap-label"
            >{{ line }}</text>
            <!-- 折叠后露出的子节点计数：贴在朝向根的那条边上。 -->
            <g
              v-if="item.node.collapsed && item.node.children.length"
              class="reader-mindmap-branch-count"
              :transform="`translate(${item.side < 0 ? 0 : item.width}, ${item.height / 2})`"
              aria-hidden="true"
            >
              <circle r="11.5" />
              <text text-anchor="middle" y="4">{{ item.node.children.length }}</text>
            </g>
          </g>
        </svg>
      </div>
    </div>
    <p v-if="tree" class="reader-mindmap-hint">拖拽平移 · 捏合 / Ctrl+滚轮缩放 · 单击展开折叠 · 双击有来源节点或 Alt+Enter 跳转正文 · 双击空白适应窗口{{ fullscreen ? ' · Esc 退出全屏' : '' }}</p>
  </section>
  </Teleport>
</template>

<style scoped>
.reader-mindmap {
  --map-canvas: #f5f7fa;
  --map-panel: #ffffff;
  --map-ink: #243247;
  --map-muted: #5c6979;
  --map-border: #dbe2eb;
  --map-node: #ffffff;
  --map-root: #284b70;
  --map-rootInk: #ffffff;
  --map-branch-0: #4969a6;
  --map-shadow: rgba(24, 39, 66, 0.2);
  display: flex;
  /* 吃掉抽屉剩余高度：导图是「看全貌」的组件，给多少用多少 */
  flex: 1;
  min-height: 320px;
  flex-direction: column;
  color: var(--map-ink);
  /* 自带浅色底：抽屉可能是深色（真实书籍模式），深底 + 深字会糊成一片 */
  padding: 10px 12px 8px;
  border-radius: 14px;
  background: var(--map-panel);
}

/* 整屏：铺满窗口，盖在抽屉之上，画布吃掉剩余高度 */
.reader-mindmap.is-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 3000;
  min-height: 0;
  padding: 16px 20px 12px;
  border-radius: 0;
  background: var(--map-canvas);
}
.reader-mindmap.is-fullscreen .reader-mindmap-viewport { min-height: 0; }

/*
 * 抽屉里的高度：Naive 的抽屉正文高度不确定（flex 链靠不住，实测会缩到 260px），
 * 这里直接用视口单位算出稳定的可读高度，不赌父级 flex。
 */
.reader-mindmap:not(.is-fullscreen) .reader-mindmap-viewport {
  flex: 0 0 auto;
  height: clamp(380px, 64vh, 820px);
  min-height: 0;
}

.reader-mindmap-toolbar {
  position: relative;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 0 8px;
}

.reader-mindmap-count {
  color: var(--map-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.reader-mindmap-badge {
  border-radius: 999px;
  padding: 2px 8px;
  background: color-mix(in srgb, var(--map-root) 14%, transparent);
  color: color-mix(in srgb, var(--map-root) 82%, var(--map-ink));
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.reader-mindmap-spacer { flex: 1; }

/* 成组的控件：低对比底片 + 悬停才点亮的按钮，比一排描边小方块安静得多 */
.reader-mindmap-group {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--map-ink) 5%, transparent);
}

.reader-mindmap-control {
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 3px 8px;
  background: transparent;
  color: var(--map-ink);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.reader-mindmap-group > .reader-mindmap-control { border-radius: 7px; }

.reader-mindmap-control:hover:not(:disabled) {
  background: color-mix(in srgb, var(--map-branch-0) 14%, transparent);
}
.reader-mindmap-control:disabled { opacity: 0.35; cursor: default; }
.reader-mindmap-control:active:not(:disabled) {
  background: color-mix(in srgb, var(--map-branch-0) 24%, transparent);
}

.reader-mindmap-zoom {
  min-width: 46px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.reader-mindmap-fullscreen-toggle[aria-pressed='true'] {
  background: color-mix(in srgb, var(--map-root) 16%, transparent);
}

.reader-mindmap-ai-trigger {
  border-radius: 999px;
  background: color-mix(in srgb, var(--map-root) 12%, transparent);
  font-weight: 600;
  padding: 3px 10px;
}

.reader-mindmap-error {
  color: #c2410c;
  font-size: 11px;
}

.reader-mindmap-control:focus-visible,
.reader-mindmap-node:focus-visible,
.reader-mindmap-viewport:focus-visible,
.reader-mindmap-theme-option:focus-visible {
  outline: 2px solid var(--map-branch-0);
  outline-offset: 2px;
}

/* 主题选择：推到头尾，换行后不会孤零零贴在左边 */
.reader-mindmap-theme { position: relative; margin-left: auto; }
.reader-mindmap-theme-trigger {
  border-radius: 10px;
  background: color-mix(in srgb, var(--map-ink) 5%, transparent);
  padding: 4px 10px;
}
.reader-mindmap-theme-panel {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 5;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  width: 300px;
  max-width: calc(100vw - 32px);
  padding: 10px;
  border: 1px solid var(--map-border);
  border-radius: 14px;
  background: var(--map-panel);
  box-shadow: 0 14px 40px -12px var(--map-shadow);
}
.reader-mindmap-theme-option {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 9px 9px;
  border: 1px solid var(--map-border);
  border-radius: 10px;
  background: transparent;
  color: var(--map-ink);
  text-align: left;
  cursor: pointer;
  font: inherit;
  min-width: 0;
}
.reader-mindmap-theme-option:hover { background: color-mix(in srgb, var(--map-branch-0) 7%, var(--map-panel)); }
.reader-mindmap-theme-option[aria-pressed='true'] { border-color: var(--map-branch-0); box-shadow: 0 0 0 1px var(--map-branch-0); }
.reader-mindmap-theme-swatch { display: flex; gap: 3px; }
.reader-mindmap-theme-swatch i { flex: 1; height: 8px; border-radius: 4px; }
.reader-mindmap-theme-name { font-size: 12px; font-weight: 600; }
.reader-mindmap-theme-option small { font-size: 10px; line-height: 1.4; color: var(--map-muted); }

/* 画布：冷白底 + 细点阵 + 顶部一点分支色晕染 */
.reader-mindmap-viewport {
  position: relative;
  min-height: 0;
  flex: 1;
  overflow: hidden;
  overscroll-behavior: contain;
  touch-action: none;
  user-select: none;
  cursor: grab;
  border: 1px solid var(--map-border);
  border-radius: 14px;
  background-color: var(--map-canvas);
  background-image:
    radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--map-branch-0) 7%, transparent), transparent 62%),
    radial-gradient(color-mix(in srgb, var(--map-ink) 9%, transparent) 0.6px, transparent 0.6px);
  background-size: auto, 24px 24px;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--map-panel) 60%, transparent), inset 0 18px 40px -36px var(--map-shadow);
}
.reader-mindmap-viewport.is-panning { cursor: grabbing; }
.reader-mindmap-stage {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  will-change: transform;
}
.reader-mindmap-viewport.is-settling .reader-mindmap-stage {
  transition: transform 0.26s cubic-bezier(0.22, 0.9, 0.24, 1);
}
.reader-mindmap-svg { display: block; overflow: visible; }

/* 连线：主脊只做「导轨」暗示；一级用细弧；层内肘形支线最细 */
.reader-mindmap-links path {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.reader-mindmap-link-spine { stroke-width: 1.2; opacity: 0.13; }
.reader-mindmap-link-spine-stub { stroke-width: 1.2; opacity: 0.13; }
.reader-mindmap-link-trunk { stroke-width: 1.5; opacity: 0.5; }
.reader-mindmap-link-stub { stroke-width: 1.2; opacity: 0.38; }
.reader-mindmap-link-stub.is-root { stroke-width: 1.4; opacity: 0.5; }
.reader-mindmap-link-curve { stroke-width: 1.6; opacity: 0.62; }

.reader-mindmap-node { cursor: pointer; }

/*
 * 卡片：只给根和一级画盒子，层级越高越轻（参考 markmap / simple-mind-map）：
 *   根  = 实心深色胶囊
 *   一级 = 白底 + 1px 彩边 + 左侧色条
 *   叶子 = 没有盒子，只有文字 + 一个 2.5px 圆点
 * 叶子不再刷彩色填充，160 个节点全展开时不会糊成一片色块。
 */
.reader-mindmap-card {
  fill: var(--map-node);
  stroke: transparent;
  stroke-width: 1;
  transition: stroke 0.15s ease;
}
.mindmap-node-level-0 .reader-mindmap-card {
  fill: var(--map-root);
  stroke: color-mix(in srgb, var(--map-rootInk) 18%, transparent);
  filter: drop-shadow(0 10px 24px var(--map-shadow));
}
.mindmap-node-level-0 .reader-mindmap-label {
  fill: var(--map-rootInk);
  font-weight: 700;
  letter-spacing: 0.02em;
}
.mindmap-node-level-1 .reader-mindmap-card {
  fill: var(--map-node);
  stroke: color-mix(in srgb, var(--node-color) 26%, transparent);
}
.mindmap-node-level-1 .reader-mindmap-label { fill: var(--map-ink); font-weight: 600; }
/* 叶子：只有文字，颜色比一级淡一档，形成层级 */
.mindmap-node-level-2 .reader-mindmap-label {
  fill: color-mix(in srgb, var(--map-ink) 78%, var(--map-canvas));
  font-weight: 400;
}
.reader-mindmap-dot { fill: var(--node-color); opacity: 0.85; }
.reader-mindmap-accent { fill: var(--node-color); }

/* 回顾树里还没生成导图的章：虚线卡片，一眼和已生成的章分开 */
.reader-mindmap-node.is-recap-missing .reader-mindmap-card {
  fill: transparent;
  stroke: color-mix(in srgb, var(--map-ink) 30%, transparent);
  stroke-dasharray: 4 3;
}
.reader-mindmap-node.is-recap-missing .reader-mindmap-label {
  fill: color-mix(in srgb, var(--map-ink) 62%, var(--map-canvas));
  font-weight: 400;
}
.reader-mindmap-node.is-recap-missing:hover .reader-mindmap-card { stroke-width: 1.5; }

/* hover：叶子没有盒子，用文字变色 + 圆点放大表示可点 */
.reader-mindmap-node:hover .reader-mindmap-card {
  stroke: var(--node-color);
  stroke-width: 1.5;
}
.mindmap-node-level-0:hover .reader-mindmap-card {
  filter: drop-shadow(0 12px 26px var(--map-shadow));
}
.mindmap-node-level-2:hover .reader-mindmap-label {
  fill: var(--node-color);
}
.reader-mindmap-node:hover .reader-mindmap-dot { r: 4; opacity: 1; }

.reader-mindmap-label { font-size: 12px; }
.mindmap-node-level-0 .reader-mindmap-label { font-size: 15px; }
.mindmap-node-level-1 .reader-mindmap-label { font-size: 13px; }
.mindmap-node-level-2 .reader-mindmap-label { font-size: 12.5px; }

/* 折叠分支的子节点计数 */
.reader-mindmap-branch-count circle {
  fill: var(--node-color);
  stroke: color-mix(in srgb, var(--map-canvas) 76%, transparent);
  stroke-width: 2;
}
.reader-mindmap-branch-count text {
  fill: var(--map-canvas);
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.mindmap-node-level-0 .reader-mindmap-branch-count circle { fill: var(--map-root); stroke: var(--map-rootInk); }
.mindmap-node-level-0 .reader-mindmap-branch-count text { fill: var(--map-rootInk); }

/*
 * 语义缩放：只隐叶子文字，一级标题始终保留（参考 simple-mind-map 的逐层简化）。
 * 之前一缩就把所有文字藏了，远看是一排空胶囊，什么都看不出来。
 */
.reader-mindmap[data-map-lod='compact'] .mindmap-node-level-2 .reader-mindmap-label,
.reader-mindmap[data-map-lod='compact'] .reader-mindmap-dot {
  opacity: 0.22;
}
.reader-mindmap[data-map-lod='overview'] .mindmap-node-level-2 .reader-mindmap-label,
.reader-mindmap[data-map-lod='overview'] .reader-mindmap-dot,
.reader-mindmap[data-map-lod='overview'] .reader-mindmap-branch-count {
  opacity: 0;
}
/* 总览时一级卡片刷上分支色，远看是一棵彩色树，而不是一排白胶囊 */
.reader-mindmap[data-map-lod='overview'] .mindmap-node-level-1 .reader-mindmap-card {
  fill: color-mix(in srgb, var(--node-color) 24%, var(--map-node));
  stroke: color-mix(in srgb, var(--node-color) 58%, transparent);
}
.reader-mindmap[data-map-lod='overview'] .reader-mindmap-links path { opacity: 0.42; }

.reader-mindmap-hint {
  margin: 8px 2px 0;
  color: var(--map-muted);
  font-size: 11px;
  line-height: 1.5;
  opacity: 0.85;
}
.reader-mindmap-empty {
  padding: 48px 12px;
  color: var(--map-muted);
  text-align: center;
  font-size: 13px;
}

/* 各主题的个性化外观（移植自参考实现的 mindmap.css） */
[data-map-theme='ink'] .reader-mindmap-card { rx: 5px; }
[data-map-theme='ink'] .reader-mindmap-label { font-family: 'Noto Serif SC', 'Songti SC', 'STSong', serif; }
[data-map-theme='ink'] .reader-mindmap-accent { rx: 0; }
[data-map-theme='ink'] .reader-mindmap-viewport {
  background-image: radial-gradient(color-mix(in srgb, var(--map-ink) 7%, transparent) 0.6px, transparent 0.6px);
  background-size: 22px 22px;
}
[data-map-theme='ink'] .reader-mindmap-link-trunk { opacity: 0.55; }
[data-map-theme='sand'] .reader-mindmap-card { rx: 18px; }
[data-map-theme='sand'] .reader-mindmap-viewport { background-size: auto, 28px 28px; }
[data-map-theme='sand'] .mindmap-node-level-0 .reader-mindmap-card { rx: 26px; }
[data-map-theme='midnight'] .reader-mindmap-links path { opacity: 0.62; }
/* 午夜主题的参考实现用细网格而不是圆点 */
[data-map-theme='midnight'] .reader-mindmap-viewport {
  background-image:
    radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--map-branch-0) 10%, transparent), transparent 62%),
    linear-gradient(color-mix(in srgb, var(--map-ink) 6%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, var(--map-ink) 6%, transparent) 1px, transparent 1px);
  background-size: auto, 40px 40px, 40px 40px;
}
[data-map-theme='grove'] .reader-mindmap-links path { opacity: 0.72; }
[data-map-theme='grove'] .reader-mindmap, [data-map-theme='midnight'] .reader-mindmap { --map-shadow: rgba(0, 0, 0, 0.5); }

@media (prefers-reduced-motion: reduce) {
  .reader-mindmap-stage { will-change: auto; transition: none !important; }
}
</style>
