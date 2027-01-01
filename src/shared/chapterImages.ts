/**
 * 章内图片的正文标记。
 *
 * 章节正文仍是纯文本（段落以空行分隔），图片用一个独立段落表示：
 *   `[图]<文件名>|<宽>|<高>|<图注>`
 * 文件名只含安全字符，实际文件存放在书目录的 `images/` 下，由主进程的
 * `spbf-image://` 协议读取。分页器把它当作一个「按行数占位」的段落，
 * 纹理层再把这个块画成图片，因此翻页、飞页、跨页选择都不必为图片另开一套模型。
 */

const CHAPTER_IMAGE_PREFIX = '[图]'

export interface ChapterImageRef {
  /** 书目录 images/ 下的文件名（不含目录） */
  file: string
  /** 原图像素宽 */
  width: number
  /** 原图像素高 */
  height: number
  /** 图注（可空） */
  caption: string
}

/**
 * 文件名严格白名单：与主进程 spbf-image 协议放行的扩展名一致，
 * 且不许点开头 / 连续点（`..`、`.hidden.png` 这类路径穿越与隐藏文件一律不认）。
 * 正文来自站点抽取与导入文件，标记里的文件名不可信，解析层先收口，
 * 协议层再复核一遍，两层都不靠 encodeURIComponent 兜底。
 */
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.(?:jpe?g|png|webp|gif|avif)$/i
/** 书 id 同样只认安全段：拼进协议 URL 前校验，`..` / 斜杠 / 空格都拒绝。 */
const SAFE_BOOK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/
/** 宽高只认十进制整数且封顶：标记是落盘时由真实像素生成的，浮点/科学计数/天文数字都是伪造。 */
const SAFE_DIMENSION = /^\d{1,6}$/

export function chapterImageText(ref: ChapterImageRef): string {
  const caption = ref.caption.replace(/[\r\n|]+/g, ' ').trim()
  return `${CHAPTER_IMAGE_PREFIX}${ref.file}|${Math.max(1, Math.round(ref.width))}|${Math.max(1, Math.round(ref.height))}${caption ? `|${caption}` : ''}`
}

export function parseChapterImage(text: string): ChapterImageRef | null {
  const value = (text ?? '').trim()
  if (!value.startsWith(CHAPTER_IMAGE_PREFIX)) return null
  const body = value.slice(CHAPTER_IMAGE_PREFIX.length)
  const parts = body.split('|')
  if (parts.length < 3) return null
  const file = parts[0]!.trim()
  const widthText = parts[1]!.trim()
  const heightText = parts[2]!.trim()
  if (!SAFE_FILE.test(file) || !SAFE_DIMENSION.test(widthText) || !SAFE_DIMENSION.test(heightText)) return null
  const width = Number(widthText)
  const height = Number(heightText)
  if (width <= 0 || height <= 0) return null
  // 图注只作纯文本渲染（alt / figcaption 插值），这里再剥掉控制字符防伪造换行段落。
  const caption = parts.slice(3).join('|').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return { file, width, height, caption }
}

/**
 * 章内图片的协议地址：书 id 与文件名都过白名单才拼，任一不合规返回空串，
 * 调用方据此渲染占位而不是把不可信片段塞进 URL。合法片段本身只含安全字符，
 * 仍 encodeURIComponent 一层，与真实书籍既有拼法一致。
 */
export function chapterImageSrc(bookId: string, file: string): string {
  if (!SAFE_BOOK_ID.test(bookId ?? '') || !SAFE_FILE.test(file ?? '')) return ''
  return `spbf-image://i/${encodeURIComponent(bookId)}/${encodeURIComponent(file)}`
}

/** 图片块按版心宽度换算出显示高度（px）。 */
export function chapterImageHeight(ref: ChapterImageRef, contentWidth: number, maxHeight: number): number {
  const width = Math.max(1, contentWidth)
  const raw = width * ref.height / Math.max(1, ref.width)
  return Math.max(24, Math.min(raw, Math.max(24, maxHeight)))
}

/**
 * 朗读文本：合法图片标记段读「图片：<图注>」（无图注读「图片」），
 * 不把文件名/尺寸等标记原文念给听众；非法标记与普通段落原样返回。
 * 只换文本不换段数，TTS 段下标与正文段下标保持一一对应。
 */
export function chapterImageSpeechText(text: string): string {
  const image = parseChapterImage(text)
  if (!image) return text
  return image.caption ? `图片：${image.caption}` : '图片'
}
