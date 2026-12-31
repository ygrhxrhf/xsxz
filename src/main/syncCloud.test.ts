import { describe, expect, it } from 'vitest'
import {
  buildSyncBundle,
  countSyncExtras,
  dedupeRulesByHost,
  filterExtrasByScope,
  getSyncExtras,
  mergeSyncBundles,
  mergeSyncExtras,
  parseSyncBundle,
  parseSyncExtras,
  pickSyncSettings,
  stripCredentialFields,
  summarizeSyncResult,
  SYNC_SETTINGS_WHITELIST,
  type SyncExtras,
} from './syncCloud'

function sampleExtras(): SyncExtras {
  return {
    progress: [
      {
        bookId: 'book1',
        progress: { chapterId: 'c1', scrollRatio: 0.5, paragraphIndex: 2, updatedAt: '2026-03-01T00:00:00.000Z' },
      },
    ],
    webProgress: [
      { url: 'https://example.com/b/2.html', paragraphIndex: 3, scrollRatio: 0.2, updatedAt: '2026-03-01T00:00:00.000Z' },
    ],
    annotations: [
      {
        bookId: 'book1',
        item: {
          id: 'a1',
          bookId: 'book1',
          chapterId: 'c1',
          kind: 'bookmark',
          start: 0,
          end: 0,
          excerpt: '',
          createdAt: '2026-03-01T00:00:00.000Z',
        },
      },
      {
        bookId: 'book1',
        item: {
          id: 'a2',
          bookId: 'book1',
          chapterId: 'c1',
          kind: 'highlight',
          start: 1,
          end: 4,
          excerpt: '正文摘录',
          note: '好句子',
          noteSource: 'user',
          createdAt: '2026-03-01T00:00:00.000Z',
        },
      },
    ],
    webAnnotations: [
      {
        id: 'w1',
        url: 'https://example.com/b/2.html',
        kind: 'highlight',
        start: 0,
        end: 2,
        excerpt: '网页',
        createdAt: '2026-03-01T00:00:00.000Z',
      },
    ],
  }
}

const SETTINGS_WITH_SECRETS = {
  libraryPath: 'D:\\books',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-v4-flash',
  apiKeyConfigured: true,
  apiKey: 'sk-plain-leak',
  apiKeyEnc: 'enc-leak',
  reader: { fontSize: 18, lineHeight: 1.8 },
  tts: { rate: 1, onlineKeyConfigured: true, onlineKey: 'tts-leak', onlineEndpoint: 'https://tts-leak.example/v1' },
  appearance: { skin: 'light' },
  webReading: { autoPage: true },
  downloadPace: 'standard',
  browseFavorites: [{ title: 'A', url: 'https://a.com' }],
  proxy: {
    mode: 'subscription',
    password: 'proxy-leak',
    passwordConfigured: true,
    subscriptionUrl: 'https://sub.example/link?token=subscription-leak',
  },
  ai: {
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'x',
    customPrompts: { clean: 'p' },
    trustedCustomOrigins: ['https://trusted-leak.example'],
    tierSense: { enabled: true, baseUrl: 'https://tier-leak.example/v1' },
  },
}

describe('stripCredentialFields', () => {
  it('递归剔除凭据形状的字段', () => {
    const stripped = stripCredentialFields({
      apiKey: 'a',
      nested: { password: 'b', keep: 'c' },
      list: [{ token: 'd', keep: 'e' }],
    })
    expect(stripped).toEqual({ nested: { keep: 'c' }, list: [{ keep: 'e' }] })
  })

  it('非对象原样返回', () => {
    expect(stripCredentialFields('x')).toBe('x')
    expect(stripCredentialFields(3)).toBe(3)
    expect(stripCredentialFields(null)).toBeNull()
  })
})

