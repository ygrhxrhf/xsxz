// 金句卡片取样：真起 Electron，选中一段正文，点「生成金句卡片」，把生成的 PNG 落到 evidence。
//
// 原生保存对话框会卡住自动化，而 contextBridge 暴露的 api 只读、改不掉 saveImage：
// 脚本改为在 canvas.toDataURL 出口截下 PNG，再让它抛错（renderQuoteCardPng 自带 try/catch 会吞掉），
// 于是卡片仍由产品代码画出来，只是不会走到「保存到哪」。
//
// 用法：npm run build 之后 `node scripts/quote-card-verify.mjs`
// 产出：.multi-agent/evidence/quote-card-<theme>.png 与 .multi-agent/evidence/quote-card.md
import { execFileSync, spawn } from 'node:child_process'
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const arg = (name, fallback) => { const hit = process.argv.find((a) => a.startsWith(`--${name}=`)); return hit ? hit.slice(name.length + 3) : fallback }
const sourceLibrary = arg('library', join(homedir(), 'spbf', 'library'))
const requestedBook = arg('book', null)
const evidenceDir = join(root, '.multi-agent', 'evidence')
const allThemes = [
  { id: 'light', theme: 'paper', label: '浅色（纸）' },
  { id: 'night', theme: 'night', label: '深色（夜）' },
]
const onlyTheme = arg('theme', null)
const wanted2 = () => (onlyTheme ? allThemes.filter((t) => t.id === onlyTheme) : allThemes)
const reportOnly = process.argv.includes('--report')
const themes = reportOnly ? [] : wanted2()
if (!reportOnly && !themes.length) { console.error(`未知主题：${onlyTheme}（可选 ${allThemes.map((t) => t.id).join(', ')}）`); process.exit(2) }
const base = {
  fontSize: 18, lineHeight: 1.8, theme: 'paper', fontFamily: 'serif', contentWidth: 'medium',
  paragraphSpacing: 'normal', paragraphIndent: true, focusMode: 'off', readingMode: 'scroll', bookView: 'classic',
}

function killTree(pid, userData) {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
      execFileSync('powershell', ['-NoProfile', '-Command',
        `Get-CimInstance Win32_Process -Filter "name='electron.exe'" | Where-Object { $_.CommandLine -like '*${userData}*' } | ForEach-Object { taskkill /pid $_.ProcessId /F | Out-Null }`,
      ], { stdio: 'ignore', timeout: 20000 })
    } else {
      try { process.kill(-pid, 'SIGKILL') } catch { process.kill(pid, 'SIGKILL') }
    }
  } catch { /* 已退出 */ }
}

function probeJson(port, path, timeout = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path, family: 4, timeout }, (res) => {
      let body = ''
      res.on('data', (d) => { body += d })
      res.on('end', () => { try { resolve({ ok: true, json: JSON.parse(body) }) } catch { resolve({ ok: false }) } })
    })
    req.on('error', () => resolve({ ok: false }))
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }) })
  })
}

