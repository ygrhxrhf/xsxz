// 产品体检三条真实流程的回归：两页八章下载、同名追更不覆盖旧章、备份校验与轮换。
//
// 用法：npm run build 之后 `node scripts/product-review-e2e.mjs`（npm run e2e:product-review）
// 会真起 Electron 与本地模拟站点；不依赖 CDP HTTP 的持续连接（只做一次请求）。
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const PORT = 32000 + Math.floor(Math.random() * 2000)
const DEBUG_PORT = 36000 + Math.floor(Math.random() * 2000)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const passed = []
const failed = []
const check = (label, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`
  ;(ok ? passed : failed).push(line)
  console.log(line)
}

const userData = await mkdtemp(join(tmpdir(), 'spbf-product-review-userdata-'))
const library = await mkdtemp(join(tmpdir(), 'spbf-product-review-library-'))
const siteDir = await mkdtemp(join(tmpdir(), 'spbf-product-review-site-'))

const BODY = '雪下得很密，灯罩上结了薄薄一层白，林舟把灯笼搁在石阶上，蹲下去看那道刻痕，指尖碰到的地方凉得像铁。'
const paragraph = (n) => `${BODY}这是第${n}段的补充文字，让正文有足够的长度通过提取器的判断。`

await mkdir(join(siteDir, 'book'), { recursive: true })

const page1 = `<!DOCTYPE html><html><head><title>灯下残卷 - 目录</title></head><body>
<h1>灯下残卷</h1><div>作者：测试</div>
<ul>
  <li><a href="1.html">第一章 雪夜</a></li>
  <li><a href="2.html">第二章 归途</a></li>
  <li><a href="3.html">第三章 灯下</a></li>
  <li><a href="4.html">第四章 石阶</a></li>
  <li><a href="5.html">第五章 刻痕</a></li>
  <li><a href="6.html">第六章 书页</a></li>
</ul>
<a href="index.html?page=2">下一页</a>
</body></html>`
const page2 = `<!DOCTYPE html><html><head><title>灯下残卷 - 目录</title></head><body>
<h1>灯下残卷</h1><div>作者：测试</div>
<ul>
  <li><a href="7.html">第七章 两岸</a></li>
  <li><a href="8.html">第八章 小舟</a></li>
</ul>
</body></html>`

await writeFile(join(siteDir, 'book', 'index.html'), page1)
await writeFile(join(siteDir, 'book', 'page2.html'), page2)

const chapterTitles = [
  '第一章 雪夜',
  '第二章 归途',
  '第三章 灯下',
  '第四章 石阶',
  '第五章 刻痕',
  '第六章 书页',
  '第七章 两岸',
  '第八章 小舟',
]
for (let i = 1; i <= 8; i += 1) {
  await writeFile(
    join(siteDir, 'book', `${i}.html`),
    `<!DOCTYPE html><html><head><title>${chapterTitles[i - 1]} - 灯下残卷</title></head><body>
<div id="content"><h2>${chapterTitles[i - 1]}</h2><p>${paragraph(i)}</p><p>${paragraph(i + 20)}</p></div></body></html>`,
  )
}

await writeFile(join(userData, 'settings.json'), JSON.stringify({ libraryPath: library }, null, 2))

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
  const pathname = decodeURIComponent(url.pathname)
  let filePath = join(siteDir, pathname.replace(/^\//, ''))
  if (url.searchParams.get('page') === '2') filePath = join(siteDir, 'book', 'page2.html')
  try {
    const data = await readFile(filePath)
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(data)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
})
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve))

const catalogUrl = `http://127.0.0.1:${PORT}/book/index.html`
console.log(`夹具站点：${catalogUrl}（书库=${library}）`)

const child = spawn(electronPath, [root, `--user-data-dir=${userData}`, `--remote-debugging-port=${DEBUG_PORT}`], {
  env: process.env,
  stdio: ['ignore', 'pipe', 'pipe'],
})
let appOut = ''
child.stdout.on('data', (chunk) => {
  appOut += String(chunk)
})
child.stderr.on('data', (chunk) => {
  appOut += String(chunk)
})

const killTree = () => {
  try {
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else child.kill('SIGTERM')
  } catch {
    /* 已经退出了 */
  }
}

async function evaluate(expression, timeoutMs = 180_000, fresh = false) {
  let targets = []
  for (let i = 0; i < 60 && (targets.length === 0 || fresh); i += 1) {
    await sleep(500)
    try {
      targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()
    } catch {
      /* 还没起来 */
    }
  }
  const pages = targets.filter((t) => t.type === 'page')
  const shell = pages.find((t) => /index\.html/i.test(t.url) && !t.url.includes('/book/'))
  const book = pages.find((t) => /index\.html/i.test(t.url) && t.url.includes('/book/'))
  const page = fresh ? shell : (book ?? shell)
  if (!page) throw new Error('没等到应用外壳页的调试 target')
  await sleep(2500)
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP 超时')), timeoutMs)
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      )
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data))
      if (msg.id !== 1) return
      clearTimeout(timer)
      const value = msg.result?.result?.value
      if (value === undefined) reject(new Error(`表达式没返回值：${JSON.stringify(msg.result)}`))
      else resolve(value)
    }
    ws.onerror = () => {
      clearTimeout(timer)
      reject(new Error('CDP 连接失败'))
    }
  })
}

