// 经典竖排超长章窗口化端到端。
//
// 为什么需要它：竖排窗口化靠真实 Chromium 的 vertical-rl 几何（占位撑宽、
// 负 scrollLeft、迁窗补偿），jsdom 契约测试量不到。这里造一本 2600 段的
// 夹具书，预置经典竖排 + 段落锚点进度，起真实 Electron 逐项核对：
// DOM 段数封顶、锚点恢复迁窗、占位撑宽、滚到章末/回章首迁窗、进度落盘。
//
// 用法：npm run build 之后 `node scripts/classic-vertical-long-chapter-e2e.mjs`
// （npm run e2e:classic-vertical-long）。Linux 无桌面时套 xvfb-run 并设
// ELECTRON_DISABLE_SANDBOX=1。
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const PORT = 38000 + Math.floor(Math.random() * 2000)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const TOTAL_PARAS = 2600
const ANCHOR_PARA = 1500

const passed = []
const failed = []
const check = (label, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`
  ;(ok ? passed : failed).push(line)
  console.log(line)
}

// --- 夹具书库：第一章 2600 段（超窗口阈值），进度锚点停在第 1500 段 ---
const lib = await mkdtemp(join(tmpdir(), 'spbf-vert-long-lib-'))
const userData = await mkdtemp(join(tmpdir(), 'spbf-vert-long-user-'))
const bookId = 'd_vert_long'
const bookDir = join(lib, bookId)
await mkdir(join(bookDir, 'chapters'), { recursive: true })
const now = new Date().toISOString()
const longBody = Array.from(
  { length: TOTAL_PARAS },
  (_, i) => `第${i + 1}段：江水向东流去，船夫把缆绳系在老柳树上，望着对岸的灯火一点点亮起来，故事就从这里慢慢展开。`,
).join('\n\n')

await writeFile(
  join(bookDir, 'book.json'),
  JSON.stringify(
    {
      id: bookId,
      title: '竖排长章测试书',
      author: '测试',
      tags: [],
      sourceUrl: 'https://example.com/v/',
      sourceHost: 'example.com',
      importType: 'download',
      createdAt: now,
      updatedAt: now,
      status: 'ready',
      chapters: [
        {
          id: 'c0001',
          index: 1,
          title: '第一章',
          url: 'https://example.com/v/1.html',
          file: 'chapters/0001.json',
          status: 'ready',
        },
        {
          id: 'c0002',
          index: 2,
          title: '第二章',
          url: 'https://example.com/v/2.html',
          file: 'chapters/0002.json',
          status: 'ready',
        },
      ],
      progress: {
        chapterId: 'c0001',
        scrollRatio: ANCHOR_PARA / TOTAL_PARAS,
        paragraphIndex: ANCHOR_PARA,
        paragraphOffset: 0,
        updatedAt: now,
      },
    },
    null,
    2,
  ),
  'utf-8',
)
await writeFile(
  join(bookDir, 'chapters', '0001.json'),
  JSON.stringify({ title: '第一章', url: 'https://example.com/v/1.html', body: longBody, status: 'ready' }, null, 2),
  'utf-8',
)
await writeFile(
  join(bookDir, 'chapters', '0002.json'),
  JSON.stringify(
    {
      title: '第二章',
      url: 'https://example.com/v/2.html',
      body: '第二章只有一小段。',
      status: 'ready',
    },
    null,
    2,
  ),
  'utf-8',
)
await writeFile(
  join(userData, 'settings.json'),
  JSON.stringify(
    {
      libraryPath: lib,
      reader: {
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
        textOrientation: 'vertical',
      },
    },
    null,
    2,
  ),
  'utf-8',
)

console.log(`夹具：书库=${lib}\n      userData=${userData}（经典竖排，${TOTAL_PARAS} 段，锚点第 ${ANCHOR_PARA} 段）`)

const child = spawn(
  electronPath,
  [root, '--no-sandbox', `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`],
  { stdio: ['ignore', 'pipe', 'pipe'] },
)
let out = ''
child.stdout.on('data', (chunk) => {
  out += String(chunk)
})
child.stderr.on('data', (chunk) => {
  out += String(chunk)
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

let ws
try {
  let target
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await response.json()
      target = list.find((t) => t.type === 'page' && t.url.startsWith('file:'))
      if (target) break
    } catch {
      /* 调试端口还没起来 */
    }
    await sleep(300)
  }
  if (!target) throw new Error('没找到渲染页 CDP target，应用可能没起窗口：\n' + out.slice(-2000))

  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  let nextId = 1
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (!message.id) return
    const waiter = pending.get(message.id)
    if (!waiter) return
    pending.delete(message.id)
    if (message.error) waiter.reject(new Error(message.error.message))
    else waiter.resolve(message.result)
  }
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = (nextId += 1)
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  const ev = async (bodyText) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(async () => { ${bodyText} })()`,
      awaitPromise: true,
      returnByValue: true,
    })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
    return r.result?.value
  }
  const waitFor = async (expr, timeout = 15000) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      if (await ev(`return (${expr});`)) return true
      await sleep(150)
    }
    return false
  }
  const click = (expr) =>
    ev(`const el = ${expr}; if (!el) return 'none'; el.scrollIntoView(); el.click(); return 'ok';`)
  const paneState = () =>
    ev(`
      const pane = document.querySelector('.reader-content');
      if (!pane) return null;
      const paras = [...pane.querySelectorAll('.para[data-p]')].map((n) => Number(n.dataset.p));
      const topGap = pane.querySelector('.reader-gap.top');
      return {
        vertical: pane.classList.contains('reader-vertical'),
        large: pane.classList.contains('large-chapter'),
        count: paras.length,
        min: paras.length ? Math.min(...paras) : -1,
        max: paras.length ? Math.max(...paras) : -1,
        scrollLeft: pane.scrollLeft,
        scrollWidth: pane.scrollWidth,
        clientWidth: pane.clientWidth,
        topGapWidth: topGap ? topGap.getBoundingClientRect().width : 0,
        hasEndCard: Boolean(pane.querySelector('.chapter-end-card')),
      };
    `)

  await waitFor(`[...document.querySelectorAll('.nav-label')].some((x) => x.textContent === '书库')`, 25000)
  await click(
    `[...document.querySelectorAll('.nav-btn')].find((b) => b.querySelector('.nav-label')?.textContent === '书库')`,
  )
  const cardSeen = await waitFor(`document.querySelector('.shelf-recent-card, .book-open-area')`, 12000)
  check('夹具的书在书库列表里渲染成可打开的书卡', cardSeen)
  await click(`document.querySelector('.shelf-recent-card') || document.querySelector('.book-open-area')`)
  const readerSeen = await waitFor(`document.querySelector('.reader-content .para[data-p]')`, 15000)
  check('点书卡后经典正文渲染出来', readerSeen)

  // 锚点恢复：窗口应迁到第 1500 段附近，DOM 段数封顶在窗口大小内。
  const restored = await waitFor(
    `(() => { const ps = [...document.querySelectorAll('.reader-content .para[data-p]')].map((n) => Number(n.dataset.p)); return ps.includes(${ANCHOR_PARA}) && Math.min(...ps) > 1000; })()`,
    12000,
  )
  const atAnchor = await paneState()
  check('竖排超长章走窗口化（reader-vertical + large-chapter）', atAnchor?.vertical && atAnchor?.large)
  check('锚点恢复迁窗到第 1500 段附近', restored, JSON.stringify(atAnchor))
  check(
    'DOM 段数封顶在窗口内（<=240），不整章渲染',
    atAnchor && atAnchor.count <= 240 && atAnchor.count >= 100,
    `count=${atAnchor?.count}`,
  )
  check(
    '窗口前占位沿横轴撑宽，滚动总长按整章算',
    atAnchor && atAnchor.topGapWidth > 1000 && atAnchor.scrollWidth > atAnchor.clientWidth * 5,
    `topGapWidth=${Math.round(atAnchor?.topGapWidth ?? 0)} scrollWidth=${atAnchor?.scrollWidth} clientWidth=${atAnchor?.clientWidth}`,
  )

  // 滚到章末：窗口迁到末段，章末卡出现，段数仍封顶。
  await ev(`document.querySelector('.reader-content').scrollLeft = -1000000000; return 'ok';`)
  const atEndSeen = await waitFor(
    `(() => { const ps = [...document.querySelectorAll('.reader-content .para[data-p]')].map((n) => Number(n.dataset.p)); return ps.length && Math.max(...ps) === ${TOTAL_PARAS - 1}; })()`,
    12000,
  )
  const atEnd = await paneState()
  check('滚到章末窗口迁到末段且段数封顶', atEndSeen && atEnd.count <= 240, JSON.stringify(atEnd))
  check('章末出现下一章卡片', atEnd?.hasEndCard === true)

  // 回章首：窗口迁回第一段。
  await ev(`document.querySelector('.reader-content').scrollLeft = 0; return 'ok';`)
  const atStartSeen = await waitFor(
    `(() => { const ps = [...document.querySelectorAll('.reader-content .para[data-p]')].map((n) => Number(n.dataset.p)); return ps.length && Math.min(...ps) === 0; })()`,
    12000,
  )
  const atStart = await paneState()
  check('回章首窗口迁回第一段且段数封顶', atStartSeen && atStart.count <= 240, JSON.stringify(atStart))

  // 逐屏向左滚：视口中心逼近窗口边缘时自动迁窗，中心始终有正文。
  let migrated = false
  for (let i = 0; i < 24 && !migrated; i += 1) {
    await ev(`
      const pane = document.querySelector('.reader-content');
      pane.scrollLeft -= pane.clientWidth;
      return pane.scrollLeft;
    `)
    await sleep(220)
    const state = await paneState()
    if (state && state.min > 0) migrated = true
    if (state && state.count > 240) break
  }
  const afterScroll = await paneState()
  check('逐屏滚动近边缘自动迁窗，段数仍封顶', migrated && afterScroll.count <= 240, JSON.stringify(afterScroll))
  const centerPara = await ev(`
    const pane = document.querySelector('.reader-content');
    const r = pane.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const para = el?.closest?.('.para[data-p]');
    return para ? Number(para.dataset.p) : -1;
  `)
  check(
    '迁窗后视口中心是窗口内正文段（不落占位空白）',
    centerPara >= afterScroll.min && centerPara <= afterScroll.max,
    `centerPara=${centerPara} window=${afterScroll.min}..${afterScroll.max}`,
  )

  // 停稳后 capture 防抖落盘：进度段落下标应已离开章首。
  let persisted = null
  const deadline = Date.now() + 6000
  while (Date.now() < deadline) {
    persisted = await readFile(join(bookDir, 'book.json'), 'utf-8')
      .then((raw) => JSON.parse(raw))
      .catch(() => null)
    if (persisted?.progress?.paragraphIndex > 100) break
    await sleep(250)
  }
  check(
    '滚动停稳后进度落盘到当前段落',
    persisted?.progress?.chapterId === 'c0001' && persisted?.progress?.paragraphIndex > 100,
    `progress=${JSON.stringify(persisted?.progress)}`,
  )
} catch (error) {
  check('经典竖排长章端到端流程未抛异常', false, String((error && error.stack) || error))
} finally {
  try {
    ws?.close()
  } catch {
    /* noop */
  }
  killTree()
  await sleep(500)
  await rm(lib, { recursive: true, force: true }).catch(() => {})
  await rm(userData, { recursive: true, force: true }).catch(() => {})
}

console.log(`\n结果：${passed.length} 项通过，${failed.length} 项失败`)
if (failed.length) {
  console.log('--- 应用输出（尾部）---')
  console.log(out.slice(-2000))
  process.exit(1)
}
console.log('经典竖排长章端到端通过：窗口封顶 / 锚点迁窗 / 占位撑宽 / 章末章首迁窗 / 进度落盘')
