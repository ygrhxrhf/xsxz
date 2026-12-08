// 经典模式视觉验证：起真 Electron，按预设的 reader 偏好逐个变体打开阅读页截图。
//
// 为什么需要它：P4（页边距 / 字距 / 自定义背景 / 自定义字体）与 P4.5（微信读书浅色 / 夜间）
// 的验收项写的是「Electron 真机截图」。单测只能证明字段接通，证明不了「看上去真的变了」。
//
// 用法：npm run build 之后
//   node scripts/classic-visual-verify.mjs                 # 全部变体
//   node scripts/classic-visual-verify.mjs --only=font    # 只跑某几个变体（逗号分隔）
//
// 产出：.multi-agent/evidence/classic-<variant>.png + .multi-agent/evidence/classic-visual.md
// 退出码非 0 = 有变体没截到或截图疑似空页。
//
// 约束同 acceptance-shots.mjs：独立 --user-data-dir（单实例锁）、退出前杀进程树。
import { execFileSync, spawn } from 'node:child_process'
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const arg = (name, fb) => { const h = process.argv.find((a) => a.startsWith(`--${name}=`)); return h ? h.slice(name.length + 3) : fb }

const realLibrary = join(homedir(), 'spbf', 'library')
const fixtureBook = 'd_0057f688e188dd01'
const fontSource = 'C:/Windows/Fonts/simkai.ttf'
const backgroundSource = join(root, 'docs', 'img', 'realbook-flip-seam-2026-11-10-flip-1.png')

const base = {
  fontSize: 18,
  lineHeight: 1.8,
  theme: 'paper',
  fontFamily: 'serif',
  contentWidth: 'medium',
  paragraphSpacing: 'normal',
  paragraphIndent: true,
  focusMode: 'off',
  readingMode: 'scroll',
  bookView: 'classic',
}

const variants = [
  { id: 'margin-narrow', label: 'P4 页边距·窄', reader: { pageMargin: 'narrow' } },
  { id: 'margin-wide', label: 'P4 页边距·宽', reader: { pageMargin: 'wide' } },
  { id: 'letter-spacing', label: 'P4 字距 3px', reader: { letterSpacing: 3 } },
  { id: 'background-light', label: 'P4 自定义背景·浅色', reader: { customBackground: { kind: 'color', color: '#f4ecd8' } } },
  { id: 'background-night', label: 'P4 自定义背景·夜间压暗', reader: { theme: 'night', customBackground: { kind: 'color', color: '#3a2f26' } } },
  { id: 'custom-font', label: 'P4 自定义字体（楷体）', reader: { customFontName: 'verify-kai.ttf' } },
  { id: 'weread-light', label: 'P4.5 外观包·浅色', reader: { theme: 'weread-light' } },
  { id: 'weread-night', label: 'P4.5 外观包·夜间', reader: { theme: 'weread-night' } },
]
const only = arg('only', null)
const wanted = only ? variants.filter((v) => only.split(',').includes(v.id)) : variants
if (!wanted.length) { console.error(`没有匹配的变体：${only}`); process.exit(2) }

const evidenceDir = join(root, '.multi-agent', 'evidence')
let fixtureLibrary = null
let child = null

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

