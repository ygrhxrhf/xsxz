import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'

const ss = vi.hoisted(() => ({
  available: true,
  decryptFails: false,
  /** 前 N 次解密返回 shouldReEncrypt=true，用来模拟密钥轮换。 */
  reEncryptTimes: 0,
  decryptCalls: 0,
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/spbf-settings-test' },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => ss.available,
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (value: Buffer) => {
      ss.decryptCalls++
      if (ss.decryptFails) throw new Error('Safe storage unable to decrypt')
      const shouldReEncrypt = ss.reEncryptTimes > 0
      if (shouldReEncrypt) ss.reEncryptTimes--
      return { shouldReEncrypt, result: value.toString() }
    },
  },
}))

import {
  DEFAULT_AI_PLACEHOLDER,
  DEFAULT_AI_PREFS,
  DEFAULT_ATLAS_VISION_PREFS,
  DEFAULT_PROXY_PREFS,
  DEFAULT_READER_PREFS,
  DEFAULT_COVER_GEN_PREFS,
} from '../shared/types'
import {
  normalizeRoleVoices,
  AI_CUSTOM_SERVICE_NOTICE,
  assertTrustedAiEndpoint,
  getApiKey,
  getProxyPassword,
  getCoverGenApiKey,
  getTencentMapKey,
  getSettings,
  isLegacyDeepSeekModel,
  normalizeAiPrefs,
  normalizeCustomOrigin,
  normalizeReaderPrefs,
  normalizeSkin,
  normalizeWebReadingPrefs,
  normalizeSettingsUpdatePayload,
  normalizeTrustedCustomOrigins,
  resetSettingsCacheForTests,
  resolveEffectiveAiProvider,
  updateSettings,
} from './settings'
import { defaultLibraryPath } from './libraryPath'
import { setAtomicWriteBeforeCommitForTests } from './atomicFile'

const TEST_DIR = '/tmp/spbf-settings-test'
const SETTINGS_FILE = `${TEST_DIR}/settings.json`

beforeEach(async () => {
  ss.available = true
  ss.decryptFails = false
  ss.reEncryptTimes = 0
  ss.decryptCalls = 0
  resetSettingsCacheForTests()
  await rm(TEST_DIR, { recursive: true, force: true })
})

describe('settings atomic persistence', () => {
  it('stores the online speech key separately and never returns its plaintext', async () => {
    await updateSettings({ ttsApiKey: 'tts-secret', tts: { source: 'online', onlineEndpoint: 'https://voice.example/v1/audio/speech', onlineModel: 'model', onlineVoice: 'voice' } })
    const settings = await getSettings()
    expect(settings.tts.onlineKeyConfigured).toBe(true)
    expect(settings.tts.source).toBe('online')
    expect(JSON.stringify(settings)).not.toContain('tts-secret')
    expect(await readFile(SETTINGS_FILE, 'utf8')).not.toContain('tts-secret')
    await updateSettings({ ttsApiKey: '' })
    expect((await getSettings()).tts.onlineKeyConfigured).toBe(false)
  })

  it('stores the Tencent map key encrypted and reports only its configured flag', async () => {
    await updateSettings({ tencentMapKey: '  map-key-1  ' })
    const settings = await getSettings()
    expect(settings.tencentMapKeyConfigured).toBe(true)
    expect(settings.tencentMapKeyUnreadable).toBe(false)
    expect(JSON.stringify(settings)).not.toContain('map-key-1')
    expect(await readFile(SETTINGS_FILE, 'utf8')).not.toContain('map-key-1')
    // 渲染层只在打开地图页时按需取明文
    expect(await getTencentMapKey()).toBe('map-key-1')

    ss.decryptFails = true
    resetSettingsCacheForTests()
    const unreadable = await getSettings()
    expect(unreadable.tencentMapKeyConfigured).toBe(false)
    expect(unreadable.tencentMapKeyUnreadable).toBe(true)

    ss.decryptFails = false
    resetSettingsCacheForTests()
    await updateSettings({ tencentMapKey: '' })
    expect((await getSettings()).tencentMapKeyConfigured).toBe(false)
    expect(await getTencentMapKey()).toBe('')
  })

  it('refuses to save any setting when the keyring cannot hold an API Key', async () => {
    ss.available = false
    await expect(updateSettings({ libraryPath: 'D:\\books', apiKey: 'sk-1' })).rejects.toThrow(/密钥库不可用/)
    resetSettingsCacheForTests()
    const settings = await getSettings()
    expect(settings.apiKeyConfigured).toBe(false)
    expect(settings.libraryPath).not.toBe('D:\\books')
  })

  it('reports an undecryptable stored key as unconfigured instead of silently empty', async () => {
    await updateSettings({ apiKey: 'sk-on-another-machine' })
    expect((await getSettings()).apiKeyConfigured).toBe(true)
    expect((await getSettings()).apiKeyUnreadable).toBe(false)
    ss.decryptFails = true
    resetSettingsCacheForTests()
    const migrated = await getSettings()
    expect(migrated.apiKeyConfigured).toBe(false)
    // 「填过但本机解不开」要和「从没填过」分开：界面据此提示重新填写，而不是说未配置
    expect(migrated.apiKeyUnreadable).toBe(true)
    expect(await getApiKey()).toBe('')
  })

  it('没存过 Key 时不报「解不开」', async () => {
    const settings = await getSettings()
    expect(settings.apiKeyConfigured).toBe(false)
    expect(settings.apiKeyUnreadable).toBe(false)
  })

  it('密钥轮换时按 shouldReEncrypt 再解一次，只重试一次', async () => {
    await updateSettings({ apiKey: 'sk-rotated' })
    resetSettingsCacheForTests()
    // 两次都要求轮换：实现只该重试一次，不会无限循环
    ss.reEncryptTimes = 2
    ss.decryptCalls = 0
    expect(await getApiKey()).toBe('sk-rotated')
    expect(ss.decryptCalls).toBe(2)
  })

  it('re-resolves the library default instead of baking one into settings.json', async () => {
    await updateSettings({ libraryPath: 'D:\\books' })
    expect((await getSettings()).libraryPath).toBe('D:\\books')

    await updateSettings({ libraryPath: '   ' })
    resetSettingsCacheForTests()
    expect(JSON.parse(await readFile(SETTINGS_FILE, 'utf8'))).not.toHaveProperty('libraryPath')
    expect((await getSettings()).libraryPath).toBe(defaultLibraryPath())
  })
  it('地图识别服务：未写过时用本机 magpie，保存后能读回，显式空串才回退聊天 AI', async () => {
    expect((await getSettings()).atlasVision).toEqual(DEFAULT_ATLAS_VISION_PREFS)

    await updateSettings({ atlasVision: { baseUrl: 'http://127.0.0.1:3425/v1', model: ' auto/glm-5.3-flash ' } })
    resetSettingsCacheForTests()
    expect((await getSettings()).atlasVision).toEqual({
      baseUrl: 'http://127.0.0.1:3425/v1',
      model: 'auto/glm-5.3-flash',
    })

    // 显式空串 = 「回退聊天 AI」，与「没写过」不是同一件事。
    await updateSettings({ atlasVision: { baseUrl: '' } })
    resetSettingsCacheForTests()
    expect((await getSettings()).atlasVision?.baseUrl).toBe('')
    // 模型名没提交时保留上一次的有效值。
    expect((await getSettings()).atlasVision?.model).toBe('auto/glm-5.3-flash')

    // 非法地址也按回退处理，且不允许带账号密码。
    await updateSettings({ atlasVision: { baseUrl: 'ftp://x.test/v1' } })
    resetSettingsCacheForTests()
    expect((await getSettings()).atlasVision?.baseUrl).toBe('')
  })

  it('全书概览模型默认沿用全局模型，只接受去空白后的名字', async () => {
    expect((await getSettings()).ai?.overviewModel).toBe('')
    await updateSettings({ ai: { overviewModel: '  deepseek-v4-flash  ' } })
    resetSettingsCacheForTests()
    expect((await getSettings()).ai?.overviewModel).toBe('deepseek-v4-flash')
    await updateSettings({ ai: { overviewModel: '' } })
    expect((await getSettings()).ai?.overviewModel).toBe('')
  })

  it('自动全书概览默认开启，用户显式关闭后才停', async () => {
    expect((await getSettings()).ai?.autoBookOverview).toBe(true)
    await updateSettings({ ai: { autoBookOverview: false } })
    resetSettingsCacheForTests()
    expect((await getSettings()).ai?.autoBookOverview).toBe(false)
    await updateSettings({ ai: { autoBookOverview: true } })
    expect((await getSettings()).ai?.autoBookOverview).toBe(true)
  })

  /**
   * 核验开关默认开启：这是证据问答的安全网，只有用户显式关掉才会停。
   * 同时也是「老配置兼容」的断言：老 settings.json 里没有这个键，读出来必须是 true，
   * 否则升级后所有人都被静默降级成未核验。
   */
  it('回答后核对原文默认开启，只有显式 false 才关', async () => {
    expect((await getSettings()).ai?.verifyEvidenceAnswers).toBe(true)
    await updateSettings({ ai: { verifyEvidenceAnswers: false } })
    resetSettingsCacheForTests()
    expect((await getSettings()).ai?.verifyEvidenceAnswers).toBe(false)
    await updateSettings({ ai: { verifyEvidenceAnswers: true } })
    expect((await getSettings()).ai?.verifyEvidenceAnswers).toBe(true)
  })


  it('自动追剧默认关闭，单次运行章数只接受正整数区间', async () => {
    expect((await getSettings()).ai?.autoReadingFollow).toBe(false)
    expect((await getSettings()).ai?.followMaxChaptersPerRun).toBe(DEFAULT_AI_PREFS.followMaxChaptersPerRun)

    await updateSettings({ ai: { autoReadingFollow: true, followMaxChaptersPerRun: 300 } })
    resetSettingsCacheForTests()
    expect((await getSettings()).ai?.autoReadingFollow).toBe(true)
    expect((await getSettings()).ai?.followMaxChaptersPerRun).toBe(50)

    await updateSettings({ ai: { followMaxChaptersPerRun: 0 } })
    expect((await getSettings()).ai?.followMaxChaptersPerRun).toBe(1)

    await updateSettings({ ai: { followMaxChaptersPerRun: '12' as unknown as number } })
    expect((await getSettings()).ai?.followMaxChaptersPerRun).toBe(DEFAULT_AI_PREFS.followMaxChaptersPerRun)
  })

  it('keeps both disk and cache at the previous value when commit fails', async () => {
    await updateSettings({ model: 'old-model' })
    const before = await readFile(SETTINGS_FILE, 'utf-8')
    setAtomicWriteBeforeCommitForTests((path) => {
      // win32 下 path.join 给的是反斜杠，而 SETTINGS_FILE 用正斜杠：比较前统一分隔符。
      if (path.replace(/\\/g, '/') === SETTINGS_FILE) throw new Error('disk full')
    })
    try {
      await expect(updateSettings({ model: 'new-model' })).rejects.toThrow('disk full')
      expect(await readFile(SETTINGS_FILE, 'utf-8')).toBe(before)
      expect((await getSettings()).model).toBe('old-model')
      expect((await import('node:fs/promises').then(({ readdir }) => readdir(TEST_DIR)))
        .filter((name) => name.endsWith('.tmp'))).toEqual([])
    } finally {
      setAtomicWriteBeforeCommitForTests(null)
    }
  })
})

