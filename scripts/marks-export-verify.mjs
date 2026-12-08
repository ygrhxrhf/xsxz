// 标注导出验证：真起 Electron，在夹具书上写一条划线 + 一条书签，走真实 IPC 导出 Markdown，
// 再读回文件核对内容。
//
// 为什么不能只靠单测：`marksExport.ts` 的单测覆盖了字符串拼接，但「导出按钮 → IPC → 落盘」
// 这条链路（写确认、目录创建、章节名解析）只有真进程能证明。
//
// 用法：npm run build 之后 `node scripts/marks-export-verify.mjs`
// 产出：.multi-agent/evidence/marks-export.md + 导出文件路径打印在报告里。
import { execFileSync, spawn } from 'node:child_process'
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const realLibrary = join(homedir(), 'spbf', 'library')
const fixtureBook = 'd_0057f688e188dd01'
const evidenceDir = join(root, '.multi-agent', 'evidence')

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
const library = await mkdtemp(join(tmpdir(), 'spbf-export-lib-'))
await cp(join(realLibrary, fixtureBook), join(library, fixtureBook), { recursive: true })
const index = JSON.parse(await readFile(join(realLibrary, 'index.json'), 'utf8'))
const books = (index.books ?? index.items ?? []).filter((b) => (b.id ?? b.dirName) === fixtureBook)
await writeFile(join(library, 'index.json'), JSON.stringify(index.books ? { ...index, books } : { ...index, items: books }, null, 2))
const outDir = await mkdtemp(join(tmpdir(), 'spbf-export-out-'))
const userData = await mkdtemp(join(tmpdir(), 'spbf-export-data-'))
await writeFile(join(userData, 'settings.json'), JSON.stringify({ libraryPath: library }, null, 2))

const port = 40000 + Math.floor(Math.random() * 2000)
const child = spawn(electronPath, [root, '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { stdio: ['ignore', 'pipe', 'pipe'] })
let appLog = ''
child.stdout.on('data', (chunk) => { appLog += String(chunk) })
child.stderr.on('data', (chunk) => { appLog += String(chunk) })
let socket = null
let failures = 0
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
  if (!(await waitFor(cdp, `document.querySelector('.app-nav')`, 45000))) throw new Error('界面没渲染出来：' + appLog.slice(-600))

  const added = await cdp.ev(`
    const bookId = ${JSON.stringify(fixtureBook)};
    const list = await window.api.library.get(bookId);
    const chapters = list?.book?.chapters ?? list?.chapters ?? [];
    const chapter = chapters.find((c) => c.status === 'ready');
    if (!chapter) return { ok: false, message: '夹具书没有 ready 章节' };
    const body = (await window.api.library.readChapter(bookId, chapter.id))?.chapter?.body ?? '';
    const excerpt = body.replace(/\\s+/g, ' ').slice(0, 20);
    const hi = await window.api.annotations.add({ bookId, chapterId: chapter.id, kind: 'highlight', start: 0, end: excerpt.length, excerpt, note: '导出验证备注', tags: ['验证'], color: 'yellow', createdAt: new Date().toISOString() });
    const bm = await window.api.annotations.add({ bookId, chapterId: chapter.id, kind: 'bookmark', start: 0, end: 0, excerpt: '', createdAt: new Date().toISOString() });
    return { ok: Boolean(hi?.ok && bm?.ok), chapterTitle: chapter.title, chapterId: chapter.id, excerpt, message: hi?.message || bm?.message };
  `, 60000)
  if (!added?.ok) throw new Error(`写标注失败：${added?.message ?? '未知'}`)

  const exported = await cdp.ev(`
    return await window.api.annotations.exportMarkdown(${JSON.stringify(fixtureBook)}, ${JSON.stringify(outDir)});
  `, 60000)
  if (!exported?.ok) throw new Error(`导出失败：${exported?.message ?? JSON.stringify(exported)}`)

  const file = exported.path ?? exported.file ?? ''
  const text = file ? await readFile(file, 'utf8').catch(() => '') : ''
  // 断言要落在具体的条目行上：`验证` 在备注里也出现，`书签` 在文件头统计里也出现，
  // 拿这两个词做 includes 会在「标签没导出」「书签没导出」时照样通过。
  const checks = [
    ['导出文件已落盘', text.length > 200],
    ['含章节标题行', text.includes('## ' + added.chapterTitle)],
    ['含原文片段', text.includes('「' + added.excerpt)],
    ['含批注行', text.includes('- 批注：导出验证备注')],
    ['含标签行', text.includes('- 标签：#验证')],
    ['含书签条目', /^- 书签（/m.test(text)],
  ]
  const rows = checks.map(([label, ok]) => {
    if (!ok) failures += 1
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`)
    return `| ${label} | ${ok ? '✅' : '❌'} |`
  })
  const md = ['# 标注导出验证', '', `- 夹具书：\`${fixtureBook}\``, `- 导出文件：\`${file}\``,
    `- 生成时间：${new Date().toISOString()}`, '', '| 检查 | 结果 |', '|---|---|', ...rows, '',
    '## 导出内容（前 1200 字）', '', '```markdown', text.slice(0, 1200), '```', ''].join('\n')
  await writeFile(join(evidenceDir, 'marks-export.md'), md, 'utf8')
  console.log(md)
} catch (error) {
  failures += 1
  console.log(`FAIL  ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  try { socket?.close() } catch { /* ignore */ }
  killTree(child.pid, userData)
  for (const dir of [userData, library, outDir]) {
    await rm(dir, { force: true, recursive: true }).catch(() => {})
  }
}
if (failures) process.exitCode = 1
