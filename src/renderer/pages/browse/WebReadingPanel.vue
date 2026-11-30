<script setup lang="ts">
import type { ReaderPrefs, WebReadingPrefs } from '@shared/types'

// 排版面板（M4.1 从 Browse.vue 拆出）：只负责展示与回调，滚动/翻页等 DOM 交互留在 Browse.vue。
defineProps<{
  readerPrefs: ReaderPrefs
  webReading: WebReadingPrefs
  readingPaged: boolean
  readingColumns: number
  ttsSleepMinutes: number
}>()

const emit = defineEmits<{
  (e: 'setReaderPref', key: keyof ReaderPrefs, value: ReaderPrefs[keyof ReaderPrefs]): void
  (e: 'setPageLayout', mode: 'scroll' | 'single' | 'double'): void
  (e: 'setWebReading', key: keyof WebReadingPrefs, value: WebReadingPrefs[keyof WebReadingPrefs]): void
  (e: 'setTtsSleepMinutes', minutes: number): void
}>()

function setReaderPref(key: keyof ReaderPrefs, value: ReaderPrefs[keyof ReaderPrefs]) {
  emit('setReaderPref', key, value)
}
function setPageLayout(mode: 'scroll' | 'single' | 'double') {
  emit('setPageLayout', mode)
}
function setWebReading(key: keyof WebReadingPrefs, value: WebReadingPrefs[keyof WebReadingPrefs]) {
  emit('setWebReading', key, value)
}
function setTtsSleepMinutes(minutes: number) {
  emit('setTtsSleepMinutes', minutes)
}
</script>

<template>
  <div class="web-reading-panel" role="dialog" aria-label="阅读排版">
    <div class="web-panel-row">
      <span>背景</span>
      <button type="button" class="swatch swatch-paper" :class="{ active: readerPrefs.theme === 'paper' }" @click="setReaderPref('theme', 'paper')">纸白</button>
      <button type="button" class="swatch swatch-sepia" :class="{ active: readerPrefs.theme === 'sepia' }" @click="setReaderPref('theme', 'sepia')">暖黄</button>
      <button type="button" class="swatch swatch-gray" :class="{ active: readerPrefs.theme === 'gray' }" @click="setReaderPref('theme', 'gray')">柔灰</button>
      <button type="button" class="swatch swatch-night" :class="{ active: readerPrefs.theme === 'night' }" @click="setReaderPref('theme', 'night')">夜间</button>
    </div>
    <div class="web-panel-row">
      <span>字号</span>
      <button type="button" @click="setReaderPref('fontSize', Math.max(12, readerPrefs.fontSize - 1))">A−</button>
      <strong>{{ readerPrefs.fontSize }}</strong>
      <button type="button" @click="setReaderPref('fontSize', Math.min(36, readerPrefs.fontSize + 1))">A＋</button>
    </div>
    <div class="web-panel-row">
      <span>字体</span>
      <button v-for="font in [{ value: 'serif', label: '宋体' }, { value: 'system', label: '黑体' }, { value: 'mono', label: '等宽' }, { value: 'wenkai', label: '霞鹜文楷' }]" :key="font.value" type="button" :class="{ active: readerPrefs.fontFamily === font.value }" @click="setReaderPref('fontFamily', font.value)">{{ font.label }}</button>
    </div>
    <div class="web-panel-row">
      <span>翻页</span>
      <button type="button" :class="{ active: !readingPaged }" @click="setPageLayout('scroll')">滚动</button>
      <button type="button" :class="{ active: readingPaged && readingColumns === 1 }" @click="setPageLayout('single')">单栏</button>
      <button type="button" :class="{ active: readingPaged && readingColumns === 2 }" @click="setPageLayout('double')">双栏</button>
      <em class="web-panel-note">翻页时左右整屏换页；双栏像摊开的书，两页一起翻</em>
    </div>
    <div class="web-panel-row">
      <span>版心</span>
      <button type="button" :class="{ active: readerPrefs.contentWidth === 'narrow' }" @click="setReaderPref('contentWidth', 'narrow')">窄</button>
      <button type="button" :class="{ active: readerPrefs.contentWidth === 'medium' }" @click="setReaderPref('contentWidth', 'medium')">中</button>
      <button type="button" :class="{ active: readerPrefs.contentWidth === 'wide' }" @click="setReaderPref('contentWidth', 'wide')">宽</button>
    </div>
    <div class="web-panel-row">
      <span>页边距</span>
      <button type="button" :class="{ active: webReading.pageMargin === 'narrow' }" @click="setWebReading('pageMargin', 'narrow')">窄</button>
      <button type="button" :class="{ active: webReading.pageMargin === 'normal' }" @click="setWebReading('pageMargin', 'normal')">标准</button>
      <button type="button" :class="{ active: webReading.pageMargin === 'wide' }" @click="setWebReading('pageMargin', 'wide')">宽</button>
      <em class="web-panel-note">只作用阅读覆层，分栏版心仍随「版心」</em>
    </div>
    <div class="web-panel-row">
      <span>行距</span>
      <button type="button" @click="setReaderPref('lineHeight', Math.max(1.2, Math.round((readerPrefs.lineHeight - 0.1) * 10) / 10))">－</button>
      <strong>{{ readerPrefs.lineHeight.toFixed(1) }}</strong>
      <button type="button" @click="setReaderPref('lineHeight', Math.min(3, Math.round((readerPrefs.lineHeight + 0.1) * 10) / 10))">＋</button>
    </div>
    <div class="web-panel-row">
      <span>段间距</span>
      <button type="button" :class="{ active: readerPrefs.paragraphSpacing === 'compact' }" @click="setReaderPref('paragraphSpacing', 'compact')">紧凑</button>
      <button type="button" :class="{ active: readerPrefs.paragraphSpacing === 'normal' }" @click="setReaderPref('paragraphSpacing', 'normal')">标准</button>
      <button type="button" :class="{ active: readerPrefs.paragraphSpacing === 'relaxed' }" @click="setReaderPref('paragraphSpacing', 'relaxed')">宽松</button>
      <button type="button" :class="{ active: readerPrefs.paragraphIndent }" @click="setReaderPref('paragraphIndent', !readerPrefs.paragraphIndent)">
        首行缩进{{ readerPrefs.paragraphIndent ? '开' : '关' }}
      </button>
    </div>
    <div class="web-panel-row">
      <span>行焦点</span>
      <button type="button" :class="{ active: readerPrefs.focusMode === 'off' }" @click="setReaderPref('focusMode', 'off')">关</button>
      <button type="button" :class="{ active: readerPrefs.focusMode === 'one' }" @click="setReaderPref('focusMode', 'one')">1 段</button>
      <button type="button" :class="{ active: readerPrefs.focusMode === 'three' }" @click="setReaderPref('focusMode', 'three')">3 段</button>
      <button type="button" :class="{ active: readerPrefs.focusMode === 'five' }" @click="setReaderPref('focusMode', 'five')">5 段</button>
    </div>
    <div class="web-panel-row">
      <span>自动</span>
      <button type="button" :class="{ active: webReading.autoPage }" @click="setWebReading('autoPage', !webReading.autoPage)">
        自动续章{{ webReading.autoPage ? '开' : '关' }}
      </button>
      <button
        v-for="level in [1, 2, 3, 4, 5]"
        :key="level"
        type="button"
        :class="{ active: webReading.autoSpeed === level }"
        @click="setWebReading('autoSpeed', level)"
      >{{ level }}</button>
    </div>
    <div class="web-panel-row">
      <span>听书</span>
      <button
        v-for="option in [{ v: 0, l: '不限时' }, { v: 10, l: '10 分' }, { v: 20, l: '20 分' }, { v: 30, l: '30 分' }, { v: 60, l: '60 分' }]"
        :key="option.v"
        type="button"
        :class="{ active: ttsSleepMinutes === option.v }"
        @click="setTtsSleepMinutes(option.v)"
      >{{ option.l }}</button>
    </div>
    <p class="web-panel-hint">← → 翻页 · Alt＋↑↓ 换章 · A 自动滚动 · T 目录 · F 搜索 · B 书签 · M 锁工具条 · Esc 退出</p>
  </div>
