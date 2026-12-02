import { describe, expect, it } from 'vitest'
import { READER_THEME_COLORS } from '../../shared/readerTheme'

/** WCAG 相对亮度与对比度（4.5:1 是正文可读底线）。 */
function luminance(hex: string): number {
  const v = hex.replace('#', '')
  const channels = [0, 2, 4].map((i) => {
    const c = Number.parseInt(v.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

function contrast(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

describe('reader theme colours', () => {
  it('covers every ReaderTheme value with paper, text, and outer colours', () => {
    for (const [theme, colors] of Object.entries(READER_THEME_COLORS)) {
      expect(theme, `theme ${theme} must have an entry`).toBeTruthy()
      expect(colors.paper).toMatch(/^#[0-9A-Fa-f]{6}$/)
      expect(colors.text).toMatch(/^#[0-9A-Fa-f]{6}$/)
      expect(colors.outer).toMatch(/^#[0-9A-Fa-f]{6}$/)
    }
    expect(Object.keys(READER_THEME_COLORS)).toEqual([
      'paper', 'sepia', 'gray', 'night', 'weread-light', 'weread-night',
    ])
  })

  it('keeps body text readable on its own paper in every theme', () => {
    for (const colors of Object.values(READER_THEME_COLORS)) {
      expect(contrast(colors.text, colors.paper)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('renders the weread pack on a cool near-white paper, warmer themes stay warm', () => {
    // 微信读书浅色的红分量不得高于蓝分量（冷灰白），与暖黄系区分开。
    const weread = READER_THEME_COLORS['weread-light']!
    expect(Number.parseInt(weread.paper.slice(1, 3), 16)).toBeLessThanOrEqual(
      Number.parseInt(weread.paper.slice(5, 7), 16),
    )
    // 夜间外观包比标准夜间更暗、文字更弱化（灰阶而非奶油色）。
    expect(Number.parseInt(READER_THEME_COLORS['weread-night']!.paper.slice(1), 16)).toBeLessThan(
      Number.parseInt(READER_THEME_COLORS.night!.paper.slice(1), 16),
    )
  })
})
