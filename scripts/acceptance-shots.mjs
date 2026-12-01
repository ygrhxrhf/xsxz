// 验收截图：起真 Electron，按屏截图，关进程，产出可直接贴进 issue 的评论片段。
//
// 用法：
//   node scripts/acceptance-shots.mjs                          # 默认截 书库/设置
//   node scripts/acceptance-shots.mjs --shots=browse,library,settings,reader
//   node scripts/acceptance-shots.mjs --library=D:/some/library  # 用指定书库
//
// 产出：
//   .multi-agent/shots/<stamp>/<screen>.png
//   .multi-agent/shots/<stamp>/report.md   ← 直接 multica issue comment add --content-file
// 退出码非 0 = 启动失败或截图不完整。
//
// 两条硬约束：
// 1) 永远用独立 --user-data-dir：应用有单实例锁，复用真实 userData 会被正在运行的实例踢下线。
// 2) 无论成功失败，退出前务必杀掉 Electron 进程树；in_place 模式下残留进程会锁住工作目录。
import { execFileSync, spawn } from 'node:child_process'
import http from 'node:http'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const PORT = 37000 + Math.floor(Math.random() * 2000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const arg = (name, fb) => { const h = process.argv.find((a) => a.startsWith(`--${name}=`)); return h ? h.slice(name.length + 3) : fb }
const hasFlag = (n) => process.argv.includes(`--${n}`)

const SCREENS = {
  browse: { label: '浏览', ready: '.browse-body', settle: 1200 },
  library: { label: '书库', ready: '.page.library-page, .settings-page, .browse-body', settle: 1500, content: '.book-card:not(.skeleton-card), .library-empty, .web-shelf-card' },
  settings: { label: '设置', ready: '.app-nav, .settings-page', settle: 1200 },
  reader: { label: '阅读', ready: '.app-nav', settle: 1200 },
}
const wanted = arg('shots', 'library,settings').split(',').map((s) => s.trim()).filter(Boolean)
for (const s of wanted) {
  if (!SCREENS[s]) { console.error(`未知屏名: ${s}（可选 ${Object.keys(SCREENS).join(', ')}）`); process.exit(2) }
}

const realSettingsPath = join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'spbf', 'settings.json')
const realLibrary = join(homedir(), 'spbf', 'library')
const library = arg('library', null) || realLibrary

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const shotsDir = join(root, '.multi-agent', 'shots', stamp)

let userData = null
let child = null
let socket = null

function killTree(pid) {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      // taskkill /T 有时漏掉已脱离父进程的 renderer/utility，补一次按命令行的精确清理
      execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
      execFileSync('powershell', ['-NoProfile', '-Command',
        `Get-CimInstance Win32_Process -Filter "name='electron.exe'" | Where-Object { $_.CommandLine -like '*${userData}*' } | ForEach-Object { taskkill /pid $_.ProcessId /F | Out-Null }`,
      ], { stdio: 'ignore', timeout: 20000 })
    } else {
      try { process.kill(-pid, 'SIGKILL') } catch { process.kill(pid, 'SIGKILL') }
    }
  } catch { /* 已退出或没有匹配 */ }
}

let shuttingDown = false
async function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  try { socket?.close() } catch { /* ignore */ }
  if (child && !hasFlag('keep-open')) killTree(child.pid)
  // 等目录锁释放再删临时目录，删不掉就留着（不影响结果）
  if (userData) {
    for (let i = 0; i < 5; i += 1) {
      if (await rm(userData, { force: true, recursive: true }).then(() => true).catch(() => false)) return
      await sleep(800)
    }
  }
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => { void shutdown().then(() => process.exit(130)) })
}

function probeJson(path, timeout = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path, family: 4, timeout }, (res) => {
      let body = ''
      res.on('data', (d) => { body += d })
      res.on('end', () => { try { resolve({ ok: true, json: JSON.parse(body) }) } catch { resolve({ ok: false, err: 'bad json' }) } })
    })
    req.on('error', (e) => resolve({ ok: false, err: e.code || e.message }))
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, err: 'timeout' }) })
  })
}

