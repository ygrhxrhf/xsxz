/**
 * 书中地图域的 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致（`docs/ipc-contract.md`「书中地图」一节与 `src/preload/ipcContract.test.ts` 双约束）。
 *
 * 三个与 AI 队列挂钩的闭包（独占执行、用量记账、配置拼装）仍由 `index.ts` 注入：
 * 它们依赖模块级的 `aiQueue` 与全局探活状态，复制一份会出现两条车道。
 */

import { sessionFetch } from '../sessionFetch'
import type { AiUsage, Settings } from '../../shared/types'
import type { AiConfig } from '../ai'
import { DEFAULT_ATLAS_VISION_PREFS } from '../../shared/types'
import { getBook } from '../library'
import { getMapImage, setMapImage } from '../mapImage'
import { addManualPlace } from '../mapManualPlace'
import { choosePlaceCandidate, confirmPlace as confirmMapPlace, geocodePlaces, readPlaces, searchPlaceCandidates } from '../mapPlaces'
import { ATLAS_LOCAL_VISION, localVisionAvailable, readMatchingRecognition, recognizeOriginalMap } from '../atlasRecognition'
import { getApiKey, getTencentMapKey } from '../settings'
import type { IpcRegistrar } from './libraryIpc'

export interface MapIpcDeps {
  /** 读设置：识别要用 `atlasVision`。 */
  getSettings(): Promise<Settings>
  /** 在交互车道独占跑一次（含取消信号与去重）。 */
  aiExclusive<T>(
    spec: { lane: 'interactive' | 'background'; cls: string; bookId: string; dedupeKey: string },
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; message: string }>
  /** 记一次用量；缓存命中时没有 usage，不记账。 */
  persistAiUsage(bookId: string, usage: AiUsage | undefined): Promise<unknown>
  /** 按设置拼出可信的 AI 配置（已过可信端点校验）。 */
  trustedAiConfig(settings: Settings, apiKey: string): AiConfig
}

