<script setup lang="ts">
// 选区工具条（M4.4 从 Browse.vue 拆出）：只负责展示与回调，选区状态与动作留在 Browse.vue。
defineProps<{
  x: number
  y: number
  relocating: boolean
}>()

const emit = defineEmits<{
  (e: 'copy'): void
  (e: 'highlight'): void
  (e: 'note'): void
  (e: 'translate'): void
  (e: 'explain'): void
  (e: 'relocate'): void
}>()
</script>

<template>
  <div class="web-sel-popup" :style="{ left: x + 'px', top: y + 'px' }">
    <button type="button" @click="emit('copy')">复制</button>
    <button type="button" @click="emit('highlight')">划线</button>
    <button type="button" @click="emit('note')">备注</button>
    <button type="button" @click="emit('translate')">翻译</button>
    <button v-if="relocating" type="button" @click="emit('relocate')">归到这条标注</button>
    <button type="button" @click="emit('explain')">解释这段</button>
  </div>
</template>

<style scoped>
.web-sel-popup {
  position: fixed; z-index: 20; display: flex; flex-wrap: wrap; gap: 4px;
  width: min(320px, calc(100vw - 16px)); padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--web-ink) 18%, transparent);
  border-radius: 12px; background: var(--web-paper); color: var(--web-ink);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.18);
}
.web-sel-popup button {
  border: 0; border-radius: 8px; padding: 5px 10px; background: color-mix(in srgb, var(--web-ink) 10%, transparent);
  color: inherit; font: inherit; font-size: 13px; cursor: pointer;
}
.web-sel-popup button:hover { background: color-mix(in srgb, var(--web-ink) 18%, transparent); }
</style>
