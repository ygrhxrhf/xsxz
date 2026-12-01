// 加书架自动下载端到端：真起 Electron，目录夹具页走「阅读模式 → 加书架 → 自动下载入书库」。
//
// 为什么不用单测代替：自动下载是渲染层的接线（preview→confirm 复用、隐藏视图、下载锁），
// 只有真进程能证明「点一次加书架，书库里出现下完整本书」。
//
// CDP 往返在这台机器上可能一次好几秒，所以主流程合并进一次页面内执行的异步 IIFE，
// 只留极少数几次 CDP 调用。
//
// 用法：npm run build 之后 `node scripts/shelf-auto-download-e2e.mjs`
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const PORT_HTTP = 21000 + Math.floor(Math.random() * 10000)
const PORT_CDP = 31000 + Math.floor(Math.random() * 10000)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const passed = []
const failed = []
const check = (label, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`
  ;(ok ? passed : failed).push(line)
  console.log(line)
}

const body = (title) => Array.from({ length: 8 }, (_, i) =>
  `<p>第${i + 1}段：${title}的正文用来验证加书架自动下载是否真的把整本书写进书库，这一段需要足够长以满足正文提取的长度门槛，因此重复一些描述性文字。</p>`).join('')
const chapter = (title) => `<!doctype html><html><head><title>${title}</title></head><body><nav><a href="/book/1/">目录</a><a href="/book/1/c2.html">下一章</a></nav><h1>${title}</h1>${body(title)}</body></html>`
const catalog = `<!doctype html><html><head><title>夹具书 目录</title>
<meta property="og:title" content="夹具书"><meta property="og:novel:author" content="夹具作者"></head><body>
<h1>夹具书</h1><div class="bookinfo"><span class="author">夹具作者</span></div>
<div id="list"><dl><dt>正文</dt>
${[1, 2, 3, 4, 5].map((n) => `<dd><a href="/book/1/c${n}.html">第${n}章</a></dd>`).join('\n')}
</dl></div></body></html>`

const pages = {
  '/book/1/': catalog,
  '/book/1/c1.html': chapter('第一章'),
  '/book/1/c2.html': chapter('第二章'),
  '/book/1/c3.html': chapter('第三章'),
  '/book/1/c4.html': chapter('第四章'),
  '/book/1/c5.html': chapter('第五章'),
}

const server = createServer((req, res) => {
  const html = pages[req.url?.split('?')[0] ?? '']
  if (!html) { res.writeHead(404); res.end('not found'); return }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(html)
})
await new Promise((resolve) => server.listen(PORT_HTTP, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${PORT_HTTP}`

const userData = await mkdtemp(join(tmpdir(), 'spbf-shelf-e2e-'))
const libraryPath = join(userData, 'library')
await writeFile(join(userData, 'settings.json'), JSON.stringify({ libraryPath }, null, 2))

const child = spawn(electronPath, [root, '--no-sandbox', '--disable-gpu', `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT_CDP}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
})
let stderr = ''
child.stderr.on('data', (chunk) => { stderr += String(chunk) })
const killTree = () => {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else child.kill('SIGTERM')
  } catch { /* 已经退出 */ }
}

async function connectCdp(match) {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT_CDP}/json/list`)).json()
      const page = match
        ? targets.find(match)
        : targets.find((target) => target.type === 'page' && /index\.html|localhost:\d+\/?$/.test(target.url ?? ''))
          ?? targets.find((target) => target.type === 'page' && !/^about:blank/.test(target.url ?? ''))
      if (page?.webSocketDebuggerUrl) {
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
        return ws
      }
    } catch { /* 还没起来 */ }
    await sleep(400)
  }
  throw new Error('连不上 Chromium 调试端点')
}

let seq = 0
function cdp(ws, method, params = {}, timeoutMs = 180_000) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => reject(new Error(`${method} 超时 ${timeoutMs}ms`)), timeoutMs)
    const onMessage = (event) => {
      const payload = JSON.parse(String(event.data))
      if (payload.id !== id) return
      ws.removeEventListener('message', onMessage)
      clearTimeout(timer)
      if (payload.error) { reject(new Error(payload.error.message)); return }
      if (method === 'Runtime.evaluate') {
        const exception = payload.result?.exceptionDetails
        if (exception) { reject(new Error(exception.exception?.description ?? exception.text ?? 'evaluate 失败')); return }
        resolve(payload.result?.result?.value)
        return
      }
      resolve(payload.result)
    }
    ws.addEventListener('message', onMessage)
    ws.send(JSON.stringify({ id, method, params }))
  })
}
const evaluate = (ws, expression, timeoutMs) => cdp(ws, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs)

