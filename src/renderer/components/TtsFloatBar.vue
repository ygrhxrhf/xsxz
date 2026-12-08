<script setup lang="ts">
import { NButton, NTag } from 'naive-ui'
import { ttsBridge } from '../pages/ttsBridge'

/** 离开阅读页后还在播时的浮动控制条：键鼠都能操作，标题点一下回阅读页。 */
const emit = defineEmits<{ (event: 'open'): void }>()
const state = ttsBridge.state
</script>

<template>
  <div class="tts-bar" role="region" aria-label="听书控制">
    <button type="button" class="tts-bar-title" :title="`回到阅读页：${state.bookTitle}`" @click="emit('open')">
      <span class="tts-bar-book">{{ state.bookTitle }}</span>
      <span v-if="state.chapterTitle" class="tts-bar-chapter">{{ state.chapterTitle }}</span>
      <n-tag v-if="state.error" size="tiny" type="error">朗读出错</n-tag>
    </button>
    <div class="tts-bar-actions">
      <n-button size="small" quaternary aria-label="上一段" @click="ttsBridge.previous()">⏮</n-button>
      <n-button size="small" type="primary" :aria-label="state.playing ? '暂停朗读' : '继续朗读'" @click="ttsBridge.toggle()">
        {{ state.playing ? '暂停' : '继续' }}
      </n-button>
      <n-button size="small" quaternary aria-label="下一段" @click="ttsBridge.next()">⏭</n-button>
      <n-button size="small" quaternary aria-label="停止朗读" @click="ttsBridge.stop()">停止</n-button>
    </div>
  </div>
</template>

<style scoped>
.tts-bar {
  position: fixed;
  left: 50%;
  bottom: 22px;
  z-index: 2000;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(680px, calc(100vw - 48px));
  padding: 8px 10px 8px 14px;
  border-radius: 14px;
  background: var(--tts-bar-bg, rgba(28, 28, 30, 0.92));
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
  transform: translateX(-50%);
  backdrop-filter: blur(10px);
}
.tts-bar-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: #f4f4f5;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.tts-bar-title:hover .tts-bar-book { text-decoration: underline; }
.tts-bar-book {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tts-bar-chapter {
  overflow: hidden;
  max-width: 180px;
  color: #b9bbc2;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tts-bar-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}
@media (max-width: 720px) {
  .tts-bar-chapter { display: none; }
}
</style>
