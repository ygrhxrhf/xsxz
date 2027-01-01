import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  session,
  WebContentsView,
} from 'electron'

import { join } from 'node:path'
import {
  appendFile,
  readFile,
} from 'node:fs/promises'
import type { MirrorProgress } from '../shared/types'

import { NOVEL_SESSION_PARTITION } from '../shared/session'
import { guardHiddenRemoteView, guardMainWindow, guardSessionDownloads } from './remoteViewGuards'
import { sessionFetch } from './sessionFetch'
import { peekCorruptNotices, setCorruptNoticeListener } from './corruptJson'
import { canonicalizeUrl } from '../shared/urlHash'
import {
  installAtlasProtocol,
  registerAtlasScheme,
} from './atlasProtocol'
import {
  installCoverProtocol,
  registerCoverScheme,
} from './coverProtocol'
import {
  installFontProtocol,
  registerFontScheme,
  USER_FONT_DIR,
} from './fontProtocol'
import {
  installImageProtocol,
  registerImageScheme,
} from './imageProtocol'
import {
  installMapProtocol,
  registerMapScheme,
} from './mapProtocol'
import { installMainLogging } from './logger'
import { STATE_FILE, statePath } from './stateFiles'
import {
  listBooks,
  bookDir,
  setLibraryPath,
  recoverInterruptedStatus,
  purgeExpiredTrash,
  isBookComplete,
  findExistingBookId,
  normalizeBookHost,
  getLibraryPath,
} from './library'

import {
  getSettings,
  normalizeSettingsUpdatePayload,
  updateSettings,
  getProxyPassword,
} from './settings'

import {
  cancelDownload,
  cancelCheckAll,
  isDownloadBusy,
  setExternalBusyProbe,
  setOwnerWindow,
  setBrowseView,
  disposeHiddenView,
  loadPageHtml,
  loadPageHtmlWithView,
  startDownloadFromPage,
  waitForIdleSlice,
  getPausedForHuman,
} from './download'
import { atomicWriteText } from './atomicFile'
import {
  cancelMirror,
  getMirrorState,
  setMirrorDeps,
  setMirrorLastState,
} from './mirror'
import { applyProxyToSession } from './proxy'
import {
  listCraftDocuments,
  disconnectCraft,
} from './mcpClient'

import {
  cacheSubscriptionBody,
  getCachedSubscriptionBody,
  getKernelState,
  setProxySessionResetter,
  stopSubscriptionProxy,
} from './proxyRuntime'
import { cleanupKernelConfig } from './proxyKernel'
import {
  mainFrameStatus,
  observeHttpStatus,
} from './httpStatus'
import { createSerialQueue } from './serialQueue'
import {
  installAgentRegistry,
  startAgentBridge,
  stopAgentBridge,
} from './agentBridge'
import { registerLibraryIpc } from './ipc/libraryIpc'
import { cleanupDeadChapterBodyTemps } from './chapterBodySessions'
import { registerAgentAuditIpc } from './ipc/agentAuditIpc'
import { registerAnnotationsIpc } from './ipc/annotationsIpc'
import { registerBackupIpc } from './ipc/backupIpc'
import { registerDialogIpc } from './ipc/dialogIpc'
import { registerMapIpc } from './ipc/mapIpc'
import { registerMirrorIpc } from './ipc/mirrorIpc'
import { registerOcrIpc } from './ipc/ocrIpc'
import { registerSiteRulesIpc } from './ipc/siteRulesIpc'
import { registerTtsIpc } from './ipc/ttsIpc'
import { registerDownloadIpc } from './ipc/downloadIpc'
import { registerLibraryMigrateIpc } from './ipc/libraryMigrateIpc'
import { registerMcpIpc } from './ipc/mcpIpc'
import { registerSettingsIpc } from './ipc/settingsIpc'
import { registerShelfIpc } from './ipc/shelfIpc'
import {
  activeBrowseTarget,
  applyBrowseBounds,
  browseOnHttpPage,
  createBrowseView,
  currentBrowseUrl,
  initBrowse,
  inspectBrowsePage,
  refreshBrowseAdCss,
  registerBrowseIpc,
  releaseBrowse,
  stopReadingSessionIdle,
} from './browseRuntime'
import { installJobEventTap } from './agentJobs'
import { registerProxyIpc } from './proxyIpc'
import { registerProxyKernelIpc } from './ipc/proxyKernelIpc'
import {
  createProxyAutoUpdate,
  type ProxyAutoUpdateRuntime,
} from './proxyAutoUpdate'
import {
  registerRuleMarketIpc,
  createAccountStore,
  createSafeStorageCredentialStore,
} from './ruleMarketIpc'
import { applyRemoteSyncExtras, collectLocalSyncExtras } from './syncReading'
import {
  registerCraftIpc,
  createCraftFetch,
} from './craftIpc'
import { registerCraftPullIpc } from './craftPullIpc'
import { createCraftStore } from './craftPush'
import { pullCraftFromConfigured } from './craftPull'
import { loadCraftMaterials } from './craftMaterials'
import {
  readMarketSubscriptions,
  removeMarketSubscription,
  saveMarketSubscription,
} from './ruleMarketStore'
import {
  beginLibraryRestore,
  isBookMutationInProgress,
  isLibraryRestoring,
  runAsLibraryRestore,
} from './libraryMaintenance'
import {
  listSiteRules,
  upsertSiteRule,
  removeSiteRule,
} from './siteRules'
import { shutdownOcrEngine } from './ocrText'
import { destroyReadingSession } from './readingSession'
import { setWebShelfChangeListener } from './webShelf'
import { BrowserAdRequestFilter } from './adRequestFilter'

