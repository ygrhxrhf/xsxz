// 外部并发生成 bookOverview.json：直接打 magpie group/x-daily，断点续跑。
// 复用应用内 bookOverview.ts 的提示词与归并策略，产出同一格式文件。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const LIBRARY = join(process.env.USERPROFILE, 'spbf', 'library')
const BASE = 'http://127.0.0.1:3425/v1/chat/completions'
const KEY = 'sk-magpie-key-a6b5254ffc7468940d9d10e6f7a4109814ddc811dda5c4b6'
// 5 个 yjs key 独立限速（60 req/min/账号），轮询分摊；agnes-3.0-flash 非推理、响应快。
const MODELS = ['yjs/agnes-3.0-flash','yjs3/agnes-3.0-flash','yjs4/agnes-3.0-flash','yjs5/agnes-3.0-flash','yjs6/agnes-3.0-flash','bailu/bailu-2.7-free','bailu/bailu-2.7-free']
const cooldownUntil = MODELS.map(() => 0)
let cursor = 0
function nextModel() {
  const now = Date.now()
  for (let i = 0; i < MODELS.length; i++) {
    const idx = (cursor + i) % MODELS.length
    if (cooldownUntil[idx] <= now) { cursor = idx + 1; return idx }
  }
  return -1 // 全在冷却
}
const CONCURRENCY = Number(process.env.CONCURRENCY || 8)
const MAX_SOURCE_CHARS = 7000
const MAX_GROUP_CHARS = 8000
const MAX_CHAPTER_SEGMENTS = 6
const OUT_TOKENS = 4000

const hash = (t) => createHash('sha256').update(t).digest('hex')
const chunks = (text, size) => {
  const chars = Array.from(text); const out = []
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(''))
  return out
}
const sampleSegments = (segs, limit) => {
  if (limit <= 0 || segs.length <= limit) return segs
  if (limit === 1) return [segs[0]]
  const last = segs.length - 1, out = []
  for (let i = 0; i < limit; i++) out.push(segs[Math.round((i * last) / (limit - 1))])
  return out
}
const groupItems = (items) => {
  const groups = []; let g = [], size = 0
  for (const item of items) {
    if (g.length && size + item.length > MAX_GROUP_CHARS) { groups.push(g); g = []; size = 0 }
    g.push(item); size += item.length
  }
  if (g.length) groups.push(g)
  return groups
}

async function call(prompt, maxTokens = OUT_TOKENS, retries = 6) {
  for (let a = 0; ; a++) {
    const mi = nextModel()
    if (mi < 0) { await new Promise(r => setTimeout(r, 5000)); continue }
    const model = MODELS[mi]
    try {
      const r = await fetch(BASE, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_tokens: maxTokens, temperature: 0.3 }),
        signal: AbortSignal.timeout(120000),
      })
      const j = await r.json()
      if (!r.ok) {
        const msg = JSON.stringify(j.error || j).slice(0, 300)
        const err = new Error(`HTTP ${r.status}: ${msg}`)
        if (r.status === 429 || /request limit|rate_limit/i.test(msg)) { cooldownUntil[mi] = Date.now() + 61000; err.rateLimited = true }
        if (/content_filter|HTTP 400|HTTP 402/i.test(msg) || r.status === 400 || r.status === 402) err.fatalChapter = true
        throw err
      }
      const text = (j.choices?.[0]?.message?.content || '').trim()
      if (!text) throw new Error('empty response')
      return text
    } catch (e) {
      if (e.fatalChapter) throw e
      const msg = String(e.message || e)
      const transient = e.rateLimited || /timeout|429|5\d\d|empty|incomplete|fetch|network|econn|socket/i.test(msg)
      if (!transient || a >= retries) throw e
      if (!e.rateLimited) await new Promise(r => setTimeout(r, 1500 * (a + 1)))
    }
  }
}

