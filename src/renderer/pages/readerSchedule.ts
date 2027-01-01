import { watch, type Ref, type ComputedRef } from 'vue'
import { isNightNow } from '@shared/readerSchedule'
import { type ReaderTheme, type ReaderNightSchedule } from '@shared/types'

/**
 * 阅读器的「定时夜间与久坐提醒」域：分钟级心跳、进出夜间窗口的主题接管/还原、
 * 手动改主题的识别、可见状态下的连续阅读累计提醒。
 *
 * 从 Reader.vue 整块搬出来；依赖（主题与定时设置、页面可见性、提示）由 Reader.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface ReaderScheduleDeps {
  readerActive: ComputedRef<boolean>
  message: { info: (text: string, options?: { duration?: number; closable?: boolean }) => void }
  theme: Ref<ReaderTheme>
  isDarkReadingTheme: ComputedRef<boolean>
  nightSchedule: Ref<ReaderNightSchedule>
  manualTheme: Ref<ReaderTheme>
  restReminderMinutes: Ref<number>
  nightAutoApplied: Ref<boolean>
  nightAutoSuppressed: Ref<boolean>
  nightStartDraft: Ref<string>
  nightEndDraft: Ref<string>
}

export function useReaderSchedule(deps: ReaderScheduleDeps) {
  const {
    readerActive,
    message,
    theme,
    isDarkReadingTheme,
    nightSchedule,
    manualTheme,
    restReminderMinutes,
    nightAutoApplied,
    nightAutoSuppressed,
    nightStartDraft,
    nightEndDraft,
  } = deps

  /**
   * 定时夜间与久坐提醒的分钟级心跳。
   * 只在阅读器挂载期间跑（不常驻主进程），一分钟一跳：
   * - 定时夜间：进窗自动切夜间（记住手动主题），出窗还原；用户在窗口内手动改回浅色则本窗口不再抢。
   * - 久坐提醒：可见状态下累计阅读分钟数，到点弹一次提示并清零，下一轮再来。
   */
  let readerTicker: ReturnType<typeof setInterval> | null = null
  let restAccumulatedMinutes = 0

  function tickNightSchedule(now: Date): void {
    if (!nightSchedule.value.enabled) {
      // 关掉开关时如果正是自动夜间，立刻还原手动主题，别把用户留在夜里。
      if (nightAutoApplied.value) {
        nightAutoApplied.value = false
        applyingNightAuto = true
        theme.value = manualTheme.value
        applyingNightAuto = false
      }
      return
    }
    const wantNight = isNightNow(nightSchedule.value, now)
    if (!wantNight) {
      nightAutoSuppressed.value = false
      if (nightAutoApplied.value) {
        nightAutoApplied.value = false
        applyingNightAuto = true
        theme.value = manualTheme.value
        applyingNightAuto = false
      }
      return
    }
    if (nightAutoSuppressed.value || nightAutoApplied.value) return
    // 已经在深色主题上（含用户手动选的夜间）就不覆盖，只记下状态。
    if (isDarkReadingTheme.value) {
      nightAutoApplied.value = true
      return
    }
    nightAutoApplied.value = true
    applyingNightAuto = true
    theme.value = manualTheme.value === 'weread-light' ? 'weread-night' : 'night'
    applyingNightAuto = false
  }

  function tickRestReminder(): void {
    if (restReminderMinutes.value <= 0) {
      restAccumulatedMinutes = 0
      return
    }
    // 切到书库 / 设置页时 KeepAlive 保活，正文不在屏幕上：不算阅读时间。
    if (!readerActive.value) return
    // 后台窗口同理。
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    restAccumulatedMinutes += 1
    if (restAccumulatedMinutes < restReminderMinutes.value) return
    restAccumulatedMinutes = 0
    message.info(`已连续阅读 ${restReminderMinutes.value} 分钟，起来活动一下，顺便看看远处。`, {
      duration: 10000,
      closable: true,
    })
  }

  function startReaderTicker(): void {
    if (readerTicker) return
    const tick = () => {
      tickNightSchedule(new Date())
      tickRestReminder()
    }
    tick()
    readerTicker = setInterval(tick, 60_000)
  }

  function stopReaderTicker(): void {
    if (!readerTicker) return
    clearInterval(readerTicker)
    readerTicker = null
  }

  // 用户手动改主题：记成手动主题；定时夜间已接管而用户又改回浅色时，本窗口不再抢。
  // sync：自动赋值与用户操作要在同一个 tick 里区分，否则标记已经复位就分不清了。
  let applyingNightAuto = false
  watch(
    theme,
    (value) => {
      if (applyingNightAuto) return
      manualTheme.value = value
      if (nightAutoApplied.value && !isDarkReadingTheme.value) {
        nightAutoApplied.value = false
        nightAutoSuppressed.value = true
      }
    },
    { flush: 'sync' },
  )

  // 定时设置改动后立即对一次表，不用等到下一分钟。
  watch(
    nightSchedule,
    () => {
      nightStartDraft.value = nightSchedule.value.start
      nightEndDraft.value = nightSchedule.value.end
      nightAutoSuppressed.value = false
      tickNightSchedule(new Date())
    },
    { deep: true },
  )

  return { startReaderTicker, stopReaderTicker }
}
