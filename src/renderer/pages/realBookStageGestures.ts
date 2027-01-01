import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import {
  clampPitch,
  MAX_PITCH_DEG,
  MAX_TILT_DEG,
  pitchFromDrag,
  pitchResetTarget,
  TILT_SENSITIVITY,
} from './realBookPitch'
import {
  DEFAULT_ZOOM as WEBGL_DEFAULT_ZOOM,
  MAX_ZOOM as WEBGL_MAX_ZOOM,
  MIN_ZOOM as WEBGL_MIN_ZOOM,
} from './realBookWebGLModel'
import { readerWheelIntent } from './realBookViewGestures'

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true

export interface RealBookStageGesturesProps {
  pitch?: number
}

export interface RealBookStageGesturesEmit {
  (event: 'update:pitch', pitch: number): void
  (event: 'update:zoom', zoom: number): void
  (event: 'select', payload: MouseEvent): void
}

export interface RealBookStageGesturesDeps {
  props: RealBookStageGesturesProps
  emit: RealBookStageGesturesEmit
  effectiveRenderer: ComputedRef<boolean>
  hostRef: Ref<HTMLElement | null>
  /** 滚轮翻页交给舞台的翻页引擎；延迟取，避免与舞台编排循环依赖。 */
  nextPage: () => void
  prevPage: () => void
}

/**
 * 手势域：俯仰角拖拽、缩放与滚轮（单处理：只在父层 viewport 绑一次）。
 *
 * 从 RealBookStage.vue 整块搬出来；翻页动作由舞台注入，模板沿用同名变量。
 */