describe('normalizeWebReadingPrefs', () => {
  it('keeps 1 or 2 columns and falls back to single column for anything else', () => {
    expect(normalizeWebReadingPrefs({}).columns).toBe(1)
    expect(normalizeWebReadingPrefs({ columns: 2 }).columns).toBe(2)
    expect(normalizeWebReadingPrefs({ columns: 3 }).columns).toBe(1)
    expect(normalizeWebReadingPrefs({ columns: '2' }).columns).toBe(1)
    // 旧文件只有自动滚动偏好：补默认而不丢已有值
    expect(normalizeWebReadingPrefs({ autoPage: false, autoSpeed: 5 })).toEqual({ autoPage: false, autoSpeed: 5, columns: 1, pageMargin: 'normal' })
  })

  it('keeps narrow, normal and wide page margins and falls back for anything else', () => {
    expect(normalizeWebReadingPrefs({}).pageMargin).toBe('normal')
    expect(normalizeWebReadingPrefs({ pageMargin: 'narrow' }).pageMargin).toBe('narrow')
    expect(normalizeWebReadingPrefs({ pageMargin: 'wide' }).pageMargin).toBe('wide')
    expect(normalizeWebReadingPrefs({ pageMargin: 'huge' }).pageMargin).toBe('normal')
  })
})

