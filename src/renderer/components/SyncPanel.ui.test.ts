// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NMessageProvider } from 'naive-ui'
import type { SyncAccountState, SyncResult } from '@shared/types'
import SyncPanel from './SyncPanel.vue'

/**
 * 账号与云同步面板：登录状态、登录/退出、同步结果摘要与额外同步范围开关。
 * 同步内容边界（设置/站点规则 + 可选的进度/书签/批注）由主进程 `syncCloud.test.ts` 把关，
 * 这里只钉界面行为与错误呈现。
 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const SIGNED_OUT: SyncAccountState = { signedIn: false, account: '', endpoint: '' }
const SIGNED_IN: SyncAccountState = { signedIn: true, account: 'me@example.com', endpoint: 'https://sync.example.com' }

interface ApiOverrides {
  status?: ReturnType<typeof vi.fn>
  signIn?: ReturnType<typeof vi.fn>
  signOut?: ReturnType<typeof vi.fn>
  run?: ReturnType<typeof vi.fn>
  preview?: ReturnType<typeof vi.fn>
  apply?: ReturnType<typeof vi.fn>
  settingsGet?: ReturnType<typeof vi.fn>
  settingsSet?: ReturnType<typeof vi.fn>
}

const DEFAULT_SCOPE = { progress: true, bookmarks: true, annotations: true }

function installApi(overrides: ApiOverrides = {}) {
  const api = {
    sync: {
      status: overrides.status ?? vi.fn(async () => ({ ok: true, state: SIGNED_OUT })),
      signIn: overrides.signIn ?? vi.fn(async () => ({ ok: true, state: SIGNED_IN })),
      signOut: overrides.signOut ?? vi.fn(async () => ({ ok: true, state: SIGNED_OUT })),
      run:
        overrides.run ??
        vi.fn(async () => ({
          ok: true,
          result: { ok: true, updatedAt: '2026-11-07 10:00:00', pushed: 3, pulled: 5, message: '' } as SyncResult,
        })),
      preview:
        overrides.preview ??
        vi.fn(async () => ({
          ok: true,
          preview: {
            updatedAt: '2026-11-07 10:00:00',
            token: 'preview-token',
            diff: {
              settings: ['reader'],
              rules: ['example.com'],
              progress: 1,
              webProgress: 0,
              annotations: 0,
              webAnnotations: 0,
            },
          },
        })),
      apply:
        overrides.apply ??
        vi.fn(async () => ({
          ok: true,
          result: { ok: true, updatedAt: '2026-11-07 10:00:00', pushed: 3, pulled: 5, message: '' } as SyncResult,
        })),
    },
    settings: {
      get: overrides.settingsGet ?? vi.fn(async () => ({ sync: { ...DEFAULT_SCOPE } })),
      set:
        overrides.settingsSet ??
        vi.fn(async (update: { sync?: Partial<typeof DEFAULT_SCOPE> }) => ({
          sync: { ...DEFAULT_SCOPE, ...(update.sync ?? {}) },
        })),
    },
  }
  Object.defineProperty(window, 'api', { configurable: true, value: api })
  return api
}

async function mountPanel() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({
    render: () => h(NMessageProvider, null, { default: () => h(SyncPanel) }),
  })
  app.mount(host)
  await nextTick()
  await flush()
  await nextTick()
  return app
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text)
}

function inputs(): HTMLInputElement[] {
  return [...document.querySelectorAll('input')]
}

function scopeCheckboxes(): HTMLElement[] {
  return [...document.querySelectorAll('.sync-scope [role="checkbox"]')] as HTMLElement[]
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SyncPanel（账号与云同步）', () => {
  it('未登录时显示未登录标记与登录表单', async () => {
    installApi()
    const app = await mountPanel()

    expect(document.querySelector('.sync-status')?.textContent).toContain('未登录')
    expect(buttonByText('登录')).toBeTruthy()
    expect(buttonByText('预览同步')).toBeFalsy()
    app.unmount()
  })

  it('已登录时显示账号与同步/退出按钮', async () => {
    installApi({ status: vi.fn(async () => ({ ok: true, state: SIGNED_IN })) })
    const app = await mountPanel()

    const status = document.querySelector('.sync-status')?.textContent ?? ''
    expect(status).toContain('已登录')
    expect(status).toContain('me@example.com')
    expect(buttonByText('预览同步')).toBeTruthy()
    expect(buttonByText('退出登录')).toBeTruthy()
    app.unmount()
  })

  it('令牌为空时不发登录请求', async () => {
    const api = installApi()
    const app = await mountPanel()

    buttonByText('登录')!.click()
    await nextTick()
    await flush()
    await nextTick()

    expect(api.sync.signIn).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('请填写访问令牌')
    app.unmount()
  })

  it('同步端点为空时不发登录请求', async () => {
    const api = installApi()
    const app = await mountPanel()

    const [token] = inputs()
    token!.value = 'tok-1'
    token!.dispatchEvent(new Event('input', { bubbles: true }))

    buttonByText('登录')!.click()
    await nextTick()
    await flush()
    await nextTick()

    expect(api.sync.signIn).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('请填写同步端点')
    app.unmount()
  })

  it('已登录但端点为空时提示重新登录填写', async () => {
    installApi({
      status: vi.fn(async () => ({ ok: true, state: { ...SIGNED_IN, endpoint: '' } })),
    })
    const app = await mountPanel()

    expect(document.body.textContent).toContain('还没有配置同步端点')
    app.unmount()
  })

  it('登录成功：状态切到已登录，令牌输入框清空', async () => {
    const api = installApi()
    const app = await mountPanel()

    const [token, account, endpoint] = inputs()
    token!.value = 'tok-1'
    token!.dispatchEvent(new Event('input', { bubbles: true }))
    account!.value = 'me@example.com'
    account!.dispatchEvent(new Event('input', { bubbles: true }))
    endpoint!.value = 'https://sync.example.com'
    endpoint!.dispatchEvent(new Event('input', { bubbles: true }))

    buttonByText('登录')!.click()
    await nextTick()
    await flush()
    await nextTick()

    expect(api.sync.signIn).toHaveBeenCalledWith({
      token: 'tok-1',
      endpoint: 'https://sync.example.com',
      account: 'me@example.com',
    })
    expect(document.querySelector('.sync-status')?.textContent).toContain('已登录')
    // 登录成功后登录表单整体收起，令牌输入框不再留在页面上。
    expect(inputs()).toHaveLength(0)
    expect(buttonByText('预览同步')).toBeTruthy()
    app.unmount()
  })

  it('登录失败时提示原因，仍留在未登录状态', async () => {
    installApi({ signIn: vi.fn(async () => ({ ok: false, message: '令牌无效' })) })
    const app = await mountPanel()

    const [token, , endpoint] = inputs()
    token!.value = 'bad'
    token!.dispatchEvent(new Event('input', { bubbles: true }))
    endpoint!.value = 'https://sync.example.com'
    endpoint!.dispatchEvent(new Event('input', { bubbles: true }))
    buttonByText('登录')!.click()
    await nextTick()
    await flush()
    await nextTick()

    expect(document.body.textContent).toContain('令牌无效')
    expect(document.querySelector('.sync-status')?.textContent).toContain('未登录')
    app.unmount()
  })

  it('同步成功后显示上传/拉回条数', async () => {
    installApi({
      status: vi.fn(async () => ({ ok: true, state: SIGNED_IN })),
      apply: vi.fn(async () => ({
        ok: true,
        result: {
          ok: true,
          updatedAt: '2026-11-07 10:00:00',
          pushed: 3,
          pulled: 5,
          message: '',
          items: [
            { label: '设置', ok: true },
            { label: '规则 example.com', ok: false, message: '写盘失败' },
          ],
        } as SyncResult,
      })),
    })
    const app = await mountPanel()

    buttonByText('预览同步')!.click()
    await nextTick()
    await flush()
    await nextTick()
    expect(document.querySelector('.sync-preview')?.textContent).toContain('reader')
    buttonByText('确认写回本机')!.click()
    await nextTick()
    await flush()
    await nextTick()

    const result = document.querySelector('.sync-result')?.textContent ?? ''
    expect(result).toContain('上传 3 条')
    expect(result).toContain('拉回 5 条')
    expect(result).toContain('设置')
    expect(result).toContain('规则 example.com')
    expect(result).toContain('写盘失败')
    app.unmount()
  })

  it('同步失败时提示原因且不显示结果摘要', async () => {
    installApi({
      status: vi.fn(async () => ({ ok: true, state: SIGNED_IN })),
      preview: vi.fn(async () => ({ ok: false, message: '云端不可达' })),
    })
    const app = await mountPanel()

    buttonByText('预览同步')!.click()
    await nextTick()
    await flush()
    await nextTick()

    expect(document.body.textContent).toContain('云端不可达')
    expect(document.querySelector('.sync-result')).toBeNull()
    app.unmount()
  })

  it('应用失败时展示逐项结果，并保留确认写回按钮供重试', async () => {
    let attempts = 0
    installApi({
      status: vi.fn(async () => ({ ok: true, state: SIGNED_IN })),
      apply: vi.fn(async () => {
        attempts += 1
        if (attempts === 1) {
          return {
            ok: false,
            message: '云端内容没有完全写回本机：规则 bad.com：写盘失败',
            items: [
              { label: '设置', ok: true },
              { label: '规则 bad.com', ok: false, message: '写盘失败' },
            ],
          }
        }
        return {
          ok: true,
          result: {
            ok: true,
            updatedAt: '2026-11-07 10:00:00',
            pushed: 2,
            pulled: 2,
            message: '',
            items: [
              { label: '设置', ok: true },
              { label: '规则 bad.com', ok: true },
            ],
          } as SyncResult,
        }
      }),
    })
    const app = await mountPanel()

    buttonByText('预览同步')!.click()
    await nextTick()
    await flush()
    await nextTick()
    buttonByText('确认写回本机')!.click()
    await nextTick()
    await flush()
    await nextTick()

    const failure = document.querySelector('.sync-apply-failure')?.textContent ?? ''
    expect(failure).toContain('规则 bad.com')
    expect(failure).toContain('写盘失败')
    expect(document.querySelector('.sync-preview')).toBeTruthy()
    expect(buttonByText('确认写回本机')).toBeTruthy()

    buttonByText('确认写回本机')!.click()
    await nextTick()
    await flush()
    await nextTick()

    expect(document.querySelector('.sync-apply-failure')).toBeNull()
    expect(document.querySelector('.sync-result')?.textContent).toContain('上传 2 条')
    app.unmount()
  })

  it('退出登录后回到未登录状态', async () => {
    const api = installApi({ status: vi.fn(async () => ({ ok: true, state: SIGNED_IN })) })
    const app = await mountPanel()

    buttonByText('退出登录')!.click()
    await nextTick()
    await flush()
    await nextTick()

    expect(api.sync.signOut).toHaveBeenCalled()
    expect(document.querySelector('.sync-status')?.textContent).toContain('未登录')
    app.unmount()
  })

  it('读取登录状态失败时显示错误', async () => {
    installApi({
      status: vi.fn(async () => {
        throw new Error('读取登录状态失败：磁盘不可读')
      }),
    })
    const app = await mountPanel()

    expect(document.body.textContent).toContain('读取登录状态失败：磁盘不可读')
    app.unmount()
  })

  it('显示额外同步范围开关并回显已保存的设置', async () => {
    installApi({
      settingsGet: vi.fn(async () => ({ sync: { progress: true, bookmarks: false, annotations: true } })),
    })
    const app = await mountPanel()

    const text = document.body.textContent ?? ''
    expect(text).toContain('额外同步范围')
    expect(text).toContain('阅读进度')
    expect(text).toContain('书签')
    expect(text).toContain('划线与批注')
    const checkboxes = scopeCheckboxes()
    expect(checkboxes).toHaveLength(3)
    expect(checkboxes.map((box) => box.getAttribute('aria-checked'))).toEqual(['true', 'false', 'true'])
    app.unmount()
  })

  it('切换同步范围会保存到设置，保存失败则回滚', async () => {
    const api = installApi()
    const app = await mountPanel()

    const checkboxes = scopeCheckboxes()
    checkboxes[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    await flush()
    await nextTick()
    expect(api.settings.set).toHaveBeenCalledWith({ sync: { bookmarks: false } })
    expect(scopeCheckboxes()[1]!.getAttribute('aria-checked')).toBe('false')
    app.unmount()

    document.body.innerHTML = ''
    const failingSet = vi.fn(async () => {
      throw new Error('写盘失败')
    })
    installApi({ settingsSet: failingSet })
    const app2 = await mountPanel()
    scopeCheckboxes()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    await flush()
    await nextTick()
    expect(failingSet).toHaveBeenCalledWith({ sync: { progress: false } })
    expect(scopeCheckboxes()[0]!.getAttribute('aria-checked')).toBe('true')
    expect(document.body.textContent).toContain('保存同步范围失败')
    app2.unmount()
  })
})