try {
  const flow = await evaluate(`(async () => {
    try {
      const load = await window.api.browse.load(${JSON.stringify(catalogUrl)})
      if (!load.ok) return { step: 'load', detail: load }
      const preview = await window.api.download.preview()
      if (!preview.ok) return { step: 'preview', detail: preview }
      const confirm = await window.api.download.confirm(preview.preview.token)
      if (!confirm.ok) return { step: 'confirm', detail: confirm }
      const done = await new Promise((resolve) => {
        const off = window.api.download.onProgress((p) => {
          if (p && p.status && p.status !== 'running') { off(); resolve(p) }
        })
        setTimeout(() => { off(); resolve({ status: 'timeout' }) }, 180000)
      })
      return {
        step: 'done', bookId: confirm.bookId, previewChapters: preview.preview.chapterCount,
        progress: { status: done.status, done: done.done, total: done.total, failed: done.failed },
      }
    } catch (error) {
      return { step: 'threw', detail: String((error && error.message) || error) }
    }
  })()`)

  check('两页目录预览认出 8 章', flow.step !== 'preview' && flow.previewChapters === 8, String(flow.previewChapters))
  check('确认下载跑到结束', flow.progress?.status === 'done', JSON.stringify(flow.progress))
  check('八章全部落盘', flow.progress?.done === 8 && flow.progress?.total === 8, JSON.stringify(flow.progress))

  if (flow.bookId && flow.progress?.status === 'done') {
    const bookDir = join(library, flow.bookId)
    const bookJson = JSON.parse(await readFile(join(bookDir, 'book.json'), 'utf-8'))
    check('book.json 记录 8 章', bookJson.chapters.length === 8, String(bookJson.chapters.length))
    check('第二页第 8 章正文已落盘', existsSync(join(bookDir, 'chapters', '0008.json')))

    // 同名追更：在目录末尾加标题仍叫「第一章 雪夜」的新章，确认旧章身份和正文不被覆盖。
    const ninthTitle = '第一章 雪夜'
    await writeFile(
      join(siteDir, 'book', '9.html'),
      `<!DOCTYPE html><html><head><title>${ninthTitle} - 灯下残卷</title></head><body>
<div id="content"><h2>${ninthTitle}</h2><p>${paragraph(99)}</p><p>${paragraph(100)}</p></div></body></html>`,
    )
    await writeFile(
      join(siteDir, 'book', 'page2.html'),
      page2.replace('</ul>', `  <li><a href="9.html">${ninthTitle}</a></li>\n</ul>`),
    )
    const update = await evaluate(
      `(async () => {
      try {
        const res = await window.api.download.checkUpdate(${JSON.stringify(flow.bookId)})
        return { ok: true, res, type: typeof res, keys: res && typeof res === 'object' ? Object.keys(res) : [] }
      } catch (error) {
        return { ok: false, error: String(error), stack: error && error.stack }
      }
    })()`,
      180_000,
      true,
    )
    check('同名新章按新增处理（旧章不覆盖）', update.res?.ok && update.res.added === 1, JSON.stringify(update))
    // checkUpdate 会异步补章：等新章落盘再核对全书数量和旧章正文。
    for (let i = 0; i < 60 && !(await pathExists(join(bookDir, 'chapters', '0009.json'))); i += 1) {
      await sleep(500)
    }
    await sleep(300)
    const after = JSON.parse(await readFile(join(bookDir, 'book.json'), 'utf-8'))
    check(
      '同名新章落盘为第九章',
      after.chapters.length === 9 && existsSync(join(bookDir, 'chapters', '0009.json')),
      String(after.chapters.length),
    )
    const first = after.chapters.find((c) => c.index === 1)
    check(
      '原第一章链接与标题保持不变',
      first?.url?.endsWith('/1.html') && first?.title === '第一章 雪夜',
      JSON.stringify(first),
    )
    const oldFirstBody = JSON.parse(await readFile(join(bookDir, 'chapters', '0001.json'), 'utf-8')).body
    check('原第一章正文未被第七章覆盖', oldFirstBody.includes('这是第1段') && !oldFirstBody.includes('这是第99段'))
  }

  // 备份校验：把第二章 JSON 删掉后，自动备份不能再报成功，也不能轮换掉旧备份。
  if (flow.bookId) {
    const backupDir = join(userData, 'backups')
    await mkdir(backupDir, { recursive: true })
    const oldBackup = join(backupDir, 'old-good.zip')
    await writeFile(oldBackup, 'old-good-backup')
    const second = join(library, flow.bookId, 'chapters', '0002.json')
    if (existsSync(second)) await rm(second, { force: true })
    const backup = await evaluate(
      `(async () => {
      try {
        const res = await window.api.backup.create(${JSON.stringify(backupDir)})
        return { ok: true, res, type: typeof res, keys: res && typeof res === 'object' ? Object.keys(res) : [] }
      } catch (error) {
        return { ok: false, error: String(error), stack: error && error.stack }
      }
    })()`,
      180_000,
      true,
    )
    check('缺章节文件时备份明确失败', backup.res?.ok === false, JSON.stringify(backup))
    check('失败备份不会轮换旧备份', existsSync(oldBackup))
  }
} catch (error) {
  check('E2E 跑到收尾', false, error instanceof Error ? error.message : String(error))
} finally {
  killTree()
  server.close()
  await rm(userData, { recursive: true, force: true }).catch(() => {})
  await rm(library, { recursive: true, force: true }).catch(() => {})
  await rm(siteDir, { recursive: true, force: true }).catch(() => {})
}

async function pathExists(path) {
  try {
    await readFile(path)
    return true
  } catch {
    return false
  }
}

if (appOut.trim()) console.log(`\n--- 应用输出（仅供参考）---\n${appOut.trim().split('\n').slice(-10).join('\n')}`)
console.log(`\n结果：${passed.length} 项通过，${failed.length} 项失败`)
if (failed.length) {
  console.log(failed.join('\n'))
  process.exit(1)
}
console.log('产品体检回归通过：两页八章 → 同名追更不覆盖 → 缺章备份不报成功')
