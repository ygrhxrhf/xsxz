import type { Session, WebContents } from 'electron'
import { shell } from 'electron'

/**
 * 远程视图统一守卫：隐藏下载/镜像/阅读/探针视图与主窗口都不许被网页
 * 弹窗、导航到非 http(s) 协议或触发下载。浏览 View 有自己的
 * window-open 处理（外链在原地打开）与导航白名单（browseRuntime）。
 * 守卫对缺方法的 webContents 容错：测试桩只实现用到的子集时不该被守卫打挂。
 */

export function isAllowedRemoteUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || url === 'about:blank'
}

/** 隐藏视图入口白名单：loadURL 前先过这一关，非 http(s) 直接拒绝不发起导航。 */
export function assertAllowedRemoteUrl(url: string): void {
  if (!isAllowedRemoteUrl(url)) throw new Error(`不允许加载非 http(s) 地址：${url}`)
}

/** 隐藏远程视图：弹窗一律拒绝，主框架只许 http(s)/about:blank 导航与重定向。 */
export function guardHiddenRemoteView(wc: WebContents): void {
  wc.setWindowOpenHandler?.(() => ({ action: 'deny' }))
  const blockBadNavigation = (event: { preventDefault: () => void }, url: string) => {
    if (!isAllowedRemoteUrl(url)) event.preventDefault()
  }
  wc.on?.('will-navigate', blockBadNavigation)
  wc.on?.('will-redirect', blockBadNavigation)
  wc.on?.('will-attach-webview', (event) => event.preventDefault())
}

/** 主窗口：弹窗拒绝（http 外链转系统浏览器），主框架不许被导航走。 */
export function guardMainWindow(wc: WebContents): void {
  wc.setWindowOpenHandler?.(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  wc.on?.('will-navigate', (event, url) => {
    const current = wc.getURL?.() ?? ''
    // 开发模式 HMR 与本地文件是主窗口自己的导航：file: 只放行当前 index.html
    // 本身（hash 路由），同目录其它文件也不许借 preload 挂载打开。
    try {
      const target = new URL(url)
      const here = new URL(current)
      if (target.protocol === 'file:' && here.protocol === 'file:') {
        if (target.pathname === here.pathname) return
      } else if (target.origin === here.origin && here.protocol !== 'file:') {
        return
      }
    } catch {
      // 解析不了的导航直接拦
    }
    event.preventDefault()
  })
  wc.on?.('will-attach-webview', (event) => event.preventDefault())
  // 子框架只许本地地图隔离页（map-frame.html）：帧内远程脚本若想把帧导航到
  // 远程页继续跑（sandbox 仍在，但没必要给它这个面），在这里直接拦下。
  // will-frame-navigate 在旧版 Electron/测试桩上可能不存在，容错跳过。
  wc.on?.('will-frame-navigate', (event) => {
    const { url, isMainFrame } = event
    if (isMainFrame) return
    if (url === 'about:blank') return
    try {
      const target = new URL(url)
      const here = new URL(wc.getURL?.() ?? '')
      // 必须与 index.html 同目录的 map-frame.html 本身：只看后缀会放行
      // UNC 共享（file://host/.../map-frame.html）与异目录同名文件，
      // 那些页面同样能冒充隔离帧收 init 里的地图 Key。
      const dirOf = (pathname: string) => pathname.slice(0, pathname.lastIndexOf('/') + 1)
      const samePlace =
        target.protocol === here.protocol &&
        target.host === here.host &&
        (here.protocol === 'file:' || target.origin === here.origin) &&
        dirOf(target.pathname) === dirOf(here.pathname) &&
        target.pathname.endsWith('/map-frame.html')
      if (samePlace) return
    } catch {
      // 解析不了的子框架导航直接拦
    }
    event.preventDefault()
  })
}

const downloadGuarded = new WeakSet<Session>()
/** 浏览 View 的 webContents id：用户在浏览页点附件下载是正常操作，不静默取消。 */
const browseWebContentsIds = new Set<number>()

export function registerBrowseWebContents(wc: WebContents): void {
  if (typeof wc.id === 'number') browseWebContentsIds.add(wc.id)
  wc.once?.('destroyed', () => browseWebContentsIds.delete(wc.id))
}

/**
 * 会话级下载拦截：按来源区分——隐藏下载/镜像/阅读视图与主窗口触发的
 * 下载一律取消（不落盘不弹保存框）；浏览 View 里用户主动点的附件
 * 放行走系统保存对话框，不再静默吞掉。
 */
export function guardSessionDownloads(ses: Session): void {
  if (downloadGuarded.has(ses)) return
  downloadGuarded.add(ses)
  ses.on?.('will-download', (event, _item, webContents) => {
    if (webContents && browseWebContentsIds.has(webContents.id)) return
    event.preventDefault()
  })
}