class Cdp {
  constructor(ws) {
    this.ws = ws; this.n = 0; this.pending = new Map()
    ws.onclose = () => { for (const [, w] of this.pending) w.reject(new Error('CDP 已关闭')); this.pending.clear() }
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (!m.id) return
      const w = this.pending.get(m.id); if (!w) return
      this.pending.delete(m.id)
      m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result)
    }
  }
  send(method, params = {}, timeout = 20000) {
    const id = ++this.n
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} 超时 ${timeout}ms`)) }, timeout)
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
      try { this.ws.send(JSON.stringify({ id, method, params })) } catch (e) { reject(e) }
    })
  }
  ev(body, timeout = 20000) {
    return this.send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true }, timeout)
      .then((r) => { if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result?.value })
  }
}

async function waitFor(cdp, expr, timeout) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { if (await cdp.ev(`return Boolean(${expr});`, 10000)) return true } catch { /* 忙，继续等 */ }
    await sleep(300)
  }
  return false
}

await mkdir(evidenceDir, { recursive: true })
let library = null
// --report 只用已保存的记录重建报告：不读源书库、也不选书，换台机器没有本地书也能跑。
let index = null
let entries = []
let bookId = null
if (!reportOnly) {
  index = JSON.parse(await readFile(join(sourceLibrary, 'index.json'), 'utf8'))
  entries = index.books ?? index.items ?? []
  const bookEntry = requestedBook
    ? entries.find((b) => (b.id ?? b.dirName) === requestedBook)
    : entries
      .filter((b) => (b.status ?? 'ready') === 'ready' && (b.id ?? b.dirName))
      .sort((a, b) => (a.chapterCount ?? 0) - (b.chapterCount ?? 0))[0]
  bookId = bookEntry?.id ?? bookEntry?.dirName
  if (!bookEntry || !bookId) {
    throw new Error(`${sourceLibrary} 里没有可用的书：先用 --library=<书库目录> --book=<书目录名> 指定`)
  }
}

const rows = []
let failures = 0
const checked = []
async function recordCard(record) {
  await appendFile(join(evidenceDir, 'quote-card-rows.jsonl'), JSON.stringify(record) + String.fromCharCode(10), 'utf8')
}
try {
  if (!reportOnly) library = await mkdtemp(join(tmpdir(), 'spbf-card-lib-'))
  if (!reportOnly) await cp(join(sourceLibrary, bookId), join(library, bookId), { recursive: true })
  if (!reportOnly) {
    const books = entries.filter((b) => (b.id ?? b.dirName) === bookId)
    await writeFile(join(library, 'index.json'), JSON.stringify(index.books ? { ...index, books } : { ...index, items: books }, null, 2))
  }
  await runThemes()
} finally {
  // 临时书库只在本次运行里有效：正常结束或中途抛错都要删掉，否则每跑一次留一本书的拷贝。
  if (library) await rm(library, { force: true, recursive: true }).catch(() => {})
}

async function runThemes() {
for (const variant of themes) {
  const userData = await mkdtemp(join(tmpdir(), `spbf-card-${variant.id}-`))
  await writeFile(join(userData, 'settings.json'), JSON.stringify({ libraryPath: library, reader: { ...base, theme: variant.theme } }, null, 2))
  const port = 42000 + Math.floor(Math.random() * 2000)
  const child = spawn(electronPath, [root, '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { stdio: ['ignore', 'pipe', 'pipe'] })
  let appLog = ''
  child.stdout.on('data', (chunk) => { appLog += String(chunk) })
  child.stderr.on('data', (chunk) => { appLog += String(chunk) })
  let socket = null
  try {
    let target = null
    for (let i = 0; i < 150; i += 1) {
      const r = await probeJson(port, '/json/list')
      if (r.ok) { target = r.json.find((t) => t.type === 'page' && (t.url || '').startsWith('file:')); if (target) break }
      if (child.exitCode !== null) throw new Error(`应用提前退出，码 ${child.exitCode}`)
      await sleep(400)
    }
    if (!target) throw new Error('75 秒内没等到渲染页')
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((res, rej) => { socket.onopen = res; socket.onerror = rej })
    const cdp = new Cdp(socket)
    await cdp.send('Runtime.enable')
    try {
      const { windowId } = await cdp.send('Browser.getWindowForTarget')
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1280, height: 860, windowState: 'normal' } })
    } catch { /* 用默认尺寸 */ }
    if (!(await waitFor(cdp, `document.querySelector('.app-nav')`, 45000))) throw new Error('界面没渲染出来')
    await cdp.ev(`
      const btn = [...document.querySelectorAll('.nav-btn')].find((b) => b.querySelector('.nav-label')?.textContent === '书库');
      btn?.click(); return true;
    `)
    if (!(await waitFor(cdp, `document.querySelector('.book-card:not(.skeleton-card) .book-open-area')`, 60000))) throw new Error('书库没出书卡：' + appLog.slice(-500))
    await cdp.ev(`document.querySelector('.book-card:not(.skeleton-card) .book-open-area').click(); return true;`)
    const bodyReady = `(() => { const el = document.querySelector('.reader-content'); return Boolean(el && (el.textContent || '').length > 200); })()`
    if (!(await waitFor(cdp, bodyReady, 45000))) throw new Error('阅读页没渲染出正文')
    await sleep(1200)

    // 桩掉原生保存对话框，只收回 dataURL；卡片仍由 renderQuoteCardPng 画。
    const capture = await cdp.ev(`
      // contextBridge 暴露的 api 是只读的，改不动 dialog.saveImage；改为在画布出口截下 dataURL，
      // 然后让 toDataURL 抛错——renderQuoteCardPng 自带 try/catch 会返回 null，于是不会弹原生保存框。
      window.__quoteCard = null;
      const originalToDataUrl = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function (...args) {
        const dataUrl = originalToDataUrl.apply(this, args);
        if (String(args[0] || '').includes('png')) { window.__quoteCard = dataUrl; throw new Error('quote-card capture stub') }
        return dataUrl;
      };
      // 头几段可能是标题或空行：挑第一个真正有正文文字的段落。
      // 只选段内第一处文字：整段 selectNodeContents 会把段尾的「从此段朗读」按钮也包进去，
      // 选区算不出正文偏移，工具条就不会弹。
      let para = null;
      let first = null;
      let scanned = 0;
      for (const candidate of document.querySelectorAll('.reader-content p')) {
        scanned += 1;
        const text = (candidate.textContent || '').trim();
        // 段尾还有「从此段朗读」按钮的文字，所以取段内第一个 text 节点而不是整段。
        const node = [...candidate.childNodes].find((child) => child.nodeType === 3 && child.nodeValue.trim().length >= 18);
        if (node) { para = candidate; first = node; break }
      }
      if (!para || !first) {
        const all = [...document.querySelectorAll('.reader-content p')];
        return {
          ok: false,
          message: '没找到有文字的正文段落（p=' + all.length + ' scanned=' + scanned + '）',
          diag: { html: all.slice(0, 2).map((el) => el.outerHTML.slice(0, 300)) },
        };
      }
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(first, Math.min(18, first.length));
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
      const rect = para.getBoundingClientRect();
      para.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rect.left + 40, clientY: rect.top + 12 }));
      // 「生成金句卡片」不在默认钉住的三项里，要先展开「更多操作」菜单。
      for (let i = 0; i < 60; i += 1) {
        if (document.querySelector('.sel-popup')) { document.querySelector('[aria-label="更多操作"]')?.click(); break }
        await new Promise((r) => setTimeout(r, 200));
      }
      for (let i = 0; i < 60; i += 1) {
        const btn = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || '') === '生成金句卡片' || (b.getAttribute('title') || '') === '生成金句卡片' || b.textContent.trim() === '生成金句卡片');
        if (btn) { btn.click(); break }
        await new Promise((r) => setTimeout(r, 200));
      }
      for (let i = 0; i < 60; i += 1) {
        if (window.__quoteCard) return { ok: true, dataUrl: window.__quoteCard, quote: sel.toString().slice(0, 40) };
        await new Promise((r) => setTimeout(r, 200));
      }
      return {
        ok: false,
        message: '没拿到卡片 dataURL',
        diag: {
          popup: Boolean(document.querySelector('.sel-popup')),
          labels: [...document.querySelectorAll('.sel-bar-btn')].map((b) => b.getAttribute('aria-label')),
          selection: (window.getSelection()?.toString() || '').slice(0, 30),
          excerpt: window.__quoteDebug ?? null,
        },
      };
    `, 90000)
    if (!capture?.ok) throw new Error(`${capture?.message ?? '卡片生成失败'} ${JSON.stringify(capture?.diag ?? {})}`)
    const b64 = String(capture.dataUrl).replace(/^data:image\/png;base64,/, '')
    const png = Buffer.from(b64, 'base64')
    if (png.length < 5000) throw new Error(`卡片仅 ${png.length} 字节，疑似空白`)
    const path = join(evidenceDir, `quote-card-${variant.id}.png`)
    await writeFile(path, png)
    checked.push(variant.label)
    rows.push(`| ${variant.label} | \`quote-card-${variant.id}.png\` | ${Math.round(png.length / 1024)} KB | ${capture.quote} |`)
    await recordCard({ id: variant.id, label: variant.label, ok: true, bytes: png.length, quote: capture.quote, at: new Date().toISOString() })
    console.log(`PASS  ${variant.label}  — ${path}`)
  } catch (error) {
    failures += 1
    rows.push(`| ${variant.label} | 失败 | — | ${error instanceof Error ? error.message : String(error)} |`)
    await recordCard({ id: variant.id, label: variant.label, ok: false, error: error instanceof Error ? error.message : String(error), at: new Date().toISOString() })
    console.log(`FAIL  ${variant.label}  — ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    try { socket?.close() } catch { /* ignore */ }
    killTree(child.pid, userData)
    await rm(userData, { force: true, recursive: true }).catch(() => {})
    await sleep(600)
  }
}
  // 报告按「每个主题最近一次尝试」汇总：只跑了 --theme=night 就不再声称两个主题都通过。
  const recorded = await readFile(join(evidenceDir, 'quote-card-rows.jsonl'), 'utf8')
    .then((raw) => raw.split(String.fromCharCode(10)).filter(Boolean).map((line) => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean))
    .catch(() => [])
  const latest = new Map(recorded.map((record) => [record.id, record]))
  const merged = allThemes.filter((theme) => latest.has(theme.id)).map((theme) => {
    const record = latest.get(theme.id)
    return record.ok
      ? `| ${record.label} | \`quote-card-${record.id}.png\` | ${Math.round(record.bytes / 1024)} KB | ${record.quote} |`
      : `| ${record.label} | 失败 | — | ${record.error} |`
  })
  const scope = reportOnly ? allThemes : wanted2()
  const passedNow = scope.filter((theme) => latest.get(theme.id)?.ok).length
  const tail = `结论：${reportOnly ? '全部' : '本次'} ${scope.length} 个主题中 ${passedNow} 个拿到卡片`
  const md = ['# 金句卡片样图', '', '| 主题 | 文件 | 大小 | 选中片段 |', '|---|---|---|---|', ...(merged.length ? merged : rows), '',
    `生成时间：${new Date().toISOString()}`, '', tail].join(String.fromCharCode(10))
  await writeFile(join(evidenceDir, 'quote-card.md'), md, 'utf8')
  console.log(md)
  if (failures) process.exitCode = 1
}