describe('normalizeReaderPrefs', () => {
  it('returns defaults for missing or damaged reader settings', () => {
    expect(normalizeReaderPrefs(undefined)).toEqual(DEFAULT_READER_PREFS)
    expect(normalizeReaderPrefs('broken')).toEqual(DEFAULT_READER_PREFS)
  })

  it('defaults the real-book font to WenKai and keeps a valid override', () => {
    expect(normalizeReaderPrefs(undefined).bookFontFamily).toBe('wenkai')
    expect(normalizeReaderPrefs({ bookFontFamily: 'serif' }).bookFontFamily).toBe('serif')
    expect(normalizeReaderPrefs({ bookFontFamily: 'comic' }).bookFontFamily).toBe('wenkai')
    expect(normalizeReaderPrefs({ fontFamily: 'wenkai' }).fontFamily).toBe('wenkai')
  })

  it('prefers a valid new theme over the legacy nightMode field', () => {
    expect(normalizeReaderPrefs({ theme: 'sepia', nightMode: true }).theme).toBe('sepia')
    expect(normalizeReaderPrefs({ theme: 'gray', nightMode: false }).theme).toBe('gray')
  })

  it('fills the night schedule defaults and repairs invalid clock text', () => {
    expect(normalizeReaderPrefs({}).nightSchedule).toEqual({ enabled: false, start: '22:00', end: '07:00' })
    expect(normalizeReaderPrefs({ nightSchedule: { enabled: true } }).nightSchedule).toEqual({
      enabled: true, start: '22:00', end: '07:00',
    })
    const repaired = normalizeReaderPrefs({ nightSchedule: { enabled: true, start: '25:00', end: '6:30' } }).nightSchedule!
    expect(repaired.start).toBe('22:00')
    expect(repaired.end).toBe('07:00')
    // 单项非法不牵连另一项
    expect(normalizeReaderPrefs({ nightSchedule: { start: '23:15', end: 'oops' } }).nightSchedule).toEqual({
      enabled: false, start: '23:15', end: '07:00',
    })
  })

  it('clamps the rest reminder: 0 means off, otherwise 5–120 minutes', () => {
    expect(normalizeReaderPrefs({}).restReminderMinutes).toBe(0)
    expect(normalizeReaderPrefs({ restReminderMinutes: 0 }).restReminderMinutes).toBe(0)
    expect(normalizeReaderPrefs({ restReminderMinutes: -3 }).restReminderMinutes).toBe(0)
    expect(normalizeReaderPrefs({ restReminderMinutes: 3 }).restReminderMinutes).toBe(5)
    expect(normalizeReaderPrefs({ restReminderMinutes: 45.6 }).restReminderMinutes).toBe(46)
    expect(normalizeReaderPrefs({ restReminderMinutes: 999 }).restReminderMinutes).toBe(120)
    expect(normalizeReaderPrefs({ restReminderMinutes: 'soon' }).restReminderMinutes).toBe(0)
  })
  it('normalizes tts role voices: drops broken rows, caps length and count', () => {
    expect(normalizeRoleVoices({ 林月如: 'verse', 旁白: ' alloy ' })).toEqual({ 林月如: 'verse', 旁白: 'alloy' })
    expect(normalizeRoleVoices({ '': 'x', 甲: '', 乙: 42, 名: '   ' })).toBeUndefined()
    expect(normalizeRoleVoices(null)).toBeUndefined()
    const tooLong: Record<string, string> = {}
    tooLong['名'.repeat(13)] = 'v'
    expect(normalizeRoleVoices(tooLong)).toBeUndefined()
    const many: Record<string, string> = {}
    for (let i = 0; i < 60; i += 1) many[`角色${i}`] = `v${i}`
    expect(Object.keys(normalizeRoleVoices(many)!)).toHaveLength(40)
  })
  it('accepts the weread appearance pack themes', () => {
    expect(normalizeReaderPrefs({ theme: 'weread-light' }).theme).toBe('weread-light')
    expect(normalizeReaderPrefs({ theme: 'weread-night' }).theme).toBe('weread-night')
    expect(normalizeReaderPrefs({ theme: 'weread' }).theme).toBe('paper')
  })

  it('migrates legacy nightMode only when the new theme is absent or invalid', () => {
    expect(normalizeReaderPrefs({ nightMode: true }).theme).toBe('night')
    expect(normalizeReaderPrefs({ nightMode: false }).theme).toBe('paper')
    expect(normalizeReaderPrefs({ theme: 'invalid', nightMode: true }).theme).toBe('night')
  })

  it('keeps valid enum and boolean fields while defaulting invalid fields independently', () => {
    expect(
      normalizeReaderPrefs({
        fontFamily: 'mono',
        contentWidth: 'wide',
        paragraphSpacing: 'relaxed',
        paragraphIndent: false,
      }),
    ).toMatchObject({
      fontFamily: 'mono',
      contentWidth: 'wide',
      paragraphSpacing: 'relaxed',
      paragraphIndent: false,
    })

    expect(
      normalizeReaderPrefs({
        fontFamily: 'comic',
        contentWidth: 'huge',
        paragraphSpacing: 'loose',
        paragraphIndent: 'yes',
      }),
    ).toMatchObject({
      fontFamily: DEFAULT_READER_PREFS.fontFamily,
      contentWidth: DEFAULT_READER_PREFS.contentWidth,
      paragraphSpacing: DEFAULT_READER_PREFS.paragraphSpacing,
      paragraphIndent: DEFAULT_READER_PREFS.paragraphIndent,
    })
  })

  it('clamps finite numeric fields and defaults non-finite values', () => {
    expect(normalizeReaderPrefs({ fontSize: 8, lineHeight: 0.5 })).toMatchObject({
      fontSize: 12,
      lineHeight: 1.2,
    })
    expect(normalizeReaderPrefs({ fontSize: 80, lineHeight: 9 })).toMatchObject({
      fontSize: 36,
      lineHeight: 3,
    })
    expect(normalizeReaderPrefs({ fontSize: Number.NaN, lineHeight: Number.POSITIVE_INFINITY })).toMatchObject({
      fontSize: DEFAULT_READER_PREFS.fontSize,
      lineHeight: DEFAULT_READER_PREFS.lineHeight,
    })
  })

  it('defaults missing or illegal focusMode to off while keeping legal values', () => {
    expect(normalizeReaderPrefs({ paragraphIndent: true })).toMatchObject({
      paragraphIndent: true,
      focusMode: 'off',
    })
    expect(normalizeReaderPrefs({ focusMode: 'huge', paragraphIndent: false })).toMatchObject({
      focusMode: 'off',
      paragraphIndent: false,
    })
    expect(normalizeReaderPrefs({ focusMode: 'one' }).focusMode).toBe('one')
    expect(normalizeReaderPrefs({ focusMode: 'three' }).focusMode).toBe('three')
    expect(normalizeReaderPrefs({ focusMode: 'five' }).focusMode).toBe('five')
    expect(normalizeReaderPrefs({ focusMode: 'off' }).focusMode).toBe('off')
  })

  it('defaults missing or illegal readingMode to screen while keeping legal values', () => {
    expect(normalizeReaderPrefs({ paragraphIndent: true })).toMatchObject({
      paragraphIndent: true,
      readingMode: 'screen',
    })
    expect(normalizeReaderPrefs({ readingMode: 'paged', focusMode: 'one' })).toMatchObject({
      readingMode: 'screen',
      focusMode: 'one',
    })
    expect(normalizeReaderPrefs({ readingMode: 'screen' }).readingMode).toBe('screen')
    expect(normalizeReaderPrefs({ readingMode: 'scroll' }).readingMode).toBe('scroll')
  })

  it('bookView、handwritingFont 与页内批注开关缺省或非法时回退，合法值保留', () => {
    // 缺字段 = 经典模式：与 DEFAULT_READER_PREFS.bookView 一致，缺省不分页。
    expect(normalizeReaderPrefs({}).bookView).toBe('classic')
    expect(normalizeReaderPrefs({ bookView: 'screen' }).bookView).toBe('classic')
    expect(normalizeReaderPrefs({ bookView: 'classic' }).bookView).toBe('classic')
    expect(normalizeReaderPrefs({ bookView: 'realbook' }).bookView).toBe('realbook')
    expect(normalizeReaderPrefs({}).handwritingFont).toBe('none')
    expect(normalizeReaderPrefs({ handwritingFont: 'brush' }).handwritingFont).toBe('none')
    expect(normalizeReaderPrefs({ handwritingFont: 'kai' }).handwritingFont).toBe('kai')
    expect(normalizeReaderPrefs({ handwritingFont: 'xingshu' }).handwritingFont).toBe('xingshu')
    expect(normalizeReaderPrefs({}).showInlineNotes).toBe(true)
    expect(normalizeReaderPrefs({ showInlineNotes: 'yes' }).showInlineNotes).toBe(true)
    expect(normalizeReaderPrefs({ showInlineNotes: false }).showInlineNotes).toBe(false)
    expect(normalizeReaderPrefs({ showInlineNotes: true }).showInlineNotes).toBe(true)
  })

  it('夹紧自动滚屏速度并默认关闭自动续章', () => {
    expect(normalizeReaderPrefs({}).autoScrollSpeed).toBe(DEFAULT_READER_PREFS.autoScrollSpeed)
    expect(normalizeReaderPrefs({}).autoNextChapter).toBe(false)
    expect(normalizeReaderPrefs({ autoScrollSpeed: 0 }).autoScrollSpeed).toBe(1)
    expect(normalizeReaderPrefs({ autoScrollSpeed: 99 }).autoScrollSpeed).toBe(5)
    expect(normalizeReaderPrefs({ autoScrollSpeed: 4.6 }).autoScrollSpeed).toBe(5)
    expect(normalizeReaderPrefs({ autoScrollSpeed: Number.NaN }).autoScrollSpeed).toBe(DEFAULT_READER_PREFS.autoScrollSpeed)
    expect(normalizeReaderPrefs({ autoNextChapter: true }).autoNextChapter).toBe(true)
    expect(normalizeReaderPrefs({ autoNextChapter: 'yes' }).autoNextChapter).toBe(false)
  })

  it('夹紧护眼压暗到 0–70，缺省与非数值都归 0（关）', () => {
    expect(normalizeReaderPrefs({}).dim).toBe(0)
    expect(normalizeReaderPrefs({ dim: 30 }).dim).toBe(30)
    expect(normalizeReaderPrefs({ dim: -5 }).dim).toBe(0)
    expect(normalizeReaderPrefs({ dim: 999 }).dim).toBe(70)
    expect(normalizeReaderPrefs({ dim: 12.4 }).dim).toBe(12)
    expect(normalizeReaderPrefs({ dim: Number.NaN }).dim).toBe(0)
    expect(normalizeReaderPrefs({ dim: 'x' }).dim).toBe(0)
  })

  it('真实书籍字号/行距独立夹紧到 12–40 / 1.2–2.5，缺省落 22 / 1.5', () => {
    expect(normalizeReaderPrefs({}).realBookFontSize).toBe(22)
    expect(normalizeReaderPrefs({}).realBookLineHeight).toBe(1.5)
    expect(normalizeReaderPrefs({ realBookFontSize: 8, realBookLineHeight: 0.5 })).toMatchObject({
      realBookFontSize: 12,
      realBookLineHeight: 1.2,
    })
    expect(normalizeReaderPrefs({ realBookFontSize: 80, realBookLineHeight: 9 })).toMatchObject({
      realBookFontSize: 40,
      realBookLineHeight: 2.5,
    })
    expect(normalizeReaderPrefs({ realBookFontSize: Number.NaN, realBookLineHeight: 'x' })).toMatchObject({
      realBookFontSize: 22,
      realBookLineHeight: 1.5,
    })
    // 独立持久化：改真实书籍字号/行距不动经典模式的 fontSize/lineHeight。
    expect(normalizeReaderPrefs({ realBookFontSize: 30, realBookLineHeight: 2, fontSize: 14, lineHeight: 1.6 })).toMatchObject({
      realBookFontSize: 30,
      realBookLineHeight: 2,
      fontSize: 14,
      lineHeight: 1.6,
    })
  })
})

