<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NCheckbox, NModal, NSelect, NSpace, NSpin, useMessage } from 'naive-ui'
import type { ImportOptions, ImportPreview } from '@shared/types'

const emit = defineEmits<{ refresh: []; open: [id: string] }>()
const message = useMessage()
const show = ref(false)
const busy = ref(false)
const scanning = ref(false)
const stop = ref(false)
const skipAi = ref(false)
const chosen = ref(0)
type Entry = {
  path: string
  name: string
  options: ImportOptions
  preview?: ImportPreview
  result?: string
  error?: string
  id?: string
  selected: boolean
}
const files = ref<Entry[]>([])
const selected = computed(() => files.value.filter((f) => !f.id && f.selected))
const current = computed(() => files.value[chosen.value])
const encodings = ['', 'utf-8', 'gb18030', 'gbk', 'big5', 'utf-16le', 'utf-16be'].map((value) => ({
  value,
  label: value || '自动检测编码',
}))
let epoch = 0
async function pick(mode: 'books' | 'folder') {
  if (busy.value) return
  try {
    const result = await window.api.dialog.openFile(mode)
    if (result.message) message.warning(result.message)
    if (!result.filePaths.length) return
    files.value = result.filePaths.map((path) => ({
      path,
      name: path.split(/[\\/]/).pop() || path,
      options: {},
      selected: true,
    }))
    skipAi.value = files.value.length > 1
    show.value = true
    await inspect(0)
  } catch {
    message.error('打开文件选择器失败')
  }
}
async function inspect(index: number) {
  const seq = ++epoch
  chosen.value = index
  const file = current.value
  if (!file || file.id) {
    scanning.value = false
    return
  }
  file.preview = undefined
  file.error = ''
  scanning.value = true
  try {
    const res = await window.api.library.import(file.path, {
      ...file.options,
      expectedId: undefined,
      previewOnly: true,
    })
    if (seq !== epoch) return
    if (!res.ok) {
      file.error = res.message
      return
    }
    if (res.existing) {
      file.result = '已在书库'
      file.id = res.bookId
      return
    }
    file.options.expectedId = res.bookId
    file.preview = res.preview
  } catch {
    file.error = '无法读取预览'
  } finally {
    if (seq === epoch) scanning.value = false
  }
}
async function start() {
  if (busy.value || scanning.value) return
  const queue = selected.value
  busy.value = true
  stop.value = false
  let done = 0,
    existing = 0,
    failed = 0
  try {
    for (const file of queue) {
      if (stop.value) break
      file.result = '正在导入'
      file.error = ''
      try {
        const res = await window.api.library.import(file.path, { ...file.options, skipAi: skipAi.value })
        if (!res.ok) {
          file.error = res.message
          file.result = ''
          failed++
          continue
        }
        file.id = res.bookId
        file.result = res.existing ? '已在书库' : res.droppedImages ? `已导入（跳过 ${res.droppedImages} 张超限图片）` : '已导入'
        if (res.existing) existing++
        else done++
      } catch {
        file.error = '导入失败，请重试'
        file.result = ''
        failed++
      }
    }
    emit('refresh')
    const summary = `已导入 ${done} 本，已有 ${existing} 本，失败 ${failed} 本`
    if (failed || stop.value) message.warning(summary + (stop.value ? '，已停止' : ''))
    else message.success(summary)
    if (files.value.length === 1 && current.value?.id) open(current.value.id)
  } finally {
    busy.value = false
  }
}
function open(id: string) {
  show.value = false
  emit('open', id)
}
</script>

<template>
  <n-button class="shelf-action" :disabled="busy || scanning" @click="pick('books')">导入 txt / epub</n-button>
  <n-button class="shelf-action" :disabled="busy || scanning" @click="pick('folder')">导入文件夹</n-button>
  <n-modal
    v-model:show="show"
    preset="card"
    title="导入预览"
    style="width: min(820px, 94vw)"
    :closable="!busy"
    :mask-closable="!busy"
    :close-on-esc="!busy"
  >
    <div class="import-grid">
      <div class="file-list">
        <div v-for="(file, i) in files" :key="file.path" class="file" :class="{ picked: i === chosen }">
          <n-checkbox v-model:checked="file.selected" :disabled="busy || !!file.id" :aria-label="'选择' + file.name" />
          <button type="button" :disabled="busy || scanning" :title="file.path" @click="inspect(i)">
            {{ file.name }}<small v-if="file.result || file.error">{{ file.error || file.result }}</small>
          </button>
        </div>
      </div>
      <n-spin :show="scanning">
        <n-space v-if="current" vertical>
          <b>{{ current.preview?.title || current.name }}</b>
          <template v-if="current.id">
            <span>{{ current.result }}</span>
            <n-button :disabled="busy" @click="open(current.id)">打开阅读</n-button>
          </template>
          <template v-else>
            <template v-if="/\.txt$/i.test(current.name)">
              <n-select
                :value="current.options.encoding || ''"
                :disabled="busy || scanning"
                :options="encodings"
                @update:value="
                  (v) => {
                    current.options.encoding = v
                    inspect(chosen)
                  }
                "
              />
              <n-checkbox
                :checked="current.options.singleChapter === true"
                :disabled="busy || scanning"
                @update:checked="
                  (v) => {
                    current.options.singleChapter = v
                    inspect(chosen)
                  }
                "
                >整本作为一章</n-checkbox
              >
            </template>
            <span v-if="current.error">{{ current.error }}</span>
            <template v-if="current.preview">
              <span>{{ current.preview.encoding }} · 共 {{ current.preview.count }} 章</span>
              <details>
                <summary>目录预览（前 12 章）</summary>
                <div v-for="(t, i) in current.preview.titles" :key="i">{{ t }}</div>
              </details>
              <p class="sample">{{ current.preview.sample }}</p>
            </template>
          </template>
        </n-space>
      </n-spin>
    </div>
    <template #footer>
      <n-space justify="space-between" align="center">
        <n-checkbox v-model:checked="skipAi" :disabled="busy">本次不自动生成 AI 概览和封面</n-checkbox>
        <n-button v-if="busy" :disabled="stop" @click="stop = true">{{
          stop ? '等待当前文件导入完毕' : '停止后续导入'
        }}</n-button>
        <n-button v-else type="primary" :disabled="!selected.length || scanning" @click="start"
          >导入所选 {{ selected.length }} 本</n-button
        >
      </n-space>
    </template>
  </n-modal>
</template>
<style scoped>
.import-grid {
  display: grid;
  grid-template-columns: minmax(150px, 2fr) minmax(0, 3fr);
  gap: 20px;
}
.file-list,
.sample,
details {
  overflow: auto;
  max-height: 45vh;
  overflow-wrap: anywhere;
}
.file {
  display: flex;
  gap: 10px;
  padding: 9px;
  border-radius: 6px;
}
.picked {
  background: var(--panel-soft);
}
.file button {
  font: inherit;
  cursor: pointer;
  background: none;
  border: none;
  color: inherit;
  text-align: left;
  min-width: 0;
  overflow-wrap: anywhere;
}
.file small {
  display: block;
  color: var(--text-muted);
}
.sample {
  white-space: pre-wrap;
  max-height: 28vh;
  line-height: 1.8;
}
details {
  max-height: 16vh;
  cursor: pointer;
}
@media (max-width: 540px) {
  .import-grid {
    grid-template-columns: 1fr;
  }
  .file-list {
    max-height: 20vh;
  }
}
</style>
