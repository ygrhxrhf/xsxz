<script setup lang="ts">
import { ref } from 'vue'
import type { WebShelfChapter } from '@shared/types'

// 目录面板（M4.3 从 Browse.vue 拆出）：只负责展示与回调，目录数据与跳章逻辑留在 Browse.vue。
defineProps<{
  title: string
  busy: boolean
  chapters: WebShelfChapter[]
  currentIndex: number
  currentUrl: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'jump', index: number): void
}>()

/** 目录加载完成后把当前章滚进视野（由 Browse.vue 在加载结束时调用）。 */
function scrollToCurrent() {
  listEl.value?.querySelector('.catalog-item.current')?.scrollIntoView({ block: 'center' })
}

const listEl = ref<HTMLElement | null>(null)
defineExpose({ scrollToCurrent })
</script>

<template>
  <aside class="web-reading-catalog" role="dialog" aria-label="章节目录">
    <div class="catalog-head">
      <strong :title="title">{{ title }}</strong>
      <button type="button" @click="emit('close')">关闭</button>
    </div>
    <div v-if="busy" class="catalog-empty">正在读取目录…</div>
    <div v-else-if="chapters.length === 0" class="catalog-empty">
      这个站没有识别出目录，用底部「上一章 / 下一章」也能一直读下去。
    </div>
    <ol v-else ref="listEl" class="catalog-list">
      <li v-for="(chapter, index) in chapters" :key="chapter.url">
        <button
          type="button"
          class="catalog-item"
          :class="{ current: currentUrl === chapter.url || index === currentIndex }"
          :title="chapter.title"
          @click="emit('jump', index)"
        >{{ chapter.title }}</button>
      </li>
    </ol>
  </aside>
</template>

<style scoped>
.web-reading-catalog {
  position: absolute; z-index: 5; top: 0; bottom: 0; right: 0; width: min(360px, 86%);
  display: flex; flex-direction: column; background: var(--web-paper); color: var(--web-ink);
  box-shadow: -8px 0 24px rgb(0 0 0 / 14%);
}
.catalog-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; border-bottom: 1px solid color-mix(in srgb, var(--web-ink) 12%, transparent); }
.catalog-head strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.catalog-head button { border: 0; border-radius: 8px; background: transparent; color: inherit; padding: 6px 10px; font-size: 13px; line-height: 1.4; cursor: pointer; }
.catalog-head button:hover { background: color-mix(in srgb, var(--web-ink) 10%, transparent); }
.catalog-list { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 6px 0; list-style: none; }
.catalog-item { display: block; width: 100%; text-align: left; padding: 8px 14px; border: 0; background: transparent; color: inherit; font-size: 13px; cursor: pointer; }
.catalog-item:hover { background: color-mix(in srgb, var(--web-ink) 8%, transparent); }
.catalog-item.current { background: color-mix(in srgb, var(--web-ink) 15%, transparent); font-weight: 600; }
.catalog-empty { padding: 16px 14px; font-size: 13px; opacity: 0.75; }
</style>
