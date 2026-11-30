<script setup lang="ts">
import { ref } from 'vue'

// 书内搜索条（M4.4 从 Browse.vue 拆出）：只负责展示与回调，命中定位留在 Browse.vue。
defineProps<{
  query: string
  hits: number
  index: number
}>()

const emit = defineEmits<{
  (e: 'update:query', value: string): void
  (e: 'jump', delta: number): void
  (e: 'close'): void
}>()

/** 输入法组合期不回传（对齐原生 v-model），上屏后才更新查询。 */
const composing = ref(false)
</script>

<template>
  <div class="web-find-bar" role="dialog" aria-label="书内搜索">
    <input
      :value="query"
      class="web-find-input"
      placeholder="在本章正文里查找"
      @compositionstart="composing = true"
      @compositionend="emit('update:query', ($event.target as HTMLInputElement).value); composing = false"
      @input="composing || emit('update:query', ($event.target as HTMLInputElement).value)"
      @keydown.enter.prevent="composing || emit('jump', 1)"
    />
    <span class="web-find-count">{{ hits ? `${index + 1}/${hits}` : '无命中' }}</span>
    <button type="button" :disabled="!hits" @click="emit('jump', -1)">上一个</button>
    <button type="button" :disabled="!hits" @click="emit('jump', 1)">下一个</button>
    <button type="button" @click="emit('close')">关闭</button>
  </div>
</template>

<style scoped>
.web-find-bar {
  position: absolute; z-index: 22; top: 52px; right: 14px; display: flex; align-items: center; gap: 6px;
  padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--web-ink) 18%, transparent);
  border-radius: 12px; background: var(--web-paper); color: var(--web-ink);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
}
.web-find-input { width: 180px; padding: 6px 8px; border-radius: 8px; border: 1px solid color-mix(in srgb, var(--web-ink) 20%, transparent); background: color-mix(in srgb, var(--web-ink) 4%, transparent); color: inherit; font: inherit; font-size: 13px; }
.web-find-count { font-size: 12px; opacity: 0.7; font-variant-numeric: tabular-nums; }
.web-find-bar button {
  border: 0; border-radius: 8px; background: transparent; color: inherit;
  padding: 6px 10px; font-size: 13px; line-height: 1.4; cursor: pointer;
}
.web-find-bar button:hover:not(:disabled) { background: color-mix(in srgb, var(--web-ink) 10%, transparent); }
.web-find-bar button:disabled { opacity: 0.45; cursor: default; }
</style>
