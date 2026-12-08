<script setup lang="ts">
import { computed } from 'vue'
import { verticalSelectionBoxes, type SelectionPoint } from './realBookCrossSelection'
import { type VerticalPageInteraction } from './realBookTextLayer'

const props = withDefaults(defineProps<{
  model: VerticalPageInteraction
  selection?: { anchor: SelectionPoint; end: SelectionPoint } | null
  /** 当纸纹理已包含标记时关掉，以免加深颜色。 */
  showMarks?: boolean
}>(), { selection: null, showMarks: false })
const emit = defineEmits<{ (event: 'edit-note', id: string): void }>()
const boxes = computed(() => props.selection ? verticalSelectionBoxes(props.model.runs, props.selection.anchor, props.selection.end) : [])
function boxStyle(box: { x: number; y: number; width: number; height: number }) {
  return { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` }
}
</script>

<template>
  <div class="rb-vertical-text-layer" :style="{ width: `${model.width}px`, height: `${model.height}px` }">
    <span
      v-for="run in model.runs"
      :key="`${run.paragraphIndex}:${run.source.start}`"
      class="rb-vertical-source-run"
      :data-p="run.paragraphIndex"
      :data-start="run.source.start"
      :data-chapter-id="run.source.chapterId"
      :data-source-paragraph="run.source.paragraph"
      :style="boxStyle(run.box)"
    >{{ run.text }}</span>
    <template v-if="showMarks">
      <span v-for="(rect, index) in model.marks" :key="index" aria-hidden="true" class="rb-vertical-mark"
        :style="{ ...boxStyle(rect), background: rect.color }" />
    </template>
    <span v-for="(box, index) in boxes" :key="index" aria-hidden="true" class="rb-vertical-selection"
      :style="boxStyle({ ...box, x: box.left, y: box.top })" />
    <button v-for="note in model.notes" :key="`${note.id}:${note.box.x}:${note.marker ?? false}`" type="button"
      class="rb-vertical-note-hit" :class="{ 'is-marker': note.marker }" :style="boxStyle(note.box)"
      :aria-label="note.text ? `查看批注：${note.text}` : '查看批注'" :title="note.text"
      @click.stop="emit('edit-note', note.id)" @pointerdown.stop @pointerup.stop @mouseup.stop
    >{{ note.marker ? '注' : '' }}</button>
  </div>
</template>

<style scoped>
.rb-vertical-text-layer {
  position: absolute;
  inset: 0 auto auto 0;
  pointer-events: none;
  user-select: none;
}
.rb-vertical-source-run, .rb-vertical-selection, .rb-vertical-mark, .rb-vertical-note-hit {
  position: absolute;
  box-sizing: border-box;
}
.rb-vertical-source-run {
  color: transparent;
  white-space: pre;
  overflow: hidden;
  pointer-events: auto;
  cursor: text;
}
.rb-vertical-selection { background: rgba(240, 185, 90, 0.37); }
.rb-vertical-mark { border-radius: 1px; }
.rb-vertical-note-hit {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  pointer-events: auto;
}
.rb-vertical-note-hit.is-marker {
  border-radius: 50%;
  background: #a5603a;
  color: #fff8ec;
  font: 7px/1 sans-serif;
}
.rb-vertical-note-hit:focus-visible { outline: 1px solid currentColor; }
</style>
