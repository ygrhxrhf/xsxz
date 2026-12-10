/** WebGL 真实书籍的桌面/衬纸本机偏好。CSS 3D 回退不使用这组值。 */

import {
  DESK_PALETTES,
  ENDPAPER_PALETTES,
  type RealBookDesk,
  type RealBookEndpaper,
} from './realBookWebGLModel'
import { DEFAULT_INK_SHOW_THROUGH } from './realBookPaperMaterial'
import { REALBOOK_LOOK_KEY } from '../storageKeys'


export interface RealBookLook {
  desk: RealBookDesk
  endpaper: RealBookEndpaper
  /** 透墨强度：纸的另一面墨迹以多大权重透进当前面，0 = 关。 */
  showThrough: number
}

export const DEFAULT_REALBOOK_LOOK: RealBookLook = { desk: 'walnut', endpaper: 'ivory', showThrough: DEFAULT_INK_SHOW_THROUGH }

/** 透墨强度的档位（阅读外观面板「透墨」行）。 */
export const REALBOOK_SHOW_THROUGH_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: '关' },
  { value: DEFAULT_INK_SHOW_THROUGH, label: '淡' },
  { value: 0.16, label: '强' },
]

export function readRealBookLook(): RealBookLook {
  try {
    const raw = localStorage.getItem(REALBOOK_LOOK_KEY)
    if (!raw) return { ...DEFAULT_REALBOOK_LOOK }
    const parsed = JSON.parse(raw) as Partial<RealBookLook>
    return {
      desk: parsed.desk && Object.prototype.hasOwnProperty.call(DESK_PALETTES, parsed.desk)
        ? parsed.desk
        : DEFAULT_REALBOOK_LOOK.desk,
      endpaper: parsed.endpaper && Object.prototype.hasOwnProperty.call(ENDPAPER_PALETTES, parsed.endpaper)
        ? parsed.endpaper
        : DEFAULT_REALBOOK_LOOK.endpaper,
      showThrough: typeof parsed.showThrough === 'number' && Number.isFinite(parsed.showThrough)
        ? Math.min(1, Math.max(0, parsed.showThrough))
        : DEFAULT_REALBOOK_LOOK.showThrough,
    }
  } catch {
    return { ...DEFAULT_REALBOOK_LOOK }
  }
}

export function writeRealBookLook(look: RealBookLook): void {
  try {
    localStorage.setItem(REALBOOK_LOOK_KEY, JSON.stringify(look))
  } catch {
    // 无存储环境只保留本次会话状态。
  }
}
