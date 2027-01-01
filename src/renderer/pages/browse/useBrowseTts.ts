import { computed, ref } from 'vue'
import { DEFAULT_TTS_PREFS } from '@shared/types'
import { readerScrollBehavior } from '../readerHelpers'
import { useTts } from '../useTts'
import type { useWebReading } from './useWebReading'

type BrowseMessage = {
  error: (text: string) => void
  success: (text: string) => void
  warning: (text: string) => void
  info: (text: string) => void
}
type WebReading = ReturnType<typeof useWebReading>

/**
 * 网页阅读模式的「听书」域：朗读偏好、起播/停播、章末续播与跟读滚动。
 *
 * 从 Browse.vue 整块搬出来；底层播放器仍是 useTts，视口与换章由 Browse.vue
 * 注入，模板沿用同名变量。ttsRate 等偏好 ref 归这里，进阅读模式时由
 * Browse.vue 按设置写入。
 */
export interface BrowseTtsDeps {
  message: BrowseMessage
  readingPage: WebReading['readingPage']
  readingParagraphs: WebReading['readingParagraphs']
  readingChapter: WebReading['readingChapter']
  readingColumns: WebReading['readingColumns']
  readingViewportEl: () => HTMLElement | null
  activeSectionEl: () => HTMLElement | null
  scrollToColumnParagraph: (index: number, behavior?: ScrollBehavior) => void
  stopAutoScroll: () => void
  switchReadingChapter: (url: string, options?: { keepAutoScroll?: boolean }) => Promise<void>
  getReadingParagraphIndex: () => number
}

export function useBrowseTts(deps: BrowseTtsDeps) {
  const {
    message,
    readingPage,
    readingParagraphs,
    readingChapter,
    readingColumns,
    readingViewportEl,
    activeSectionEl,
    scrollToColumnParagraph,
    stopAutoScroll,
    switchReadingChapter,
    getReadingParagraphIndex,
  } = deps

  const ttsRate = ref(DEFAULT_TTS_PREFS.rate)
  const ttsAutoNext = ref(DEFAULT_TTS_PREFS.autoNextChapter)
  const ttsSource = ref<'system' | 'online'>(DEFAULT_TTS_PREFS.source)
  const ttsVoiceURI = ref(DEFAULT_TTS_PREFS.systemVoiceURI)

  // ---------------------------------------------------------------------------
  // 听书
  // ---------------------------------------------------------------------------

  function scrollToParagraph(index: number) {
    const el = readingViewportEl()
    if (!el) return
    const behavior = readerScrollBehavior(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true)
    if (readingColumns.value) {
      scrollToColumnParagraph(index, behavior)
      return
    }
    const article = activeSectionEl()
    const paragraphs = article ? [...article.querySelectorAll('p')] : []
    const target = paragraphs[index] as HTMLElement | undefined
    if (!target) return
    const top =
      target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - el.clientHeight * 0.4
    el.scrollTo({ top: Math.max(0, top), behavior })
  }

  const tts = useTts({
    paragraphs: () => readingParagraphs.value,
    rate: () => ttsRate.value,
    autoNext: () => ttsAutoNext.value,
    onChapterEnd: () => continueTtsChapter(),
    source: () => ttsSource.value,
    voiceURI: () => ttsVoiceURI.value,
    synthesize: (requestId, text) => window.api.tts.synthesize(requestId, text),
    cancelSynthesis: (requestId) => {
      void window.api.tts.cancel(requestId)
    },
    onParagraphStart: (index) => scrollToParagraph(index),
  })

  async function continueTtsChapter() {
    const next = readingChapter.value?.next
    if (!next) {
      message.info('已经是最后一章')
      return
    }
    await switchReadingChapter(next.url)
    if (readingPage.value) tts.start(0, true)
  }

  function toggleTts() {
    if (tts.speaking.value) {
      tts.stop()
      return
    }
    stopAutoScroll()
    if (readingParagraphs.value.length === 0) {
      message.info('这一章没有可朗读的正文')
      return
    }
    tts.start(Math.max(0, Math.min(getReadingParagraphIndex(), readingParagraphs.value.length - 1)))
  }

  function stopTts() {
    if (tts.speaking.value || tts.paused.value) tts.stop()
  }

  /** 模板里用的听书状态（嵌套 ref 在模板中不解包，这里显式取）。 */
  const ttsSpeaking = computed(() => tts.speaking.value)
  const ttsSpokenPara = computed(() => tts.spokenPara.value)
  const ttsSleepMinutes = computed(() => tts.sleepMinutes.value)
  function setTtsSleepMinutes(minutes: number): void {
    tts.setSleepMinutes(minutes)
    message.info(minutes > 0 ? `听书将在 ${minutes} 分钟后停止` : '已取消定时停止')
  }
  return {
    ttsRate,
    ttsAutoNext,
    ttsSource,
    ttsVoiceURI,
    scrollToParagraph,
    tts,
    toggleTts,
    stopTts,
    ttsSpeaking,
    ttsSpokenPara,
    ttsSleepMinutes,
    setTtsSleepMinutes,
  }
}
