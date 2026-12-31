import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import JSZip from 'jszip'
import { decodePath, readNavigation, splitSpineDocument, type EpubNavigation } from './epubSections'
import {
  bookIdFromBytes,
  copyOriginFile,
  createBookFromBootstrap,
  getLibraryPath,
  isBookComplete,
  refreshBookStatus,
  setCover,
  writeChaptersBatch,
} from './library'
import { chapterImageText } from '../shared/chapterImages'
import { imageBytesInfo } from '../shared/imageBytes'
import type { ChapterFile, ImportOptions, ImportPreview } from '../shared/types'
import {
  assertImportFileSize,
  assertZipWithinLimits,
  declaredUncompressedSize,
  MAX_EPUB_ENTRIES,
  MAX_EPUB_ENTRY_BYTES,
  MAX_EPUB_IMAGE_BYTES,
  MAX_EPUB_IMAGE_TOTAL_BYTES,
  MAX_EPUB_IMAGES,
  MAX_EPUB_UNCOMPRESSED_BYTES,
  readZipEntryBounded,
  ZipByteBudget,
} from './importLimits'

/** 段落级结束标签换成空行：直接按标签切会把每段切成一行，正文结构全丢。 */
const EPUB_BLOCK_END_RE = /<\/(?:p|div|h[1-6]|li|blockquote|section|article|tr|td|dd|dt)\s*>|<br\s*\/?>/gi

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
}

function stripXhtml(html: string): string {
  const withBreaks = html
    // <head> 里的 <title> 是普通文本，不剥掉就会混进正文，跟章内 <h2> 撞成重复标题。
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(EPUB_BLOCK_END_RE, '\n\n')
    .replace(/<[^>]+>/g, '')
  return decodeEntities(withBreaks)
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])

/** 把 zip 里的相对路径解析成 zip 根路径（处理 ../ 与百分号编码）。 */
function resolveZipPath(chapterPath: string, src: string): string {
  const clean = src.split('#')[0]!.split('?')[0]!
  const dir = chapterPath.includes('/') ? chapterPath.slice(0, chapterPath.lastIndexOf('/') + 1) : ''
  const combined = clean.startsWith('/') ? clean.slice(1) : dir + clean
  const parts: string[] = []
  for (const part of combined.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { parts.pop(); continue }
    parts.push(part)
  }
  return parts.join('/')
}

