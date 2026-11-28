// 真机验收：预置夹具书库为临时目录，起真实 Electron，走「浏览 → 下载本书 → 书库 → 阅读」。
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const SHOTS = join(root, '.tmp-agent', 'ux-audit', 'shots-electron')
await mkdir(SHOTS, { recursive: true })
const PORT = 38000 + Math.floor(Math.random() * 1500)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const lib = await mkdtemp(join(tmpdir(), 'spbf-ux2-lib-'))
const userData = await mkdtemp(join(tmpdir(), 'spbf-ux2-user-'))
await writeFile(join(userData, 'settings.json'), JSON.stringify({ libraryPath: lib }, null, 2), 'utf-8')
console.log(`LIB=${lib}`)

const child = spawn(electronPath, [root, '--no-sandbox', `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`, '--no-auto-update-check'], { stdio: ['ignore','pipe','pipe'] })
let appLog = ''
child.stdout.on('data', (c) => { appLog += String(c) })
child.stderr.on('data', (c) => { appLog += String(c) })
const killTree = () => { try { if (process.platform==='win32') execFileSync('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore'}); else child.kill('SIGTERM') } catch {} }
process.on('exit', killTree)

const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
let mainT, browseT
for (let i = 0; i < 120; i += 1) {
  try {
    const list = await targets()
    mainT = list.find((t) => t.type === 'page' && t.url.startsWith('file:'))
    browseT = list.find((t) => t.type === 'page' && t.url.startsWith('http'))
    if (mainT && browseT) break
  } catch {}
  await sleep(300)
}
if (!mainT) { console.error('NO MAIN\n'+appLog.slice(-2500)); process.exit(1) }
console.log('MAIN', mainT.url)
console.log('BROWSE', browseT ? browseT.url : 'none yet')

function connect(t) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(t.webSocketDebuggerUrl)
    ws.onopen = () => resolve(ws); ws.onerror = reject
  })
}
const conns = new Map()
let idc = 1
const pending = new Map()
async function sessionFor(t) {
  const ws = await connect(t)
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (!m.id) return
    const w = pending.get(m.id); if (!w) return
    pending.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result)
  }
  return {
    cdp: (method, params={}) => new Promise((resolve, reject)=>{ const id=idc++; pending.set(id,{resolve,reject}); ws.send(JSON.stringify({id,method,params})) }),
    ev: async (body) => { const s = await new Promise((resolve,reject)=>{ const id=idc++; pending.set(id,{resolve,reject}); ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression:`(async()=>{${body}})()`,awaitPromise:true,returnByValue:true}})) }); if(s.exceptionDetails) throw new Error(s.exceptionDetails.text+' | '+(s.exceptionDetails.exception?.description||'')); return s.result?.value },
  }
}
const main = await sessionFor(mainT)
await main.cdp('Page.enable')
await main.cdp('Emulation.setFocusEmulationEnabled', { enabled: true })
await main.cdp('Emulation.setDeviceMetricsOverride', { width: 1380, height: 880, deviceScaleFactor: 1, mobile: false })
const shot = async (s, name) => { const r = await s.cdp('Page.captureScreenshot',{format:'png'}); await writeFile(join(SHOTS,`${name}.png`),Buffer.from(r.data,'base64')); console.log('SHOT',name) }
const waitFor = async (s, expr, timeout=20000) => { const t0=Date.now(); while(Date.now()-t0<timeout){ try{ if(await s.ev(`return (${expr});`))return true }catch{} await sleep(200)} return false }
const clickSel = async (s, sel) => {
  const box = await s.ev(`const el=document.querySelector(${JSON.stringify(sel)}); if(!el)return null; const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}`)
  if(!box){console.log('NO SEL',sel);return null}
  await s.cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:box.x,y:box.y,button:'left',clickCount:1}); await sleep(60)
  await s.cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:box.x,y:box.y,button:'left',clickCount:1}); return box
}
const errs=[]; await main.cdp('Runtime.enable');
// main ws is internal to sessionFor; hook console via second evaluate poll instead.

await waitFor(main, `document.querySelector('.app-shell')`, 30000)
await sleep(1200)
await shot(main, 'e1-launch')

// open fixture catalog in address bar
await main.ev(`
  const i=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').match(/http|网址|地址|URL|搜索/i))||document.querySelector('input');
  const st=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
  st.call(i,'http://127.0.0.1:5180/index.html'); i.dispatchEvent(new Event('input',{bubbles:true}));
  i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); i.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',bubbles:true}));
`)
await sleep(3000)
// re-find browse target
for(let i=0;i<20;i++){ const l=await targets(); browseT=l.find(t=>t.type==='page'&&t.url.startsWith('http')); if(browseT)break; await sleep(300) }
console.log('BROWSE NOW', browseT && browseT.url)
await shot(main, 'e2-catalog-shell')

// click 下载本书
const dlBox = await clickSel(main, null) // placeholder
const dlBtn = await main.ev(`const b=[...document.querySelectorAll('button')].find(x=>/下载本书/.test(x.innerText)); if(!b)return null; const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}`)
console.log('DLBTN', JSON.stringify(dlBtn))
if (dlBtn) { await main.cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:dlBtn.x,y:dlBtn.y,button:'left',clickCount:1}); await sleep(60); await main.cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:dlBtn.x,y:dlBtn.y,button:'left',clickCount:1}) }
await sleep(1500); await shot(main, 'e3-after-download-click')
console.log('AFTER DL CLICK:', await main.ev(`return document.body.innerText.slice(0,900)`))

// preview dialog may appear; screenshot + inspect
const modalText = await main.ev(`const m=document.querySelector('.n-modal,.n-dialog,.n-card,[role=dialog]'); return m?m.innerText.slice(0,800):null`)
console.log('MODAL:', modalText)

// confirm download if a confirm button exists
const confirm = await main.ev(`const b=[...document.querySelectorAll('.n-modal button,.n-dialog button,button')].find(x=>/确认下载|开始下载|下载|确定/.test(x.innerText)); if(!b)return null; const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,t:b.innerText.trim()}`)
console.log('CONFIRM', JSON.stringify(confirm))
if (confirm) { await main.cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:confirm.x,y:confirm.y,button:'left',clickCount:1}); await sleep(60); await main.cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:confirm.x,y:confirm.y,button:'left',clickCount:1}) }
await sleep(2000); await shot(main,'e4-downloading')
console.log('DL PROGRESS TEXT:', await main.ev(`return document.body.innerText.slice(0,900)`))
await sleep(5000); await shot(main,'e5-download-later')

// library
const navLib = await main.ev(`const b=[...document.querySelectorAll('.nav-btn')][1]; const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}`)
await main.cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:navLib.x,y:navLib.y,button:'left',clickCount:1}); await sleep(60); await main.cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:navLib.x,y:navLib.y,button:'left',clickCount:1})
await sleep(1500); await shot(main,'e6-library')
console.log('LIBRARY:', await main.ev(`return document.body.innerText.slice(0,1200)`))
console.log('LIB FILES:', (await import('node:fs')).readdirSync(lib))
console.log('DONE')
await sleep(300000)
