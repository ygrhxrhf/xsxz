<script setup lang="ts">
/**
 * 账号与云同步面板。
 *
 * 账号只用于「把设置与站点规则同步到自己的云端」；用户开启额外范围后，
 * 阅读进度、书签、批注也会同步。书库正文与 API Key 永远不上云。
 * 令牌由本人填写，只存在本机（主进程加密），不进同步数据包。
 */
import { computed, onMounted, ref } from 'vue'
import { NAlert, NButton, NCheckbox, NInput, NSpace, NTag, useMessage } from 'naive-ui'
import type { SyncAccountState, SyncPreview, SyncResult, SyncScopePrefs } from '@shared/types'
import { DEFAULT_SYNC_SCOPE_PREFS } from '@shared/types'
import { userFacingError, errorDetail } from '../userFacingError'

const message = useMessage()

const state = ref<SyncAccountState>({ signedIn: false, account: '', endpoint: '' })
const token = ref('')
const endpoint = ref('')
const account = ref('')
const signingIn = ref(false)
const syncing = ref(false)
const result = ref<SyncResult | null>(null)
const applyFailure = ref<{ message: string; items?: NonNullable<SyncResult['items']> } | null>(null)
const preview = ref<SyncPreview | null>(null)
const error = ref('')
const errorTitle = ref('')
const scope = ref<SyncScopePrefs>({ ...DEFAULT_SYNC_SCOPE_PREFS })
const scopeSaving = ref(false)
const hasPreviewDiff = computed(() => {
  if (!preview.value) return false
  const diff = preview.value.diff
  return Boolean(
    diff.settings.length ||
    diff.rules.length ||
    diff.progress ||
    diff.webProgress ||
    diff.annotations ||
    diff.webAnnotations,
  )
})

async function loadScope() {
  try {
    const settings = await window.api.settings.get()
    scope.value = { ...DEFAULT_SYNC_SCOPE_PREFS, ...(settings.sync ?? {}) }
  } catch {
    // 读不到设置就用缺省范围，不阻塞登录与同步面板。
  }
}

async function toggleScope(key: keyof SyncScopePrefs, value: boolean) {
  const previous = scope.value
  scope.value = { ...scope.value, [key]: value }
  scopeSaving.value = true
  try {
    const saved = await window.api.settings.set({ sync: { [key]: value } })
    if (saved?.sync) scope.value = { ...DEFAULT_SYNC_SCOPE_PREFS, ...saved.sync }
  } catch {
    scope.value = previous
    message.error('保存同步范围失败')
  } finally {
    scopeSaving.value = false
  }
}

async function loadStatus() {
  error.value = ''
  try {
    const res = await window.api.sync.status()
    if (res.ok) state.value = res.state
    errorTitle.value = ''
  } catch (e) {
    error.value = userFacingError(e, '读取登录状态失败，请稍后重试')
    errorTitle.value = errorDetail(e)
  }
}

async function signIn() {
  const value = token.value.trim()
  if (!value) {
    message.error('请填写访问令牌')
    return
  }
  // 没有自营同步服务：端点必须由用户填写，留空不再回落到占位地址。
  const target = endpoint.value.trim()
  if (!target) {
    message.error('请填写同步端点（你自己的 HTTP 服务地址）')
    return
  }
  if (!/^https?:\/\//i.test(target)) {
    message.error('同步端点必须是 http(s) 绝对地址')
    return
  }
  signingIn.value = true
  try {
    const res = await window.api.sync.signIn({
      token: value,
      endpoint: target,
      account: account.value.trim() || undefined,
    })
    if (!res.ok) {
      message.error(res.message || '登录失败')
      return
    }
    state.value = res.state
    token.value = ''
    message.success('已登录')
  } finally {
    signingIn.value = false
  }
}

async function signOut() {
  const res = await window.api.sync.signOut()
  if (!res.ok) {
    message.error(res.message || '退出失败')
    return
  }
  state.value = res.state
  result.value = null
  applyFailure.value = null
  preview.value = null
  message.success('已退出，云端已存的数据不动')
}

async function run() {
  if (preview.value) {
    await applyPreview()
    return
  }
  applyFailure.value = null
  syncing.value = true
  try {
    const res = await window.api.sync.preview()
    if (!res.ok) {
      preview.value = null
      message.error(res.message || '同步失败')
      return
    }
    applyFailure.value = null
    preview.value = res.preview
    message.info('已拉取云端差异，确认后再写回本机')
  } finally {
    syncing.value = false
  }
}

async function applyPreview() {
  if (!preview.value) return
  syncing.value = true
  try {
    const res = await window.api.sync.apply(preview.value.token)
    if (!res.ok) {
      applyFailure.value = { message: res.message || '应用同步失败', items: res.items }
      message.error(res.message || '应用同步失败')
      return
    }
    applyFailure.value = null
    result.value = res.result
    preview.value = null
    message.success('同步完成')
  } finally {
    syncing.value = false
  }
}

function cancelPreview(): void {
  applyFailure.value = null
  preview.value = null
}

onMounted(() => {
  void loadStatus()
  void loadScope()
})
</script>