describe('normalizeSkin', () => {
  it('keeps light and dark and maps the former three skins', () => {
    expect(normalizeSkin('light')).toBe('light')
    expect(normalizeSkin('dark')).toBe('dark')
    expect(normalizeSkin('paper')).toBe('light')
    expect(normalizeSkin('white')).toBe('light')
    expect(normalizeSkin('night')).toBe('dark')
  })

  it('maps legacy sakura and minimal to light', () => {
    expect(normalizeSkin('sakura')).toBe('light')
    expect(normalizeSkin('minimal')).toBe('light')
  })

  it('uses the new-user light default for unknown strings, missing values, and non-strings', () => {
    expect(normalizeSkin('neon')).toBe('light')
    expect(normalizeSkin('')).toBe('light')
    expect(normalizeSkin(undefined)).toBe('light')
    expect(normalizeSkin(null)).toBe('light')
    expect(normalizeSkin(1)).toBe('light')
  })

  it('reads legacy skins without changing other fields and writes the canonical light/dark value', async () => {
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(
      SETTINGS_FILE,
      JSON.stringify({ libraryPath: 'D:\\books', model: 'keep-me', appearance: { skin: 'sakura', accent: 'rose' } }),
      'utf-8',
    )
    resetSettingsCacheForTests()
    const sakuraRead = await getSettings()
    expect(sakuraRead.appearance.skin).toBe('light')
    expect(sakuraRead.libraryPath).toBe('D:\\books')
    expect(sakuraRead.model).toBe('keep-me')
    expect(JSON.parse(await readFile(SETTINGS_FILE, 'utf-8'))).toMatchObject({
      libraryPath: 'D:\\books',
      model: 'keep-me',
      appearance: { skin: 'sakura', accent: 'rose' },
    })

    await writeFile(
      SETTINGS_FILE,
      JSON.stringify({ libraryPath: 'D:\\keep', appearance: { skin: 'minimal' } }),
      'utf-8',
    )
    resetSettingsCacheForTests()
    const minimalRead = await getSettings()
    expect(minimalRead.appearance.skin).toBe('light')
    expect(minimalRead.libraryPath).toBe('D:\\keep')

    await writeFile(SETTINGS_FILE, JSON.stringify({ model: 'untouched', appearance: { skin: 'mystery' } }), 'utf-8')
    resetSettingsCacheForTests()
    const unknownRead = await getSettings()
    expect(unknownRead.appearance.skin).toBe('light')
    expect(unknownRead.model).toBe('untouched')

    resetSettingsCacheForTests()
    await rm(TEST_DIR, { recursive: true, force: true })
    expect((await getSettings()).appearance.skin).toBe('light')

    const saved = await updateSettings({ appearance: { skin: 'sakura' as 'light' } })
    expect(saved.appearance.skin).toBe('light')
    expect(JSON.parse(await readFile(SETTINGS_FILE, 'utf-8')).appearance.skin).toBe('light')

    for (const skin of ['light', 'dark'] as const) {
      const kept = await updateSettings({ appearance: { skin } })
      expect(kept.appearance.skin).toBe(skin)
      expect(JSON.parse(await readFile(SETTINGS_FILE, 'utf-8')).appearance.skin).toBe(skin)
    }
  })
})

