<script setup lang="ts">
/**
 * Crafty 联动面板。
 *
 * 只推读书产物（概览、人物与伏笔、章节笔记、划线批注），书库正文不上传。
 * 令牌由本人从 Crafty 的「连接」页复制，只存本机（主进程 safeStorage 加密），
 * 这一屏永远拿不到明文，也永远不回显。
 */
import { computed, onMounted, ref } from 'vue'
import { NAlert, NButton, NDivider, NInput, NSelect, NSpace, NTag, useMessage } from 'naive-ui'
import type { CraftDocSummary, CraftState } from '@shared/types'
import { userFacingError, errorDetail } from '../userFacingError'

const message = useMessage()

const state = ref<CraftState>({ configured: false, endpoint: '', tokenConfigured: false })
const endpoint = ref('')
const token = ref('')
const saving = ref(false)
const error = ref('')
const errorTitle = ref('')

async function load() {
  error.value = ''
  try {
    const res = await window.api.craft.status()
    if (res.ok) {
      state.value = res.state
      if (!endpoint.value) endpoint.value = res.state.endpoint
      if (res.state.configured) void loadDocs()
    }
  } catch (e) {
    error.value = userFacingError(e, '读取 Crafty 连接状态失败，请稍后重试')
    errorTitle.value = errorDetail(e)
  }
}

/** 反方向记录：Crafty 里最近改过的文档，挑一篇拉进书库。 */
const docs = ref<CraftDocSummary[]>([])
const docId = ref<string | null>(null)
const loadingDocs = ref(false)
const pulling = ref(false)

const docOptions = computed(() =>
  docs.value.map((doc) => ({
    label: doc.updatedAt ? `${doc.title} · ${doc.updatedAt.slice(0, 10)}` : doc.title,
    value: doc.id,
  })),
)

async function loadDocs() {
  if (!state.value.configured || loadingDocs.value) return
  loadingDocs.value = true
  try {
    const res = await window.api.craft.listDocs()
    if (!res.ok) {
      message.error(res.message || '读取 Crafty 文档列表失败')
      return
    }
    docs.value = res.docs
    if (!docId.value && res.docs.length) docId.value = res.docs[0].id
  } catch (e) {
    message.error(userFacingError(e, '读取 Crafty 文档列表失败'))
  } finally {
    loadingDocs.value = false
  }
}

async function pull() {
  if (!docId.value) {
    message.warning('先选一篇 Crafty 文档')
    return
  }
  pulling.value = true
  try {
    const res = await window.api.craft.pullDoc(docId.value)
    if (!res.ok) {
      message.error(res.message || '拉取失败')
      return
    }
    message.success(
      `已${res.result.created ? '建成' : '更新'}《${res.result.title}》：${res.result.chapters} 章，书库里可以打开读了`,
    )
  } catch (e) {
    message.error(userFacingError(e, '拉取失败'))
  } finally {
    pulling.value = false
  }
}

async function save() {
  saving.value = true
  try {
    const res = await window.api.craft.configure({
      endpoint: endpoint.value.trim(),
      // 空着就是「不改令牌」；要清除走下面的按钮。
      token: token.value.trim() ? token.value.trim() : undefined,
    })
    if (!res.ok) {
      message.error(res.message || '保存失败')
      return
    }
    state.value = res.state
    token.value = ''
    // 第一次填完地址与令牌时，文档列表还没拉过：不补这一下，「拉到书库」会一直空着，
    // 要关掉面板再进来才有东西可选。
    if (res.state.configured) void loadDocs()
    message.success(res.state.configured ? '已保存，可以推送了' : '已保存，还差令牌或地址')
  } catch (e) {
    message.error(userFacingError(e, '保存失败'))
  } finally {
    saving.value = false
  }
}

async function clearToken() {
  const res = await window.api.craft.configure({ token: '' })
  if (!res.ok) {
    message.error(res.message || '清除失败')
    return
  }
  state.value = res.state
  message.success('已清除本机令牌')
}

onMounted(load)
</script>

<template>
  <n-space vertical :size="12">
    <n-alert type="info" :bordered="false">
      推送内容：全书概览、人物与伏笔、章节笔记、划线批注。<b>书库正文不会上传</b>，
      令牌只存本机（加密），Crafty 侧只有你复制过去的写入令牌。
    </n-alert>

    <n-alert v-if="error" type="error" :bordered="false" :title="errorTitle">{{ error }}</n-alert>

    <div class="craft-status">
      <span>连接状态：</span>
      <n-tag v-if="state.configured" type="success" size="small" :bordered="false">已连接</n-tag>
      <n-tag v-else-if="state.tokenUnreadable" type="warning" size="small" :bordered="false">
        令牌读不出来，请重新粘贴
      </n-tag>
      <n-tag v-else size="small" :bordered="false">未配置</n-tag>
      <span v-if="state.endpoint" class="craft-status__endpoint">{{ state.endpoint }}</span>
    </div>

    <n-input v-model:value="endpoint" placeholder="Crafty 地址，如 https://craft.example.com" />
    <n-input
      v-model:value="token"
      type="password"
      show-password-on="click"
      :placeholder="state.tokenConfigured ? '写入令牌已保存；换新的就粘贴在这里' : '写入令牌（Crafty 连接页「阅读笔记导入」）'"
    />

    <n-space>
      <n-button type="primary" :loading="saving" @click="save">保存</n-button>
      <n-button v-if="state.tokenConfigured" :disabled="saving" @click="clearToken">清除令牌</n-button>
    </n-space>

    <div class="craft-hint">
      在书库里点书卡的「⋯ → 推送到 Crafty」即可推送；再推同一本书会更新上次那篇，不会重复建。
    </div>

    <n-divider style="margin: 4px 0" />

    <div class="craft-hint">
      反方向：把 Crafty 的一篇稿子按标题切成章节拉进书库，用阅读模式翻页、听书、划线。
      同一篇反复拉取更新同一本书，稿子改了就地替换章节。
    </div>

    <div class="craft-pull">
      <n-select
        v-model:value="docId"
        size="small"
        filterable
        clearable
        :options="docOptions"
        :loading="loadingDocs"
        :disabled="!state.configured"
        placeholder="选一篇 Crafty 文档"
        style="width: 260px"
      />
      <n-button size="small" type="primary" :loading="pulling" :disabled="!state.configured || !docId" @click="pull">
        拉到书库
      </n-button>
      <n-button size="small" :disabled="!state.configured || loadingDocs" @click="loadDocs">刷新列表</n-button>
    </div>
  </n-space>
</template>

<style scoped>
.craft-status {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.craft-status__endpoint {
  font-size: 12px;
  color: var(--text-muted);
}

.craft-hint {
  font-size: 12px;
  line-height: 1.8;
  color: var(--text-muted);
}

.craft-pull {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