function nearbyCaption(html: string, from: number): string {
  const window = html.slice(from, from + 400)
  const match = /<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i.exec(window)
  if (!match) return ''
  return stripXhtml(match[1] ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * EPUB 章内图片：把 `<img>` 换成正文标记，并把图存到书目录的 images/ 下。
 *
 * 只处理 zip 内的相对路径图片；外链图片（http/data:）不下载——那属于下载器的事，
 * 导入阶段不该偷偷联网。拿不到尺寸的图片跳过，免得把版面算错。
 */
interface PendingImage {
  file: string
  bytes: Uint8Array
}

/**
 * 图片先攒在内存里，建书成功后才落盘：建书前写图片的话，导入中途失败
 * （缺正文文件、无可用章节）会在书库里留下一个只有 images/ 的孤儿目录，
 * 还会连累整库备份。攒图总量由导入限额封顶，不会无界涨内存。
 */
async function inlineChapterImages(
  zip: JSZip,
  xhtml: string,
  chapterZipPath: string,
  chapterIndex: number,
  pending: PendingImage[],
  dropped: Set<string>,
  budget: ZipByteBudget,
): Promise<string> {
  const imgTag = /<img\b[^>]*>/gi
  let out = ''
  let cursor = 0
  let counter = 0
  let match: RegExpExecArray | null
  while ((match = imgTag.exec(xhtml)) !== null) {
    out += xhtml.slice(cursor, match.index)
    cursor = match.index + match[0].length
    const src = attrOf(match[0], 'src')
    if (!src || /^(?:data:|https?:)/i.test(src)) continue
    const decoded = decodeEntities(src)
    const resolved = resolveZipPath(chapterZipPath, decoded)
    const entry = zip.file(resolved) || zip.file(decoded)
    if (!entry) continue
    const ext = extname(resolved).toLowerCase()
    if (!IMAGE_EXTENSIONS.has(ext)) continue
    if (pending.length >= MAX_EPUB_IMAGES) { dropped.add(resolved); continue }
    const declared = declaredUncompressedSize(entry)
    if (declared !== null && declared > MAX_EPUB_IMAGE_BYTES) { dropped.add(resolved); continue }
    let bytes: Uint8Array
    try {
      // 流式累计实际字节：声明大小伪造也骗不过，超限中途中止不整图进内存。
      bytes = await readZipEntryBounded(entry, {
        maxEntryBytes: MAX_EPUB_IMAGE_BYTES,
        budget,
        label: 'EPUB',
      })
    } catch {
      dropped.add(resolved)
      continue
    }
    const pendingBytes = pending.reduce((sum, image) => sum + image.bytes.length, 0)
    if (pendingBytes + bytes.length > MAX_EPUB_IMAGE_TOTAL_BYTES) { dropped.add(resolved); continue }
    const size = imageBytesInfo(bytes)
    if (!size || size.width <= 0 || size.height <= 0) continue
    counter += 1
    const file = `c${String(chapterIndex).padStart(4, '0')}-${counter}${size.ext}`
    pending.push({ file, bytes })
    const caption = (attrOf(match[0], 'alt') || attrOf(match[0], 'title') || nearbyCaption(xhtml, imgTag.lastIndex)).trim()
    out += `\n\n${chapterImageText({ file, width: size.width, height: size.height, caption: decodeEntities(caption) })}\n\n`
  }
  out += xhtml.slice(cursor)
  return out
}

function xmlAttr(xml: string, tag: string, attr: string): string[] {
  const re = new RegExp(`<${tag}[^>]*\\s${attr}\\s*=\\s*["']([^"']+)["'][^>]*/?>`, 'gi')
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1])
  }
  return out
}

/** 从一个标签串里取属性值：`<item id="x" href="y">` 这类要按整标签解析。 */
function attrOf(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)
  return m ? m[1] : null
}

function xmlTagText(xml: string, tag: string): string | null {
  const m = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, 'i').exec(xml)
  return m ? m[1].trim() : null
}

async function findOpfPath(zip: JSZip, budget: ZipByteBudget): Promise<string> {
  const containerEntry = zip.file('META-INF/container.xml')
  const container = containerEntry
    ? (await readZipEntryBounded(containerEntry, epubReadLimits(budget))).toString('utf-8')
    : undefined
  if (container) {
    const m = /full-path\s*=\s*"([^"]+)"/i.exec(container)
    if (m) return m[1]
  }
  const opf = zip.file(/\.opf$/i)[0]
  if (opf) return opf.name
  throw new Error('无法解析 epub：找不到 OPF')
}