class Cdp {
  constructor(ws) {
    this.ws = ws; this.n = 0; this.pending = new Map(); this.events = []
    ws.onclose = () => {
      for (const [, w] of this.pending) w.reject(new Error('CDP 连接已关闭（应用可能已退出）'))
      this.pending.clear()
    }
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id) {
        const w = this.pending.get(m.id); if (!w) return
        this.pending.delete(m.id)
        m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result)
      } else this.events.push(m)
    }
  }
  send(method, params = {}, timeout = 20000) {
    const id = ++this.n
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} 超时 ${timeout}ms`))
      }, timeout)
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

async function prepareProfile() {
  userData = await mkdtemp(join(tmpdir(), 'spbf-acceptance-'))
  let base = {}
  try { base = JSON.parse(await readFile(realSettingsPath, 'utf8')) } catch { /* 没装过就空着 */ }
  // 只带不影响判定的视觉偏好；密钥类一律不带，避免把用户凭据写进临时目录。
  const seeded = {
    libraryPath: library,
    reader: base.reader || undefined,
    webReading: base.webReading || undefined,
  }
  await writeFile(join(userData, 'settings.json'), JSON.stringify(seeded, null, 2), 'utf8')
}

async function connect() {
  let target
  for (let i = 0; i < 120; i += 1) {
    const r = await probeJson('/json/list')
    if (r.ok) {
      target = r.json.find((t) => t.type === 'page' && (t.url || '').startsWith('file:'))
      if (target) break
    }
    if (child && child.exitCode !== null) throw new Error(`应用提前退出，退出码 ${child.exitCode}`)
    await sleep(400)
  }
  if (!target) throw new Error('90 秒内没等到渲染页 CDP target')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  socket = ws
  const cdp = new Cdp(ws)
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  try {
    const { windowId } = await cdp.send('Browser.getWindowForTarget')
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1440, height: 900, windowState: 'normal' } })
  } catch { /* 平台不支持就按默认尺寸 */ }
  return cdp
}

async function waitFor(cdp, expr, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      if (await cdp.ev(`return Boolean(${expr});`, 15000)) return true
    } catch (e) {
      // 主线程忙或暂时不可用，继续重试而不是直接失败
      if (String(e).includes('超时')) {
        await sleep(400)
        continue
      }
      // 其他错误也重试
    }
    await sleep(400)
  }
  return false
}

function collectErrors(cdp) {
  const out = []
  for (const e of cdp.events) {
    if (e.method === 'Runtime.exceptionThrown') out.push(`exception: ${e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text || 'unknown'}`)
    if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') {
      const t = (e.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').trim()
      if (t) out.push(`console.error: ${t.slice(0, 300)}`)
    }
    if (e.method === 'Log.entryAdded' && e.params.entry?.level === 'error') out.push(`log: ${(e.params.entry.text || '').slice(0, 300)}`)
  }
  return out
}

async function main() {
  await mkdir(shotsDir, { recursive: true })
  await prepareProfile()

  child = spawn(electronPath, [root, '--no-sandbox', `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`], { stdio: ['ignore', 'pipe', 'pipe'] })
  let appOut = ''
  child.stdout.on('data', (c) => { appOut += String(c) })
  child.stderr.on('data', (c) => { appOut += String(c) })

  const cdp = await connect()
  if (!(await waitFor(cdp, `document.querySelector('.app-nav')`, 45000))) throw new Error('界面 45 秒内没渲染出 .app-nav')

  // 等应用真正空闲（书库列表加载完），避免后续 Runtime.evaluate 撞上主线程忙导致 CDP 超时
  const appIdle = `document.querySelector('.book-card:not(.skeleton-card), .library-empty, .web-shelf-card, .settings-page')`
  if (!(await waitFor(cdp, appIdle, 60000))) {
    console.warn('警告：书库 60 秒内未加载完，继续尝试截图（可能超时）')
  }

  const shots = []
  const failures = []
  for (const name of wanted) {
    const spec = SCREENS[name]
    const clicked = await cdp.ev(`
      const btn = [...document.querySelectorAll('.nav-btn')].find((b) => b.querySelector('.nav-label')?.textContent === ${JSON.stringify(spec.label)});
      if (!btn) return false; btn.click(); return true;
    `)
    if (!clicked) { failures.push(`找不到导航项「${spec.label}」`); continue }
    if (!(await waitFor(cdp, spec.ready, 20000))) failures.push(`${spec.label}: 页面容器 20 秒内未出现`)
    if (spec.content) {
      // 书库要把列表/空态渲染出来才截，否则拍到的是骨架屏
      if (!(await waitFor(cdp, spec.content, 45000))) failures.push(`${spec.label}: 45 秒内仍是骨架屏，数据没加载出来`)
    }
    await sleep(spec.settle)
    let data
    try {
      data = (await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }, 60000)).data
    } catch (e) {
      failures.push(`${spec.label}: 截图失败 ${e instanceof Error ? e.message : String(e)}`)
      continue
    }
    const png = Buffer.from(data, 'base64')
    if (png.length < 8000) failures.push(`${spec.label}: 截图仅 ${png.length} 字节，疑似白屏`)
    const path = join(shotsDir, `${name}.png`)
    await writeFile(path, png)
    shots.push({ name, label: spec.label, bytes: png.length })
  }

  const errs = collectErrors(cdp)
  const md = buildReport({ shots, errs, failures, appOut })
  await writeFile(join(shotsDir, 'report.md'), md, 'utf8')
  console.log(md)
  if (failures.length) process.exitCode = 1
}

function buildReport({ shots, errs, failures, appOut }) {
  const L = []
  L.push('## 验收截图', '')
  L.push(`- 截图目录：\`.multi-agent/shots/${stamp}/\``)
  L.push(`- 屏幕：${wanted.map((s) => SCREENS[s].label).join(' / ')}`)
  L.push(`- 相机：1440×900，独立临时配置目录（未改动你的设置与凭据）`)
  L.push(`- 书库：\`${library}\``, '')
  for (const s of shots) L.push(`### ${s.label}`, '', `![${s.label}](./${s.name}.png)`, '')
  if (errs.length) {
    L.push('### 渲染进程报错', '')
    for (const e of errs.slice(0, 10)) L.push(`- ${e}`)
    L.push('')
  }
  const appErr = appOut.split('\n').filter((l) => /error|Error|failed|Failed/.test(l)).slice(-5)
  if (appErr.length) L.push('### 主进程日志里的 error', '', '```', appErr.join('\n'), '```', '')
  L.push('### 结果', '')
  if (failures.length) {
    L.push(`截图未全部成功，${failures.length} 项问题：`, '')
    for (const f of failures) L.push(`- ${f}`)
    L.push('', '以上是截图管线的问题，需要开发排查，不代表界面好坏。')
  } else {
    L.push(`截图完成，${shots.length} 屏。${errs.length ? '渲染进程有 error 日志，见上。' : '渲染进程无 error 级日志。'}`)
  }
  L.push('', '**请你看图判断是否满意。** 满意就在平台上设 `done`；不满意在评论里写具体意见，状态改回 `in_progress` 交开发返工。')
  return L.join('\n')
}

try {
  await main()
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e)
  const md = `## 验收截图失败\n\n- 原因：${msg}\n- 目录：\`.multi-agent/shots/${stamp}/\`\n\n应用没能正常启动或截图，本轮无可用截图。\n\n**需要开发排查启动问题。**`
  await mkdir(shotsDir, { recursive: true }).catch(() => {})
  await writeFile(join(shotsDir, 'report.md'), md, 'utf8').catch(() => {})
  console.log(md)
  process.exitCode = 1
} finally {
  await shutdown()
}
