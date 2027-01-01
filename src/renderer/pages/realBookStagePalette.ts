import { computed } from 'vue'
import type { ReaderTheme } from '@shared/types'

/**
 * 真实书籍的专属色板：浅暖桌面 + 暖象牙纸 + 深灰绿布壳。
 *
 * 参考图是一张实拍感的书桌照：书摊在一张浅暖色桌面上，光从上方来，
 * 四周略沉、画面下缘压出一道暗带；纸页是偏暖的旧纸；封面只从纸页四边
 * 露出一圈深灰绿布壳。所以桌面取浅暖灰，不再用深色桌布。
 *
 * 夜间主题仍给深纸、深封面与近黑的桌面，保证暗环境阅读不刺眼。
 */
export interface RealBookPalette {
  /** 纸身 */
  paper: string
  /** 受光面（纸心微亮） */
  lit: string
  /** 暖阴影（纸边与切口） */
  shade: string
  /** 桌面 */
  desk: string
  /** 桌面中央的柔光 */
  deskLit: string
  /** 画面下缘的暗带与四周压暗 */
  deskDeep: string
  /** 封面布壳 */
  cover: string
  /** 布壳受光面 */
  coverLit: string
  /** 布壳背光与包边 */
  coverDeep: string
}

const REALBOOK_PALETTE: Record<ReaderTheme, RealBookPalette> = {
  paper: {
    // 参考站纸色是偏灰的米白（受光后约 #EDD7BA），不是偏橙的牛皮纸；
    // 纹理底色要留出灯光乘色的余量，所以取比成品更亮、更不饱和的米白。
    paper: '#FAF1E1',
    lit: '#FFF9ED',
    shade: '#D8BE98',
    desk: '#C8B8A1',
    deskLit: '#DCCDB8',
    deskDeep: '#6C6255',
    cover: '#48554C',
    coverLit: '#58665B',
    coverDeep: '#2A332D',
  },
  sepia: {
    paper: '#F1D7A9',
    lit: '#FAECD3',
    shade: '#C0995F',
    desk: '#CBB79A',
    deskLit: '#E2CFAE',
    deskDeep: '#6E604D',
    cover: '#4C554B',
    coverLit: '#5D685A',
    coverDeep: '#2C332C',
  },
  gray: {
    paper: '#EEEDE7',
    lit: '#FAF9F4',
    shade: '#C2C1B7',
    desk: '#C7C4BD',
    deskLit: '#E0DCD5',
    deskDeep: '#6B6862',
    cover: '#4A5255',
    coverLit: '#5B6467',
    coverDeep: '#2A3133',
  },
  night: {
    paper: '#1B1D20',
    lit: '#24262A',
    shade: '#111317',
    desk: '#20241F',
    deskLit: '#2E332C',
    deskDeep: '#0B0E0C',
    cover: '#1D2521',
    coverLit: '#2A342E',
    coverDeep: '#0A0E0C',
  },
  // 微信读书外观包：浅色用冷灰白纸与冷调桌面/封面；夜间直接沿用标准夜间书盘。
  'weread-light': {
    paper: '#F4F6F8',
    lit: '#FCFDFE',
    shade: '#C9CDD2',
    desk: '#C9CCD0',
    deskLit: '#E1E3E6',
    deskDeep: '#6B6E72',
    cover: '#4A5255',
    coverLit: '#5B6467',
    coverDeep: '#2A3133',
  },
  'weread-night': {
    paper: '#1B1D20',
    lit: '#24262A',
    shade: '#111317',
    desk: '#20241F',
    deskLit: '#2E332C',
    deskDeep: '#0B0E0C',
    cover: '#1D2521',
    coverLit: '#2A342E',
    coverDeep: '#0A0E0C',
  },
}

/**
 * 主题色板域：纸色/桌面/封面色板与深色纸面派生量。
 *
 * 从 RealBookStage.vue 整块搬出来；主题由舞台注入，模板沿用同名变量。
 */
export function useRealBookStagePalette(theme: () => ReaderTheme) {
  const realbookColors = computed<RealBookPalette>(() => REALBOOK_PALETTE[theme()] ?? REALBOOK_PALETTE.paper)

  // 深色纸面：夜间与微信读书夜同口径，正文墨色与浮层控件跟着转深。
  const darkPaper = computed(() => theme() === 'night' || theme() === 'weread-night')
  const webglInk = computed(() => (darkPaper.value ? '#d8d1c4' : '#241c15'))
  const webglMuted = computed(() => (darkPaper.value ? 'rgba(216,209,196,0.58)' : 'rgba(36,28,21,0.52)'))

  return { realbookColors, darkPaper, webglInk, webglMuted }
}