/** 只把一本书和它的索引拷进临时书库：不碰用户真实书库，也避免整库 1GB 的拷贝。 */
async function prepareFixtureLibrary() {
  if (fixtureLibrary) return fixtureLibrary
  fixtureLibrary = await mkdtemp(join(tmpdir(), 'spbf-visual-lib-'))
  const index = JSON.parse(await readFile(join(realLibrary, 'index.json'), 'utf8'))
  await cp(join(realLibrary, fixtureBook), join(fixtureLibrary, fixtureBook), { recursive: true })
  await mkdir(join(fixtureLibrary, 'fonts'), { recursive: true })
  await mkdir(join(fixtureLibrary, 'backgrounds'), { recursive: true })
  const font = await stat(fontSource).catch(() => null)
  if (font) await copyFile(fontSource, join(fixtureLibrary, 'fonts', 'verify-kai.ttf'))
  const background = await stat(backgroundSource).catch(() => null)
  if (background) await copyFile(backgroundSource, join(fixtureLibrary, 'backgrounds', 'verify-bg.png'))
  const books = (index.books ?? index.items ?? []).filter((b) => (b.id ?? b.dirName) === fixtureBook)
  const shaped = index.books ? { ...index, books } : { ...index, items: books }
  await writeFile(join(fixtureLibrary, 'index.json'), JSON.stringify(shaped, null, 2), 'utf8')
  return fixtureLibrary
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
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v) },
        reject: (e) => { clearTimeout(timer); reject(e) },
      })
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
    try {
      if (await cdp.ev(`return Boolean(${expr});`, 10000)) return true
    } catch { /* 主线程忙，继续等 */ }
    await sleep(300)
  }
  return false
}

async function capture(variant) {
  const userData = await mkdtemp(join(tmpdir(), `spbf-visual-${variant.id}-`))
  const port = 38000 + Math.floor(Math.random() * 2000)
  await writeFile(join(userData, 'settings.json'), JSON.stringify({
    libraryPath: fixtureLibrary,
    reader: { ...base, ...variant.reader },
  }, null, 2), 'utf8')
  child = spawn(electronPath, [root, '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { stdio: ['ignore', 'pipe', 'pipe'] })
  let socket = null
  try {
    let target = null
    for (let i = 0; i < 150; i += 1) {
      const r = await probeJson(port, '/json/list')
      if (r.ok) {
        target = r.json.find((t) => t.type === 'page' && (t.url || '').startsWith('file:'))
        if (target) break
      }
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
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1440, height: 900, windowState: 'normal' } })
    } catch { /* 尺寸拿不到就用默认 */ }

    // 先切到书库（起始页是浏览），再点第一本书，最后等正文出来。
    // 每次 Runtime.evaluate 都短：这台机器上一次 CDP 往返可能几秒，长轮询会把整条通道拖死。
    await waitFor(cdp, `document.querySelector('.app-nav')`, 45000)
    const switched = await cdp.ev(`
      const btn = [...document.querySelectorAll('.nav-btn')].find((b) => b.querySelector('.nav-label')?.textContent === '书库');
      if (!btn) return false; btn.click(); return true;
    `)
    if (!switched) throw new Error('找不到导航项「书库」')
    if (!(await waitFor(cdp, `document.querySelector('.book-card:not(.skeleton-card)')`, 45000))) throw new Error('书库 45 秒内没有可点的书卡')
    // 打开书是卡片里的 .book-open-area 按钮，点整张卡片不会触发（卡片只挂 hover 事件）。
    await cdp.ev(`document.querySelector('.book-card:not(.skeleton-card) .book-open-area')?.click(); return true;`)
    const bodyReady = `(() => { const el = document.querySelector('.reader-content'); return Boolean(el && (el.textContent || '').length > 200); })()`
    if (!(await waitFor(cdp, bodyReady, 45000))) {
      // 失败也要留证据：截一张图 + 抓一段当前 DOM 文本，否则只知道「没渲染」没法判断卡在哪。
      const data = (await cdp.send('Page.captureScreenshot', { format: 'png' }, 30000)).data
      await writeFile(join(evidenceDir, `classic-${variant.id}-fail.png`), Buffer.from(data, 'base64'))
      const dump = await cdp.ev(`return { text: (document.body?.innerText || '').slice(0, 400), content: Boolean(document.querySelector('.reader-content')) };`, 15000).catch(() => null)
      throw new Error(`阅读页 45 秒内没渲染出正文（reader-content=${dump?.content}）：${dump?.text ?? '取不到 DOM'}`)
    }
    await sleep(1500)
    // 截图之外再取一份计算样式：这份能直接对比「档位真的变了」，截图要人眼。
    const metrics = await cdp.ev(`
      const content = document.querySelector('.reader-content');
      const para = content?.querySelector('p');
      const cs = content ? getComputedStyle(content) : null;
      const ps = para ? getComputedStyle(para) : null;
      const under = document.elementFromPoint(60, 400);
      const chain = [];
      for (let el = content; el && chain.length < 6; el = el.parentElement) {
        const s = getComputedStyle(el);
        chain.push((el.className || el.tagName) + ':' + s.backgroundColor);
      }
      return {
        paddingLeft: cs?.paddingLeft ?? '',
        paddingRight: cs?.paddingRight ?? '',
        letterSpacing: ps?.letterSpacing ?? cs?.letterSpacing ?? '',
        fontFamily: (ps?.fontFamily ?? cs?.fontFamily ?? '').slice(0, 80),
        surface: under ? getComputedStyle(under).backgroundColor : '',
        chain,
        customVar: getComputedStyle(document.documentElement).getPropertyValue('--reader-custom-bg').trim(),
      };
    `, 15000).catch(() => null)
    const data = (await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }, 60000)).data
    const png = Buffer.from(data, 'base64')
    if (png.length < 15000) throw new Error(`截图仅 ${png.length} 字节，疑似空页`)
    const path = join(evidenceDir, `classic-${variant.id}.png`)
    await writeFile(path, png)
    return { path, bytes: png.length, metrics }
  } finally {
    try { socket?.close() } catch { /* ignore */ }
    killTree(child.pid, userData)
    child = null
    for (let i = 0; i < 5; i += 1) {
      if (await rm(userData, { force: true, recursive: true }).then(() => true).catch(() => false)) break
      await sleep(800)
    }
  }
}

