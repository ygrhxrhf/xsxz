<script setup lang="ts">
import { computed, ref, watch } from 'vue'

/**
 * 经典模式的章内图片：正文里独立成段的 `[图]文件|宽|高|图注` 标记渲染成真图，
 * 不再把字面标记摆给读者。src 由 readerPagedStage 用共享白名单拼好
 * （spbf-image 协议），本组件只负责呈现：alt/图注只走纯文本插值，
 * 加载失败或地址不合规时换占位框，尺寸按标记宽高预留、加载前后不跳版。
 */
const props = defineProps<{
  /** spbf-image:// 地址；空串表示书 id/文件名未过白名单，直接占位。 */
  src: string
  width: number
  height: number
  caption: string
}>()

const failed = ref(false)
// 窗口化复用 DOM 时同一组件实例会换图：换 src 必须清掉上一张的失败态。
watch(
  () => props.src,
  () => {
    failed.value = false
  },
)

const alt = computed(() => props.caption || '章节配图')
const boxStyle = computed(() => ({
  // 不放大超过原图宽，窄栏（双栏/竖排）里按栏宽收；宽高比预留防加载跳版。
  width: `min(100%, ${Math.max(1, Math.round(props.width))}px)`,
  aspectRatio: `${Math.max(1, Math.round(props.width))} / ${Math.max(1, Math.round(props.height))}`,
}))
</script>

<template>
  <figure class="classic-chapter-image">
    <img
      v-if="src && !failed"
      :src="src"
      :alt="alt"
      :width="width"
      :height="height"
      :style="boxStyle"
      loading="lazy"
      decoding="async"
      draggable="false"
      @error="failed = true"
    />
    <span
      v-else
      class="classic-chapter-image-fallback"
      role="img"
      :aria-label="`${alt}（图片加载失败）`"
      :style="boxStyle"
    >
      图片加载失败
    </span>
    <figcaption v-if="caption">{{ caption }}</figcaption>
  </figure>
</template>

<style scoped>
.classic-chapter-image {
  margin: 0.6em 0;
  text-indent: 0;
  text-align: center;
}
.classic-chapter-image img {
  display: block;
  margin: 0 auto;
  max-width: 100%;
  max-height: 75vh;
  object-fit: contain;
}
.classic-chapter-image-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto;
  max-width: 100%;
  max-height: 75vh;
  box-sizing: border-box;
  border: 1px dashed color-mix(in srgb, var(--reader-paper-text, #2f2a24) 35%, transparent);
  border-radius: 6px;
  color: color-mix(in srgb, var(--reader-paper-text, #2f2a24) 55%, transparent);
  font-size: 0.85em;
}
.classic-chapter-image figcaption {
  margin-top: 0.35em;
  font-size: 0.82em;
  line-height: 1.5;
  color: color-mix(in srgb, var(--reader-paper-text, #2f2a24) 62%, transparent);
  text-align: center;
}
/* 竖排正文是 vertical-rl：图片块整块回横排，否则图注被转成竖列、图被列宽压扁。 */
:global(.reader-pane.reader-vertical) .classic-chapter-image {
  writing-mode: horizontal-tb;
  width: max-content;
  max-width: min(70vh, 100%);
}
:global(.reader-pane.reader-vertical) .classic-chapter-image img,
:global(.reader-pane.reader-vertical) .classic-chapter-image-fallback {
  max-height: 100%;
}
</style>
