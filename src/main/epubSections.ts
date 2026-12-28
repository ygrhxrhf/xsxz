import { JSDOM } from './jsdomLazy'

export type SectionLink = { title: string; fragment: string }
export type EpubNavigation = Map<string, SectionLink[]>

export function decodePath(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** NCX 的 content 和 EPUB 3 的 a 都相对于目录文件自身。只取主目录，忽略页码和地标。 */
export function readNavigation(
  markup: string,
  path: string,
  resolve: (from: string, to: string) => string,
): EpubNavigation {
  const dom = new JSDOM(markup)
  const doc = dom.window.document
  const result: EpubNavigation = new Map()
  const add = (href: string | null, text: string | null) => {
    if (!href || !text?.trim() || /^[a-z]+:/i.test(href)) return
    const key = decodePath(resolve(path, href))
    const fragment = decodePath(href.split('#')[1] || '')
    const entries = result.get(key) ?? []
    if (!entries.some((link) => link.fragment === fragment)) {
      entries.push({ title: text.trim(), fragment })
      result.set(key, entries)
    }
  }
  try {
    for (const point of doc.querySelectorAll('navpoint')) {
      add(
        point.querySelector(':scope > content')?.getAttribute('src') ?? null,
        point.querySelector(':scope > navlabel')?.textContent ?? null,
      )
    }
    const navs = [...doc.querySelectorAll('nav')]
    const toc = navs.find(
      (nav) => nav.getAttribute('epub:type')?.split(/\s+/).includes('toc') || nav.getAttribute('role') === 'doc-toc',
    )
    for (const a of (toc ?? navs[0] ?? doc).querySelectorAll('a[href]')) add(a.getAttribute('href'), a.textContent)
    return result
  } finally {
    dom.window.close()
  }
}

/** 以文档中真实锚点的位置切分，重复链接只消费一次，缺锚点不丢弃原文。 */
export function splitSpineDocument(html: string, links: SectionLink[] = []) {
  if (links.length < 2) return [{ html, title: links[0]?.title }]
  const offsets = new Map<number, string>()
  const dom = new JSDOM(html, { includeNodeLocations: true })
  try {
    const doc = dom.window.document
    for (const { fragment, title } of links) {
      const target = doc.getElementById(fragment) ?? doc.getElementsByName(fragment)[0]
      const position = fragment ? target && dom.nodeLocation(target)?.startOffset : 0
      if (position !== undefined && !offsets.has(position)) offsets.set(position, title)
    }
  } finally {
    dom.window.close()
  }
  const sections = [...offsets].sort(([a], [b]) => a - b)
  if (!sections.length) return [{ html, title: links[0]?.title }]
  return sections.map(([start, title], i) => ({ title, html: html.slice(i === 0 ? 0 : start, sections[i + 1]?.[0]) }))
}