<template>
  <n-space vertical :size="12">
    <n-alert type="info" :bordered="false">
      设置与站点规则始终同步；下方开启的范围也会同步（只在你自己的同步端点之间传输）。书库正文、API Key
      与令牌永远不上云。
    </n-alert>

    <div class="sync-scope" aria-label="额外同步范围">
      <div class="sync-scope__title">额外同步范围</div>
      <n-checkbox
        :checked="scope.progress"
        :disabled="scopeSaving"
        @update:checked="(value: boolean) => toggleScope('progress', value)"
      >
        阅读进度（本地书位置、网页阅读位置）
      </n-checkbox>
      <n-checkbox
        :checked="scope.bookmarks"
        :disabled="scopeSaving"
        @update:checked="(value: boolean) => toggleScope('bookmarks', value)"
      >
        书签
      </n-checkbox>
      <n-checkbox
        :checked="scope.annotations"
        :disabled="scopeSaving"
        @update:checked="(value: boolean) => toggleScope('annotations', value)"
      >
        划线与批注
      </n-checkbox>
    </div>

    <n-alert v-if="error" type="error" :bordered="false" :title="errorTitle">{{ error }}</n-alert>

    <div class="sync-status">
      <span>登录状态：</span>
      <n-tag v-if="state.signedIn" type="success" size="small" :bordered="false">已登录</n-tag>
      <n-tag v-else size="small" :bordered="false">未登录</n-tag>
      <span v-if="state.account" class="sync-status__account">{{ state.account }}</span>
      <span v-if="state.endpoint" class="sync-status__endpoint">{{ state.endpoint }}</span>
    </div>

    <template v-if="!state.signedIn">
      <n-input v-model:value="token" type="password" show-password-on="click" placeholder="访问令牌（只存在本机）" />
      <n-input v-model:value="account" placeholder="账号标识（邮箱或用户名，可留空）" />
      <n-input v-model:value="endpoint" placeholder="同步端点（你自己的 HTTP 服务地址，必填）" />
      <n-button type="primary" :loading="signingIn" @click="signIn">登录</n-button>
    </template>

    <template v-else>
      <n-alert v-if="!state.endpoint" type="warning" :bordered="false">
        还没有配置同步端点。请退出登录后重新填写自己的同步服务地址。
      </n-alert>
      <n-space>
        <n-button type="primary" :loading="syncing" @click="run">
          {{ preview ? '确认写回本机' : '预览同步' }}
        </n-button>
        <n-button v-if="preview" :disabled="syncing" @click="cancelPreview">取消</n-button>
        <n-button :loading="signingIn" @click="signOut">退出登录</n-button>
      </n-space>
    </template>

    <div v-if="preview" class="sync-preview">
      <div class="sync-preview__title">云端差异（{{ preview.updatedAt }}）</div>
      <div v-if="!hasPreviewDiff" class="sync-preview__empty">云端与本机没有差异。</div>
      <template v-else>
        <div v-if="preview.diff.settings.length">设置：{{ preview.diff.settings.join('、') }}</div>
        <div v-if="preview.diff.rules.length">站点规则：{{ preview.diff.rules.join('、') }}</div>
        <div v-if="preview.diff.progress">本地书进度 {{ preview.diff.progress }} 条</div>
        <div v-if="preview.diff.webProgress">网页进度 {{ preview.diff.webProgress }} 条</div>
        <div v-if="preview.diff.annotations">书签与批注 {{ preview.diff.annotations }} 条</div>
        <div v-if="preview.diff.webAnnotations">网页批注 {{ preview.diff.webAnnotations }} 条</div>
      </template>
    </div>

    <div v-if="result" class="sync-result">
      <div>上次同步：{{ result.updatedAt }}</div>
      <div>上传 {{ result.pushed }} 条 · 拉回 {{ result.pulled }} 条</div>
      <ul v-if="result.items?.length" class="sync-result__items">
        <li v-for="item in result.items" :key="item.label" :class="{ 'is-failed': !item.ok }">
          {{ item.ok ? '✓' : '✗' }} {{ item.label }}
          <span v-if="item.message">：{{ item.message }}</span>
        </li>
      </ul>
      <div v-if="result.message" class="sync-result__message">{{ result.message }}</div>
    </div>

    <div v-if="applyFailure" class="sync-apply-failure" role="alert">
      <div class="sync-result__message">{{ applyFailure.message }}</div>
      <ul v-if="applyFailure.items?.length" class="sync-result__items">
        <li v-for="(item, index) in applyFailure.items" :key="`${item.label}-${index}`" :class="{ 'is-failed': !item.ok }">
          {{ item.ok ? '✓' : '✗' }} {{ item.label }}
          <span v-if="item.message">：{{ item.message }}</span>
        </li>
      </ul>
    </div>
  </n-space>
</template>

<style scoped>
.sync-preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  font-size: 13px;
}

.sync-preview__title {
  font-weight: 600;
}

.sync-preview__empty {
  color: var(--text-muted);
}

.sync-result__items {
  margin: 6px 0 0;
  padding-left: 18px;
  font-size: 12px;
}

.sync-result__items .is-failed {
  color: var(--error);
}

.sync-status {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sync-scope {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sync-scope__title {
  font-size: 13px;
  font-weight: 600;
}

.sync-status__account {
  font-size: 13px;
}

.sync-status__endpoint {
  font-size: 12px;
  color: var(--text-muted);
}

.sync-result {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--panel-soft, rgba(127, 127, 127, 0.1));
  line-height: 1.8;
  font-size: 13px;
}

.sync-apply-failure {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--panel-soft, rgba(127, 127, 127, 0.1));
  line-height: 1.8;
  font-size: 13px;
  border: 1px solid var(--error);
}

.sync-apply-failure .sync-result__message {
  color: var(--error);
}

.sync-result__message {
  color: var(--text-muted);
}
</style>
