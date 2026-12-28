import type { CatalogChapter, SiteRule } from '../shared/types'
import { canonicalizeUrl, isPathLikeHash } from '../shared/urlHash'
import { extractCatalog, findCatalogPageUrls } from './extract'

const MAX_CATALOG_PAGES = 50

function pageKey(raw: string): string {
  const url = new URL(raw)
  if (!isPathLikeHash(url.hash)) url.hash = ''
  url.searchParams.sort()
  return url.href
}

function pageNumber(raw: string): number | undefined {
  const query = /[?&](?:page|p|pg)=(\d+)/i.exec(raw)
  if (query) return Number(query[1])
  const path = /_(\d+)\.html?$|\/list\/(\d+)\/?$/i.exec(new URL(raw).pathname)
  return path ? Number(path[1] ?? path[2]) : undefined
}

/** 各入口共用同一套翻页规则。调用方提供自己的隐藏视图，独立保存会话与取消逻辑。 */
export async function collectCatalogWithPages(
  html: string,
  url: string,
  rule: SiteRule | undefined,
  load: (url: string) => Promise<string>,
  first = extractCatalog(html, url, rule),
): Promise<CatalogChapter[]> {
  if (!first.length) return []
  const pages: { rows: CatalogChapter[]; number?: number }[] = [{ rows: first, number: pageNumber(url) ?? 1 }]
  const queued = new Set([pageKey(url)])
  const queue: string[] = []
  function discover(markup: string, base: string) {
    for (const next of findCatalogPageUrls(markup, base, MAX_CATALOG_PAGES + 1)) {
      const key = pageKey(next)
      if (queued.has(key)) continue
      if (queued.size >= MAX_CATALOG_PAGES) throw Error('目录续页超过 50 页，尚未核对完整，请检查目录链接')
      queued.add(key)
      queue.push(next)
    }
  }
  discover(html, url)
  for (const next of queue) {
    let markup: string
    try {
      markup = await load(next)
    } catch (error) {
      if (error instanceof Error && error.message.includes('取消')) throw error
      throw Error('目录续页未能加载，请重试或在浏览页核对：' + next, { cause: error })
    }
    const rows = extractCatalog(markup, next, rule, true)
    if (!rows.length) throw Error('目录续页未识别到章节，请核对站点规则：' + next)
    pages.push({ rows, number: pageNumber(next) })
    discover(markup, next)
  }
  // 首页常同时列出“下一页”和“末页”。不能按发现顺序把末页插到第三页前面。
  if (pages.slice(1).every((page) => page.number !== undefined)) {
    pages.sort((a, b) => (a.number ?? 1) - (b.number ?? 1))
  }
  const seen = new Set<string>()
  const result: CatalogChapter[] = []
  for (const page of pages) {
    for (const row of page.rows) {
      const key = canonicalizeUrl(row.url)
      if (seen.has(key)) continue
      seen.add(key)
      result.push({ ...row, index: result.length + 1 })
    }
  }
  return result
}
