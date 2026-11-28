// UX 验收驱动：起真实 Electron（预置夹具书库 + mock AI），CDP 遥控界面，逐屏截图。
// 用法: node .tmp-agent/ux-audit/drive.mjs
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const SHOTS = join(root, '.tmp-agent', 'ux-audit', 'shots')
await mkdir(SHOTS, { recursive: true })
const PORT = 37000 + Math.floor(Math.random() * 2000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const lib = await mkdtemp(join(tmpdir(), 'spbf-ux-lib-'))
const userData = await mkdtemp(join(tmpdir(), 'spbf-ux-user-'))
await writeFile(join(userData, 'settings.json'), JSON.stringify({
  libraryPath: lib,
  ai: { baseURL: 'http://127.0.0.1:18080/v1', model: 'mock-1' },
}, null, 2), 'utf-8')
console.log(`LIB=${lib}`)
console.log(`USERDATA=${userData}`)

const child = spawn(electronPath, [root, '--no-sandbox', `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`, '--no-auto-update-check'], {
  stdio: ['ignore', 'pipe', 'pipe'],
})
let appLog = ''
child.stdout.on('data', (c) => { appLog += String(c) })
child.stderr.on('data', (c) => { appLog += String(c) })

const killTree = () => {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else child.kill('SIGTERM')
  } catch {}
}
process.on('exit', killTree)

let target
for (let i = 0; i < 100; i += 1) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    target = list.find((t) => t.type === 'page' && t.url.startsWith('file:'))
    if (target) break
  } catch {}
  await sleep(300)
}
if (!target) { console.error('NO TARGET\n' + appLog.slice(-3000)); process.exit(1) }

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
let nextId = 1
const pending = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (!m.id) return
  const w = pending.get(m.id); if (!w) return
  pending.delete(m.id)
  m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result)
}
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++
  pending.set(id, { resolve, reject })
  ws.send(JSON.stringify({ id, method, params }))
})
const ev = async (body) => {
  const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' | ' + (r.exceptionDetails.exception?.description || ''))
  return r.result?.value
}
const waitFor = async (expr, timeout = 20000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try { if (await ev(`return (${expr});`)) return true } catch {}
    await sleep(200)
  }
  return false
}
const shot = async (name) => {
  const r = await cdp('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'))
  console.log('SHOT', name)
}
const clickAt = async (x, y) => {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    await sleep(60)
  }
}
const clickSel = async (sel) => {
  const box = await ev(`const el = document.querySelector(${JSON.stringify(sel)}); if(!el) return null; const r = el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,tag:el.tagName,text:(el.innerText||'').slice(0,60)}`)
  if (!box) { console.log('NO SEL', sel); return null }
  await clickAt(box.x, box.y)
  return box
}
await cdp('Page.enable')
await cdp('Emulation.setFocusEmulationEnabled', { enabled: true })
await cdp('Emulation.setDeviceMetricsOverride', { width: 1380, height: 880, deviceScaleFactor: 1, mobile: false })

const consoleErrors = []
await cdp('Runtime.enable')
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text)
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args?.map(a => a.value || a.description).join(' '))
})

console.log('=== app started, url:', target.url)
await waitFor(`document.querySelector('.app-shell') != null`, 30000)
await sleep(1200)

globalThis.__ux = { ev, waitFor, shot, clickSel, clickAt, cdp, sleep, consoleErrors, lib, userData }

await shot('01-first-launch')
console.log('TAB STATE:', await ev(`return [...document.querySelectorAll('.nav-btn')].map(b => b.classList.contains('active') ? '*'+b.innerText.trim() : b.innerText.trim()).join(' | ')`))

console.log('BROWSE DOM:', await ev(`
  const txt = document.body.innerText.slice(0, 1500);
  const inputs = [...document.querySelectorAll('input')].map(i => i.placeholder || i.value).join(' | ');
  const btns = [...document.querySelectorAll('button')].map(b => b.innerText.trim()).filter(Boolean).join(' | ');
  return JSON.stringify({ inputs, btns: btns.slice(0, 500), txt: txt.slice(0, 800) });
`))
await shot('02-browse-empty')

console.log('ADDR INPUT:', await ev(`
  const i = [...document.querySelectorAll('input')].find(i => (i.placeholder||'').match(/http|地址|网址|URL|搜索/i)) || document.querySelector('input');
  return i ? (i.placeholder || i.outerHTML.slice(0,120)) : null;
`))
await ev(`
  const i = [...document.querySelectorAll('input')].find(i => (i.placeholder||'').match(/http|地址|网址|URL|搜索/i)) || document.querySelector('input');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(i, 'http://127.0.0.1:5180/index.html');
  i.dispatchEvent(new Event('input', {bubbles:true}));
  i.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
  i.dispatchEvent(new KeyboardEvent('keyup', {key:'Enter', bubbles:true}));
`)
await sleep(2500)
await shot('03-browse-catalog')

await clickSel('.nav-btn:nth-of-type(2)')
await sleep(800)
await shot('04-library-empty')
console.log('LIBRARY TEXT:', await ev(`return document.body.innerText.slice(0, 1200)`))

await clickSel('.nav-btn:nth-of-type(4)')
await sleep(900)
await shot('05-settings')
console.log('SETTINGS TEXT:', await ev(`return document.body.innerText.slice(0, 2000)`))
await ev(`const sc = document.querySelector('.main') || document.scrollingElement; sc.scrollTo(0, 900)`)
await sleep(300)
await shot('05c-settings-scrolled')
await ev(`const sc = document.querySelector('.main') || document.scrollingElement; sc.scrollTo(0, 0)`)

await clickSel('.nav-btn:nth-of-type(3)')
await sleep(700)
await shot('06-reader-empty')
console.log('READER TEXT:', await ev(`return document.body.innerText.slice(0, 1000)`))

await clickSel('.nav-btn:nth-of-type(1)')
await sleep(1500)
console.log('DL BTN:', await ev(`const b=[...document.querySelectorAll('button')].find(b=>/下载本书|下载/.test(b.innerText)); return b?b.innerText.trim():null`))
await shot('07-browse-loaded')

console.log('CONSOLE ERRORS:', JSON.stringify(consoleErrors.slice(0, 10)))
console.log('DONE-PHASE1')
await sleep(3600000)