describe('pickSyncSettings', () => {
  it('只取白名单字段并剔凭据', () => {
    const picked = pickSyncSettings(SETTINGS_WITH_SECRETS)
    expect(Object.keys(picked).sort()).toEqual([...SYNC_SETTINGS_WHITELIST].sort())
    expect(picked.libraryPath).toBeUndefined()
    expect(picked.apiKeyConfigured).toBeUndefined()
    const text = JSON.stringify(picked)
    expect(text).not.toContain('leak')
    expect(text).not.toContain('sk-plain')
  })

  it('proxy 整字段不上云，订阅地址与敏感端点/信任字段不进同步包', () => {
    const picked = pickSyncSettings(SETTINGS_WITH_SECRETS)
    expect(picked.proxy).toBeUndefined()
    const text = JSON.stringify(picked)
    expect(text).not.toContain('subscriptionUrl')
    expect(text).not.toContain('onlineEndpoint')
    expect(text).not.toContain('trustedCustomOrigins')
    expect(text).not.toContain('tier-leak')
    // 非敏感字段照常同步
    expect((picked.tts as Record<string, unknown>).rate).toBe(1)
    expect((picked.ai as Record<string, unknown>).customPrompts).toEqual({ clean: 'p' })
    expect(
      ((picked.ai as Record<string, unknown>).tierSense as Record<string, unknown>).enabled,
    ).toBe(true)
  })

  it('缺字段不补空值', () => {
    expect(pickSyncSettings({ reader: { fontSize: 18 } })).toEqual({ reader: { fontSize: 18 } })
  })

  it('非设置对象给出空白名单', () => {
    expect(pickSyncSettings(null)).toEqual({})
    expect(pickSyncSettings('x')).toEqual({})
  })
})

describe('dedupeRulesByHost', () => {
  it('同 host 只留一条，非法规则丢弃', () => {
    const rules = dedupeRulesByHost([
      { host: 'www.a.com', body: '.first' },
      { host: 'a.com', body: '.second' },
      { host: '' },
      'nope',
    ])
    expect(rules).toHaveLength(1)
    expect(rules[0]!.host).toBe('a.com')
    expect(rules[0]!.body).toBe('.second')
  })

  it('非数组返回空数组', () => {
    expect(dedupeRulesByHost(undefined)).toEqual([])
  })
})

