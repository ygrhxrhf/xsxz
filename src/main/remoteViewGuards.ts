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
