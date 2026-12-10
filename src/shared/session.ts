/**
 * 浏览与下载共用的 Electron session 分区名。
 *
 * 这个字符串必须全项目唯一：浏览窗口和下载用的隐藏 webContents 各自从分区建会话，
 * 写错一处就等于两边不共享登录态与 Cookie（AGENTS.md 把它钉成铁律）。
 * 任何地方都从这里取，别再写字面量。
 */
export const NOVEL_SESSION_PARTITION = 'persist:novel'
