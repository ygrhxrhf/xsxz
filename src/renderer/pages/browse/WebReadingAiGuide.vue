<script setup lang="ts">
import type { DownloadProgress } from '@shared/types'

// AI 指南面板（M4.4 从 Browse.vue 拆出）：只负责展示与回调，下载状态与动作留在 Browse.vue。
defineProps<{
  webBookDownloadedId: string | null
  downloadProgress: DownloadProgress | null
  webBookDownloadChecked: boolean
  previewing: boolean
  downloading: boolean
  mirrorRunning: boolean
}>()

const emit = defineEmits<{
  (e: 'openDownloaded'): void
  (e: 'showProgress'): void
  (e: 'download'): void
}>()
</script>

<template>
  <div class="web-reading-panel web-ai-guide" role="dialog" aria-label="这本书的 AI">
    <strong>这本书的 AI</strong>
    <p class="web-guide-line">就地可用：选中正文后浮出的工具条里有<strong>翻译</strong>与<strong>解释这段</strong>，只处理你选中的文字，不需要书库。</p>
    <p class="web-guide-line">跨章 AI（前情提要、人物与伏笔记忆、带依据问答、读完一章自动整理）要能回头重读已读章节，正文得留在本机。网页阅读模式刻意不存正文，所以这里给的是入口，不做半成品。</p>
    <div class="web-panel-row">
      <template v-if="webBookDownloadedId">
        <span>已下载到书库</span>
        <button type="button" class="primary" @click="emit('openDownloaded')">去书库读这本</button>
      </template>
      <template v-else-if="downloadProgress?.status === 'running' && downloadProgress.bookId">
        <span>正在下载 {{ downloadProgress.done }} / {{ downloadProgress.total }} 章</span>
        <button type="button" @click="emit('showProgress')">看进度</button>
      </template>
      <template v-else>
        <span>{{ webBookDownloadChecked ? '这本书还没下载到书库' : '未确认下载状态' }}</span>
        <button
          type="button"
          class="primary"
          :disabled="previewing || downloading || mirrorRunning"
          :loading="previewing || downloading"
          @click="emit('download')"
        >下载本书</button>
      </template>
    </div>
    <p class="web-panel-hint">下载完在书库里打开，就是与本地阅读器同一套 AI；网页阅读模式继续当「不落地也能读」的那一面。</p>
  </div>
</template>

<style scoped>
.web-ai-guide { width: min(460px, calc(100% - 28px)); }
.web-guide-line { margin: 0; font-size: 13px; line-height: 1.7; opacity: 0.85; }
</style>
