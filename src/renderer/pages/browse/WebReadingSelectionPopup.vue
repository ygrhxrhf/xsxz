<script setup lang="ts">
// 选区工具条（M4.4 从 Browse.vue 拆出）：只负责展示与回调，选区状态与动作留在 Browse.vue。
import { SEL_ACTION_ICON, type SelectionActionId } from '../readerSelection'

defineProps<{
  x: number
  y: number
  relocating: boolean
  webSelActions: Array<{ id: SelectionActionId; label: string; aria: string }>
}>()

const emit = defineEmits<{
  (e: 'action', id: SelectionActionId): void
  (e: 'relocate'): void
  (e: 'close'): void
}>()
</script>

<template>
  <div
    class="web-sel-popup"
    role="toolbar"
    aria-label="划词操作"
    :style="{ left: x + 'px', top: y + 'px' }"
    @mousedown.prevent
  >
    <button
      v-for="action in webSelActions"
      :key="action.id"
      class="web-sel-btn"
      type="button"
      :title="action.label"
      :aria-label="action.aria"
      :data-action="action.id"
      @click="emit('action', action.id)"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" class="web-sel-glyph"><path :d="SEL_ACTION_ICON[action.id]" /></svg>
    </button>
    <span class="web-sel-sep" />
    <button v-if="relocating" type="button" @click="emit('relocate')">归到这条标注</button>
    <button class="web-sel-btn" type="button" title="关闭" aria-label="关闭" @click="emit('close')">
      <svg viewBox="0 0 24 24" aria-hidden="true" class="web-sel-glyph"><path d="M7 7l10 10M17 7 7 17" /></svg>
    </button>
  </div>
</template>

<style scoped>
/* 与阅读器同形态（同款胶囊图标条 30px 高、14px 图标、单行不换行），
   颜色改从网页纸色/墨色取，免得在夜间纸上出现一块白底。 */
.web-sel-popup {
  position: fixed; z-index: 20; display: flex; align-items: center; gap: 4px; padding: 2px;
  border-radius: 8px; background: var(--web-paper); color: var(--web-ink);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16), 0 1px 2px rgba(0, 0, 0, 0.1);
}
.web-sel-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px; padding: 0; border: 0; border-radius: 8px;
  background: transparent; color: inherit; cursor: pointer;
}
.web-sel-btn:hover { background: color-mix(in srgb, var(--web-ink) 10%, transparent); }
.web-sel-glyph {
  width: 14px; height: 14px; fill: none; stroke: currentColor;
  stroke-width: 1.2; stroke-linecap: round; stroke-linejoin: round;
}
.web-sel-sep { width: 1px; height: 14px; margin: 0 1px; background: color-mix(in srgb, var(--web-ink) 14%, transparent); }
.web-sel-popup > button:not(.web-sel-btn) {
  display: inline-flex; align-items: center; height: 26px; padding: 0 8px;
  border: 0; border-radius: 8px; background: transparent; color: inherit;
  font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer;
}
.web-sel-popup > button:not(.web-sel-btn):hover { background: color-mix(in srgb, var(--web-ink) 10%, transparent); }
</style>
