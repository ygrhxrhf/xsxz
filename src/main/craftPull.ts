import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { Book, CraftDocSummary, CraftPullResult } from '../shared/types'
import { CraftError, normalizeCraftEndpoint, type CraftHttpResponse, type CraftStore } from './craftPush'
import { sessionFetch } from './sessionFetch'
import {
  bookDir,
  bookExists,
  bookIdFromBytes,
  createBookFromBootstrap,
  loadBook,
  refreshBookStatus,
  saveBook,
  writeChaptersBatch,
} from './library'

/**
 * 把 Crafty 的一篇文档拉成书库里的一本书——「写 → 读」那半程。
 *
 * 与推送方向相反、凭据相同：`GET <站点>/api/v1/documents/<id>/markdown`，头 `Authorization: Bearer`。
 * 三件事在这里：
 * 1. 章节切分：按 Markdown 标题（`#`~`###`）切；没有标题就整篇一章。
 * 2. 书籍身份：`crafty|<站点>|<docId>` 派生 bookId，所以同一篇稿子反复拉取永远是同一本书，
 *    不会每拉一次多一本；稿子改了就地替换章节，读到哪里、划了什么都还在。
 * 3. 拉取串行化：同一本书的两条拉取不能交叉写章节。
 */

/** 单篇上限：超过就不入库（一本书几百万字已经远超阅读器能用的范围）。 */
const MAX_PULL_CHARS = 5_000_000

export function craftDocumentUrl(endpoint: string, docId: string): string {
  const base = normalizeCraftEndpoint(endpoint)
  return `${base}/api/v1/documents/${encodeURIComponent(docId)}/markdown`
}

/** 书库里这本书的身份：只由「站点 + 文档 id」决定，与内容无关。 */
export function craftBookId(endpoint: string, docId: string): string {
  const siteKey = normalizeCraftEndpoint(endpoint) || endpoint.trim()
  return bookIdFromBytes(new TextEncoder().encode(`crafty|${siteKey}|${docId}`))
}