import {
  autoBackupDueState,
  runAutoBackupIfDue,
  recoverInterruptedRestore,
  scheduleAutoBackupChecks,
} from './backup'
import { runAutoUpdateCheckIfDue } from './autoUpdateCheck'
import { cleanupInterruptedMigration } from './libraryMigration'
import {
  ensureLibraryPathAtStartup,
  scriptedStartupDialogs,
} from './startupGuard'
import { sessionUserAgent } from './userAgent'

import { stopEvidenceIndex } from './aiEvidenceIndex'

// 只借类型：核验回调的可选形参在流水线里已经推到闭包外的条件 spread，不标注就成了隐式 any。

import {
  aiExclusive,
  aiQueue,
  aiReadingFollow,
  bookOverview,
  initAiRuntime,
  persistAiUsage,
  trustedAiConfig,
} from './aiRuntime'
import { registerAiIpc } from './ipc/aiIpc'

import {
  disableTtsMediaKeys,
  enableTtsMediaKeys,
} from './mediaKeys'

const PARTITION = NOVEL_SESSION_PARTITION

let mainWindow: BrowserWindow | null = null
let browserAdRequestFilter: BrowserAdRequestFilter | null = null
/**
 * 订阅自动更新运行时：定时重拉订阅正文。
 *
 * 只换缓存里的正文，**不换节点、不重启内核**——换节点会掐断在途下载。
 * 真正的换节点仍然由本人在设置页点。
 */
let proxyAutoUpdate: ProxyAutoUpdateRuntime | null = null
let stopAutoBackupChecks: (() => void) | null = null
let activeImports = 0

/**
 * 浏览与下载共用的会话。代理也在这里落地——一个分区一处设置，
 * 「浏览页能打开」与「下载能下」永远走同一条出口。
 */
function novelSession() {
  const ses = session.fromPartition(PARTITION)
  // 浏览 View 和下载 View 共用这个分区，一处覆盖两处。
  // 默认不覆盖 UA（返回空串 = 保留 Chromium 原生串）：
  // 实测覆盖成「纯 Chrome」会让 Cloudflare 判为伪装，挑战过不去，见 userAgent.ts。
  const ua = sessionUserAgent()
  if (ua) ses.setUserAgent(ua)
  guardSessionDownloads(ses)
  return ses
}

/**
 * 代理需要用户名密码时，Chromium 会在 `app` 上发 `login` 事件问一次
 * （注意这是 app 级事件，不是 session 级）。这里用设置里存的凭据回答。
 *
 * 只处理 `isProxy` 的认证请求：站点自己的 401 登录交给网页表单，
 * 不能被这里抢答成代理凭据。
 */
let proxyAuthInstalled = false

function installProxyAuth(): void {
  if (proxyAuthInstalled) return
  proxyAuthInstalled = true
  app.on('login', (event, _webContents, _details, authInfo, callback) => {
    if (!authInfo.isProxy) return
    event.preventDefault()
    void getSettings()
      .then(async (settings) => {
        const user = settings.proxy?.username ?? ''
        const pass = await getProxyPassword()
        callback(user, pass)
      })
      .catch(() => callback('', ''))
  })
}

/**
 * 用一个一次性隐藏视图加载目标地址，返回主框架的 HTTP 状态码。
 *
 * 复用 `observeHttpStatus` 那套 webRequest 观察，而不是自己发请求：
 * 要验证的是「真会话 + 真代理配置」这条链，裸 fetch 走的是 Node 的栈，验不出来。
 * 拿不到状态码（DNS 失败、代理拒绝、TLS 挂）就返回 undefined，由调用方判失败。
 */