describe('AI endpoint trust guard', () => {
  it('allows official DeepSeek but blocks untrusted custom endpoints and malformed URLs', () => {
    expect(() => assertTrustedAiEndpoint('https://api.deepseek.com/v1', DEFAULT_AI_PREFS)).not.toThrow()
    expect(() => assertTrustedAiEndpoint('https://custom.example/v1', DEFAULT_AI_PREFS)).toThrow(AI_CUSTOM_SERVICE_NOTICE)
    expect(() => assertTrustedAiEndpoint('http://api.deepseek.com/v1', DEFAULT_AI_PREFS)).toThrow(AI_CUSTOM_SERVICE_NOTICE)
    expect(() => assertTrustedAiEndpoint('https://api.deepseek.com:8443/v1', DEFAULT_AI_PREFS)).toThrow(AI_CUSTOM_SERVICE_NOTICE)
    expect(() => assertTrustedAiEndpoint('not a URL', DEFAULT_AI_PREFS)).toThrow(AI_CUSTOM_SERVICE_NOTICE)
  })

  it('uses normalized origins so paths reuse trust while protocol and port changes do not', () => {
    const ai = { ...DEFAULT_AI_PREFS, provider: 'custom' as const, trustedCustomOrigins: ['https://custom.example'] }
    expect(() => assertTrustedAiEndpoint('https://custom.example/v2/chat', ai)).not.toThrow()
    expect(() => assertTrustedAiEndpoint('http://custom.example/v2', ai)).toThrow(AI_CUSTOM_SERVICE_NOTICE)
    expect(() => assertTrustedAiEndpoint('https://custom.example:8443/v2', ai)).toThrow(AI_CUSTOM_SERVICE_NOTICE)
  })

  it('forces every non-official protocol or port to custom transport after trust', () => {
    const ai = {
      ...DEFAULT_AI_PREFS,
      trustedCustomOrigins: ['http://api.deepseek.com', 'https://api.deepseek.com:8443'],
    }
    expect(() => assertTrustedAiEndpoint('http://api.deepseek.com/v1', ai)).not.toThrow()
    expect(() => assertTrustedAiEndpoint('https://api.deepseek.com:8443/v1', ai)).not.toThrow()
    expect(resolveEffectiveAiProvider('http://api.deepseek.com/v1', 'deepseek')).toBe('custom')
    expect(resolveEffectiveAiProvider('https://api.deepseek.com:8443/v1', 'deepseek')).toBe('custom')
    expect(resolveEffectiveAiProvider('https://api.deepseek.com/v1', 'deepseek')).toBe('deepseek')
  })

  it('requires confirmation when custom mode explicitly targets the official host', () => {
    const custom = { ...DEFAULT_AI_PREFS, provider: 'custom' as const }
    expect(() => assertTrustedAiEndpoint('https://api.deepseek.com/v1', custom)).toThrow(AI_CUSTOM_SERVICE_NOTICE)
    expect(resolveEffectiveAiProvider('https://api.deepseek.com/v1', 'custom')).toBe('custom')
  })
})

describe('AI settings compatibility', () => {
  it('uses the DeepSeek v4 preset and complete AI defaults for a new install', async () => {
    const settings = await getSettings()
    expect(settings.baseUrl).toBe(DEFAULT_AI_PLACEHOLDER.baseUrl)
    expect(settings.model).toBe('deepseek-v4-flash')
    expect(settings.ai).toEqual(DEFAULT_AI_PREFS)
  })

  it.each([null, [], 'broken-root', 42])(
    'treats a non-object JSON settings root as empty settings: %j',
    async (root) => {
      await mkdir(TEST_DIR, { recursive: true })
      await writeFile(SETTINGS_FILE, JSON.stringify(root), 'utf-8')
      resetSettingsCacheForTests()

      const settings = await getSettings()
      expect(settings.model).toBe('deepseek-v4-flash')
      expect(settings.ai).toEqual(DEFAULT_AI_PREFS)
    },
  )

  it('normalizes the untrusted settings.set IPC payload before any property access', async () => {
    expect(normalizeSettingsUpdatePayload(null)).toEqual({})
    expect(normalizeSettingsUpdatePayload(undefined)).toEqual({})
    expect(normalizeSettingsUpdatePayload([])).toEqual({})
    expect(normalizeSettingsUpdatePayload({ libraryPath: 'D:\\safe' })).toEqual({ libraryPath: 'D:\\safe' })
    await expect(updateSettings(normalizeSettingsUpdatePayload(null))).resolves.toMatchObject({
      model: 'deepseek-v4-flash',
      ai: DEFAULT_AI_PREFS,
    })
  })

  it('normalizes damaged fields independently without changing existing baseURL, model, or key state', async () => {
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(
      SETTINGS_FILE,
      JSON.stringify({
        baseUrl: 'https://legacy.example/v1',
        model: 'deepseek-chat',
        apiKeyEnc: Buffer.from('existing-key').toString('base64'),
        ai: {
          provider: 'custom',
          thinkingEnabled: 'yes',
          recapLength: 'detailed',
          trustedCustomOrigins: [
            'https://Example.com/v1',
            'https://example.com:443/other',
            'http://example.com:8080/path',
            'file:///tmp/nope',
            'https://user:secret@example.com',
          ],
          promptMode: { clean: 'custom', translate: 'broken', memory: 'custom' },
          customPrompts: { clean: '保留正文段落', memory: '   ', unexpected: 'ignore' },
        },
      }),
      'utf-8',
    )
    resetSettingsCacheForTests()

    const settings = await getSettings()
    expect(settings.baseUrl).toBe('https://legacy.example/v1')
    expect(settings.model).toBe('deepseek-chat')
    expect(settings.apiKeyConfigured).toBe(true)
    expect(settings.ai).toEqual({
      provider: 'custom',
      thinkingEnabled: true,
      recapLength: 'detailed',
      budgetWarningTokens: DEFAULT_AI_PREFS.budgetWarningTokens,
      trustedCustomOrigins: ['https://example.com', 'http://example.com:8080'],
      autoBookOverview: true,
      // 老配置文件里没有这个键（上面写入的 ai 对象就没它），必须被补成开启。
      verifyEvidenceAnswers: true,
      autoMonthlyTokenLimit: DEFAULT_AI_PREFS.autoMonthlyTokenLimit,
      autoGlobalMonthlyTokenLimit: DEFAULT_AI_PREFS.autoGlobalMonthlyTokenLimit,
      autoMonthlyImageLimit: DEFAULT_AI_PREFS.autoMonthlyImageLimit,
      autoTasksPaused: DEFAULT_AI_PREFS.autoTasksPaused,
      overviewModel: '',
      autoReadingFollow: false,
      followMaxChaptersPerRun: DEFAULT_AI_PREFS.followMaxChaptersPerRun,
      promptMode: {
        clean: 'custom',
        translate: 'builtin',
        chapterSummary: 'builtin',
        chapterNote: 'builtin',
        recap: 'builtin',
        memory: 'builtin',
        evidenceQa: 'builtin',
      },
      customPrompts: { clean: '保留正文段落' },
      tierSense: {
        enabled: false,
        baseUrl: '',
        difficultyEnabled: true,
        compressionEnabled: true,
        memoryDecideEnabled: true,
        compressionMinTokens: 6000,
        difficultyThreshold: 0.6,
      },
    })
  })

  it('merges nested prompt settings and persists normalized values across a simulated restart', async () => {
    const saved = await updateSettings({
      baseUrl: 'https://custom.example/api/v1',
      model: 'my-model',
      apiKey: 'secret-value',
      ai: {
        provider: 'custom',
        thinkingEnabled: false,
        recapLength: 'short',
        trustedCustomOrigins: ['https://custom.example/path', 'https://CUSTOM.example:443/other'],
        promptMode: { ...DEFAULT_AI_PREFS.promptMode, evidenceQa: 'custom' },
        customPrompts: { evidenceQa: '仅根据证据回答。' },
      },
    })

    expect(saved.ai).toMatchObject({
      provider: 'custom',
      thinkingEnabled: false,
      recapLength: 'short',
      trustedCustomOrigins: ['https://custom.example'],
      promptMode: { evidenceQa: 'custom' },
      customPrompts: { evidenceQa: '仅根据证据回答。' },
    })
    expect(saved.apiKeyConfigured).toBe(true)

    const raw = await readFile(SETTINGS_FILE, 'utf-8')
    expect(raw).not.toContain('secret-value')
    expect(JSON.parse(raw).model).toBe('my-model')

    resetSettingsCacheForTests()
    const restarted = await getSettings()
    expect(restarted.baseUrl).toBe('https://custom.example/api/v1')
    expect(restarted.model).toBe('my-model')
    expect(restarted.ai).toEqual(saved.ai)
  })

  it('normalizes trusted HTTP(S) origins and rejects credentials or unsupported protocols', () => {
    expect(normalizeCustomOrigin(' HTTPS://Example.COM:443/v1?q=1#x ')).toBe('https://example.com')
    expect(normalizeCustomOrigin('http://Example.COM:80/v1')).toBe('http://example.com')
    expect(normalizeCustomOrigin('https://example.com:8443/v1')).toBe('https://example.com:8443')
    expect(normalizeCustomOrigin('https://user:pass@example.com')).toBeNull()
    expect(normalizeCustomOrigin('file:///tmp/model')).toBeNull()
    expect(normalizeCustomOrigin('not a url')).toBeNull()
    expect(normalizeTrustedCustomOrigins(['https://a.example/x', 'https://A.example:443/y'])).toEqual([
      'https://a.example',
    ])
  })

  it('detects only the retired DeepSeek model names for explicit migration UI', () => {
    expect(isLegacyDeepSeekModel(' deepseek-chat ')).toBe(true)
    expect(isLegacyDeepSeekModel('DEEPSEEK-REASONER')).toBe(true)
    expect(isLegacyDeepSeekModel('deepseek-v4-flash')).toBe(false)
    expect(isLegacyDeepSeekModel('custom-chat')).toBe(false)
  })

  it('defaults a missing downloadPace to standard and rejects stored illegal values', async () => {
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(SETTINGS_FILE, JSON.stringify({ libraryPath: 'D:\\books' }), 'utf-8')
    resetSettingsCacheForTests()
    expect((await getSettings()).downloadPace).toBe('standard')

    for (const downloadPace of ['turbo', 1, null, '']) {
      await writeFile(SETTINGS_FILE, JSON.stringify({ downloadPace }), 'utf-8')
      resetSettingsCacheForTests()
      expect((await getSettings()).downloadPace).toBe('standard')
    }
  })

  it('persists a legal downloadPace and stores standard for an illegal write', async () => {
    const saved = await updateSettings({ downloadPace: 'fast' })
    expect(saved.downloadPace).toBe('fast')
    expect(JSON.parse(await readFile(SETTINGS_FILE, 'utf-8')).downloadPace).toBe('fast')
    resetSettingsCacheForTests()
    expect((await getSettings()).downloadPace).toBe('fast')

    const rejected = await updateSettings({ downloadPace: 'turbo' as 'fast' })
    expect(rejected.downloadPace).toBe('standard')
    expect(JSON.parse(await readFile(SETTINGS_FILE, 'utf-8')).downloadPace).toBe('standard')
    resetSettingsCacheForTests()
    expect((await getSettings()).downloadPace).toBe('standard')
  })

  it('returns independent default objects instead of sharing mutable arrays or maps', () => {
    const first = normalizeAiPrefs(undefined)
    first.trustedCustomOrigins.push('https://mutated.example')
    first.promptMode.clean = 'custom'
    first.customPrompts.clean = 'mutated'

    expect(normalizeAiPrefs(undefined)).toEqual(DEFAULT_AI_PREFS)
  })

  it('normalizes the per-request token reminder', () => {
    expect(normalizeAiPrefs({ budgetWarningTokens: 9000 }).budgetWarningTokens).toBe(9000)
    expect(normalizeAiPrefs({ budgetWarningTokens: 100 }).budgetWarningTokens).toBe(1000)
    expect(normalizeAiPrefs({ budgetWarningTokens: 100000 }).budgetWarningTokens).toBe(50000)
    expect(normalizeAiPrefs({ budgetWarningTokens: 'bad' }).budgetWarningTokens).toBe(DEFAULT_AI_PREFS.budgetWarningTokens)
  })

  /**
   * 非布尔一律回 true：被手改过的 settings.json、别的语言壳子传来的 'false' 字符串，
   * 都不该把核验静默关掉。只有真正的布尔 false 才算用户做了选择。
   */
  it('核验开关只认布尔值，缺字段与脏值一律按开启处理', () => {
    expect(normalizeAiPrefs(undefined).verifyEvidenceAnswers).toBe(true)
    expect(normalizeAiPrefs({}).verifyEvidenceAnswers).toBe(true)
    expect(normalizeAiPrefs({ verifyEvidenceAnswers: 'yes' }).verifyEvidenceAnswers).toBe(true)
    expect(normalizeAiPrefs({ verifyEvidenceAnswers: 'false' }).verifyEvidenceAnswers).toBe(true)
    expect(normalizeAiPrefs({ verifyEvidenceAnswers: 0 }).verifyEvidenceAnswers).toBe(true)
    expect(normalizeAiPrefs({ verifyEvidenceAnswers: 1 }).verifyEvidenceAnswers).toBe(true)
    expect(normalizeAiPrefs({ verifyEvidenceAnswers: null }).verifyEvidenceAnswers).toBe(true)
    expect(normalizeAiPrefs({ verifyEvidenceAnswers: false }).verifyEvidenceAnswers).toBe(false)
  })
})

