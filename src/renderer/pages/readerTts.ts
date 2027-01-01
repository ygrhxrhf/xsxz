import { watch, computed, ref, type Ref, type ComputedRef } from 'vue'
import { readerScrollBehavior } from './readerHelpers'
import { type TtsBridgeCommands, ttsBridge } from './ttsBridge'
import { createTtsBodyHashCache, validTtsPosition } from './ttsPosition'
import { useTts } from './useTts'
import { voiceForSpeaker } from '@shared/ttsRoles'
import { chapterImageSpeechText } from '@shared/chapterImages'
import { type TtsPosition, type Book, type ReadingProgress, type ChapterMeta } from '@shared/types'

/**
 * 阅读器的「听书（TTS）」域：朗读状态、分角色音色标注、起播/停播/续播、媒体键与浮层桥接、跟读滚动。
 *
 * 从 Reader.vue 整块搬出来；底层播放器仍是 useTts，依赖（当前书/章、段落、跳章、等段进 DOM）
 * 由 Reader.vue 注入，模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface ReaderTtsDeps {
  message: {
    error: (text: string) => void
    success: (text: string) => void
    warning: (text: string) => void
    info: (text: string) => void
  }
  book: Ref<Book | null>
  chapters: Ref<ChapterMeta[]>
  currentChapter: Ref<ChapterMeta | null>
  chapterBody: Ref<string>
  contentRef: Ref<HTMLElement | null>
  viewportCenterPara: Ref<number>
  followingChapter: ComputedRef<ChapterMeta | null>
  chapterReady: ComputedRef<boolean>
  paras: ComputedRef<string[]>
  waitForParagraph: (index: number, generation?: number) => Promise<boolean>
  openChapter: (
    ch: ChapterMeta,
    scrollRatio?: number,
    progress?: ReadingProgress | undefined,
    continueListening?: boolean,
    continueScrolling?: boolean,
  ) => Promise<void>
}

export function useReaderTts(deps: ReaderTtsDeps) {
  const {
    message,
    book,
    chapters,
    currentChapter,
    chapterBody,
    contentRef,
    viewportCenterPara,
    followingChapter,
    chapterReady,
    paras,
    waitForParagraph,
    openChapter,
  } = deps

  // TTS 朗读
  const ttsRate = ref(1)
  const ttsAutoNext = ref(true)
  const ttsSource = ref<'system' | 'online'>('system')
  /** 分角色音色表：角色名 → 在线音色；空表等于不分角色。 */
  const ttsRoleVoices = ref<Record<string, string>>({})
  /** 本章的段落下标 → 说话人；只在在线语音且配了角色音色时才标。 */
  const ttsRoleMap = ref<Record<number, string>>({})
  const ttsRoleChapterId = ref('')
  /** 起播令牌：每次起播/停止都换号，过期的标注请求回来就不再开播。 */
  let ttsStartToken = 0
  const ttsRoleCount = computed(() => new Set(Object.values(ttsRoleMap.value)).size)
  const ttsVoiceURI = ref('')
  const ttsVoices = ref<SpeechSynthesisVoice[]>([])
  const ttsSavedPosition = ref<TtsPosition | null>(null)
  let ttsPositionWrite: Promise<unknown> = Promise.resolve()
  /** 本章正文指纹只算一次：capture 进度 / 存听书位置都走这份缓存，不重复哈希整章。 */
  const chapterBodyHash = createTtsBodyHashCache()
  function refreshTtsVoices() {
    ttsVoices.value = window.speechSynthesis?.getVoices?.() ?? []
  }
  function saveTtsParagraph(index: number) {
    if (!book.value || !currentChapter.value || index < 0) return
    const bookId = book.value.id
    const previous = ttsSavedPosition.value
    const position: TtsPosition = {
      chapterId: currentChapter.value.id,
      paragraphIndex: index,
      bodyHash: chapterBodyHash(chapterBody.value),
      updatedAt: new Date().toISOString(),
    }
    ttsSavedPosition.value = position
    ttsPositionWrite = ttsPositionWrite
      .then(() => window.api.tts?.setPosition?.(bookId, position))
      .catch(() => {
        // 落盘失败就把乐观更新退回去，否则面板会一直显示一个其实没保存的续播位置。
        if (ttsSavedPosition.value === position) ttsSavedPosition.value = previous
        message.warning('听书位置保存失败')
      })
  }
  const {
    supported: ttsSupported,
    speaking: ttsSpeaking,
    paused: ttsPaused,
    spokenPara,
    error: ttsError,
    sleepMinutes: ttsSleepMinutes,
    start: ttsStart,
    pause: ttsPause,
    resume: ttsResume,
    stop: ttsStop,
    retry: ttsRetry,
    next: ttsNext,
    previous: ttsPrevious,
    setSleepMinutes: setTtsSleepMinutes,
    updateRate: updateTtsRate,
  } = useTts({
    // 图片标记段朗读图注而非标记原文；段数不变，spokenPara 下标与正文段对齐。
    paragraphs: () => paras.value.map(chapterImageSpeechText),
    rate: () => ttsRate.value,
    autoNext: () => ttsAutoNext.value,
    onChapterEnd: () => continueTtsChapter(),
    source: () => ttsSource.value,
    voiceURI: () => ttsVoiceURI.value,
    synthesize: (requestId, text, voice) => window.api.tts.synthesize(requestId, text, voice),
    voiceForParagraph: (index) => {
      // 只认当前这一章标出来的角色，换章时旧表一律不用。
      if (ttsRoleChapterId.value !== (currentChapter.value?.id ?? '')) return undefined
      const speaker = ttsRoleMap.value[index]
      if (!speaker) return undefined
      return voiceForSpeaker(speaker, ttsRoleVoices.value, '') || undefined
    },
    cancelSynthesis: (requestId) => {
      void window.api.tts.cancel(requestId)
    },
    onParagraphStart: saveTtsParagraph,
  })

  async function continueTtsChapter() {
    const next = followingChapter.value
    if (!next) {
      message.info('已听完本书')
      stopTts()
      return
    }
    try {
      await openChapter(next, 0, undefined, true)
      if (!chapterReady.value) {
        message.warning('下一章尚不可读，已停止听书')
        stopTts()
        return
      }
      // 放弃起播可能是被更新的操作顶掉，也可能是导航已经停过播——两种情况都不该再补一次停播。
      await withTtsRoles(() => ttsStart(0, true))
    } catch {
      message.error('下一章加载失败，已停止听书')
      stopTts()
    }
  }

  /**
   * 分角色只在两条都满足时才做：在线语音（系统语音没有多音色）、且用户配了角色音色。
   * 标注失败不打断听书——整章按旁白读仍然是可用体验。
   */
  async function ensureTtsRoles(): Promise<void> {
    const bookId = book.value?.id
    const chapter = currentChapter.value
    ttsRoleMap.value = {}
    ttsRoleChapterId.value = ''
    if (!bookId || !chapter) return
    if (ttsSource.value !== 'online' || !Object.keys(ttsRoleVoices.value).length) return
    // 通道缺失（旧版主进程 / 测试桩）与请求失败都按「不标角色」处理，绝不阻断朗读。
    let res: Awaited<ReturnType<typeof window.api.ai.ttsRoles>> | null = null
    try {
      res = await window.api.ai.ttsRoles(bookId, chapter.id)
    } catch {
      res = null
    }
    if (!res?.ok) return
    if (currentChapter.value?.id !== chapter.id) return
    if (ttsSource.value !== 'online') return
    const map: Record<number, string> = {}
    for (const item of res.roles) map[item.paragraphIndex] = item.speaker
    ttsRoleMap.value = map
    ttsRoleChapterId.value = chapter.id
  }

  /** 需不需要先标角色：只有在线语音 + 配了角色音色才要。不需要时保持同步启动，别给播放加一次微任务延迟。 */
  function needsTtsRoles(): boolean {
    return ttsSource.value === 'online' && Object.keys(ttsRoleVoices.value).length > 0
  }

  /**
   * 启动朗读前的角色准备，返回本次启动是否还该继续。
   * 记下发起时的书/章：await 期间用户换了章（或退出阅读）就放弃这次启动，
   * 否则会在导航已经停掉播放之后又对着新章开一次播。
   */
  async function withTtsRoles(start: () => void): Promise<boolean> {
    const token = ++ttsStartToken
    // 不需要标角色时同步起播，不给播放加一次微任务延迟。
    if (!needsTtsRoles()) {
      start()
      return true
    }
    const bookId = book.value?.id
    const chapterId = currentChapter.value?.id
    if (!bookId || !chapterId) return false
    await ensureTtsRoles()
    // 期间又起播过、或已经停播：这次标注回来作废，不碰现下的播放。
    if (token !== ttsStartToken) return false
    if (book.value?.id !== bookId || currentChapter.value?.id !== chapterId) return false
    start()
    return true
  }

  /** 所有停播都走这里：顺手作废还在等标注的起播请求。 */
  function stopTts(preserveTimer = false) {
    ttsStartToken += 1
    ttsStop(preserveTimer)
  }

  function ttsStartCurrent() {
    if (!chapterReady.value) return
    void withTtsRoles(() => ttsStart(Math.max(0, viewportCenterPara.value)))
  }
  function ttsStartBeginning() {
    if (!chapterReady.value) return
    void withTtsRoles(() => ttsStart(0))
  }

  /** 浮层与媒体键触发的命令：全部落到本页这一份播放器上。 */
  const ttsCommands: TtsBridgeCommands = {
    toggle: () => {
      if (!ttsSpeaking.value) void ttsStartCurrent()
      // 朗读出错后 resume 会直接返回：这个状态下「继续」其实是重试当前段，和面板里的按钮一致。
      else if (ttsPaused.value && ttsError.value) ttsRetry()
      else if (ttsPaused.value) ttsResume()
      else ttsPause()
    },
    next: () => ttsNext(),
    previous: () => ttsPrevious(),
    stop: () => stopTts(),
  }
  let ttsMediaKeysHeld = false
  function publishTtsBridge() {
    const active = ttsSpeaking.value
    ttsBridge.publish({
      active,
      bookTitle: book.value?.title ?? '',
      chapterTitle: currentChapter.value?.title ?? '',
      playing: active && !ttsPaused.value,
      paused: ttsPaused.value,
      error: ttsError.value,
    })
    // 只在真正开播/停播时动系统媒体键：暂停仍算在听，别来回抢键。
    if (active !== ttsMediaKeysHeld) {
      ttsMediaKeysHeld = active
      void window.api.tts?.setMediaKeys?.(active)
    }
  }
  watch(
    [ttsSpeaking, ttsPaused, ttsError, () => book.value?.title, () => currentChapter.value?.title],
    publishTtsBridge,
    { immediate: true },
  )
  async function ttsContinueSaved() {
    const position = ttsSavedPosition.value
    if (!book.value || !position) {
      ttsStartCurrent()
      return
    }
    const chapter = chapters.value.find((item) => item.id === position.chapterId)
    if (!chapter || chapter.status !== 'ready') {
      message.warning('上次听书章节不可用，已从当前位置播放')
      ttsStartCurrent()
      return
    }
    if (currentChapter.value?.id !== chapter.id) {
      const savedChapter = await window.api.library.readChapter(book.value.id, chapter.id).catch(() => null)
      if (
        !savedChapter?.chapter ||
        savedChapter.chapter.status !== 'ready' ||
        !validTtsPosition(position, chapter.id, savedChapter.chapter.body)
      ) {
        message.warning('上次听书位置已失效，已从当前位置播放')
        ttsStartCurrent()
        return
      }
      await openChapter(chapter)
    }
    if (!chapterReady.value || !validTtsPosition(position, chapter.id, chapterBody.value)) {
      message.warning('上次听书位置已失效，已从当前位置播放')
      ttsStartCurrent()
      return
    }
    void withTtsRoles(() => ttsStart(position.paragraphIndex))
  }

  watch(spokenPara, (i) => {
    if (i < 0 || !contentRef.value) return
    void waitForParagraph(i).then((ready) => {
      if (!ready) return
      contentRef.value?.querySelector(`[data-p="${i}"]`)?.scrollIntoView({
        block: 'center',
        behavior: readerScrollBehavior(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true),
      })
    })
  })

  /** 卸载时把系统媒体键还回去：标记清掉并通知主进程（与停播同一口径）。 */
  function releaseTtsMediaKeys(): void {
    ttsMediaKeysHeld = false
    void window.api.tts?.setMediaKeys?.(false)
  }

  return {
    ttsRate,
    ttsAutoNext,
    ttsSource,
    ttsRoleVoices,
    ttsRoleCount,
    ttsVoiceURI,
    ttsVoices,
    ttsSavedPosition,
    chapterBodyHash,
    refreshTtsVoices,
    ttsSupported,
    ttsSpeaking,
    ttsPaused,
    spokenPara,
    ttsError,
    ttsSleepMinutes,
    ttsStart,
    ttsPause,
    ttsResume,
    ttsRetry,
    ttsNext,
    ttsPrevious,
    setTtsSleepMinutes,
    updateTtsRate,
    withTtsRoles,
    stopTts,
    ttsStartCurrent,
    ttsStartBeginning,
    ttsCommands,
    ttsContinueSaved,
    releaseTtsMediaKeys,
  }
}