</template>

<style scoped>
/* 排版面板浮层：从 Browse.vue 拆出时一并搬（父组件 scoped 样式碰不到子组件内部） */
.web-reading-panel {
  position: absolute; z-index: 5; top: 52px; right: 14px; display: grid; gap: 8px;
  width: min(460px, calc(100% - 28px)); padding: 14px;
  border-radius: 14px; background: var(--web-paper); color: var(--web-ink); box-shadow: var(--shadow-card);
}
.web-panel-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.web-panel-row span { width: 36px; font-size: 12px; opacity: 0.7; }
.web-panel-hint { margin: 0; font-size: 12px; opacity: 0.6; }
.web-panel-note { flex-basis: 100%; font-size: 11px; font-style: normal; opacity: 0.55; }
.web-reading-panel button {
  border: 0; border-radius: 8px; background: transparent; color: inherit;
  padding: 6px 10px; font-size: 13px; line-height: 1.4; cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.web-reading-panel button:hover { background: color-mix(in srgb, var(--web-ink) 10%, transparent); }
.web-reading-panel button.active { background: color-mix(in srgb, var(--web-ink) 18%, transparent); font-weight: 600; }
/* 背景四个档位的类名（swatch-paper/sepia/gray/night）之前只有类名没有样式，
   面板上只是四个一样的灰胶囊，点之前看不出纸色。补一枚圆点色卡。 */
.web-reading-panel .swatch { display: inline-flex; align-items: center; gap: 6px; }
.web-reading-panel .swatch::before {
  content: ''; width: 12px; height: 12px; border-radius: 50%;
  border: 1px solid color-mix(in srgb, currentColor 28%, transparent);
  flex: 0 0 auto;
}
.web-reading-panel .swatch-paper::before { background: #fbf8f0; }
.web-reading-panel .swatch-sepia::before { background: #f1e2c4; }
.web-reading-panel .swatch-gray::before { background: #e6e7e3; }
.web-reading-panel .swatch-night::before { background: #1a211d; }
</style>
