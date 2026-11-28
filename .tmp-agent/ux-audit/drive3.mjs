// 真机验收：预置临时书库，起真实 Electron，走「浏览→下载本书→书库」。
// 不用 Emulation override（会让 captureScreenshot 挂起）；直接截真实窗口。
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
const lib = await mkdtemp(join(tmpdir(), 'spbf-ux3-lib-'))
const userData = await mkdtemp(join(tmpdir(), 'spbf-ux3-user-'))
await writeFile(join(userData, 'settings.json'), JSON.stringify({ libraryPath: lib }, null, 2), 'utf-8')
console.log(`LIB=${lib}`)

const child = spawn(electronPath, [root, '--no-sandbox', `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`, '--no-auto-update-check'], { stdio: ['ignore','pipe','pipe'] })
let appLog=''; child.stdout.on('data',c=>appLog+=c); child.stderr.on('data',c=>appLog+=c)
const killTree=()=>{try{if(process.platform==='win32')execFileSync('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore'});else child.kill('SIGTERM')}catch{}}
process.on('exit',killTree)

let target
for(let i=0;i<120;i++){try{const l=await(await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();target=l.find(t=>t.type==='page'&&t.url.startsWith('file:'));if(target)break}catch{}await sleep(300)}
if(!target){console.error('NO TARGET\n'+appLog.slice(-2500));process.exit(1)}

const ws=new WebSocket(target.webSocketDebuggerUrl)
await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej})
let idc=1; const pending=new Map()
ws.onmessage=e=>{const m=JSON.parse(e.data);if(!m.id)return;const w=pending.get(m.id);if(!w)return;pending.delete(m.id);m.error?w.reject(new Error(m.error.message)):w.resolve(m.result)}
const cdp=(m,p={})=>new Promise((resolve,reject)=>{const id=idc++;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method:m,params:p}))})
const ev=async(b)=>{const r=await cdp('Runtime.evaluate',{expression:`(async()=>{${b}})()`,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text+' | '+(r.exceptionDetails.exception?.description||''));return r.result?.value}
const waitFor=async(x,t=20000)=>{const t0=Date.now();while(Date.now()-t0<t){try{if(await ev(`return (${x});`))return true}catch{}await sleep(200)}return false}
const shot=async(n)=>{const r=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(join(SHOTS,`${n}.png`),Buffer.from(r.data,'base64'));console.log('SHOT',n)}
const click=async(x,y)=>{await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await sleep(60);await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})}
const clickSel=async(sel)=>{const b=await ev(`const el=document.querySelector(${JSON.stringify(sel)});if(!el)return null;const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);if(!b)return null;await click(b.x,b.y);return b}
const clickText=async(word)=>{const b=await ev(`const el=[...document.querySelectorAll('button')].find(x=>x.innerText.includes(${JSON.stringify(word)}));if(!el)return null;const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,t:el.innerText.trim()}`);if(!b)return null;await click(b.x,b.y);return b}
const errs=[]; await cdp('Runtime.enable');
ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown')errs.push(m.params.exceptionDetails?.exception?.description||m.params.exceptionDetails?.text)})
await cdp('Page.enable')
await cdp('Emulation.setFocusEmulationEnabled',{enabled:true})

await waitFor(`document.querySelector('.app-shell')`,30000); await sleep(1200)
await shot('e1-launch')

// 真实键盘输入：先聚焦地址栏，再逐字符 Input.dispatchKeyEvent char + Enter
const addr = await ev(`const i=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').match(/http|网址|地址|URL|搜索/i))||document.querySelector('input');if(!i)return null;i.focus();const r=i.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2, active: document.activeElement===i}`)
console.log('ADDR FOCUS', JSON.stringify(addr))
await ev(`const i=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').match(/http|网址|地址|URL|搜索/i))||document.querySelector('input');const st=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;st.call(i,'http://127.0.0.1:5180/index.html');i.dispatchEvent(new Event('input',{bubbles:true}));`)
await sleep(300)
// click 打开 button (form submit)
await clickText('打开')
await sleep(4000)
await shot('e2-catalog')
console.log('BROWSE TOOLBAR:', await ev(`return [...document.querySelectorAll('button')].map(b=>b.innerText.trim()).filter(Boolean).slice(0,30).join(' | ')`))

// 下载本书
console.log('DLCLICK:', JSON.stringify(await clickText('下载本书')))
await sleep(2000); await shot('e3-dl-dialog')
console.log('DL DIALOG/TEXT:', (await ev(`return document.body.innerText`)).slice(0,1400))

// confirm download
const conf = await ev(`const re=/确认下载|开始下载|确定下载|下载全书|立即下载|^确定$|^下载$/;const b=[...document.querySelectorAll('button')].find(x=>re.test(x.innerText.trim()));if(!b)return null;const r=b.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2,t:b.innerText.trim()}`)
console.log('CONFIRM:', JSON.stringify(conf))
if(conf){await click(conf.x,conf.y)}
await sleep(2500); await shot('e4-dl-running')
for(let i=0;i<10;i++){ await sleep(2000); const t=await ev(`return document.body.innerText.slice(0,600)`); const done=/下载完成|已完成|入库|共 .* 章|开始阅读/.test(t)&&!/正在下载|已下 \d+ \/ \d+/.test(t); console.log('P'+i, t.replace(/\\n/g,' | ').slice(0,240), done?'<DONE>':''); if(done)break }
await shot('e5-after-dl')

// library
await clickSel('.nav-btn:nth-of-type(2)'); await sleep(1800); await shot('e6-library')
console.log('LIBRARY:', (await ev(`return document.body.innerText`)).slice(0,1200))
import { readdirSync } from 'node:fs'
try{console.log('LIBFILES:', readdirSync(lib))}catch(e){console.log('LIBERR',e.message)}
console.log('CONSOLE ERRS:', JSON.stringify(errs.slice(0,8)))
console.log('DONE'); await sleep(5000)
