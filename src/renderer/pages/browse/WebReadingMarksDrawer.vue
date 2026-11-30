<script setup lang="ts">
import type { WebAnnotation } from '@shared/types'

// 标注抽屉（M4.2 从 Browse.vue 拆出）：只负责展示与回调，标注状态留在 Browse.vue。
defineProps<{
  marks: WebAnnotation[]
  lostIds: Set<string>
  noteEditingId: string
  noteDraft: string
}>()

const emit = defineEmits<{
  (e: 'exportAll'): void
  (e: 'close'): void
  (e: 'jump', item: WebAnnotation): void
  (e: 'startEditNote', item: WebAnnotation): void
  (e: 'relocate', item: WebAnnotation): void
  (e: 'remove', item: WebAnnotation): void
  (e: 'saveNote', item: WebAnnotation): void
  (e: 'update:noteDraft', value: string): void
}>()
</script>

<template>
  <aside class="web-marks-drawer" role="dialog" aria-label="本章标记">
    <div class="web-marks-head">
      <strong>本章标记</strong>
      <span class="web-marks-head-actions">
        <button type="button" @click="emit('exportAll')">导出全部标注</button>
        <button type="button" @click="emit('close')">关闭</button>
      </span>
    </div>
    <div v-if="!marks.length" class="web-marks-empty">还没有划线和备注。选中正文即可划线或写备注。</div>
    <ul v-else class="web-marks-list">
      <li v-for="item in marks" :key="item.id" class="web-mark-row">
        <button type="button" class="web-mark-main" @click="emit('jump', item)"><em v-if="lostIds.has(item.id)" class="web-mark-lost">未定位</em>
          <span class="web-mark-icon">{{ item.kind === 'bookmark' ? '书签' : '划线' }}</span>
          <span class="web-mark-excerpt">{{ item.excerpt || '（本章位置）' }}</span>
        </button>
        <p v-if="item.note" class="web-mark-note">
          <span v-if="item.noteSource === 'ai'" class="web-mark-source">AI 解释</span>{{ item.note }}
        </p>
        <div class="web-mark-actions">
          <button type="button" @click="emit('startEditNote', item)">编辑备注</button>
          <button v-if="lostIds.has(item.id)" type="button" @click="emit('relocate', item)">重新定位</button><button type="button" @click="emit('remove', item)">删除</button>
        </div>
        <div v-if="noteEditingId === item.id" class="web-mark-note-edit">
          <textarea :value="noteDraft" rows="2" placeholder="写下备注…" @input="emit('update:noteDraft', ($event.target as HTMLTextAreaElement).value)"></textarea>
          <button type="button" @click="emit('saveNote', item)">保存备注</button>
        </div>
      </li>
    </ul>
  </aside>
</template>

<style scoped>
.web-marks-drawer {
  position: absolute; z-index: 22; top: 0; bottom: 0; right: 0; width: min(360px, 86%);
  display: flex; flex-direction: column; gap: 10px; padding: 16px;
  background: var(--web-paper); color: var(--web-ink);
  border-left: 1px solid color-mix(in srgb, var(--web-ink) 14%, transparent);
  box-shadow: -8px 0 28px rgba(0, 0, 0, 0.16); overflow-y: auto;
}
.web-marks-head { display: flex; align-items: center; justify-content: space-between; }
.web-marks-head-actions { display: flex; align-items: center; gap: 6px; }
.web-marks-empty { font-size: 13px; opacity: 0.7; line-height: 1.6; }
.web-marks-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.web-mark-row { border: 1px solid color-mix(in srgb, var(--web-ink) 14%, transparent); border-radius: 10px; padding: 8px 10px; }
.web-mark-main { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: transparent; color: inherit; font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.web-mark-icon { flex: 0 0 auto; font-size: 11px; opacity: 0.7; }
.web-mark-excerpt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.web-mark-note { margin: 6px 0 0; font-size: 12px; line-height: 1.6; opacity: 0.85; }
.web-mark-source { display: inline-block; margin-right: 4px; padding: 0 4px; border: 1px solid currentColor; border-radius: 3px; font-size: 10px; opacity: 0.7; }
.web-mark-actions { display: flex; gap: 6px; margin-top: 6px; }
.web-mark-note-edit { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
.web-marks-head button, .web-mark-actions button, .web-mark-note-edit button {
  border: 0; border-radius: 8px; padding: 5px 10px; background: color-mix(in srgb, var(--web-ink) 10%, transparent);
  color: inherit; font: inherit; font-size: 13px; cursor: pointer;
}
.web-marks-head button:hover, .web-mark-actions button:hover { background: color-mix(in srgb, var(--web-ink) 18%, transparent); }
.web-mark-note-edit textarea { width: 100%; resize: vertical; padding: 8px; border-radius: 8px; border: 1px solid color-mix(in srgb, var(--web-ink) 20%, transparent); background: color-mix(in srgb, var(--web-ink) 4%, transparent); color: inherit; font: inherit; font-size: 13px; }
</style>
