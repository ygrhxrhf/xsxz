/**
 * 腾讯地图隔离帧的父页面一侧协议（书中地图页唯一消费者）。
 *
 * 远程脚本只在 `src/renderer/map-frame.html` 里运行：该页装进
 * `sandbox="allow-scripts"` 的 iframe（opaque origin、无 preload、无
 * `window.api`、摸不到父页面 DOM/存储），自带 CSP 只放行腾讯脚本域。
 * 主渲染进程不再注入远程脚本，生产 CSP `script-src 'self'` 不放宽。
 *
 * 父子只经 postMessage 白名单通信。子帧是 opaque origin，`targetOrigin`
 * 只能用 `*`，所以入站消息必须三重校验：`event.source` 是本帧的
 * `contentWindow`、`event.origin` 是 opaque 的 `'null'`、消息形状在白名单内。
 * `jump` 只带 placeId，锚点由父页面按自己的地名数据查，不信帧内回传的坐标。
 */

/** 隔离帧页面（与 index.html 同目录，dev 与生产 file:// 都按相对路径解析）。 */
export const MAP_FRAME_SRC = 'map-frame.html'

/** 只给脚本权限：不给 allow-same-origin / allow-top-navigation / allow-popups 等。 */
export const MAP_FRAME_SANDBOX = 'allow-scripts'

export const MAP_FRAME_SOURCE_IN = 'spbf-book-map'
export const MAP_FRAME_SOURCE_OUT = 'spbf-tencent-map-frame'

/** 发给隔离帧的单个标记：只含展示所需字段，帧内脚本读不到书的其他内容。 */
export interface MapFramePlace {
  id: string
  name: string
  meta: string
  excerpt: string
  hasAnchor: boolean
  latitude: number
  longitude: number
}

export type MapFrameOutbound =
  | { type: 'init'; key: string }
  | { type: 'markers'; places: MapFramePlace[]; fit: boolean }
  | { type: 'center'; latitude: number; longitude: number; zoom: number }
  | { type: 'fit'; points: Array<{ latitude: number; longitude: number }> }

export type MapFrameInbound =
  | { type: 'boot' }
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'jump'; placeId: string }
  | { type: 'markers-unsupported' }

const MAX_ERROR_MESSAGE = 200
const MAX_PLACE_ID = 200

/** 白名单解析隔离帧回传的消息；形状不对一律返回 null，不抛错。 */
export function parseMapFrameMessage(data: unknown): MapFrameInbound | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (record.source !== MAP_FRAME_SOURCE_OUT) return null
  switch (record.type) {
    case 'boot':
      return { type: 'boot' }
    case 'ready':
      return { type: 'ready' }
    case 'markers-unsupported':
      return { type: 'markers-unsupported' }
    case 'error':
      return typeof record.message === 'string' && record.message
        ? { type: 'error', message: record.message.slice(0, MAX_ERROR_MESSAGE) }
        : null
    case 'jump':
      return typeof record.placeId === 'string' && record.placeId && record.placeId.length <= MAX_PLACE_ID
        ? { type: 'jump', placeId: record.placeId }
        : null
    default:
      return null
  }
}

/**
 * 入站事件是否确实来自本隔离帧：source 必须是帧的 contentWindow，
 * origin 必须是 sandbox opaque origin 序列化出的 'null'。
 */
export function isMapFrameEvent(
  event: Pick<MessageEvent, 'source' | 'origin'>,
  frameWindow: Window | null | undefined,
): boolean {
  return Boolean(frameWindow) && event.source === frameWindow && event.origin === 'null'
}

/** 给隔离帧发白名单命令；帧未挂载时静默丢弃（ready 后父页面会重发标记）。 */
export function postToMapFrame(frameWindow: Window | null | undefined, message: MapFrameOutbound): void {
  frameWindow?.postMessage({ source: MAP_FRAME_SOURCE_IN, ...message }, '*')
}