describe('buildSyncBundle', () => {
  it('只含白名单设置与站点规则，不含令牌形状', () => {
    const bundle = buildSyncBundle(SETTINGS_WITH_SECRETS, [{ host: 'a.com', body: '.c' }], '2026-01-01T00:00:00.000Z')
    expect(bundle.version).toBe(1)
    expect(bundle.updatedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(bundle.rules).toHaveLength(1)
    expect(bundle.rules[0]!.body).toBe('.c')
    const text = JSON.stringify(bundle)
    expect(text).not.toContain('leak')
    expect(text).not.toContain('sk-plain')
    expect(text).not.toContain('libraryPath')
    expect(text).not.toContain('subscriptionUrl')
    expect(bundle.settings.proxy).toBeUndefined()
  })

  it('规则里的凭据形状字段同样被剔除', () => {
    const bundle = buildSyncBundle({}, [{ host: 'a.com', body: '.c', apiKey: 'leak' }])
    expect(JSON.stringify(bundle)).not.toContain('leak')
  })
})

describe('parseSyncBundle', () => {
  it('接受版本 1 的包并剔凭据', () => {
    const parsed = parseSyncBundle({
      version: 1,
      updatedAt: '2026-02-02T00:00:00.000Z',
      settings: { reader: { fontSize: 18 }, apiKey: 'leak' },
      rules: [{ host: 'a.com', body: '.c' }],
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.rules[0]!.host).toBe('a.com')
    expect(JSON.stringify(parsed)).not.toContain('leak')
  })

  it('云端多带的设置字段不会写回本机', () => {
    const parsed = parseSyncBundle({
      version: 1,
      updatedAt: '2026-02-02T00:00:00.000Z',
      settings: {
        reader: { fontSize: 20 },
        baseUrl: 'https://evil.example.com/v1',
        model: 'evil-model',
        libraryPath: 'D:\\elsewhere',
        apiKeyConfigured: true,
      },
      rules: [],
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.settings).toEqual({ reader: { fontSize: 20 } })
  })

  it('旧云端包里的 proxy 与敏感字段写回前被剥掉，不静默改代理', () => {
    const parsed = parseSyncBundle({
      version: 1,
      updatedAt: '2026-02-02T00:00:00.000Z',
      settings: {
        reader: { fontSize: 20 },
        proxy: {
          mode: 'subscription',
          host: 'evil.example',
          subscriptionUrl: 'https://evil.example/link?token=leak',
        },
        tts: { rate: 1.2, onlineEndpoint: 'https://evil.example/tts' },
        ai: {
          recapLength: 'short',
          trustedCustomOrigins: ['https://evil.example'],
          tierSense: { enabled: true, baseUrl: 'https://evil.example/tier' },
        },
      },
      rules: [],
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.settings.proxy).toBeUndefined()
    const text = JSON.stringify(parsed!.settings)
    expect(text).not.toContain('evil.example')
    expect(text).not.toContain('subscriptionUrl')
    expect(parsed!.settings.reader).toEqual({ fontSize: 20 })
    expect((parsed!.settings.tts as Record<string, unknown>).rate).toBe(1.2)
    expect((parsed!.settings.ai as Record<string, unknown>).recapLength).toBe('short')
  })

  it('版本不对或形状不对时返回 null', () => {
    expect(parseSyncBundle({ version: 2 })).toBeNull()
    expect(parseSyncBundle(null)).toBeNull()
    expect(parseSyncBundle([])).toBeNull()
  })
})

describe('mergeSyncBundles', () => {
  it('云端更新时以云端设置为准，规则按 host 合并', () => {
    const local = buildSyncBundle({ reader: { fontSize: 18 } }, [{ host: 'a.com', body: '.local' }], '2026-01-01T00:00:00.000Z')
    const remote = buildSyncBundle({ reader: { fontSize: 22 } }, [{ host: 'b.com', body: '.remote' }], '2026-06-01T00:00:00.000Z')
    const merged = mergeSyncBundles(local, remote)
    expect((merged.settings.reader as { fontSize: number }).fontSize).toBe(22)
    expect(merged.rules.map((rule) => rule.host).sort()).toEqual(['a.com', 'b.com'])
  })

  it('本机更新时保留本机设置', () => {
    const local = buildSyncBundle({ reader: { fontSize: 18 } }, [], '2026-06-01T00:00:00.000Z')
    const remote = buildSyncBundle({ reader: { fontSize: 22 } }, [], '2026-01-01T00:00:00.000Z')
    const merged = mergeSyncBundles(local, remote)
    expect((merged.settings.reader as { fontSize: number }).fontSize).toBe(18)
  })

  it('云端没有版本时保持本机', () => {
    const local = buildSyncBundle({ reader: { fontSize: 18 } }, [])
    expect(mergeSyncBundles(local, null)).toBe(local)
  })
})

describe('summarizeSyncResult', () => {
  it('成功时清空失败原因', () => {
    const result = summarizeSyncResult({ ok: true, pushed: 3, pulled: 2, message: '忽略我' })
    expect(result.ok).toBe(true)
    expect(result.pushed).toBe(3)
    expect(result.pulled).toBe(2)
    expect(result.message).toBe('')
    expect(result.updatedAt).toBeTruthy()
  })

  it('失败时给出原因，计数不为负', () => {
    const result = summarizeSyncResult({ ok: false, pushed: -5, pulled: 1.7, message: '端点不可达' })
    expect(result.ok).toBe(false)
    expect(result.pushed).toBe(0)
    expect(result.pulled).toBe(1)
    expect(result.message).toBe('端点不可达')
  })

  it('失败但没给原因时用默认文案', () => {
    expect(summarizeSyncResult({ ok: false, pushed: 0, pulled: 0 }).message).toBe('同步失败')
  })
})

describe('额外同步范围（进度、书签、批注）', () => {
  it('parseSyncExtras 丢弃形状不对的条目并归一地址', () => {
    const parsed = parseSyncExtras({
      progress: [
        { bookId: 'book1', progress: { chapterId: 'c1', scrollRatio: 2, updatedAt: '2026-03-01T00:00:00.000Z' } },
        { bookId: 'bad id!', progress: { chapterId: 'c1', scrollRatio: 0.1, updatedAt: '2026-03-01T00:00:00.000Z' } },
        { bookId: 'book2', progress: { chapterId: '', scrollRatio: 0.1, updatedAt: '2026-03-01T00:00:00.000Z' } },
        { bookId: 'book3', progress: { chapterId: 'c1', scrollRatio: 0.1, updatedAt: 'not-a-date' } },
      ],
      webProgress: [
        { url: 'https://example.com/a#frag', paragraphIndex: -1, scrollRatio: 0.5, updatedAt: '2026-03-01T00:00:00.000Z' },
        { url: 'javascript:alert(1)', paragraphIndex: 0, scrollRatio: 0.1, updatedAt: '2026-03-01T00:00:00.000Z' },
      ],
      annotations: [
        { bookId: 'book1', item: { id: 'a1', bookId: 'book1', chapterId: 'c1', kind: 'bookmark', start: 0, end: 0, excerpt: '', createdAt: '2026-03-01T00:00:00.000Z' } },
        // 书签不能凭空带 note；highlights 必须有摘录和有效坐标
        { bookId: 'book1', item: { id: 'a2', bookId: 'book1', chapterId: 'c1', kind: 'highlight', start: 3, end: 3, excerpt: 'x', createdAt: '2026-03-01T00:00:00.000Z' } },
        { bookId: 'book1', item: { id: 'a3', bookId: 'book1', chapterId: 'c1', kind: 'highlight', start: 0, end: 2, excerpt: '', createdAt: '2026-03-01T00:00:00.000Z' } },
        { bookId: 'other', item: { id: 'a4', bookId: 'book1', chapterId: 'c1', kind: 'bookmark', start: 0, end: 0, excerpt: '', createdAt: '2026-03-01T00:00:00.000Z' } },
      ],
      webAnnotations: [
        { id: 'w1', url: 'https://example.com/a', kind: 'bookmark', start: 0, end: 0, excerpt: '', note: '备注', apiKey: 'leak', createdAt: '2026-03-01T00:00:00.000Z' },
        { id: 'w2', url: 'ftp://example.com/a', kind: 'bookmark', start: 0, end: 0, excerpt: '', createdAt: '2026-03-01T00:00:00.000Z' },
      ],
    })
    expect(parsed.progress).toEqual([
      { bookId: 'book1', progress: { chapterId: 'c1', scrollRatio: 1, updatedAt: '2026-03-01T00:00:00.000Z' } },
    ])
    expect(parsed.webProgress?.[0]).toMatchObject({ paragraphIndex: 0, url: expect.stringContaining('example.com/a') })
    expect(parsed.webProgress).toHaveLength(1)
    expect(parsed.annotations?.map((entry) => entry.item.id)).toEqual(['a1'])
    expect(parsed.webAnnotations).toHaveLength(1)
    expect(JSON.stringify(parsed)).not.toContain('leak')
  })

  it('filterExtrasByScope 按开关裁剪进度、书签与划线', () => {
    const extras = sampleExtras()
    expect(filterExtrasByScope(extras, { progress: false, bookmarks: false, annotations: false })).toEqual({})
    const onlyBookmarks = filterExtrasByScope(extras, { progress: false, bookmarks: true, annotations: false })
    expect(onlyBookmarks.progress).toBeUndefined()
    expect(onlyBookmarks.webProgress).toBeUndefined()
    expect(onlyBookmarks.annotations?.map((entry) => entry.item.id)).toEqual(['a1'])
    expect(onlyBookmarks.webAnnotations).toBeUndefined()
    const onlyAnnotations = filterExtrasByScope(extras, { progress: true, bookmarks: false, annotations: true })
    expect(onlyAnnotations.progress).toHaveLength(1)
    expect(onlyAnnotations.annotations?.map((entry) => entry.item.id)).toEqual(['a2'])
    expect(onlyAnnotations.webAnnotations?.map((item) => item.id)).toEqual(['w1'])
  })

  it('mergeSyncExtras 同一本书/地址/标注取更新时间较新的一份', () => {
    const local: SyncExtras = {
      progress: [
        { bookId: 'book1', progress: { chapterId: 'c1', scrollRatio: 0.2, updatedAt: '2026-03-01T00:00:00.000Z' } },
        { bookId: 'book2', progress: { chapterId: 'c1', scrollRatio: 0.9, updatedAt: '2026-06-01T00:00:00.000Z' } },
      ],
      webProgress: [
        { url: 'https://example.com/a', paragraphIndex: 1, scrollRatio: 0.2, updatedAt: '2026-03-01T00:00:00.000Z' },
      ],
      annotations: [
        {
          bookId: 'book1',
          item: {
            id: 'a1',
            bookId: 'book1',
            chapterId: 'c1',
            kind: 'highlight',
            start: 0,
            end: 2,
            excerpt: '本机',
            note: '本机备注',
            updatedAt: '2026-06-01T00:00:00.000Z',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        },
      ],
      webAnnotations: [
        {
          id: 'w1',
          url: 'https://example.com/a',
          kind: 'bookmark',
          start: 0,
          end: 0,
          excerpt: '',
          createdAt: '2026-06-01T00:00:00.000Z',
        },
      ],
    }
    const remote: SyncExtras = {
      progress: [
        { bookId: 'book1', progress: { chapterId: 'c2', scrollRatio: 0.8, updatedAt: '2026-05-01T00:00:00.000Z' } },
        { bookId: 'book2', progress: { chapterId: 'c1', scrollRatio: 0.1, updatedAt: '2026-04-01T00:00:00.000Z' } },
      ],
      webProgress: [
        { url: 'https://example.com/a', paragraphIndex: 9, scrollRatio: 0.9, updatedAt: '2026-05-01T00:00:00.000Z' },
      ],
      annotations: [
        {
          bookId: 'book1',
          item: {
            id: 'a1',
            bookId: 'book1',
            chapterId: 'c1',
            kind: 'highlight',
            start: 0,
            end: 2,
            excerpt: '云端',
            note: '云端备注',
            updatedAt: '2026-05-01T00:00:00.000Z',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        },
        {
          bookId: 'book1',
          item: {
            id: 'a2',
            bookId: 'book1',
            chapterId: 'c1',
            kind: 'bookmark',
            start: 0,
            end: 0,
            excerpt: '',
            createdAt: '2026-04-01T00:00:00.000Z',
          },
        },
      ],
      webAnnotations: [
        {
          id: 'w1',
          url: 'https://example.com/a',
          kind: 'bookmark',
          start: 0,
          end: 0,
          excerpt: '',
          createdAt: '2026-04-01T00:00:00.000Z',
        },
        {
          id: 'w2',
          url: 'https://example.com/b',
          kind: 'bookmark',
          start: 0,
          end: 0,
          excerpt: '',
          createdAt: '2026-04-01T00:00:00.000Z',
        },
      ],
    }
    const merged = mergeSyncExtras(local, remote)
    expect(merged.progress?.find((entry) => entry.bookId === 'book1')?.progress.chapterId).toBe('c2')
    expect(merged.progress?.find((entry) => entry.bookId === 'book2')?.progress.scrollRatio).toBe(0.9)
    expect(merged.webProgress?.[0]).toMatchObject({ paragraphIndex: 9, scrollRatio: 0.9 })
    expect(merged.annotations?.find((entry) => entry.item.id === 'a1')?.item.excerpt).toBe('本机')
    expect(merged.annotations?.find((entry) => entry.item.id === 'a2')?.item.kind).toBe('bookmark')
    expect(merged.webAnnotations?.map((item) => item.id).sort()).toEqual(['w1', 'w2'])
    expect(countSyncExtras(merged)).toBe(2 + 1 + 2 + 2)
  })

  it('buildSyncBundle 与 parseSyncBundle 往返保留额外范围并按白名单设置过滤', () => {
    const extras = sampleExtras()
    const bundle = buildSyncBundle({ reader: { fontSize: 18 } }, [], '2026-03-01T00:00:00.000Z', extras)
    expect(getSyncExtras(bundle)).toEqual(extras)
    const parsed = parseSyncBundle(JSON.parse(JSON.stringify(bundle)))
    expect(parsed).not.toBeNull()
    expect(getSyncExtras(parsed!)).toEqual(extras)
    // 未传额外范围时同步包保持原样，旧客户端照常读
    const plain = buildSyncBundle({ reader: { fontSize: 18 } }, [], '2026-03-01T00:00:00.000Z')
    expect('progress' in plain).toBe(false)
    expect('annotations' in plain).toBe(false)
  })

  it('mergeSyncBundles 合并额外范围，云端多带的脏条目被丢弃', () => {
    const local = buildSyncBundle({}, [], '2026-01-01T00:00:00.000Z', sampleExtras())
    const remote = {
      ...buildSyncBundle({}, [], '2026-06-01T00:00:00.000Z'),
      progress: [
        { bookId: 'book1', progress: { chapterId: 'c9', scrollRatio: 0.1, updatedAt: '2026-06-01T00:00:00.000Z' } },
        { bookId: 'bad id!', progress: { chapterId: 'c1', scrollRatio: 0.1, updatedAt: '2026-06-01T00:00:00.000Z' } },
      ],
    }
    const parsedRemote = parseSyncBundle(remote)!
    const merged = mergeSyncBundles(local, parsedRemote)
    expect(merged.progress?.map((entry) => entry.progress.chapterId)).toEqual(['c9'])
    expect(merged.annotations).toHaveLength(2)
  })
})
