// 超长章分批窗口的真机回归（真实书籍，默认竖排）。
//
// 为什么必须有这条：分批窗口是「Reader 只喂一批段落 + 舞台把批首/批尾交回父级」两段代码
// 拼起来的，单测只能钉住各自的算术与事件，钉不住「真跑起来能不能读到批外、能不能往回翻」。
//
// 用法：先 `npm run build`，再 `node scripts/realbook-long-book-e2e.mjs`。
// 横排 WebGL：`node scripts/realbook-long-book-e2e.mjs --horizontal`。
// 会在桌面上开一个应用窗口（约一分钟），结束后自动关闭。脚本不读写任何密钥。
//
// 覆盖的回归点：
//   1. 900 段的超长章只把一批（320 段）交给舞台，页表不随章长线性涨
//   2. 分批窗口里页码只报当前页，不印成「第 n / N 页」误导读者
//   3. 一直往后翻能翻过第一批（批尾换批），不会在章中间跳去下一章
//   4. 往回翻能回到上一批（批首换批），不会卡在批首页
//   5. 全程无渲染进程异常
import { execFileSync, spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const PORT = 41000 + Math.floor(Math.random() * 2000)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const passed = []
const failed = []
const check = (label, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`
  ;(ok ? passed : failed).push(line)
  console.log(line)
}

/** 一批的段数，与 `realBookBatchWindow.ts` 的 REALBOOK_BATCH_SIZE 一致。 */
const BATCH_SIZE = 320
const ORIENTATION = process.argv.includes('--horizontal') ? 'horizontal' : 'vertical'
const HORIZONTAL = ORIENTATION === 'horizontal'
const lib = await mkdtemp(join(tmpdir(), 'spbf-rblong-e2e-lib-'))
const userData = await mkdtemp(join(tmpdir(), 'spbf-rblong-e2e-user-'))
const shotDir = join(tmpdir(), 'spbf-rblong-e2e-shots')
await mkdir(shotDir, { recursive: true })
const bookId = 'd_rblong_e2e'
const bookDir = join(lib, bookId)
await mkdir(join(bookDir, 'chapters'), { recursive: true })
const now = new Date().toISOString()
// 900 段：远超一批，也足够长到「整章同步分页」与「分批」在页数上差一个量级。
const LONG_PARAS = 900
const longBody = Array.from(
  { length: LONG_PARAS },
  (_, i) =>
    `第${i + 1}段：这一章专门用来验超长章的分批窗口。每段写成一句半到两句，让一页落十来段，翻到批尾才看得出换批。`,
).join('\n\n')
const shortBody = '短章第一段。\n\n短章第二段。'

await writeFile(
  join(bookDir, 'book.json'),
  JSON.stringify(
    {
      id: bookId,
      title: '超长章回归样书',
      author: '测试',
      tags: [],
      sourceUrl: 'https://example.com/rblong-e2e/',
      sourceHost: 'example.com',
      importType: 'download',
      createdAt: now,
      updatedAt: now,
      status: 'ready',
      chapters: [
        {
          id: 'c0001',
          index: 1,
          title: '第一章 超长',
          url: 'https://example.com/rblong-e2e/1.html',
          file: '0001.json',
          status: 'ready',
        },
        {
          id: 'c0002',
          index: 2,
          title: '第二章 短章',
          url: 'https://example.com/rblong-e2e/2.html',
          file: '0002.json',
          status: 'ready',
        },
      ],
      progress: { chapterId: 'c0001', scrollRatio: 0 },
    },
    null,
    2,
  ),
  'utf-8',
)
for (const [file, title, body] of [
  ['0001.json', '第一章 超长', longBody],
  ['0002.json', '第二章 短章', shortBody],
]) {
  await writeFile(
    join(bookDir, file),
    JSON.stringify({
      title,
      url: `https://example.com/rblong-e2e/${file}`,
      body,
      status: 'ready',
    }),
    'utf-8',
  )
}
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
        readingMode: 'screen',
        bookView: 'realbook',
        realBookTextOrientation: ORIENTATION,
      },
    },
    null,
    2,
  ),
  'utf-8',
)

console.log(`夹具：书库=${lib}\n      userData=${userData}\n      截图=${shotDir}`)