async function genBook(dir) {
  const bookJson = join(LIBRARY, dir, 'book.json')
  const ovPath = join(LIBRARY, dir, 'ai', 'bookOverview.json')
  let book
  try { book = JSON.parse(await readFile(bookJson, 'utf8')) } catch { return { dir, skip: 'no book.json' } }
  const chapters = (book.chapters || []).filter(c => c.status === 'ready').sort((a, b) => a.index - b.index)
  if (!chapters.length) return { dir, skip: 'no ready chapters' }
  if (book.status !== 'ready' || book.chapters.length !== chapters.length) return { dir, skip: 'incomplete' }

  let file = { version: 1, text: '', chapterSummaries: {}, reduceCache: {}, updatedAt: new Date().toISOString() }
  try { const e = JSON.parse(await readFile(ovPath, 'utf8')); if (e && e.version === 1) file = { ...file, ...e, reduceCache: e.reduceCache || {} } } catch {}
  if (file.text && file.text.trim()) return { dir, skip: 'done' }

  const save = async () => { file.updatedAt = new Date().toISOString(); await mkdir(join(LIBRARY, dir, 'ai'), { recursive: true }); await writeFile(ovPath, JSON.stringify(file, null, 2)) }

  // 逐章摘要
  const summaries = []
  for (const ch of chapters) {
    let body = ''
    try { body = (JSON.parse(await readFile(join(LIBRARY, dir, 'chapters', `${String(ch.index).padStart(4, '0')}.json`), 'utf8'))?.body || '').trim() } catch { continue }
    if (!body) continue
    const bh = hash(body)
    let s = file.chapterSummaries[ch.id]?.hash === bh ? file.chapterSummaries[ch.id].text : ''
    if (!s) {
      const allSeg = chunks(body, MAX_SOURCE_CHARS)
      const segs = sampleSegments(allSeg, MAX_CHAPTER_SEGMENTS)
      const note = segs.length < allSeg.length ? '（以下是本章按比例抽取的片段，已略去部分内容）\n' : ''
      const parts = []
      for (const seg of segs) {
        parts.push(await call(`只根据以下《${book.title}》章节片段，提炼发生的事件、人物变化和伏笔。不要编造，约 150–250 字，只返回纯文本。\n${note}章节：${ch.title}\n片段：\n${seg}`))
      }
      s = parts.length === 1 ? parts[0]
        : await call(`书名：《${book.title}》。把同一章的片段摘要合成一份按情节顺序的章节摘要。不得编造，纯文本。\n${parts.join('\n')}`)
      file.chapterSummaries[ch.id] = { hash: bh, text: s }
      await save()
      say(`  ${dir} ch ${ch.index}/${chapters.length}`)
    }
    summaries.push(`第 ${ch.index} 章《${ch.title}》：${s}`)
  }
  if (!summaries.length) return { dir, skip: 'all chapters empty/failed' }

  // 归并
  const instruction = '综合全书各章剧情，介绍主要人物、故事主线、关键转折与结局。可以剧透，但不能编造。控制在 300–500 字，只返回纯文本。'
  let current = summaries
  for (;;) {
    const groups = groupItems(current)
    if (groups.length === 1) {
      const key = hash('final\n' + book.title + '\n' + instruction + '\n' + groups[0].join('\n'))
      file.text = file.reduceCache[key] || await call(`书名：《${book.title}》。${instruction}\n材料：\n${groups[0].join('\n')}`)
      file.reduceCache[key] = file.text
      delete file.error
      await save()
      return { dir, ok: true, len: file.text.length }
    }
    const next = []
    for (const g of groups) {
      const key = hash('group\n' + book.title + '\n' + instruction + '\n' + g.join('\n'))
      const t = file.reduceCache[key] || await call(`书名：《${book.title}》。按顺序压缩以下连续章节摘要，保留主线、重要转折、结局线索，不得编造。约 300–500 字，纯文本。\n${g.join('\n')}`)
      file.reduceCache[key] = t
      next.push(t)
    }
    await save()
    current = next
  }
}

// 主流程
const dirs = fs.readdirSync(LIBRARY, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('__')).map(d => d.name)
const log = fs.createWriteStream('C:/codes/xsxz/.tmp-agent/gen-overview.log', { flags: 'a' })
const say = (m) => { log.write(m + '\n'); console.log(m) }
say(`start ${new Date().toISOString()} books=${dirs.length} concurrency=${CONCURRENCY}`)
let done = 0, ok = 0, failed = 0, skipped = 0
// lazy 排序：worker 内部逐本读 book.json 拿章节数，再升序。避免启动时同步读 1048 个文件卡死。
const meta = []
for (const d of dirs) {
  if (process.env.ONLY && d !== process.env.ONLY) continue
  try { const b = JSON.parse(fs.readFileSync(join(LIBRARY, d, "book.json"), "utf8")); meta.push({ d, n: (b.chapters||[]).length }) } catch { meta.push({ d, n: 0 }) }
}
meta.sort((a,b)=>a.n-b.n)
const queue = meta.map(x=>x.d)
say(`queue ready: ${queue.length} books, smallest first`)
async function worker() {
  while (queue.length) {
    const dir = queue.shift()
    try {
      const r = await genBook(dir)
      if (r.ok) { ok++; say(`OK ${dir} len=${r.len}`) } else { skipped++; say(`SKIP ${dir} ${r.skip}`) }
    } catch (e) { failed++; say(`FAIL ${dir} ${String(e.message || e).slice(0, 200)}`) }
    done++
    if (done % 25 === 0) say(`progress done=${done}/${dirs.length} ok=${ok} fail=${failed} skip=${skipped}`)
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker))
say(`DONE total=${dirs.length} ok=${ok} fail=${failed} skip=${skipped}`)
log.end(); process.exit(0)