export function useRealBookStageGestures(deps: RealBookStageGesturesDeps) {
  const { props, emit, effectiveRenderer, hostRef, nextPage, prevPage } = deps

  /** WebGL 用参考站的 62° 上限；CSS 3D 仍限 35° 以避免 DOM 正文被透视压糊。 */
  const pitchLimit = computed(() => (effectiveRenderer.value ? MAX_TILT_DEG : MAX_PITCH_DEG))

  const defaultZoom = computed(() => (effectiveRenderer.value ? WEBGL_DEFAULT_ZOOM : 1))
  const minZoom = computed(() => (effectiveRenderer.value ? WEBGL_MIN_ZOOM : 0.7))
  const maxZoom = computed(() => (effectiveRenderer.value ? WEBGL_MAX_ZOOM : 1.8))
  const zoom = ref(defaultZoom.value)

  const pitchDragging = ref(false)
  let pitchDragState: { startY: number; startPitch: number } | null = null

  /** 俯仰拖拽是否真的拖过：拖过之后松手的那一下 mouseup 不能被当成点按（否则拖完角就翻页）。 */
  let pitchDragged = false

  const pitch = computed(() => clampPitch(localPitch.value, pitchLimit.value))

  /**
   * 俯仰角的真源在组件内部；父组件的 pitch prop 只是「外部设定值」。
   *
   * 为什么不直接用 props.pitch 当真源：拖拽结束到父组件回传之间有一拍延迟，
   * 角度会在这一拍里弹回 0（父组件默认值）。改成「内部为准 + 外部变化才同步下来」，
   * 既不闪回，也仍然允许父组件（如「平放」）从外部改角度。
   */
  const localPitch = ref(clampPitch(props.pitch ?? 0, pitchLimit.value))

  watch(
    () => props.pitch,
    (value) => {
      const next = clampPitch(value ?? 0, pitchLimit.value)
      if (Math.abs(next - localPitch.value) > 0.001) localPitch.value = next
    },
  )

  // 缩放的真源在舞台内（它要逐帧换算页面尺寸），但 Reader 的底栏要显示当前倍率，
  // 所以变化时向外报一次。
  watch(zoom, (value) => emit('update:zoom', value))

  function setPitch(value: number): void {
    localPitch.value = clampPitch(value, pitchLimit.value)
    emit('update:pitch', localPitch.value)
  }

  function beginPitchDrag(event: PointerEvent): void {
    if (event.button !== 0) return
    // 每次按下都先清掉上一次拖拽的痕迹：正文段落上不做拖拽（那里要留给划词选择），
    // 但标记必须重置，否则上一次拖完角会把这一次普通点按也当成拖拽。
    pitchDragged = false
    const target = event.target as HTMLElement | null
    if (target?.closest?.('.real-book-para, .real-book-note')) return
    pitchDragging.value = true
    pitchDragState = { startY: event.clientY, startPitch: pitch.value }
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  }

  function movePitchDrag(event: PointerEvent): void {
    if (!pitchDragging.value || !pitchDragState) return
    pitchDragged = true
    setPitch(
      pitchFromDrag(
        pitchDragState,
        event.clientY,
        effectiveRenderer.value ? TILT_SENSITIVITY : undefined,
        pitchLimit.value,
      ),
    )
  }

  function endPitchDrag(event: PointerEvent): void {
    if (!pitchDragging.value) return
    pitchDragging.value = false
    pitchDragState = null
    ;(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId)
  }

  function resetPitch(): void {
    setPitch(pitchResetTarget())
  }

  /**
   * 舞台上的点按：拖过俯仰角的那一下不算点按（松手时的 mouseup 是拖拽的尾巴，
   * 当成点按会让读者拖完角莫名其妙翻一页）。
   */
  function onStageMouseup(event: MouseEvent): void {
    if (pitchDragged) {
      pitchDragged = false
      return
    }
    emit('select', event)
  }

  /**
   * 书体上的 mouseup：拖过俯仰角的那一下要按住不往下传，
   * 否则宿主那一层的点按分区会把它当成翻页（拖完角就翻页）。
   */
  function onBookMouseup(event: MouseEvent): void {
    if (!pitchDragged) return
    pitchDragged = false
    event.stopPropagation()
  }

  function clampZoom(value: number): number {
    return Math.min(maxZoom.value, Math.max(minZoom.value, Math.round(value * 1000) / 1000))
  }

  // 滚轮只在父层处理一次：WebGL 子舞台不再绑 wheel（此前 macOS 无修饰滚轮
  // 子舞台翻一页、冒泡到父层再翻一页，一次滚轮双翻）。子舞台在 viewport 内，
  // 事件冒泡到这里统一缩放/翻页，CSS 回退与 WebGL 同一路径。
  function onWheel(e: WheelEvent): void {
    const host = hostRef.value
    if (!host) return
    const viewport = { clientWidth: host.clientWidth, clientHeight: host.clientHeight }
    const intent = readerWheelIntent(e, viewport)
    if (intent.kind === 'zoom') {
      zoom.value = clampZoom(zoom.value * intent.factor)
      e.preventDefault()
      return
    }
    // pan: on desktop, wheel without modifier pans (turns pages)
    if (Math.abs(intent.y) < 8) return
    e.preventDefault()
    if (intent.y > 0) nextPage()
    else prevPage()
  }

  function zoomIn(): void {
    zoom.value = clampZoom(effectiveRenderer.value ? zoom.value * 1.25 : zoom.value + 0.1)
  }

  function zoomOut(): void {
    zoom.value = clampZoom(effectiveRenderer.value ? zoom.value * 0.8 : zoom.value - 0.1)
  }

  function resetZoom(): void {
    zoom.value = defaultZoom.value
  }

  /**
   * 适应屏幕：整本书收进视口。
   *
   * WebGL 的倍率以「整书适配」为 100%（`cameraPose` 里 `dist = fitDistance / zoom`），
   * 所以适应屏幕就是 1；CSS 3D 回退的 1 也是舞台原尺寸。参考站底栏的 fit-book
   * 与 0 键是同一个动作——复原（90%）比整书略微推近，两者不是一回事。
   */
  function fitBook(): void {
    zoom.value = clampZoom(1)
  }

  return {
    pitchLimit,
    pitch,
    localPitch,
    pitchDragging,
    zoom,
    setPitch,
    beginPitchDrag,
    movePitchDrag,
    endPitchDrag,
    resetPitch,
    onStageMouseup,
    onBookMouseup,
    onWheel,
    zoomIn,
    zoomOut,
    resetZoom,
    fitBook,
  }
}