describe('代理设置持久化', () => {
  it('默认直连：老 settings.json 没有 proxy 字段时也不改变网络行为', async () => {
    resetSettingsCacheForTests()
    const settings = await getSettings()
    expect(settings.proxy?.mode).toBe('off')
    expect(settings.proxy?.host).toBe('')
  })

  it('保存后落盘，重启仍生效', async () => {
    await updateSettings({
      proxy: { mode: 'manual', protocol: 'socks5', host: '127.0.0.1', port: 1080, username: 'u', bypass: 'localhost' },
    })
    resetSettingsCacheForTests()
    const settings = await getSettings()
    expect(settings.proxy?.mode).toBe('manual')
    expect(settings.proxy?.protocol).toBe('socks5')
    expect(settings.proxy?.host).toBe('127.0.0.1')
    expect(settings.proxy?.port).toBe(1080)
    expect(settings.proxy?.bypass).toBe('localhost')
  })

  it('部分更新不清掉其它字段', async () => {
    await updateSettings({ proxy: { mode: 'manual', host: '10.0.0.1', port: 8080, username: 'keep' } })
    await updateSettings({ proxy: { port: 9090 } })
    resetSettingsCacheForTests()
    const settings = await getSettings()
    expect(settings.proxy?.host).toBe('10.0.0.1')
    expect(settings.proxy?.username).toBe('keep')
    expect(settings.proxy?.port).toBe(9090)
  })

  it('代理密码加密保存，只回布尔值，绝不回明文', async () => {
    await updateSettings({ proxyPassword: 's3cret-pass' })
    resetSettingsCacheForTests()
    const settings = await getSettings()
    expect(settings.proxy?.passwordConfigured).toBe(true)
    expect(JSON.stringify(settings)).not.toContain('s3cret-pass')
    expect(await getProxyPassword()).toBe('s3cret-pass')
  })

  it('空串清除已保存的代理密码', async () => {
    await updateSettings({ proxyPassword: 's3cret-pass' })
    await updateSettings({ proxyPassword: '' })
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.passwordConfigured).toBe(false)
    expect(await getProxyPassword()).toBe('')
  })

  it('渲染层伪造 passwordConfigured 无效', async () => {
    await updateSettings({ proxy: { mode: 'manual', host: '1.2.3.4', port: 1 } })
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.passwordConfigured).toBe(false)
  })

  it('订阅地址加密落盘：文件里无明文，getSettings 仍回给渲染端', async () => {
    const url = 'https://sub.example/link?token=secret-token'
    await updateSettings({ proxy: { mode: 'subscription', subscriptionUrl: url } })
    const onDisk = await readFile(SETTINGS_FILE, 'utf8')
    expect(onDisk).not.toContain('secret-token')
    expect(onDisk).not.toContain(url)
    const raw = JSON.parse(onDisk) as Record<string, unknown>
    expect(typeof raw.proxySubscriptionUrlEnc).toBe('string')
    expect((raw.proxy as Record<string, unknown>).subscriptionUrl).toBe('')
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.subscriptionUrl).toBe(url)
  })

  it('只改 nodeIndex 的保存不清掉订阅地址；显式空串才清除', async () => {
    const url = 'https://sub.example/link?token=keep-me'
    await updateSettings({ proxy: { mode: 'subscription', subscriptionUrl: url } })
    await updateSettings({ proxy: { nodeIndex: 2 } })
    resetSettingsCacheForTests()
    const kept = await getSettings()
    expect(kept.proxy?.subscriptionUrl).toBe(url)
    expect(kept.proxy?.nodeIndex).toBe(2)
    await updateSettings({ proxy: { subscriptionUrl: '' } })
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.subscriptionUrl).toBe('')
    expect(await readFile(SETTINGS_FILE, 'utf8')).not.toContain('proxySubscriptionUrlEnc')
  })

  it('旧明文订阅地址读到即迁移：落盘变密文且能读回', async () => {
    const url = 'https://sub.example/legacy?token=old-plain'
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(
      SETTINGS_FILE,
      JSON.stringify({ proxy: { mode: 'subscription', subscriptionUrl: url, nodeIndex: 1 } }),
      'utf8',
    )
    resetSettingsCacheForTests()
    const settings = await getSettings()
    expect(settings.proxy?.subscriptionUrl).toBe(url)
    expect(settings.proxy?.nodeIndex).toBe(1)
    const onDisk = await readFile(SETTINGS_FILE, 'utf8')
    expect(onDisk).not.toContain('old-plain')
    expect(JSON.parse(onDisk).proxySubscriptionUrlEnc).toBeTruthy()
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.subscriptionUrl).toBe(url)
  })

  it('密钥库不可用时旧明文不迁移也不丢：仍能读回地址', async () => {
    const url = 'https://sub.example/legacy?token=still-plain'
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(
      SETTINGS_FILE,
      JSON.stringify({ proxy: { mode: 'subscription', subscriptionUrl: url } }),
      'utf8',
    )
    ss.available = false
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.subscriptionUrl).toBe(url)
    // 迁移没做成就不许改文件：明文原样保留，等密钥库恢复后下次启动再迁
    expect(await readFile(SETTINGS_FILE, 'utf8')).toContain('still-plain')
    ss.available = true
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.subscriptionUrl).toBe(url)
    expect(await readFile(SETTINGS_FILE, 'utf8')).not.toContain('still-plain')
  })
})