// 无硬件 GPU 的 Linux（Xvfb/CI）默认把 WebGL 列入黑名单；显式允许 SwiftShader 软件渲染。
const softwareGlFlags = process.platform === 'linux' ? ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] : []
const child = spawn(
  electronPath,
  [
    root,
    '--no-sandbox',
    `--user-data-dir=${userData}`,
    `--remote-debugging-port=${PORT}`,
    '--window-size=1440,900',
    ...softwareGlFlags,
  ],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
  },
)
let appOutput = ''
child.stdout.on('data', (chunk) => {
  appOutput += String(chunk)
})
child.stderr.on('data', (chunk) => {
  appOutput += String(chunk)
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
  let seen = []
  for (let i = 0; i < 200; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      seen = list.map((t) => `${t.type}:${String(t.url).slice(0, 60)}`)
      target = list.find((t) => t.type === 'page' && String(t.url).startsWith('file:'))
      if (target) break
    } catch {
      /* 调试端口还没起来 */
    }
    await sleep(300)
  }
  if (!target)
    throw new Error(
      '没找到渲染页 CDP target，应用可能没起窗口：\n' +
        appOutput.slice(-2000) +
        '\n见过的 target：' +
        JSON.stringify(seen),
    )

  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  let nextId = 1
  const pending = new Map()
  const exceptions = []
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') {
      exceptions.push(
        message.params?.exceptionDetails?.exception?.description ||
          message.params?.exceptionDetails?.text ||
          '未知异常',
      )
    }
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
  await cdp('Runtime.enable')
  await cdp('Page.enable')
  await cdp('Page.bringToFront')
  // 窗口在后台时 Chromium 会停 rAF：书体的翻页与纹理上传都靠帧循环。
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  const ev = async (bodyText) => {
    const result = await cdp('Runtime.evaluate', {
      expression: `(async () => { ${bodyText} })()`,
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
    return result.result?.value
  }
  const waitFor = async (expr, timeout = 25000) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      try {
        if (await ev(`return (${expr});`)) return true
      } catch {
        /* 页面正在重载 */
      }
      await sleep(250)
    }
    return false
  }
  const click = (expr) => ev(`const el = ${expr}; if (!el) return 'none'; el.click(); return 'ok';`)
  const shot = async (name) => {
    const png = await cdp('Page.captureScreenshot', { format: 'png' })
    const path = join(shotDir, name)
    await writeFile(path, Buffer.from(png.data, 'base64'))
    return path
  }
  /** 舞台页表探针：这一批覆盖哪些原始段、排了多少页。 */
  const probe = () =>
    HORIZONTAL
      ? ev(`const batch = window.__rbBatchProbe ?? null;
          const pages = window.__rbRefPages ?? [];
          return batch ? {
            pages: pages.length,
            paragraphs: batch.end - batch.start,
            first: batch.start,
            last: batch.end - 1,
            anchor: batch.anchor,
            specials: pages.map((page) => page.special).filter(Boolean),
            firstSpecial: pages[0]?.special || '',
            textItems: pages.reduce((sum, page) => sum + page.textItems.reduce((a, b) => a + b, 0), 0),
          } : null;`)
      : ev(`return window.__rbVertProbe ?? null;`)
  const label = () => ev(`return document.querySelector('.real-book-page-label')?.textContent || '';`)

  await waitFor(`[...document.querySelectorAll('.nav-label')].some((x) => x.textContent === '书库')`, 25000)
  await click(
    `[...document.querySelectorAll('.nav-btn')].find((b) => b.querySelector('.nav-label')?.textContent === '书库')`,
  )
  await waitFor(`document.querySelector('.shelf-recent-card, .book-open-area')`, 12000)
  await click(`document.querySelector('.shelf-recent-card') || document.querySelector('.book-open-area')`)
  await waitFor(
    HORIZONTAL
      ? `document.querySelector('.real-book-stage.is-webgl') && window.__rbBatchProbe?.batched`
      : `document.querySelector('.real-book-stage.is-vertical-book')`,
    30000,
  )
  await sleep(2000)
  await shot('longbook-initial.png')

  const first = await probe()
  check(`超长章按${HORIZONTAL ? '横排 WebGL' : '竖排'}页表打开`, !!first && first.pages > 0, JSON.stringify(first))
  check(
    `只喂一批段落（${BATCH_SIZE} 段），不是整章 ${LONG_PARAS} 段`,
    !!first && first.paragraphs === BATCH_SIZE && first.first === 0,
    JSON.stringify(first),
  )
  // 整章同步分页时页数会随章长线性涨（900 段 ≈ 90 页以上）；一批只有几十页。
  check('页表只覆盖当前批：页数不随章长线性涨', !!first && first.pages < 60, JSON.stringify(first))
  const firstLabel = await label()
  check('分批窗口页码只报当前页，不印总数', /^第\s*\d+\s*页$/.test(firstLabel), firstLabel)

  // 竖排从右往左读（← 往后、→ 往回）；横排相反。
  const forwardKey = HORIZONTAL ? 'ArrowRight' : 'ArrowLeft'
  const backKey = HORIZONTAL ? 'ArrowLeft' : 'ArrowRight'
  const bookProbe = () => ev(`return window.__rbBookProbe?.() ?? null;`)
  /**
   * 连按几下再等书体整串落定。
   *
   * 书体会把同方向的翻页排成一条纸链（一次受理多张），软渲染下一张纸要几秒；
   * 按一下就等 idle 反而会读到「纸还在飞」的中间态。所以按一小串、再等全部落定。
   */
  const pressRun = async (key, times) => {
    for (let i = 0; i < times; i += 1) {
      await ev(
        `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true })); return true;`,
      )
      await sleep(700)
    }
    // busy 只表示当前纸在飞，舞台小队列里可能还压着反向翻页；必须等队列也空，
    // 否则上一阶段的回翻会在搜索跳转后继续执行，把新批次又翻回去。
    let stable = 0
    for (let waited = 0; waited < 90000 && stable < 2; waited += 1000) {
      const book = await bookProbe()
      stable = book && !book.busy && (book.queuedTurns ?? 0) === 0 ? stable + 1 : 0
      if (stable < 2) await sleep(1000)
    }
    await sleep(600)
    // 纸面正文层：换批后重排完，当前摊开的两页必须真有字（不能只剩空纸）。
    // 竖排读 DOM 正文层；横排 WebGL 读参考分页探针与 Reader 的批次锚点。
    const text = HORIZONTAL
      ? await ev(`return {
          runs: (window.__rbRefPages ?? []).reduce(
            (sum, page) => sum + page.textItems.reduce((a, b) => a + b, 0), 0),
          first: window.__rbBatchProbe?.anchor ?? -1,
        };`)
      : await ev(`return {
          runs: document.querySelectorAll('.rb-vertical-source-run').length,
          first: Number(document.querySelector('.rb-vertical-source-run')?.dataset.sourceParagraph ?? -1),
        };`)
    return { probe: await probe(), book: await bookProbe(), label: await label(), text }
  }

  // 往后读：批尾换批由舞台发 batch-forward，Reader 换下一批（不是换章）。
  let forwardRun = null
  for (let round = 0; round < 4 && !(forwardRun && forwardRun.probe.first > 0); round += 1) {
    const run = await pressRun(forwardKey, 14)
    if (run.probe) forwardRun = run
  }
  check(
    '往后读能翻页（页码推进）',
    !!forwardRun && Number(/第\s*(\d+)/.exec(forwardRun.label)?.[1] ?? 0) > 1,
    JSON.stringify(forwardRun),
  )
  check(
    '一直往后翻能翻过第一批（批尾换批）',
    !!forwardRun && forwardRun.probe.first > 0,
    JSON.stringify(forwardRun?.probe),
  )
  check(
    '换批后仍是同一章的一批（没在章中间跳去下一章）',
    !!forwardRun && forwardRun.probe.paragraphs === BATCH_SIZE && forwardRun.probe.pages < 60,
    JSON.stringify(forwardRun?.probe),
  )
  const afterLabel = forwardRun?.label ?? ''
  check('换批后页码只报当前页', /^第\s*\d+\s*页$/.test(afterLabel), afterLabel)
  check('换批后当前摊开页仍有正文（不是空纸）', (forwardRun?.text?.runs ?? 0) > 0, JSON.stringify(forwardRun?.text))
  if (HORIZONTAL) {
    check(
      '横排非首批不重复书名页/空白前置页',
      !!forwardRun?.probe &&
        !forwardRun.probe.specials.includes('title') &&
        forwardRun.probe.firstSpecial === '',
      JSON.stringify(forwardRun?.probe),
    )
  }
  // 摊开页上的字必须落在这一批的段号区间里：读到批外就是窗口和页表脱节了。
  const inBatch =
    !!forwardRun &&
    !!forwardRun.probe &&
    !!forwardRun.text &&
    forwardRun.text.first >= forwardRun.probe.first &&
    forwardRun.text.first <= forwardRun.probe.last
  check(
    '摊开页的正文落在当前批的段号区间内',
    inBatch,
    JSON.stringify({ probe: forwardRun?.probe, text: forwardRun?.text }),
  )
  // 截图前多等一会儿：换批会重建书体，纹理上传比页表晚一拍。
  await sleep(1500)
  await shot('longbook-forward.png')

  // 往回读：批首换批由舞台发 batch-backward，页表第一段要变小。
  const slideStart = forwardRun?.probe ?? null
  let backRun = null
  for (let round = 0; round < 4 && !backRun; round += 1) {
    const run = await pressRun(backKey, 10)
    if (run.probe && slideStart && run.probe.first < slideStart.first) backRun = run
  }
  check('往回翻能回到上一批（批首换批）', !!backRun, JSON.stringify({ slideStart, back: backRun?.probe }))
  await shot('longbook-backward.png')

  // —— 阶段二：用本书搜索跳到章末附近，验「跨批跳转 + 批尾=章末时换章」 ——
  // 不用改进度文件重开：应用自己会写进度，改盘上的值会和它打架。
  // 走工具栏按钮（真实用户路径）；抽屉收起时 DOM 里仍有输入框，
  // 所以每次都在「已滑进视口」的那个抽屉里找元素，不然会对着隐藏抽屉点空气。
  const drawer = `[...document.querySelectorAll('.n-drawer')]
    .find((d) => d.getBoundingClientRect().x < window.innerWidth - 20)`
  await click(`document.querySelector('.real-book-toolbar [data-rb-action="search"]')`)
  await waitFor(`!!(${drawer})`, 8000)
  const filled = await ev(`
    const root = ${drawer};
    const input = root?.querySelector('.n-input__input-el');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, '第890段');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  `)
  check('搜索抽屉能打开并填词', filled === true, String(filled))
  await click(`(${drawer})?.querySelector('button.n-button, .n-button')`)
  // 分页渲染层里搜索不自动跳（`searchNavEnabled` 只对滚动视图开），要自己点命中项。
  await waitFor(`!!(${drawer})?.querySelector('.n-list-item')`, 20000)
  await click(`(${drawer})?.querySelector('.n-list-item')`)
  // 跳到命中段：批次必须迁到包含第 890 段的窗口（不是整章重排，也不是停在第一批）。
  const jumped = await waitFor(
    HORIZONTAL
      ? `(window.__rbBatchProbe?.start ?? 0) > 500`
      : `(window.__rbVertProbe?.first ?? 0) > 500`,
    30000,
  ).then(async () => probe())
  check(
    '搜索跳章末：批次迁到包含目标段的窗口',
    !!jumped && jumped.first > 500 && jumped.last === LONG_PARAS - 1,
    JSON.stringify(jumped),
  )
  await sleep(1500)
  await shot('longbook-jump.png')
  // 搜索抽屉开着时方向键归抽屉/输入框所有；先关抽屉并失焦，后面的翻页才走阅读器。
  await ev(`
    document.activeElement?.blur?.();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return true;
  `)
  await waitFor(`!(${drawer})`, 8000)
  await sleep(600)

  // 最后一窗的末页再往后翻：批尾就是章末，这里必须换章（第二章只有两段）。
  // 判据看章名：换章后舞台进连排窗口，段落数是合并的，用段数判会误判。
  const chapterTitle = () => ev(`return document.querySelector('.real-book-toolbar .rb-chapter')?.textContent ?? '';`)
  check('跳章末后仍在第一章', (await chapterTitle()).includes('第一章'), await chapterTitle())
  let nextChapter = null
  for (let round = 0; round < 4 && !nextChapter; round += 1) {
    await pressRun(forwardKey, 6)
    const title = await chapterTitle()
    if (title.includes('第二章')) nextChapter = { title, batch: await ev(`return window.__rbBatchProbe ?? null;`) }
  }
  check(
    '批尾就是章末时往后翻会换章（不再分批）',
    !!nextChapter,
    JSON.stringify(nextChapter ?? { title: await chapterTitle() }),
  )
  check(
    '短章不再分批（分批只对超长章生效）',
    !!nextChapter && nextChapter.batch?.batched === false,
    JSON.stringify(nextChapter?.batch),
  )
  await shot('longbook-next-chapter.png')

  check('全程无渲染进程异常', exceptions.length === 0, exceptions.slice(0, 3).join(' | '))
} catch (error) {
  failed.push(`FAIL  脚本异常  — ${error?.message ?? error}`)
  console.error(error)
} finally {
  try {
    ws?.close()
  } catch {
    /* 已经关了 */
  }
  killTree()
  await sleep(600)
  await rm(lib, { recursive: true, force: true }).catch(() => {})
  await rm(userData, { recursive: true, force: true }).catch(() => {})
}

console.log(`\n通过 ${passed.length} 项，失败 ${failed.length} 项`)
for (const line of failed) console.log(line)
process.exit(failed.length ? 1 : 0)
