/**
 * 本机站点规则的 IPC 注册。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致（`docs/ipc-contract.md`「站点规则」一节与
 * `src/preload/ipcContract.test.ts` 双约束）。
 *
 * 保存规则后要做三件副作用：刷新 AdGuard 网络过滤器的站点条目、重算浏览页的
 * 隐藏 CSS、让浏览页重新体检一次。这三处都挂在浏览 View 上，所以由 `index.ts` 注入，
 * 而不是在这里再摸一遍 `browseView`。
 */

import type { SiteRule } from '../../shared/types'
import { listSiteRules, normalizeHost, removeSiteRule, upsertSiteRule } from '../siteRules'
import { rejectedCleanPatternLines } from '../regexSafety'
import { previewCurrentSiteRule } from '../download'
import type { IpcRegistrar } from './libraryIpc'

export interface SiteRulesIpcDeps {
  /** 网络过滤器的单站条目同步；未初始化时为 null。 */
  onRuleChanged?: (saved: SiteRule) => void
  onRuleRemoved?: (host: string) => void
  /** 重算浏览页的隐藏 CSS（异步、失败不影响保存结果）。 */
  refreshBrowseAdCss(): void
  /** 让浏览页重新体检一次；只在当前是 http(s) 页面时才有意义。 */
  inspectBrowsePage(): void
  /** 当前浏览页是否停在 http(s) 上。 */
  browseOnHttpPage(): boolean
}

export function registerSiteRulesIpc(register: IpcRegistrar, deps: SiteRulesIpcDeps): void {
  const { onRuleChanged, onRuleRemoved, refreshBrowseAdCss, inspectBrowsePage, browseOnHttpPage } = deps

  register('siteRules.list', async () => {
    const rules = await listSiteRules()
    return { rules }
  })
  register('siteRules.preview', async (_e, rule: SiteRule) => {
    try { return await previewCurrentSiteRule(rule) }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  })
  register('siteRules.upsert', async (_e, rule: SiteRule) => {
    try {
      const saved = await upsertSiteRule(rule)
      onRuleChanged?.(saved)
      refreshBrowseAdCss()
      if (browseOnHttpPage()) inspectBrowsePage()
      const rejected = rejectedCleanPatternLines(rule.bodyCleanPatterns)
      return {
        ok: true,
        rule: saved,
        ...(rejected.length
          ? { warning: `有 ${rejected.length} 行正文噪音正则因可能导致卡死被忽略：${rejected.join('；')}` }
          : {}),
      }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
  register('siteRules.remove', async (_e, payload: { host: string }) => {
    try {
      await removeSiteRule(payload?.host ?? '')
      onRuleRemoved?.(normalizeHost(payload?.host ?? ''))
      refreshBrowseAdCss()
      if (browseOnHttpPage()) inspectBrowsePage()
      return { ok: true }
    } catch (e: unknown) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })
}
