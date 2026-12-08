/** 书中地图的共享类型：地名抽取、地理编码与手工标记。 */

export type AiPlaceKind = 'city' | 'region' | 'landmark' | 'other'

/**
 * 从已读正文抽取的地名词条。锚点与阅读器/标注共用同一坐标：
 * 段号是渲染段号，`paragraphOffset` 是地点名在该段里的 UTF-16 起始偏移。
 * 这里没有坐标——经纬度只能由地理编码服务给出。
 */
export interface AiPlace {
  id: string
  name: string
  aliases: string[]
  kind: AiPlaceKind
  chapterId: string
  chapterTitle: string
  paragraphIndex: number
  paragraphOffset: number
  /** 支撑该地点的原文引文（逐字来自正文）。 */
  excerpt: string
}

export interface AiPlaceExtractionView {
  places: AiPlace[]
  /** 本次实际扫描的已读章节数与非空段落数。 */
  chapterCount: number
  paragraphCount: number
  /** 已读正文超过本次抽取上限，结果不是全书全量。 */
  truncated: boolean
  message: string
}

export type AiPlaceGeocodeStatus = 'pending' | 'resolved' | 'ambiguous' | 'not-found' | 'ignored'

/** 腾讯地理编码返回的坐标；坐标只来自服务端，模型不产出。 */
export interface AiPlaceLocation {
  latitude: number
  longitude: number
  /** 腾讯返回的可信度（1–10），用于提示解析质量。 */
  reliability?: number
  /** 腾讯返回的精度等级。 */
  level?: string
  /** 坐标来源：地址解析、行政区划、地点搜索或国家中心点回退。 */
  source?: 'geocoder' | 'district' | 'search' | 'country'
  /** 解析结果所属城市/省，作为同名地点搜索的 boundary。 */
  region?: string
}

/** 腾讯地点搜索返回的一个候选点。 */
export interface AiPlaceCandidate {
  id: string
  title: string
  address: string
  latitude: number
  longitude: number
  category?: string
}

export interface AiPlaceCandidateView {
  candidates: AiPlaceCandidate[]
  /** 实际使用的 boundary，便于界面说明“在哪个范围里找的”。 */
  boundary: string
  message: string
}

export interface AiPlaceGeo extends AiPlace {
  location?: AiPlaceLocation
  geocodeStatus: AiPlaceGeocodeStatus
}

/**
 * 手工标注一个地名坐标的入参。
 *
 * 与 `map.geocodePlaces` 的区别：不消耗腾讯配额，坐标由本人给定。
 * 仍然要求地名能落到正文里的某一段——没有锚点的地名在地图上点了也跳不回原文。
 */
export interface MapManualPlaceInput {
  /** 所属书。 */
  bookId: string
  /** 地名（必填，非空）。 */
  name: string
  /** 纬度，-90–90。 */
  latitude: number
  /** 经度，-180–180。 */
  longitude: number
  /** 地点类型；缺省 `other`。 */
  kind?: AiPlaceKind
  /** 正文锚点：段号与段内偏移；缺省表示该地名只作地图标记、不跳回原文。 */
  paragraphIndex?: number
  /** 段内 UTF-16 起始偏移；与 `paragraphIndex` 一起给才有意义。 */
  paragraphOffset?: number
}

export interface AiPlaceGeocodeView {
  places: AiPlaceGeo[]
  resolved: number
  /** 可信度低、等待用户确认的地点。 */
  ambiguous: number
  notFound: number
  cached: number
  message: string
}