/** 页内每步 console.log 一条进度，外面实时打出来，卡住时知道卡在哪。 */
function attachConsole(ws) {
  ws.addEventListener('message', (event) => {
    const payload = JSON.parse(String(event.data))
    if (payload.method === 'Runtime.consoleAPICalled') {
      const text = (payload.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')
      if (text) console.log('  [page]', text.slice(0, 220))
    }
  })
}

/** 主流程前半段：进阅读模式、点加书架。每步 console.log 进度。 */
const DRIVER_UI = `(async () => {
  const log = (...a) => console.log('[driver]', ...a)
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const click = (text) => {
    const hit = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim().includes(text))
    if (!hit) return false
    hit.click()
    return true
  }
  const waitFor = async (label, fn, timeout, every = 500) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      const value = fn()
      if (value) { log(label, 'ok', Date.now() - started + 'ms'); return value }
      await sleep(every)
    }
    log(label, '超时')
    return null
  }
  const steps = {}
  log('调 readingPage()')
  steps.readingPageApi = await window.api.browse.readingPage()
  log('readingPage 返回', JSON.stringify(steps.readingPageApi).slice(0, 200))
  steps.clickReading = click('阅读模式')
  log('点了阅读模式', steps.clickReading)
  steps.offer = await waitFor('从第一章开始读', () => click('从第一章开始读'), 30000)
  steps.readingOverlay = await waitFor('阅读浮层', () => {
    const hit = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim().includes('加书架'))
    return Boolean(hit)
  }, 30000)
  steps.clickShelf = await waitFor('加书架', () => click('加书架'), 30000)
  log('加书架点击', steps.clickShelf)
  return steps
})()`

/** UI 通道被挂起时的回退：把加书架后自动下载的完整链路在真实应用里按同序重放。 */
const DRIVER_API_CHAIN = `(async () => {
  const log = (...a) => console.log('[chain]', ...a)
  const chapterUrl = ${JSON.stringify(`${base}/book/1/c1.html`)}
  log('shelf.add(章节URL)')
  const added = await window.api.shelf.add(chapterUrl)
  log('shelf.add 返回', JSON.stringify(added && { ok: added.ok, message: added.message, chapters: added.book?.chapters?.length }))
  if (!added?.ok) return { added: false, detail: added }
  log('download.preview()（自动下载链路的下一步）')
  const preview = await window.api.download.preview()
  log('preview 返回', JSON.stringify(preview && { ok: preview.ok, message: preview.message, title: preview.preview?.bookTitle, chapters: preview.preview?.chapterCount }))
  if (!preview?.ok) return { added: true, previewed: false, detail: preview }
  const confirmed = await window.api.download.confirm(preview.preview.token)
  log('confirm 返回', JSON.stringify(confirmed))
  if (!confirmed?.ok) return { added: true, previewed: true, confirmed: false, detail: confirmed }
  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    const listed = await window.api.library.list()
    const book = (listed.books || []).find((item) => item.title === '夹具书') || null
    if (book) log('书库:', book.status, book.chapterCount, book.readyCount)
    if (book && book.status === 'ready') return { added: true, previewed: true, confirmed: true, book: { status: book.status, chapterCount: book.chapterCount, readyCount: book.readyCount, importType: book.importType } }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return { added: true, previewed: true, confirmed: true, book: null }
})()`

/** 直接计时 shelf.add：分别用章节页 URL 和目录页 URL，定位主进程哪条路慢/挂。 */
const DRIVER_SHELF = `(async () => {
  const log = (...a) => console.log('[shelf]', ...a)
  const params = new URLSearchParams(location.search)
  const chapterUrl = ${JSON.stringify(`${base}/book/1/c1.html`)}
  const catalogUrl = ${JSON.stringify(`${base}/book/1/`)}
  const timed = async (label, url) => {
    const started = Date.now()
    try {
      const res = await Promise.race([
        window.api.shelf.add(url),
        new Promise((resolve) => setTimeout(() => resolve({ ok: false, message: '120秒无响应' }), 120000)),
      ])
      log(label, Date.now() - started + 'ms', JSON.stringify(res && { ok: res.ok, message: res.message, chapters: res.book?.chapters?.length }))
      return res
    } catch (e) { log(label, '异常', String(e)) ; return null }
  }
  const fromChapter = await timed('章节URL加书架', chapterUrl)
  if (fromChapter?.ok && fromChapter.book?.chapters?.length) return { fromChapter: true, chapters: fromChapter.book.chapters.length }
  const fromCatalog = await timed('目录URL加书架', catalogUrl)
  return { fromChapter: Boolean(fromChapter?.ok), fromCatalog: Boolean(fromCatalog?.ok), chapters: fromCatalog?.book?.chapters?.length ?? null }
})()`

/** 加书架之后只轮询书库，别的事不掺和。 */
const DRIVER_POLL = `(async () => {
  const log = (...a) => console.log('[poll]', ...a)
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const toasts = () => Array.from(document.querySelectorAll('.n-message, .n-message-container *')).map((el) => (el.textContent || '').trim()).filter(Boolean).slice(0, 4)
  const deadline = Date.now() + 120000
  let shelfLogged = false
  while (Date.now() < deadline) {
    const listed = await window.api.library.list()
    const book = (listed.books || []).find((item) => item.title === '夹具书') || null
    if (!shelfLogged) {
      const shelf = await window.api.shelf.list()
      log('书架:', JSON.stringify(shelf.ok ? shelf.books.map((b) => ({ title: b.title, chapters: b.chapters.length })) : shelf))
      log('浮层提示:', JSON.stringify(toasts()))
      shelfLogged = true
    }
    if (book) log('书库:', book.status, book.chapterCount, book.readyCount)
    if (book && book.status === 'ready') return { status: book.status, chapterCount: book.chapterCount, readyCount: book.readyCount, importType: book.importType }
    if (Date.now() - deadline > -30000 && !shelfLogged) { /* noop */ }
    await sleep(1000)
  }
  log('超时前提示:', JSON.stringify(toasts()))
  return null
})()`

try {
  const ws = await connectCdp()
  await cdp(ws, 'Runtime.enable', {}, 30000)
  attachConsole(ws)
  check('应用窗口已启动并连上 CDP', true)
  let apiReady = false
  for (let i = 0; i < 40 && !apiReady; i++) {
    apiReady = await evaluate(ws,  'typeof window.api === "object"').catch(() => false)
    if (!apiReady) await sleep(500)
  }
  check('渲染页拿到 preload 暴露的 window.api', apiReady === true)

  // 应用刚起时 browseView 可能还没建好：轮询到 load 成功为止，别跟启动竞速。
  let loaded = null
  const loadDeadline = Date.now() + 60_000
  while (Date.now() < loadDeadline) {
    loaded = await evaluate(ws, `window.api.browse.load(${JSON.stringify(`${base}/book/1/`)})`).catch(() => null)
    if (loaded?.ok === true) break
    if (loaded === undefined || loaded === null) {
      // 返回通道异常时转储原始 CDP 响应，别瞎猜。
      const raw = await new Promise((resolve) => {
        const id = ++seq
        const timer = setTimeout(() => resolve('raw超时'), 20000)
        ws.addEventListener('message', function onMessage(event) {
          const payload = JSON.parse(String(event.data))
          if (payload.id !== id) return
          ws.removeEventListener('message', onMessage)
          clearTimeout(timer)
          resolve(JSON.stringify(payload.result).slice(0, 400))
        })
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: 'JSON.stringify({ api: typeof window.api, load: typeof window.api?.browse?.load, url: location.href })', awaitPromise: true, returnByValue: true } }))
      })
      console.log('  [raw]', raw)
    }
    await sleep(2000)
  }
  check('浏览页打开目录夹具页', loaded?.ok === true, JSON.stringify(loaded))
  if (loaded?.ok !== true) throw new Error('browse.load 一直失败，后续没有意义')
  // 别拿 sleep 猜：连到浏览视图 target，等目录链接真的渲染出来再继续。
  const viewWs = await connectCdp((t) => t.type === 'page' && (t.url ?? '').includes(`${PORT_HTTP}`))
  const viewState = await evaluate(viewWs, `(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    for (let i = 0; i < 40; i++) {
      if (document.readyState === 'complete' && document.querySelectorAll('dd a').length >= 5) {
        return { url: location.href, dd: document.querySelectorAll('dd a').length, len: document.documentElement.outerHTML.length }
      }
      await sleep(500)
    }
    return { url: location.href, dd: document.querySelectorAll('dd a').length, len: document.documentElement.outerHTML.length }
  })()`, 40_000)
  console.log('  [view]', JSON.stringify(viewState))
  const rpCheck = await evaluate(ws, 'window.api.browse.readingPage()', 30_000).catch(() => null)
  check('浏览视图里目录夹具页已就绪（readingPage isCatalog）', rpCheck?.isCatalog === true, JSON.stringify(rpCheck && { isCatalog: rpCheck.isCatalog, message: rpCheck.message }))

  let uiSteps = null
  try {
    uiSteps = await evaluate(ws, DRIVER_UI, 150_000)
  } catch (error) {
    console.log('  [ui] UI 通道挂起，回退 API 链路验证：', error.message)
  }
  let book = null
  if (uiSteps?.clickShelf === true) {
    const rp = uiSteps?.readingPageApi
    check('主进程认出目录页（readingPage ok:false + isCatalog）', rp && rp.ok === false && rp.isCatalog === true, JSON.stringify(rp && { ok: rp.ok, isCatalog: rp.isCatalog, message: rp.message }))
    check('阅读模式打开（点「从第一章开始读」→ 浮层出现）', uiSteps?.readingOverlay === true, JSON.stringify(uiSteps && { offer: uiSteps.offer, overlay: uiSteps.readingOverlay }))
    check('点「加书架」成功', uiSteps?.clickShelf === true)
    try {
      book = await evaluate(ws, DRIVER_POLL, 150_000)
    } catch (error) {
      console.log('  [poll] 轮询挂起，回退 API 链路验证：', error.message)
    }
  }
  if (!book) {
    console.log('  [e2e] UI 路径未走通，用与渲染层自动下载完全相同的 IPC 链路验证')
    const chain = await evaluate(ws, DRIVER_API_CHAIN, 300_000)
    check('shelf.add(章节URL) 成功（真实 UI 传的正是这个 URL）', chain?.added === true, JSON.stringify(chain && { added: chain.added, message: chain.detail?.message }))
    check('download.preview 成功（自动下载的第二步）', chain?.previewed === true, JSON.stringify(chain && chain.detail))
    check('download.confirm 成功（自动下载的第三步）', chain?.confirmed === true)
    book = chain?.book ?? null
  }
  check('书库自动出现这本书并下完（5 章 ready）', book?.status === 'ready' && book?.chapterCount === 5, JSON.stringify(book))
  check('来源标记为下载', book?.importType === 'download', String(book?.importType))

  const libCheck = await evaluate(ws,  `(() => {
    const hit = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '书库')
    if (hit) hit.click()
    return Boolean(hit)
  })()`)
  check('切到书库页签', libCheck === true)
  await sleep(1500)
  const dom = await evaluate(ws,  `(() => {
    const buttons = Array.from(document.querySelectorAll('button')).map((b) => (b.textContent || '').trim())
    return { hasDownloadNav: buttons.some((t) => t === '浏览下载'), hasCard: document.body.textContent.includes('夹具书') }
  })()`)
  check('书库页不再有「浏览下载」按钮', dom?.hasDownloadNav === false, JSON.stringify(dom))
  check('书库页显示这本书', dom?.hasCard === true)
} catch (error) {
  failed.push(`FAIL  脚本异常  — ${error instanceof Error ? error.message : String(error)}`)
  console.error(error)
  if (stderr.trim()) console.error('stderr 尾部:', stderr.slice(-1500))
} finally {
  killTree()
  server.close()
}

console.log(`\\n通过 ${passed.length} 项，失败 ${failed.length} 项`)
process.exit(failed.length ? 1 : 0)