await mkdir(evidenceDir, { recursive: true })
await prepareFixtureLibrary()
const rows = []
let failures = 0
for (const variant of wanted) {
  try {
    const shot = await capture(variant)
    const m = shot.metrics ?? {}
    rows.push(`| ${variant.label} | \`classic-${variant.id}.png\` | ${Math.round(shot.bytes / 1024)} KB | ${m.paddingLeft ?? ''} | ${m.letterSpacing ?? ''} | ${m.surface ?? ''} | ${m.fontFamily ?? ''} | ${(m.chain ?? []).join(' < ')} |`)
    console.log(`PASS  ${variant.label}  — ${shot.path}`)
  } catch (error) {
    // 这台机器上一次 CDP 往返可能几十秒，偶发超时不代表产品坏了：同一个变体重试两次再判失败。
    let last = error
    let shot = null
    for (let attempt = 0; attempt < 2 && !shot; attempt += 1) {
      await sleep(1500)
      shot = await capture(variant).catch((retryError) => { last = retryError; return null })
    }
    if (shot) {
      const m = shot.metrics ?? {}
      rows.push(`| ${variant.label} | \`classic-${variant.id}.png\` | ${Math.round(shot.bytes / 1024)} KB | ${m.paddingLeft ?? ''} | ${m.letterSpacing ?? ''} | ${m.surface ?? ''} | ${m.fontFamily ?? ''} | ${(m.chain ?? []).join(' < ')} |`)
      console.log(`PASS  ${variant.label}  — ${shot.path}（重试后）`)
      continue
    }
    failures += 1
    rows.push(`| ${variant.label} | 截图失败 | — | — | — | — | — | ${last instanceof Error ? last.message : String(last)} |`)
    console.log(`FAIL  ${variant.label}  — ${last instanceof Error ? last.message : String(last)}`)
  }
}
const md = ['# 经典模式视觉验证', '', '| 变体 | 截图 | 大小 | 正文 padding-left | letter-spacing | 纸面背景 | 字体族 | 背景链 |', '|---|---|---|---|---|---|---|---|', ...rows, '',
  `生成时间：${new Date().toISOString()}`, '', `结论：${failures === 0 ? '全部变体截到' : `${failures} 个变体失败`}`].join('\n')
await writeFile(join(evidenceDir, 'classic-visual.md'), md, 'utf8')
console.log(md)
if (failures) process.exitCode = 1