async function probeThroughSession(url: string): Promise<number | undefined> {
  const view = new WebContentsView({
    webPreferences: {
      session: novelSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  guardHiddenRemoteView(view.webContents)
  view.setVisible(false)
  view.setBounds({ x: -2400, y: -2400, width: 800, height: 600 })
  // 观察器是懒安装的（下载视图创建时才装）；探针可能比它先跑，这里补上。
  observeHttpStatus(view.webContents.session)
  try {
    await view.webContents.loadURL(url).catch(() => undefined)
    // 状态码在导航完成后才落进观察表；给一点收尾时间。
    await new Promise((r) => setTimeout(r, 300))
    return mainFrameStatus(url)
  } finally {
    try {
      view.webContents.close()
    } catch {
      /* 已销毁 */
    }
  }
}

/**
 * 把已保存的代理应用到共用会话。启动时调一次，设置改动后再调一次。
 * 失败不阻断启动：直连也能用，只是访问不了需要代理的站。
 */
/**
 * 应用保存的代理设置。
 *
 * `settleMs` 只在「开机」这一处显式传 0：那时一条连接都还没有，等「settle 之后再断连」
 * 那 300ms × 2 个 session 纯属白等（实测占掉开窗前 60% 的时间）。改设置时仍然保留默认等待，
 * 因为那时确实有在途连接，断得太急会把 network service 弄崩。
 */
async function applySavedProxy(options: { settleMs?: number } = {}): Promise<void> {
  try {
    const settings = await getSettings()
    const saved = settings.proxy
    if (!saved) return
    // 订阅模式由内核托管：内核在跑时会话已指向内核端口，不动；没在跑
    // （停内核/启动失败/意外退出后复位）必须落到直连，不能留死端口。
    const prefs =
      saved.mode === 'subscription' && getKernelState().status !== 'running'
        ? { ...saved, mode: 'off' as const }
        : saved
    const [res, defaultRes] = await Promise.all([
      applyProxyToSession(novelSession(), prefs, options),
      // AI / 向量 / TTS 走主进程 net.fetch，认 defaultSession 的代理；与浏览共用同一份设置。
      applyProxyToSession(session.defaultSession, prefs, options),
    ])
    if (!res.ok) console.warn(`代理未应用：${res.message}`)
    if (!defaultRes.ok) console.warn(`AI 请求代理未应用：${defaultRes.message}`)
  } catch (e) {
    console.warn('应用代理设置失败：', e)
  }
}

setProxySessionResetter(() => applySavedProxy())

/** 镜像状态文件：只保留最近一次任务，界面重开时能看到上次结果。 */
function mirrorStatePath(): string {
  return statePath(STATE_FILE.mirrorState)
}

/**
 * 镜像预取视图：与下载的隐藏视图分开，当前这本书在下载时，
 * 下一本的书目页可以同时抓回来。下载仍由单任务锁串行。
 */
let mirrorPrefetchView: WebContentsView | null = null
let mirrorPrefetchClosed = false
const mirrorPrefetchCache = new Map<string, Promise<string>>()
/** 预取共用一个隐藏视图，而一个 WebContents 只有一条导航：加载必须排队。 */
const enqueueMirrorPrefetch = createSerialQueue()

function getMirrorPrefetchView(): WebContentsView {
  if (!mirrorPrefetchView || mirrorPrefetchView.webContents.isDestroyed()) {
    mirrorPrefetchView = new WebContentsView({
      webPreferences: {
        session: novelSession(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    guardHiddenRemoteView(mirrorPrefetchView.webContents)
    mirrorPrefetchView.setVisible(false)
    mirrorPrefetchView.setBounds({ x: -2400, y: -2400, width: 800, height: 600 })
  }
  return mirrorPrefetchView
}

function prefetchMirrorPage(url: string): void {
  if (mirrorPrefetchClosed || mirrorPrefetchCache.has(url)) return
  const task = enqueueMirrorPrefetch(() => {
    // 排队期间任务可能已经结束、视图已经被关掉：那时不再重建视图。
    if (mirrorPrefetchClosed) throw new Error('镜像预取已关闭')
    return loadPageHtmlWithView(getMirrorPrefetchView(), url)
  })
  mirrorPrefetchCache.set(url, task)
  while (mirrorPrefetchCache.size > 4) {
    const oldest = mirrorPrefetchCache.keys().next().value
    if (oldest === undefined) break
    mirrorPrefetchCache.delete(oldest)
  }
  void task.catch(() => { mirrorPrefetchCache.delete(url) })
}

/** 新任务开始时重新打开预取（上一次结束时视图已被拆掉）。 */
function resetMirrorPrefetch(): void {
  mirrorPrefetchCache.clear()
  mirrorPrefetchClosed = false
}

function disposeMirrorPrefetch(): void {
  mirrorPrefetchCache.clear()
  mirrorPrefetchClosed = true
  try {
    mirrorPrefetchView?.webContents.close()
  } catch {
    /* 已经销毁 */
  }
  mirrorPrefetchView = null
}

async function configureMirrorRuntime(): Promise<void> {
  setMirrorDeps({
    loadHtml: async (url) => {
      const pending = mirrorPrefetchCache.get(url)
      if (pending !== undefined) {
        mirrorPrefetchCache.delete(url)
        try {
          return await pending
        } catch {
          /* 预取失败就走正常加载 */
        }
      }
      return loadPageHtml(url)
    },
    prefetch: (url) => prefetchMirrorPage(url),
    // 任务结束后拆掉预取视图，别让一个隐藏渲染进程一直挂着。
    onFinish: () => disposeMirrorPrefetch(),
    startBook: (html, url) => startDownloadFromPage(html, url),
    isDownloadBusy: () => isDownloadBusy(),
    waitIdle: (sliceMs) => waitForIdleSlice(sliceMs),
    blockedReason: () => getPausedForHuman()?.failCode ?? null,
    cancelBook: (bookId) => cancelDownload(bookId),
    lookupExisting: async (url) => {
      // 已入库的书按书目地址识别；完整与否问书库，不拿镜像日志当判据。
      // 先用下载层的 bookId 变体（www / 非 www、目录跟进后的地址），再退回 sourceUrl 规范化比较。
      try {
        const host = normalizeBookHost(new URL(url).hostname)
        const byIdentity = await findExistingBookId(host, url)
        if (byIdentity !== null) return { bookId: byIdentity, complete: await isBookComplete(byIdentity) }
      } catch {
        /* 地址解析失败就只按 sourceUrl 比较 */
      }
      const key = canonicalizeUrl(url)
      const books = await listBooks()
      const hit = books.find((book) => book.sourceUrl !== undefined && canonicalizeUrl(book.sourceUrl) === key)
      if (hit === undefined) return null
      return { bookId: hit.id, complete: await isBookComplete(hit.id) }
    },
    emit: (progress) => { mainWindow?.webContents.send('mirror.progress', progress) },
    // 这个文件的唯一用途就是崩溃后续跑：必须原子写，否则截断的 JSON 会让 plan 整段丢掉。
    saveState: (progress) => atomicWriteText(mirrorStatePath(), JSON.stringify(progress)),
    now: () => Date.now(),
  })
  try {
    const saved = JSON.parse(await readFile(mirrorStatePath(), 'utf8')) as MirrorProgress
    if (saved && typeof saved.jobId === 'string' && typeof saved.status === 'string') {
      if (saved.status === 'running') {
        // 进程在任务中途退出：把脏 running 降级成可继续的取消态，界面才给「继续」。
        const corrected: MirrorProgress = {
          ...saved,
          status: 'cancelled',
          interrupted: true,
          message: '上次镜像任务被中断，可继续',
        }
        setMirrorLastState(corrected)
        // 读盘悬挂期间用户可能已经开了新任务：此时不能把旧快照写回去覆盖它。
        if (!getMirrorState().running) {
          await atomicWriteText(mirrorStatePath(), JSON.stringify(corrected))
        }
      } else {
        setMirrorLastState(saved)
      }
    }
  } catch {
    /* 首次运行没有历史状态 */
  }
}

function createWindow(): void {
  const ses = novelSession()
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1100,
    minHeight: 720,
    title: '小说浏览器',
    backgroundColor: '#1c1c1c',
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  guardMainWindow(mainWindow.webContents)
  initBrowse(mainWindow)
  const view = createBrowseView(ses)
  mainWindow.contentView.addChildView(view)
  view.setVisible(false)
  setBrowseView(view)
  void view.webContents.loadURL('about:blank')

  mainWindow.on('resize', () => applyBrowseBounds())
  // 崩溃/假死没有现场就无从复现：这两条事件直接进日志（渲染进程的 console 走不到主进程）。
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('渲染进程退出：', details.reason, `exitCode=${details.exitCode}`)
  })
  mainWindow.webContents.on('unresponsive', () => {
    console.warn('渲染进程无响应（主窗口）')
  })
  mainWindow.on('closed', () => {
    mainWindow = null
    releaseBrowse()
    disposeMirrorPrefetch()
  })

  setOwnerWindow(mainWindow)
  // job_* 工具的数据源：主窗口是全部长任务推送（ai.* / download.* / mirror.progress）的必经点，
  // 在这里旁路一份给任务注册表，业务代码与渲染协议都不用改（设计 §3.6）。
  installJobEventTap(mainWindow.webContents)
  // 镜像与下载共用同一个隐藏视图：让下载侧的互斥判定把「镜像运行中」也算成忙。
  // 否则镜像发现阶段 active 为空，用户点「下载本书」就会和镜像并发驱动同一个 webContents。
  setExternalBusyProbe(() => getMirrorState().running)
  void configureMirrorRuntime()

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  // 损坏 JSON 隔离提示：窗口在就直接推，不在先排队、渲染层启动后补报。
  setCorruptNoticeListener((notice) => {
    mainWindow?.webContents.send('app.corruptNotice', notice)
  })
  ipcMain.handle('app.corruptNotices', () => ({ notices: peekCorruptNotices() }))
  setWebShelfChangeListener((reason) => {
    mainWindow?.webContents.send('shelf.changed', { reason })
  })
  // 书架域（src/main/ipc/shelfIpc.ts）：业务本体在 ../webShelf，七个频道逐字未变。
  registerShelfIpc((channel, listener) => ipcMain.handle(channel, listener))
  // 浏览域（src/main/browseRuntime.ts）：十八个频道逐字未变；
  // 浏览 View 的状态机（可见性 / 阅读模式 / 章节链接 / 广告 CSS / 恢复滚动）也整体搬了过去。
  registerBrowseIpc((channel, listener) => ipcMain.handle(channel, listener))

  // 书库域注册已抽到 core 模块（src/main/ipc/libraryIpc.ts）：频道名、入参与返回结构不变。
  registerLibraryIpc((channel, listener) => ipcMain.handle(channel, listener), {
    bookOverview,
    imports: {
      current: () => activeImports,
      begin: () => { activeImports++ },
      end: () => { activeImports-- },
    },
    getParentWindow: () => mainWindow,
    // 删除/还原/清空回收站与 AI、导入互斥：复用既有忙判定（aiQueue 在飞 + 导入计数），
    // 下载忙由书库层 mutation 闸门判定。
    mutationBusyReason: () =>
      aiQueue.hasInFlight()
        ? 'AI 任务进行中，请等待完成后再操作'
        : activeImports > 0
          ? '导入进行中，请等待完成后再操作'
          : null,
  })

  // 订阅自动更新与多节点测速（src/main/proxyIpc.ts）：四个频道的形状与
  // docs/ipc-contract.md 的「网络代理」一节逐字一致。
  registerProxyIpc((channel, listener) => ipcMain.handle(channel, listener), {
    autoUpdate: proxyAutoUpdate!,
    getCachedBody: getCachedSubscriptionBody,
  })

  // 站点规则市场与账号云同步（src/main/ruleMarketIpc.ts）：八个频道的形状与
  // docs/ipc-contract.md 的「站点规则市场」「账号与云同步」两节逐字一致。
  registerRuleMarketIpc((channel, listener) => ipcMain.handle(channel, listener), {
    listLocalRules: listSiteRules,
    applyLocalRule: upsertSiteRule,
    listSubscriptions: readMarketSubscriptions,
    saveSubscription: saveMarketSubscription,
    removeSubscription: removeMarketSubscription,
    fetchText: async (url: string) => {
      const res = await sessionFetch(url, { headers: { 'user-agent': 'spbf/0.1' } })
      if (!res.ok) throw new Error(`规则清单拉取失败：HTTP ${res.status}`)
      return res.text()
    },
    readSettings: async () => getSettings(),
    // 云端设置走与设置页相同的落盘和联动路径；写不进去要抛给同步层，
    // 由 sync.run 如实返回失败，不能吞掉后报成功。
    applyRemoteSettings: async (remoteSettings) => {
      const next = await updateSettings(normalizeSettingsUpdatePayload(remoteSettings))
      bookOverview.settingsChanged(next.ai?.autoBookOverview !== false)
      void aiReadingFollow.settingsChanged()
      // proxy 整字段不进同步包、旧包残留也在解析时剥掉（syncCloud），
      // remoteSettings 永远不带 proxy，这里不需要也不许重应用代理。
    },
    isLibraryRestoring,
    readSyncExtras: collectLocalSyncExtras,
    applySyncExtras: applyRemoteSyncExtras,
    credentials: createSafeStorageCredentialStore(),
    account: createAccountStore(),
  })

  // Crafty 联动（src/main/craftIpc.ts）：把一本书的读书笔记推成 Crafty 文档。
  // 三个频道的形状与 docs/ipc-contract.md 的「Crafty 联动」一节逐字一致。
  // 改了地址或令牌要断开只读 MCP 会话：它用的是同一份凭据，不重连就还指着旧站点。
  registerCraftIpc((channel, listener) => ipcMain.handle(channel, listener), {
    store: createCraftStore(),
    bookDirOf: bookDir,
    loadMaterials: loadCraftMaterials,
    fetchJson: createCraftFetch(),
    onConfigured: disconnectCraft,
  })
  // 反方向：把 Crafty 的一篇文档拉成书库里的一本书（「写 → 读」那半程）。
  // 凭据仍是同一份，文档列表走只读 MCP 的 documents_list，不多开一个 HTTP 出口。
  registerCraftPullIpc((channel, listener) => ipcMain.handle(channel, listener), {
    listDocs: () => listCraftDocuments(),
    pullDoc: (docId) => pullCraftFromConfigured(createCraftStore(), docId),
  })

  // 外部知识客户端（src/main/ipc/mcpIpc.ts）：Craft 只读 MCP 与 ima 的连接测试。
  registerMcpIpc((channel, listener) => ipcMain.handle(channel, listener))

  // 书库搬迁（src/main/ipc/libraryMigrateIpc.ts）：「忙」的判定从主进程注入。
  registerLibraryMigrateIpc((channel, listener) => ipcMain.handle(channel, listener), {
    isBusy: () => isDownloadBusy() || aiQueue.hasInFlight() || activeImports > 0,
  })

  // 下载域（src/main/ipc/downloadIpc.ts）：业务本体在 ../download。
  registerDownloadIpc((channel, listener) => ipcMain.handle(channel, listener), {
    // 加入书架的那一刻就排队生成概览；只登记这一本，不扫全库。
    onBookAdded: (bookId) => bookOverview.request(bookId),
  })

  // 设置域（src/main/ipc/settingsIpc.ts）：改动后要联动的子系统从这里注入。
  registerSettingsIpc((channel, listener) => ipcMain.handle(channel, listener), {
    isLibraryRestoring,
    libraryBusyReason: () =>
      isLibraryRestoring()
        ? '备份/恢复/搬迁进行中'
        : isBookMutationInProgress()
          ? '书籍删除/还原进行中'
          : isDownloadBusy()
            ? '下载/镜像任务进行中'
            : activeImports > 0
              ? '导入进行中'
              : aiQueue.hasInFlight()
                ? 'AI 任务进行中'
                : null,
    bookOverviewChanged: (autoOverview) => bookOverview.settingsChanged(autoOverview),
    aiFollowSettingsChanged: () => aiReadingFollow.settingsChanged(),
    applyProxy: () => applySavedProxy(),
    disconnectCraft: () => disconnectCraft(),
  })
  // 听书与 OCR 兜底（src/main/ipc/ttsIpc.ts、ocrIpc.ts）：五个频道的形状与
  // docs/ipc-contract.md 逐字一致。
  registerTtsIpc((channel, listener) => ipcMain.handle(channel, listener), {
    // 媒体键按听书会话占/还：渲染层在开播与停播时各发一次，这里只负责系统级的登记。
    setMediaKeys: (enabled) => {
      if (enabled) enableTtsMediaKeys((action) => mainWindow?.webContents.send('tts.mediaKey', action))
      else disableTtsMediaKeys()
    },
  })
  registerOcrIpc((channel, listener) => ipcMain.handle(channel, listener))

  // 书中地图（src/main/ipc/mapIpc.ts）：十一个频道与 docs/ipc-contract.md「书中地图」一节逐字一致。
  // AI 队列相关的三个闭包仍从这里注入，避免同一次识别被两条车道各记一遍账。
  registerMapIpc((channel, listener) => ipcMain.handle(channel, listener), {
    getSettings,
    aiExclusive,
    persistAiUsage,
    trustedAiConfig,
  })

  // 标注（src/main/ipc/annotationsIpc.ts）：书签 / 划线九个频道。
  registerAnnotationsIpc((channel, listener) => ipcMain.handle(channel, listener))

  // 本机站点规则（src/main/ipc/siteRulesIpc.ts）：保存后要同步网络过滤器条目、
  // 重算浏览页隐藏 CSS 并让它重新体检，这三处都挂在浏览 View 上，所以从这里注入。
  registerSiteRulesIpc((channel, listener) => ipcMain.handle(channel, listener), {
    onRuleChanged: (saved) => browserAdRequestFilter?.updateSiteRule(saved),
    onRuleRemoved: (host) => browserAdRequestFilter?.removeSiteRule(host),
    refreshBrowseAdCss: () => { void refreshBrowseAdCss() },
    inspectBrowsePage: () => { void inspectBrowsePage() },
    browseOnHttpPage: () => browseOnHttpPage(),
  })

  // Agent 调用审计（src/main/ipc/agentAuditIpc.ts）：只读、固定字段白名单。
  registerAgentAuditIpc((channel, listener) => ipcMain.handle(channel, listener))

  // 原生文件对话框（src/main/ipc/dialogIpc.ts）：父窗口从这里注入，无窗口时回空数组。
  registerDialogIpc((channel, listener) => ipcMain.handle(channel, listener), {
    getParentWindow: () => mainWindow,
  })

  // 书库备份（src/main/ipc/backupIpc.ts）：「忙」的判定仍握在这里——
  // 下载单任务锁、AI 在飞任务与导入计数都只有 index.ts 看得到。
  registerBackupIpc((channel, listener) => ipcMain.handle(channel, listener), {
    isBusy: () => isDownloadBusy() || aiQueue.hasInFlight() || activeImports > 0,
  })

  // 整站镜像（src/main/ipc/mirrorIpc.ts）：种子地址缺省取当前浏览页。
  registerMirrorIpc((channel, listener) => ipcMain.handle(channel, listener), {
    currentBrowseUrl: () => currentBrowseUrl(),
    resetMirrorPrefetch,
  })

  // 代理内核运行时（src/main/ipc/proxyKernelIpc.ts）：八个频道逐字未变；
  // 会话与「已保存代理」仍握在主进程，经 deps 注入。
  registerProxyKernelIpc((channel, listener) => ipcMain.handle(channel, listener), {
    novelSession,
    probeThroughSession,
    applySavedProxy,
  })

  // AI 域（src/main/ipc/aiIpc.ts）：四十四个频道逐字未变；车道队列与共用助手在 ../aiRuntime。
  registerAiIpc((channel, listener) => ipcMain.handle(channel, listener), {
    send: (channel, payload) => mainWindow?.webContents.send(channel, payload),
  })

}

app.setName('spbf')
// 封面、章内图片与 Worker 字体的 scheme 注册必须早于 app ready（见各 *Protocol.ts）
registerCoverScheme()
registerImageScheme()
registerFontScheme()
registerAtlasScheme()
registerMapScheme()

// 日志先于一切就绪：启动阶段崩掉时，磁盘上要留下现场（userData/logs/main.log）。
installMainLogging()

// 单实例锁：双开时两个进程都写书库，而书库的写锁只在进程内有效
// （docs/agent-integration-design.md §6）。第二个实例直接退出；
// 已在跑的实例收到 second-instance 后把窗口带到前台。
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}

/** 启动入口：书库就绪后修正中断状态、装广告过滤、注册 IPC、再开窗口。 */

/**
 * 一次性补做存量书的概览（抽样章节）。只有带 `--overview-batch` 启动才跑，
 * 完成后用正常参数重开应用：批处理不该留下一个持续后台任务。
 */
async function runOverviewBatch(): Promise<void> {
  const logPath = join(app.getPath('userData'), 'overview-batch.log')
  const log = (line: string) => {
    const text = `[${new Date().toISOString()}] ${line}`
    console.log(text)
    void appendFile(logPath, `${text}\n`, 'utf-8').catch(() => {})
  }
  log('批处理开始：存量书抽样概览（每书额度 40 万，不修改设置）')
  try {
    const result = await bookOverview.runBacklog({ sampleEvery: 10, budgetTokens: 400_000, log })
    log(`批处理完成：${JSON.stringify(result)}`)
  } catch (error) {
    log(`批处理失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    log('重开应用')
    app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== '--overview-batch') })
    app.quit()
  }
}

app.whenReady().then(async () => {
  // 上次崩溃/强杀残留的内核 config 含节点凭据：启动先清，不等下次连订阅覆盖。
  await cleanupKernelConfig(app.getPath('userData')).catch(() => {})
  await cleanupDeadChapterBodyTemps().catch((error) => console.warn('清理章节临时文件失败', error))
  // 恢复书库若在「移走旧库」与「移入新库」之间被杀，书库目录会整体消失、只剩 .spbf-previous-*。
  // 必须在 startupGuard 建空目录之前先还原，否则空壳会把还原挡在外面。
  const restoredFrom = await getSettings()
    .then((s) => recoverInterruptedRestore(s.libraryPath))
    .catch(() => null)
  if (restoredFrom) console.info(`已从上次中断的书库还原中恢复：${restoredFrom}`)
  // 搬迁若在 rmdir 与 rename 之间被杀，清掉留下的 .spbf-migrate-* 暂存目录（旧库完好）。
  await getSettings()
    .then((s) => cleanupInterruptedMigration(s.libraryPath))
    .then((n) => { if (n > 0) console.info(`已清理 ${n} 个中断搬迁留下的暂存目录`) })
    .catch(() => {})
  // 书库盘不在或不可写时不能静默失败：说明原因并让用户当场换目录（逻辑见 startupGuard.ts）。
  // 设了 SPBF_STARTUP_DIALOG_SCRIPT 就用脚本化弹窗替代原生窗——仅测试用，见
  // scripts/startup-fallback-e2e.mjs；生产环境没有这个变量，走真实 dialog。
  const scriptedDialogs = scriptedStartupDialogs(process.env)
  const libraryGuard = await ensureLibraryPathAtStartup({
    getSettings,
    setLibraryPath,
    updateSettings,
    showMessageBox: scriptedDialogs?.showMessageBox ?? ((options) => dialog.showMessageBox(options)),
    showOpenDialog: scriptedDialogs?.showOpenDialog ?? ((options) => dialog.showOpenDialog(options)),
    onUnavailable: (error) => console.error('书库目录不可用，启动中断：', error),
    onPathSwitched: (path) => console.info(`书库目录已切换到 ${path}`),
  })
  if (!libraryGuard.ok) {
    dialog.showErrorBox('小说浏览器无法启动', libraryGuard.failureDetail ?? '')
    app.quit()
    return
  }
  // 上次退出或崩溃会把在跑的书留在「下载中」：先按实际章节状态修正，再开窗口
  const repaired = await recoverInterruptedStatus()
  if (repaired > 0) console.info(`已修正 ${repaired} 本中断下载的书状态`)
  // 回收站和书库共用同一块盘：过期条目在启动时清掉，别让它无声长大
  const purged = await purgeExpiredTrash().catch(() => 0)
  if (purged > 0) console.info(`已清理 ${purged} 本超过 30 天的回收站条目`)
  browserAdRequestFilter = new BrowserAdRequestFilter(app.getPath('userData'), () => {
    return activeBrowseTarget()
  })
  browserAdRequestFilter.setSiteRules(await listSiteRules())
  installProxyAuth()
  browserAdRequestFilter.install(novelSession())
  // 代理必须在开窗口之前落地：浏览页第一跳就要走对出口。
  await applySavedProxy({ settleMs: 0 })
  // agent 桥接：先装注册表（让 ipcMain.handle 同时登记给桥接），注册完再开命名管道。
  installAgentRegistry()
  // 去掉 Electron 自动生成的默认菜单栏（File/Edit/View/Window）：业务入口都在界面里，
  // 这套英文菜单只白占一条标题栏空间。代价是菜单自带的刷新/DevTools 快捷键不再生效。
  Menu.setApplicationMenu(null)
  installCoverProtocol()
  installImageProtocol()
  installFontProtocol(() => join(getLibraryPath(), USER_FONT_DIR))
  installAtlasProtocol()
  installMapProtocol()
  // 订阅自动更新：建运行时再注册频道，因为 registerIpc 要用到它。
  proxyAutoUpdate = createProxyAutoUpdate({
    dir: join(app.getPath('userData'), 'proxy-auto-update'),
    readSubscriptionUrl: async () => (await getSettings()).proxy?.subscriptionUrl ?? '',
    fetch: async (url: string) => {
      const res = await sessionFetch(url, { headers: { 'user-agent': 'spbf/0.1' } })
      if (!res.ok) throw new Error(`订阅拉取失败：HTTP ${res.status}`)
      return res.text()
    },
    applyBody: (body: string) => {
      cacheSubscriptionBody(body)
    },
  })
  initAiRuntime((channel, payload) => mainWindow?.webContents.send(channel, payload))
  registerIpc()
  createWindow()
  void startAgentBridge()
  bookOverview.start()
  aiReadingFollow.start()
  // 订阅自动更新：启动定时器（开关关着时它只读偏好、不拉订阅）。
  void proxyAutoUpdate?.start()
  if (process.argv.includes('--overview-batch')) void runOverviewBatch()
  // 启动后检查到期备份，之后周期复查：启动时忙只是推迟，不再整周跳过。
  // 维护锁使压缩期间的书库快照保持一致。
  stopAutoBackupChecks = scheduleAutoBackupChecks(async () => {
    let release: (() => void) | undefined
    try {
      // 先判启用/到期再抢锁：没启用/没到期时抢锁失败会被记成
      // 「自动备份暂未完成」假报，备份页看着像坏了。
      if (await autoBackupDueState() !== 'due') {
        await runAutoBackupIfDue()
        return
      }
      // 先占住维护锁，再判书库忙不忙：反过来的话，检查通过之后新起的下载
      // 会一边写章节一边被压缩进同一份快照。
      release = beginLibraryRestore()
      if (isDownloadBusy() || aiQueue.hasInFlight() || activeImports > 0) {
        release()
        release = undefined
        return
      }
      await runAsLibraryRestore(() => runAutoBackupIfDue())
    } catch (error) {
      // 书库正忙时拿不到维护锁。记进设置，备份页才能看见，而不是只留在控制台。
      const message = error instanceof Error ? error.message : String(error)
      console.warn('自动备份暂未完成：', error)
      await updateSettings({ autoBackup: { lastError: `自动备份暂未完成：${message}` } }).catch(() => {})
    } finally { release?.() }
  })
  // 到期自动检查追更：等启动备份和窗口都稳定后再跑，免得和下载/备份抢书库。
  // e2e 用 --remote-debugging-port 起应用，不参与自动检查，避免测试中途起下载。
  if (!app.commandLine.hasSwitch('remote-debugging-port') && !process.argv.includes('--no-auto-update-check')) {
    setTimeout(() => {
      void runAutoUpdateCheckIfDue()
        .then((outcome) => {
          if (outcome.status !== 'ran' || outcome.result.booksWithUpdates === 0) return
          const notification = new Notification({ title: '追更完成', body: outcome.summary })
          notification.on('click', () => {
            if (!mainWindow || mainWindow.isDestroyed()) return
            if (mainWindow.isMinimized()) mainWindow.restore()
            mainWindow.show()
            mainWindow.focus()
          })
          notification.show()
        })
        .catch((error: unknown) => console.warn('自动检查更新失败：', error))
    }, 60_000)
  }
  void browserAdRequestFilter.start()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}).catch((error: unknown) => {
  // 兜底：任何未预期的启动错误都要有可见提示，而不是留下一个没有窗口的进程。
  console.error('启动失败：', error)
  dialog.showErrorBox('小说浏览器启动失败', error instanceof Error ? error.message : String(error))
  app.quit()
})

// 退出前停掉后台任务：取消下载与批量检查、中断当前 AI 生成、关掉全书概览队列。
// 取消后的状态落盘不保证赶得上进程退出，所以启动时还有一次 recoverInterruptedStatus 兜底。
app.on('before-quit', () => {
  disableTtsMediaKeys()
  cancelDownload()
  cancelCheckAll()
  // 镜像循环自己也有 cancelled 标志：不显式取消，退出窗口里它还会接着开下一本。
  cancelMirror()
  disposeMirrorPrefetch()
  aiQueue.cancelAll()
  bookOverview.stop()
  // 订阅自动更新的定时器：退出时收掉，不然进程不退。
  proxyAutoUpdate?.stop()
  stopAutoBackupChecks?.()
  // 不挡退出：进程马上就走，等在飞的整理写完没意义。原子写是「临时文件 + rename」，
  // 中途被杀最多留一个 .tmp，不会写坏 follow.json；启动时的 recoverInterruptedStatus 兜底。
  void aiReadingFollow.stop()
  stopEvidenceIndex()
  stopReadingSessionIdle()
  // 阅读会话的隐藏视图与正文缓存不跨进程保留
  destroyReadingSession()
  // 下载用的隐藏视图同样释放，别把渲染进程留到进程退出
  disposeHiddenView()
  // OCR 引擎是独立 worker，退出时收拾掉，别留残留进程
  void shutdownOcrEngine()
  // 代理内核是我们拉起的子进程：不收掉就会变成孤儿，下次启动还占着端口
  void stopSubscriptionProxy()
  // agent 桥接的令牌文件指向本进程：退出时删掉，别留下失效的连接信息。
  void stopAgentBridge()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
