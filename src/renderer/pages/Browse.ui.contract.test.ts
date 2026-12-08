import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

describe('Browse toolbar and drawer contract', () => {
  it('uses two compact toolbar rows with inline navigation icons', async () => {
    const source = await readFile(new URL('./Browse.vue', import.meta.url), 'utf-8')
    expect(source).toContain('class="browser-nav-row"')
    expect(source).toContain('class="browser-action-row"')
    expect(source).toContain(':aria-label="state.loading ? \'停止加载\' : \'刷新\'"')
    expect(source).toContain('aria-label="网页地址"')
    expect(source).toContain('<span>{{ siteLabel }}</span>')
    expect(source).toContain("return host ? `当前站点：${host}` : '尚未打开网页'")
    // 起始页 / 后退 / 前进 / 刷新：起始页那颗是常用网站的唯一常驻入口
    expect(source.match(/class="browser-icon-button"/g)).toHaveLength(4)
    expect(source).toContain('aria-label="回到起始页"')
    expect(source).toContain('type="primary"')
    expect(source).toContain('size="small" secondary')
    expect(source).toContain('class="browser-more"')
    expect(source).toContain('tertiary')
    expect(source).toContain('下载本书')
    expect(source).toContain('配置本站规则')
    expect(source).toContain('下载进度')
    expect(source).not.toContain('class="chrome')
  })

  it('keeps frequently used sites in settings and offers a start page', async () => {
    const source = await readFile(new URL('./Browse.vue', import.meta.url), 'utf-8')
    // 星标在地址栏内，收藏卡片在起始页底部，起始页盖在网页视图的位置上
    expect(source).toContain('class="address-field"')
    expect(source).toContain('class="address-star"')
    expect(source).toContain('class="start-fav"')
    expect(source).toContain('class="start-fav-grid"')
    // 常用网站沿用 settings.get / settings.set，不为收藏另开 IPC 频道
    expect(source).toContain('window.api.settings.set({ browseFavorites: next })')
    expect(source).toContain('settings.browseFavorites ?? []')
    expect(source).not.toContain('window.api.browseFavorites')
    // 起始页与原生网页视图互斥：起始页在场时藏视图，打开新地址时让出视图；
    // 目录页弹层（firstChapterOffer）在场时同样让出，弹层才看得见
    expect(source).toContain('props.active && browsing.value && !readingPage.value && !startPageVisible.value && !firstChapterOffer.value')
    expect(source).toContain('watch([browsing, () => props.active, readingPage, startPageVisible, firstChapterOffer], syncNativeVisibility)')
    expect(source).toContain('showStartPage.value = false')
  })

  it('hides the native view on KeepAlive deactivation and restores it on activation', async () => {
    const source = await readFile(new URL('./Browse.vue', import.meta.url), 'utf-8')
    expect(source).toContain("import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'")
    expect(source).toContain('onActivated(syncNativeVisibility)')
    expect(source).toMatch(/onDeactivated\(\(\) => \{\s*void window\.api\.browse\.setVisible\(false\)/)
  })

  it('routes one-shot errors through Naive UI messages instead of alerts', async () => {
    const source = await readFile(new URL('./Browse.vue', import.meta.url), 'utf-8')
    expect(source).toContain('const message = useMessage()')
    expect(source).toContain("message.warning('请先打开一个有效网址')")
    expect(source).toContain('message.error(res.message)')
    expect(source).toContain("message.error(res.message || '下载失败，请重新预览')")
    expect(source).not.toContain('window.alert')
  })

  it('keeps the 240px drawer and BrowserView pointer inset semantics', async () => {
    const source = await readFile(new URL('./Browse.vue', import.meta.url), 'utf-8')
    expect(source).toContain(':height="240"')
    expect(source).toContain('showPreview.value ? 430 : showProgress.value ? 240 : 0')
    expect(source).toContain('watch(showProgress, reportBounds)')
    // 听书浮层压不过原生视图：听书时网页视图要让出底部一条，否则按钮点不到
    expect(source).toContain('ttsBridge.state.active ? TTS_BAR_INSET : 0')
    expect(source).toContain('watch(() => ttsBridge.state.active, reportBounds)')
    expect(source).toContain('if (r.width < 8 || r.height < 8) return')
    expect(source).toContain('window.api.browse.setBounds({')
    expect(source).toContain('v-if="downloading"')
    expect(source).toContain('取消下载')
    expect(source).toContain('打开这本书')
  })
})