describe('订阅迁移遇坏密文', () => {
  it('已有密文解不开时用明文重新加密，不丢地址', async () => {
    const url = 'https://sub.example/legacy?k=onlycopy'
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(
      SETTINGS_FILE,
      JSON.stringify({
        proxy: { mode: 'subscription', subscriptionUrl: url },
        proxySubscriptionUrlEnc: Buffer.from('cipher-from-other-machine').toString('base64'),
      }),
      'utf8',
    )
    // 模拟换机/密钥库重置：旧密文解不开，但加密本身可用。
    ss.decryptFails = true
    resetSettingsCacheForTests()
    await getSettings()
    const onDisk = await readFile(SETTINGS_FILE, 'utf8')
    expect(onDisk).not.toContain('onlycopy')
    expect(JSON.parse(onDisk).proxy.subscriptionUrl).toBeUndefined()
    // 密钥库恢复后能读回原地址：明文已被重新加密而不是被清掉。
    ss.decryptFails = false
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.subscriptionUrl).toBe(url)
  })

  it('已有密文解得开时明文只是残留：清明文、保留密文地址', async () => {
    const kept = 'https://sub.example/current?k=current1'
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(
      SETTINGS_FILE,
      JSON.stringify({
        proxy: { mode: 'subscription', subscriptionUrl: 'https://sub.example/stale?k=staleplain' },
        proxySubscriptionUrlEnc: Buffer.from(kept).toString('base64'),
      }),
      'utf8',
    )
    resetSettingsCacheForTests()
    expect((await getSettings()).proxy?.subscriptionUrl).toBe(kept)
    const onDisk = await readFile(SETTINGS_FILE, 'utf8')
    expect(onDisk).not.toContain('staleplain')
    expect(JSON.parse(onDisk).proxySubscriptionUrlEnc).toBe(Buffer.from(kept).toString('base64'))
  })
})

describe('cover generation prefs', () => {
  it('fills defaults and keeps the current value when a field is illegal', async () => {
    expect((await getSettings()).coverGen).toEqual(DEFAULT_COVER_GEN_PREFS)

    await updateSettings({ coverGen: { model: '  flux-1.1-pro  ', size: '999x999', style: '' } })
    let settings = await getSettings()
    expect(settings.coverGen?.model).toBe('flux-1.1-pro')
    // 非法尺寸不回退默认值，而是保留当前有效值：改模型时不该把已选的尺寸打回默认
    expect(settings.coverGen?.size).toBe(DEFAULT_COVER_GEN_PREFS.size)
    expect(settings.coverGen?.style).toBe(DEFAULT_COVER_GEN_PREFS.style)

    await updateSettings({ coverGen: { enabled: false, size: '1024x1024', style: '  冷色调  ' } })
    settings = await getSettings()
    expect(settings.coverGen).toMatchObject({
      enabled: false,
      autoOnImport: DEFAULT_COVER_GEN_PREFS.autoOnImport,
      model: 'flux-1.1-pro',
      size: '1024x1024',
      style: '冷色调',
    })
  })

  it('accepts only whitelisted sizes and clamps overlong text', async () => {
    await updateSettings({
      coverGen: { size: '768x1024', model: 'm'.repeat(300), style: 's'.repeat(500) },
    })
    const prefs = (await getSettings()).coverGen!
    expect(prefs.size).toBe('768x1024')
    expect(prefs.model).toHaveLength(100)
    expect(prefs.style).toHaveLength(200)

    await updateSettings({ coverGen: { size: 'huge' } })
    expect((await getSettings()).coverGen?.size).toBe('768x1024')
  })
  it('stores a dedicated image endpoint and its own key without leaking the key', async () => {
    await updateSettings({
      coverGen: { baseUrl: '  https://api.agnes-ai.cn/v1/  ' },
      coverGenApiKey: 'img-secret-key',
    })
    const settings = await getSettings()
    expect(settings.coverGen?.baseUrl).toBe('https://api.agnes-ai.cn/v1')
    expect(settings.coverGenKeyConfigured).toBe(true)
    expect(JSON.stringify(settings)).not.toContain('img-secret-key')
    expect(await readFile(SETTINGS_FILE, 'utf8')).not.toContain('img-secret-key')
    expect(await getCoverGenApiKey()).toBe('img-secret-key')

    // 非法地址不当成新配置：保留上一次的有效值
    await updateSettings({ coverGen: { baseUrl: 'ftp://nope' } })
    expect((await getSettings()).coverGen?.baseUrl).toBe('')
    await updateSettings({ coverGenApiKey: '' })
    expect((await getSettings()).coverGenKeyConfigured).toBe(false)
  })
})