function parseOpf(opf: string): {
  manifest: Record<string, string>
  spine: string[]
  title: string
  creator: string
  coverHref: string | null
  navigation: string[]
} {
  // 按整标签解析：分别抓 id 列表和 href 列表时，只要有一个 item 缺属性，
  // 后面所有 id 就会和错误的 href 对上。
  const manifest: Record<string, string> = {}
  const navigation: string[] = []
  const itemRe = /<item\b[^>]*>/gi
  let m: RegExpExecArray | null
  while ((m = itemRe.exec(opf)) !== null) {
    const tag = m[0]
    const id = attrOf(tag, 'id')
    const href = attrOf(tag, 'href')
    if (id && href) manifest[id] = href
    if (href && attrOf(tag, 'properties')?.split(/\s+/).includes('nav')) navigation.unshift(href)
    else if (href && (attrOf(tag, 'media-type') === 'application/x-dtbncx+xml' || /(?:toc|nav|ncx)/i.test(href))) navigation.push(href)
  }
  const idrefs = xmlAttr(opf, 'itemref', 'idref')
  const title = xmlTagText(opf, 'dc:title') || xmlTagText(opf, 'title') || ''
  const creator = xmlTagText(opf, 'dc:creator') || xmlTagText(opf, 'creator') || ''

  // 封面：epub2 用 <meta name="cover" content="id">，epub3 用 properties="cover-image"
  let coverHref: string | null = null
  const metaCover =
    /<meta\b[^>]*name\s*=\s*["']cover["'][^>]*>/i.exec(opf)?.[0] ??
    /<meta\b[^>]*content\s*=\s*["'][^"']+["'][^>]*name\s*=\s*["']cover["'][^>]*>/i.exec(opf)?.[0]
  const coverId = metaCover ? attrOf(metaCover, 'content') : null
  if (coverId && manifest[coverId]) coverHref = manifest[coverId]
  if (!coverHref) {
    const propItem = /<item\b[^>]*properties\s*=\s*["'][^"']*cover-image[^"']*["'][^>]*>/i.exec(opf)?.[0]
    if (propItem) coverHref = attrOf(propItem, 'href')
  }
  return { manifest, spine: idrefs, title, creator, coverHref, navigation }
}

function epubReadLimits(budget: ZipByteBudget) {
  return { maxEntryBytes: MAX_EPUB_ENTRY_BYTES, budget, label: 'EPUB' }
}

export async function importEpub(
  filePath: string,
  options: ImportOptions = {},
): Promise<{ bookId: string; existing?: boolean; preview?: ImportPreview; droppedImages?: number }> {
  await assertImportFileSize(filePath, 'EPUB')
  const buf = await readFile(filePath)
  const bytes = new Uint8Array(buf)
  const bookId = bookIdFromBytes(bytes)
  // 只有完整入库才短路；半本书（导入中途被杀）要重跑，否则残缺章节永远修不回来。
  if (options.expectedId && options.expectedId !== bookId) throw Error('文件已更新，请重新预览')
  if (await isBookComplete(bookId)) {
    return { bookId, existing: true }
  }

  const zip = await JSZip.loadAsync(buf)
  // 解压前按声明大小预检：条目数/单文件/总量超限直接拒绝，不给 zip 炸弹机会。
  assertZipWithinLimits(
    Object.values(zip.files)
      .filter((file) => !file.dir)
      .map((file) => ({ name: file.name, uncompressedSize: declaredUncompressedSize(file) })),
    {
      maxEntries: MAX_EPUB_ENTRIES,
      maxTotalBytes: MAX_EPUB_UNCOMPRESSED_BYTES,
      maxEntryBytes: MAX_EPUB_ENTRY_BYTES,
      label: 'EPUB',
    },
  )
  // 实际解压字节跨条目累计：声明大小只是预检，流式累计才是硬限额。
  const budget = new ZipByteBudget(MAX_EPUB_UNCOMPRESSED_BYTES, 'EPUB')
  const opfPath = await findOpfPath(zip, budget)
  const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : ''
  const opfEntry = zip.file(opfPath)
  const opfXml = opfEntry ? (await readZipEntryBounded(opfEntry, epubReadLimits(budget))).toString('utf-8') : ''
  const { manifest, spine, title, creator, coverHref, navigation } = parseOpf(opfXml)
  const toc: EpubNavigation = new Map()
  for (const href of navigation) {
    const tocFile = zip.file(decodePath(resolveZipPath(opfPath, href))) || zip.file(href)
    if (!tocFile) continue
    const tocText = (await readZipEntryBounded(tocFile, epubReadLimits(budget))).toString('utf-8')
    const entries = readNavigation(tocText, tocFile.name, resolveZipPath)
    for (const [path, links] of entries) if (!toc.has(path)) toc.set(path, links)
  }

  const chapters: ChapterFile[] = []
  const pendingImages: PendingImage[] = []
  const droppedImages = new Set<string>()
  for (const id of spine) {
    const href = manifest[id]
    const path = href && decodePath(resolveZipPath(opfPath, href))
    const file = path && (zip.file(path) || zip.file(href))
    if (!file) throw Error('EPUB 缺少正文文件：' + (href || id))
    const xhtml = (await readZipEntryBounded(file, epubReadLimits(budget))).toString('utf-8')
    const sections = splitSpineDocument(xhtml, toc.get(file.name))
    for (const section of sections) {
      const number = chapters.length + 1
      // 预览不落图片；正文文字与正式导入一致，只是不内联图片。
      const withImages = options.previewOnly
        ? section.html
        : await inlineChapterImages(zip, section.html, file.name, number, pendingImages, droppedImages, budget)
      const body = stripXhtml(withImages) || (/<img\b/i.test(section.html) ? '[插图]' : '')
      if (!body) continue
      chapters.push({ title: section.title || `第${number}章`, body, status: 'ready' })
    }
  }

  if (chapters.length === 0) throw new Error('epub 无可用章节')

  if (options.previewOnly) {
    return {
      bookId,
      preview: {
        title: title || basename(filePath, extname(filePath)),
        encoding: 'EPUB',
        count: chapters.length,
        titles: chapters.slice(0, 12).map((chapter) => chapter.title),
        sample: chapters[0].body.slice(0, 400),
      },
    }
  }
  const book = await createBookFromBootstrap({
    bookId,
    title: title || basename(filePath, extname(filePath)),
    author: creator,
    importType: 'epub',
    chapterTitles: chapters.map((c) => c.title),
  })
  // 书已建好才落图片；落盘失败只丢图不丢书（正文标记指向缺失图时阅读器按缺图处理）。
  if (pendingImages.length) {
    const imagesDir = join(getLibraryPath(), bookId, 'images')
    await mkdir(imagesDir, { recursive: true }).catch(() => {})
    for (const image of pendingImages) {
      await writeFile(join(imagesDir, image.file), image.bytes).catch(() => {})
    }
  }
  await copyOriginFile(bookId, filePath)
  // 一次性批量落盘：逐章写会把同一份 book.json 反复读写
  await writeChaptersBatch(
    bookId,
    book.chapters.map((ch, i) => ({ chapterId: ch.id, file: chapters[i] as ChapterFile })),
  )
  await refreshBookStatus(bookId)
  await importEpubCover(zip, opfDir, coverHref, bookId, budget)
  return { bookId, ...(droppedImages.size ? { droppedImages: droppedImages.size } : {}) }
}

/** epub 自带封面：解到临时文件再走既有的 setCover（书库页显示的封面来源）。 */
async function importEpubCover(
  zip: JSZip,
  opfDir: string,
  coverHref: string | null,
  bookId: string,
  budget: ZipByteBudget,
): Promise<void> {
  if (!coverHref) return
  const ext = (coverHref.match(/\.(jpe?g|png|webp)$/i) || [])[1]?.toLowerCase()
  if (!ext) return
  let tmp: string | null = null
  try {
    const file = zip.file(opfDir + coverHref) || zip.file(coverHref)
    const data = file ? await readZipEntryBounded(file, epubReadLimits(budget)) : null
    if (!data || data.length === 0) return
    tmp = join(tmpdir(), `spbf-epub-cover-${Date.now()}.${ext === 'jpeg' ? 'jpg' : ext}`)
    await writeFile(tmp, data)
    await setCover({ bookId, sourcePath: tmp })
  } catch {
    /* 封面拿不到不影响导入 */
  } finally {
    if (tmp) await rm(tmp, { force: true }).catch(() => {})
  }
}