const HEADING_RE = /^ {0,3}(#{1,3})[ \t]+(.{1,80})$/

/**
 * Markdown → 章节。标题行成为章节名，正文归到上一章；首个标题之前的正文单独成章，
 * 名字用文档标题。空章节丢弃；整篇没有标题时就是一章。
 */
export function splitMarkdownChapters(markdown: string, docTitle: string): Array<{ title: string; body: string }> {
  const text = markdown.replace(/\r\n?/g, '\n')
  const lead = (docTitle || '正文').trim() || '正文'
  const chapters: Array<{ title: string; body: string[] }> = []
  let current = { title: lead, body: [] as string[] }

  for (const line of text.split('\n')) {
    const heading = HEADING_RE.exec(line)
    if (heading) {
      chapters.push(current)
      current = { title: heading[2].trim() || lead, body: [] }
      continue
    }
    current.body.push(line)
  }
  chapters.push(current)

  const split = chapters
    .map((chapter) => ({ title: chapter.title, body: chapter.body.join('\n').trim() }))
    .filter((chapter) => chapter.body.length > 0)
  if (split.length > 0) return split

  const whole = text.trim()
  return whole ? [{ title: lead, body: whole }] : []
}

function pad(index: number): string {
  return String(index).padStart(4, '0')
}

/**
 * 同一本书上的拉取排队：读状态 → 写章节 → 清多余章节是一个事务。
 * 与推送一样用模块级尾指针，不依赖书库内锁（那层锁不可重入，`writeChaptersBatch` 自己会加）。
 */
const pullTails = new Map<string, Promise<unknown>>()

function withPullLock<T>(bookId: string, fn: () => Promise<T>): Promise<T> {
  const previous = pullTails.get(bookId) ?? Promise.resolve()
  const current = previous.catch(() => undefined).then(fn)
  pullTails.set(bookId, current)
  return current.finally(() => {
    if (pullTails.get(bookId) === current) pullTails.delete(bookId)
  })
}

function messageOf(body: unknown): string {
  if (body && typeof body === 'object') {
    const message = (body as Record<string, unknown>).message
    if (typeof message === 'string' && message.trim()) return message.trim()
  }
  return ''
}

function statusMessage(status: number, body: unknown): string {
  const detail = messageOf(body)
  if (status === 401) return 'Crafty 令牌无效或已被吊销，请到连接页重新复制'
  if (status === 403) return '这个令牌不能读这篇文档'
  if (status === 404) return detail || 'Crafty 上找不到这篇文档（可能已删除）'
  return detail || `拉取失败：HTTP ${status}`
}

interface MarkdownPayload {
  id: string
  title: string
  markdown: string
}

function readPayload(body: unknown): MarkdownPayload {
  if (!body || typeof body !== 'object') throw new CraftError('Crafty 没有返回文档内容')
  const row = body as Record<string, unknown>
  const markdown = typeof row.markdown === 'string' ? row.markdown : ''
  const title = typeof row.title === 'string' && row.title.trim() ? row.title.trim() : '未命名文档'
  const id = typeof row.id === 'string' && row.id ? row.id : ''
  if (!id) throw new CraftError('Crafty 没有返回文档 id，结果不确定')
  if (markdown.length > MAX_PULL_CHARS) {
    throw new CraftError(`这篇稿子太长了（${markdown.length} 字），超过单篇上限 ${MAX_PULL_CHARS}`)
  }
  return { id, title, markdown }
}

export interface CraftPullDeps {
  fetchJson: (url: string, init: { headers: Record<string, string> }) => Promise<CraftHttpResponse>
  now?: () => string
}

export interface CraftPullInput {
  endpoint: string
  token: string
  docId: string
}

/** 把一篇 Crafty 文档拉进书库，返回书与章节信息。失败抛 `CraftError`，消息是给人看的中文。 */
export async function pullCraftDocument(deps: CraftPullDeps, input: CraftPullInput): Promise<CraftPullResult> {
  const docId = input.docId.trim()
  if (!docId) throw new CraftError('请先选一篇 Crafty 文档')
  if (!input.endpoint) throw new CraftError('还没有填 Crafty 地址，先到设置里填上')
  if (!input.token) throw new CraftError('还没有填 Crafty 令牌，先到设置里填上')

  const response = await deps.fetchJson(craftDocumentUrl(input.endpoint, docId), {
    headers: { authorization: `Bearer ${input.token}` },
  })
  if (response.status < 200 || response.status >= 300) {
    throw new CraftError(statusMessage(response.status, response.body))
  }

  const payload = readPayload(response.body)
  const chapters = splitMarkdownChapters(payload.markdown, payload.title)
  if (!chapters.length) throw new CraftError('这篇 Crafty 文档还没有正文，没什么可读的')

  const bookId = craftBookId(input.endpoint, docId)
  const at = deps.now?.() ?? new Date().toISOString()
  let created = false

  await withPullLock(bookId, async () => {
    // 存在性判定必须在锁内：连点两次「拉到书库」时，锁外的判定对两次都成立，
    // 第二次会再跑一遍 createBookFromBootstrap，把第一次刚写好、刚建立进度的书推平。
    created = !(await bookExists(bookId))
    if (created) {
      await createBookFromBootstrap({
        bookId,
        title: payload.title,
        author: '',
        sourceUrl: craftDocumentUrl(input.endpoint, docId),
        importType: 'txt',
        chapterTitles: chapters.map((chapter) => chapter.title),
      })
    } else {
      await replaceChapters(bookId, payload.title, chapters, at)
    }
    await writeChaptersBatch(
      bookId,
      chapters.map((chapter, index) => ({
        chapterId: `c${pad(index + 1)}`,
        file: { title: chapter.title, body: chapter.body, status: 'ready' as const },
      })),
    )
    await refreshBookStatus(bookId)
  })

  return {
    bookId,
    docId,
    title: payload.title,
    chapters: chapters.length,
    chars: payload.markdown.length,
    created,
    pulledAt: at,
  }
}

/**
 * 稿子改过：章节数可能增减。先把章节表改成新的，再删掉多出来的章节文件；
 * 读到的位置如果落在被删掉的章上就清空进度，落在还在的章上就留着。
 */
async function replaceChapters(
  bookId: string,
  title: string,
  chapters: Array<{ title: string; body: string }>,
  at: string,
): Promise<void> {
  const book = await loadBook(bookId)
  const keep = new Set(chapters.map((_, index) => `c${pad(index + 1)}`))
  const removed = book.chapters.filter((meta) => !keep.has(meta.id))

  const next: Book = {
    ...book,
    title,
    updatedAt: at,
    chapters: chapters.map((chapter, index) => ({
      id: `c${pad(index + 1)}`,
      index: index + 1,
      title: chapter.title,
      file: `chapters/${pad(index + 1)}.json`,
      status: 'ready' as const,
    })),
  }
  if (next.progress && !keep.has(next.progress.chapterId)) next.progress = null
  await saveBook(next)

  for (const meta of removed) {
    await rm(join(bookDir(bookId), meta.file), { force: true }).catch(() => {})
  }
}

/** 真实网络层：裸 GET + 20s 超时；连不上与超时翻成能照着做的中文。 */
export function createCraftGet(
  timeoutMs = 20_000,
): (url: string, init: { headers: Record<string, string> }) => Promise<CraftHttpResponse> {
  return async (url, init) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await sessionFetch(url, { method: 'GET', headers: init.headers, signal: controller.signal })
      const text = await response.text()
      let body: unknown = null
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        body = { message: text.slice(0, 200) }
      }
      return { status: response.status, body }
    } catch (error) {
      const aborted = (error as Error)?.name === 'AbortError'
      throw new CraftError(
        aborted ? '连 Crafty 超时：检查地址与本机网络，或服务是否在运行' : `连不上 Crafty：${(error as Error)?.message ?? String(error)}`,
      )
    } finally {
      clearTimeout(timer)
    }
  }
}

/** 用「推送到 Crafty」那一份配置拉取：地址与令牌同一次读取，渲染层拿不到明文。 */
export async function pullCraftFromConfigured(store: CraftStore, docId: string): Promise<CraftPullResult> {
  const credential = await store.credential()
  if (credential.unreadable) throw new CraftError('令牌在本机解不开，请重新粘贴一次')
  return pullCraftDocument({ fetchJson: createCraftGet() }, {
    endpoint: credential.endpoint,
    token: credential.token,
    docId,
  })
}

/**
 * `documents_list` 的文本结果 → 可拉的文档列表。Crafty 回的是 `JSON.stringify` 的数组；
 * 解析不出来就报错，不猜——猜错了列表里会出现点不动的条目。
 */
export function parseCraftDocList(text: string): CraftDocSummary[] {
  let rows: unknown
  try {
    rows = JSON.parse(text)
  } catch {
    throw new CraftError('Crafty 返回的文档列表不是 JSON，无法解析')
  }
  if (!Array.isArray(rows)) return []
  return rows.flatMap((row): CraftDocSummary[] => {
    const record = (row ?? {}) as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    if (!id) return []
    return [{
      id,
      title: typeof record.title === 'string' && record.title.trim() ? record.title.trim() : '未命名文档',
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
    }]
  })
}