describe('normalizeReaderPrefs 排版扩展字段（P4）', () => {
  it('页边距只认三档，缺省 standard', () => {
    expect(normalizeReaderPrefs(undefined).pageMargin).toBe('normal')
    expect(normalizeReaderPrefs({ pageMargin: 'wide' }).pageMargin).toBe('wide')
    expect(normalizeReaderPrefs({ pageMargin: 'huge' }).pageMargin).toBe('normal')
  })

  it('文字间距夹紧 0–6 并归到 0.5 步进', () => {
    expect(normalizeReaderPrefs({ letterSpacing: 2.5 }).letterSpacing).toBe(2.5)
    expect(normalizeReaderPrefs({ letterSpacing: 2.3 }).letterSpacing).toBe(2.5)
    expect(normalizeReaderPrefs({ letterSpacing: -3 }).letterSpacing).toBe(0)
    expect(normalizeReaderPrefs({ letterSpacing: 99 }).letterSpacing).toBe(6)
  })

  it('自定义背景只收合法的纯色或图片文件名，其余丢弃', () => {
    expect(normalizeReaderPrefs({ customBackground: { kind: 'color', color: '#aabbcc' } }).customBackground).toEqual({
      kind: 'color', color: '#aabbcc',
    })
    expect(normalizeReaderPrefs({ customBackground: { kind: 'image', image: 'paper.webp' } }).customBackground).toEqual({
      kind: 'image', image: 'paper.webp',
    })
    expect(normalizeReaderPrefs({ customBackground: { kind: 'color', color: 'red' } }).customBackground).toBeUndefined()
    expect(normalizeReaderPrefs({ customBackground: { kind: 'image', image: '../etc/passwd' } }).customBackground).toBeUndefined()
    expect(normalizeReaderPrefs({ customBackground: 'broken' }).customBackground).toBeUndefined()
  })

  it('自定义字体文件名走安全名单', () => {
    expect(normalizeReaderPrefs({ customFontName: 'My-Font_1.otf' }).customFontName).toBe('My-Font_1.otf')
    expect(normalizeReaderPrefs({ customFontName: '../evil.ttf' }).customFontName).toBeUndefined()
    expect(normalizeReaderPrefs({ customFontName: 42 }).customFontName).toBeUndefined()
  })
})

describe('云同步额外范围（Settings.sync）', () => {
  it('缺省三项都开，合法 false 保留，非法值逐项回退', async () => {
    const { normalizeSyncScopePrefs } = await import('./settings')
    const { DEFAULT_SYNC_SCOPE_PREFS } = await import('../shared/types')
    expect(normalizeSyncScopePrefs(undefined)).toEqual({ progress: true, bookmarks: true, annotations: true })
    expect(DEFAULT_SYNC_SCOPE_PREFS).toEqual({ progress: true, bookmarks: true, annotations: true })
    expect(normalizeSyncScopePrefs({ progress: false, bookmarks: 'no', annotations: 0 })).toEqual({
      progress: false,
      bookmarks: true,
      annotations: true,
    })
  })

  it('getSettings 补齐 sync，updateSettings 只改提交的开关并落盘', async () => {
    expect((await getSettings()).sync).toEqual({ progress: true, bookmarks: true, annotations: true })
    await updateSettings({ sync: { bookmarks: false } })
    expect((await getSettings()).sync).toEqual({ progress: true, bookmarks: false, annotations: true })
    await updateSettings({ sync: { progress: false, annotations: false } })
    expect((await getSettings()).sync).toEqual({ progress: false, bookmarks: false, annotations: false })
    // 非法值不覆盖已有开关
    await updateSettings({ sync: { bookmarks: 'yes' } as never })
    expect((await getSettings()).sync).toEqual({ progress: false, bookmarks: false, annotations: false })
    const disk = JSON.parse(await readFile(SETTINGS_FILE, 'utf-8'))
    expect(disk.sync).toEqual({ progress: false, bookmarks: false, annotations: false })
  })

  it('并发 updateSettings 串行执行，不互相覆盖', async () => {
    await Promise.all([
      updateSettings({ model: 'model-a' }),
      updateSettings({ downloadPace: 'fast' }),
      updateSettings({ reader: { fontSize: 20 } as never }),
      updateSettings({ autoBackup: { lastError: '并发记录' } }),
    ])
    const settings = await getSettings()
    expect(settings.model).toBe('model-a')
    expect(settings.downloadPace).toBe('fast')
    expect(settings.reader.fontSize).toBe(20)
    expect(settings.autoBackup?.lastError).toBe('并发记录')
  })

  it('settings.json 损坏时隔离保留，保存写新文件不覆盖原内容', async () => {
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(SETTINGS_FILE, '{"apiKeyEnc":"cipher",')
    resetSettingsCacheForTests()
    const settings = await getSettings()
    expect(settings.apiKeyConfigured).toBe(false)
    const names = await import('node:fs/promises').then(({ readdir }) => readdir(TEST_DIR))
    const quarantined = names.find((name) => name.startsWith('settings.json.corrupt-'))
    expect(quarantined).toBeTruthy()
    await updateSettings({ model: 'fresh-model' })
    expect(await readFile(`${TEST_DIR}/${quarantined}`, 'utf8')).toContain('cipher')
    expect((await getSettings()).model).toBe('fresh-model')
  })

  it('settings.json 形状损坏（数组）同样隔离保留，不静默按空覆盖', async () => {
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(SETTINGS_FILE, '["apiKeyEnc-cipher"]')
    resetSettingsCacheForTests()
    const settings = await getSettings()
    expect(settings.apiKeyConfigured).toBe(false)
    const names = await import('node:fs/promises').then(({ readdir }) => readdir(TEST_DIR))
    const quarantined = names.find((name) => name.startsWith('settings.json.corrupt-'))
    expect(quarantined).toBeTruthy()
    expect(await readFile(`${TEST_DIR}/${quarantined}`, 'utf8')).toContain('apiKeyEnc-cipher')
  })
})

describe('settings loadRaw 单飞与迁移队列', () => {
  it('并发读与保存不互相覆盖，订阅迁移不抹掉并发字段', async () => {
    await mkdir(TEST_DIR, { recursive: true })
    await writeFile(SETTINGS_FILE, JSON.stringify({
      model: 'old-model',
      proxy: { subscriptionUrl: 'https://sub.example/token' },
    }))
    resetSettingsCacheForTests()
    const [settings] = await Promise.all([
      getSettings(),
      updateSettings({ model: 'new-model' }),
      getSettings(),
    ])
    expect(settings).toBeTruthy()
    const after = await getSettings()
    expect(after.model).toBe('new-model')
    expect(after.proxy?.subscriptionUrl).toBe('https://sub.example/token')
    const onDisk = JSON.parse(await readFile(SETTINGS_FILE, 'utf8')) as Record<string, unknown>
    expect(onDisk.model).toBe('new-model')
    expect(JSON.stringify(onDisk.proxy)).not.toContain('sub.example')
  })
})