export function registerMapIpc(register: IpcRegistrar, deps: MapIpcDeps): void {
  const { getSettings, aiExclusive, persistAiUsage, trustedAiConfig } = deps

  /** 手工标注一个地名坐标：不消耗腾讯地图配额，坐标由本人给定。 */
  register('map.addManualPlace', async (_e, payload: { bookId?: unknown; name?: unknown; latitude?: unknown; longitude?: unknown; kind?: unknown; paragraphIndex?: unknown; paragraphOffset?: unknown } | undefined) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      if (!bookId) return { ok: false, message: '请先选择一本书' }
      const result = await addManualPlace(bookId, {
        name: payload?.name,
        latitude: payload?.latitude,
        longitude: payload?.longitude,
        kind: payload?.kind,
        paragraphIndex: payload?.paragraphIndex,
        paragraphOffset: payload?.paragraphOffset,
      })
      return { ok: true, places: result.places }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })

  // Key 明文只在打开地图页时按需下发；不写日志、不进 Settings。
  register('map.getKey', async () => getTencentMapKey())
  register('map.getImage', async (_e, payload?: { bookId?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      if (!bookId) return { ok: false, message: '缺少书籍标识' }
      return { ok: true, url: await getMapImage(bookId) }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('map.setImage', async (_e, payload?: { bookId?: unknown; sourcePath?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      const sourcePath = typeof payload?.sourcePath === 'string' ? payload.sourcePath.trim() : ''
      if (!bookId) return { ok: false, message: '缺少书籍标识' }
      return await setMapImage(bookId, sourcePath)
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('map.searchPlaceCandidates', async (_e, payload?: { bookId?: unknown; placeId?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      const placeId = typeof payload?.placeId === 'string' ? payload.placeId.trim() : ''
      if (!bookId || !placeId) return { ok: false, message: '缺少书籍或地点标识' }
      return { ok: true, view: await searchPlaceCandidates(bookId, placeId) }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('map.choosePlaceCandidate', async (_e, payload?: { bookId?: unknown; placeId?: unknown; candidate?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      const placeId = typeof payload?.placeId === 'string' ? payload.placeId.trim() : ''
      const candidate = payload?.candidate
      if (!bookId || !placeId || !candidate || typeof candidate !== 'object') {
        return { ok: false, message: '缺少书籍、地点或候选坐标' }
      }
      const result = await choosePlaceCandidate(bookId, placeId, candidate as { latitude: number; longitude: number })
      if (!result) return { ok: false, message: '候选坐标无效' }
      return { ok: true, places: result.places }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('map.confirmPlace', async (_e, payload?: { bookId?: unknown; placeId?: unknown; accepted?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      const placeId = typeof payload?.placeId === 'string' ? payload.placeId.trim() : ''
      if (!bookId || !placeId) return { ok: false, message: '缺少书籍或地点标识' }
      const result = await confirmMapPlace(bookId, placeId, payload?.accepted === true)
      if (!result) return { ok: false, message: '这条地名没有可确认的坐标' }
      return { ok: true, places: result.places }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('map.getPlaces', async (_e, payload?: { bookId?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      if (!bookId) return { ok: false, message: '缺少书籍标识' }
      return { ok: true, places: await readPlaces(bookId) }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('map.geocodePlaces', async (_e, payload?: { bookId?: unknown; retryNotFound?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      if (!bookId) return { ok: false, message: '缺少书籍标识' }
      return { ok: true, view: await geocodePlaces(bookId, { retryNotFound: payload?.retryNotFound === true }) }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('map.recognize', async (_e, payload?: { bookId?: unknown; refresh?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      if (!bookId) return { ok: false, message: '缺少书籍标识' }
      const settings = await getSettings()
      // 识别只要求模型能看图并返回 JSON，不要求聊天 Key：
      // 设置里的视觉服务可用就直接用；没填地址时用本机 magpie；两者都不可用才回退聊天 AI。
      const vision = settings.atlasVision ?? DEFAULT_ATLAS_VISION_PREFS
      const configuredUrl = vision.baseUrl
      const builtInLocal = DEFAULT_ATLAS_VISION_PREFS.baseUrl
      let visionUrl = ''
      let visionModel = vision.model
      if (configuredUrl && configuredUrl !== builtInLocal) {
        visionUrl = configuredUrl
      } else if (await localVisionAvailable()) {
        visionUrl = ATLAS_LOCAL_VISION.baseUrl
        visionModel = visionModel.trim() || ATLAS_LOCAL_VISION.model
      }
      const apiKey = visionUrl ? '' : await getApiKey()
      if (!visionUrl && !apiKey) {
        return { ok: false, message: '地图识别需要视觉模型：本机 magpie 网关不可用，请先启动它，或在设置中填写识别服务地址，或配置聊天 API Key' }
      }
      const config: AiConfig = visionUrl
        ? { baseUrl: visionUrl, model: visionModel, apiKey: '', provider: 'custom' }
        : trustedAiConfig(settings, apiKey)
      const book = await getBook(bookId)
      const result = await aiExclusive(
        { lane: 'interactive', cls: 'places', bookId, dedupeKey: `atlas:${bookId}` },
        async (signal) => {
          const outcome = await recognizeOriginalMap(bookId, {
            config,
            bookTitle: book.title,
            refresh: payload?.refresh === true,
            fetchImpl: (input, init) => {
              // 取消/超时由 aiExclusive 的信号控制；识别内部另有 90 秒上限。
              const source = init?.signal
              const merged = signal
                ? (source ? AbortSignal.any([signal, source]) : signal)
                : source
              return sessionFetch(input, merged ? { ...init, signal: merged } : init)
            },
          })
          if (!outcome.ok) throw new Error(outcome.message)
          // 只有真正跑了模型才记账；缓存命中的返回里没有 usage。
          if (outcome.usage) await persistAiUsage(bookId, outcome.usage)
          return outcome.recognition
        },
      )
      return result.ok ? { ok: true, recognition: result.value } : result
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('map.getRecognition', async (_e, payload?: { bookId?: unknown }) => {
    try {
      const bookId = typeof payload?.bookId === 'string' ? payload.bookId.trim() : ''
      if (!bookId) return { ok: false, message: '缺少书籍标识' }
      // 只读上次保存的结论，不触发任何模型调用；原图换过就不返回旧图的地名。
      return { ok: true, recognition: await readMatchingRecognition(bookId) }
    } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
}
