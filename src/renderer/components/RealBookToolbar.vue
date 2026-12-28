<script setup lang="ts">
defineProps<{
  chapterTitle: string
  page: number
  pageCount: number
  /** 整本页码文案（分批窗口只有这一批的页数，印「/ N 页」会谎报全章页数）。 */
  pageLabel?: string
  percent: number
  active: string | null
  listening: boolean
  paused: boolean
}>()
const emit = defineEmits<{ action: [name: string] }>()

const tools = [
  { id: 'catalog', label: '目录', path: 'M4 7h16M4 12h16M4 17h10' },
  { id: 'search', label: '搜索', path: 'M16 16l4 4', circle: true },
  { id: 'marks', label: '标记', path: 'M6 4h12v16l-6-4-6 4z' },
  { id: 'tts', label: '听书', path: 'M5 10v4h4l5 4V6L9 10zM18 9a5 5 0 0 1 0 6' },
  { id: 'ai', label: 'AI 助手', path: 'M12 3 9.8 8.8 4 11l5.8 2.2L12 19l2.2-5.8L20 11l-5.8-2.2z' },
  { id: 'view', label: '视角', path: 'm3 15 9-9 9 9-9 5zM12 6v14' },
  { id: 'more', label: '更多', path: 'M5 12h.01M12 12h.01M19 12h.01' },
]
</script>

<template>
  <div class="real-book-toolbar" role="group" aria-label="真实书籍阅读工具">
    <div class="rb-navigation">
      <button type="button" class="rb-control rb-library" data-rb-action="library" @click="emit('action', 'library')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg><span>书库</span></button>
      <span class="rb-chapter" :title="chapterTitle">{{ chapterTitle || '正在打开章节…' }}</span>
      <div class="rb-pages" role="group" aria-label="翻页">
        <button type="button" class="rb-control" aria-label="上一页" title="上一页" @click="emit('action', 'prev')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg></button>
        <span class="rb-page-number">{{ pageLabel || `第 ${page + 1} / ${Math.max(1, pageCount)} 页` }}</span>
        <button type="button" class="rb-control" aria-label="下一页" title="下一页" @click="emit('action', 'next')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg></button>
      </div>
      <button type="button" class="rb-control rb-progress-entry" data-rb-action="progress" aria-label="进度" :aria-expanded="active === 'progress'" :class="{ active: active === 'progress' }" @click="emit('action', 'progress')"><span>进度 {{ percent }}%</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg></button>
    </div>
    <div class="rb-tools" role="group" aria-label="阅读功能">
      <div class="rb-tool-group">
        <button
          v-for="tool in tools.slice(0, 4)" :key="tool.id"
          type="button" class="rb-control rb-tool"
          :class="{ active: active === tool.id }"
          :data-rb-action="tool.id" :aria-label="tool.label"
          :aria-expanded="active === tool.id"
          @click="emit('action', tool.id)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle v-if="tool.circle" cx="10.5" cy="10.5" r="6" /><path :d="tool.path" /></svg>
          <span>{{ tool.label }}</span>
          <span v-if="tool.id === 'tts' && listening" class="rb-listening" :class="{ paused }" :aria-label="paused ? '已暂停' : '播放中'">{{ paused ? 'Ⅱ' : '·' }}</span>
        </button>
      </div>
      <div class="rb-tool-group">
        <button
          v-for="tool in tools.slice(4)" :key="tool.id"
          type="button" class="rb-control rb-tool"
          :class="{ active: active === tool.id }"
          :data-rb-action="tool.id" :aria-label="tool.label"
          :aria-expanded="active === tool.id"
          @click="emit('action', tool.id)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle v-if="tool.circle" cx="10.5" cy="10.5" r="6" /><path :d="tool.path" /></svg>
          <span>{{ tool.label }}</span>
          <span v-if="tool.id === 'tts' && listening" class="rb-listening" :class="{ paused }" :aria-label="paused ? '已暂停' : '播放中'">{{ paused ? 'Ⅱ' : '·' }}</span>
        </button>
        <button type="button" class="rb-control rb-collapse" aria-label="收起工具栏" @click="emit('action', 'collapse')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 9 5 5 5-5" /></svg><span>收起</span></button>
      </div>
    </div>
    <!-- 听书/快捷键通过 Teleport 共享同一套控件，不在零高度顶栏里悬空。 -->
    <div id="real-book-panel-host"></div>
  </div>
</template>

<style scoped>
.real-book-toolbar { width: 100%; min-width: 0; }
.rb-navigation { display: flex; align-items: center; gap: 8px; padding: 0 2px 8px; border-bottom: 1px solid rgba(244, 235, 211, 0.12); }
.rb-control { display: inline-flex; align-items: center; justify-content: center; gap: 5px; flex: 0 0 auto; min-height: 34px; padding: 6px 9px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: inherit; font: inherit; font-size: 12px; line-height: 1.3; white-space: nowrap; cursor: pointer; }
.rb-control svg { width: 17px; height: 17px; flex: 0 0 17px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.rb-control:hover { color: #f2d887; background: rgba(244, 235, 211, 0.08); }
.rb-control.active { color: #f2d887; background: rgba(242, 216, 135, 0.12); border-color: rgba(242, 216, 135, 0.22); }
.rb-control:focus-visible { outline: 2px solid var(--r-focus, #f2d887); outline-offset: 2px; }
.rb-chapter { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: rgba(244, 235, 211, 0.55); }
.rb-pages { display: flex; align-items: center; gap: 1px; flex: 0 0 auto; }
.rb-pages .rb-control { padding: 6px; }
.rb-page-number { font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; color: rgba(244, 235, 211, 0.72); }
.rb-progress-entry { font-variant-numeric: tabular-nums; }
.rb-tools { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px clamp(24px, 6vw, 88px); padding-top: 8px; }
.rb-tool-group { display: flex; align-items: center; gap: 3px; min-width: 0; }
.rb-tool-group:last-child { justify-content: flex-end; }
.rb-collapse { color: rgba(244, 235, 211, 0.5); }
.rb-listening { color: #f2d887; font-size: 18px; line-height: 12px; }
.rb-listening.paused { font-size: 10px; }
@media (max-width: 860px) {
  .rb-tools { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 3px; }
  .rb-tool-group { display: contents; }
}
@media (max-width: 720px) {
  .rb-navigation { gap: 3px; }
  .rb-control { padding: 6px; }
  .rb-tool, .rb-collapse { flex-direction: column; font-size: 11px; gap: 4px; }
  .rb-listening { position: absolute; margin-left: 25px; margin-top: -20px; }
}
@media (max-width: 440px) {
  .rb-navigation { flex-wrap: wrap; }
  .rb-chapter { flex-basis: calc(100% - 75px); }
  .rb-pages { flex: 1; justify-content: center; }
}
</style>
