import { readerSurface } from '../testSupport/readerSurface'
import { describe, expect, it } from 'vitest'

describe('Reader paragraph TTS wiring', () => {
  it('wires the explicit paragraph control to the requested index without a paragraph click binding', async () => {
    // 听书实现搬到了 readerTts.ts：断言看「实现里有没有这条」，读拼接后的源码面。
    const source = await readerSurface()
    expect(source).toContain('function startTtsFromParagraph(index: number)')
    expect(source).toContain('ttsStart(index)')
    expect(source).toContain('@mouseup.stop @click.stop="startTtsFromParagraph(i)"')
    expect(source).not.toContain('@click="startTtsFromParagraph(i)"')
  })

  it('splits voices by speaker only on the online path, and never blocks playback when annotation fails', async () => {
    // 听书实现搬到了 readerTts.ts：断言看「实现里有没有这条」，读拼接后的源码面。
    const source = await readerSurface()
    // 只在在线语音且配了角色音色时才请求标注
    expect(source).toContain("if (ttsSource.value !== 'online' || !Object.keys(ttsRoleVoices.value).length) return")
    expect(source).toContain('window.api.ai.ttsRoles(')
    // 标注失败静默回退旁白：包在 try/catch 里，不阻断朗读
    expect(source).toContain('res = await window.api.ai.ttsRoles(bookId, chapter.id)')
    // 段落下标 → 音色：角色没配就交给主进程用旁白音色
    expect(source).toContain('voiceForParagraph: (index) => {')
    expect(source).toContain("voiceForSpeaker(speaker, ttsRoleVoices.value, ")
    // 播放前先备好角色，换章继续听书也重标；四条起播路径都走同一个入口
    expect(source).toContain('await ensureTtsRoles()')
    expect(source).toContain('await withTtsRoles(')
    expect(source.match(/withTtsRoles\(\(\) =>/g)?.length).toBeGreaterThanOrEqual(4)
    // 标注结果只认当前章：换章后旧表不再参与选音色
    expect(source).toContain("if (ttsRoleChapterId.value !== (currentChapter.value?.id ?? '')) return undefined")
    // 起播令牌：标注回来时已被新起播或停播顶掉，就不开播、也不补停播
    expect(source).toContain('const token = ++ttsStartToken')
    expect(source).toContain('if (token !== ttsStartToken) return false')
    expect(source).toContain('function stopTts(preserveTimer = false) {')
    // 全局媒体键：挂载订阅、卸载退订，且没有书在播时不响应
    expect(source).toContain('window.api.tts?.onMediaKey?.(')
    expect(source).toContain('unsubTtsMediaKeys?.()')
    expect(source).toContain('if (!isTtsMediaKeyAction(action) || !ttsSpeaking.value) return')
    // 浮层状态与命令走同一个桥
    expect(source).toContain('ttsBridge.register(ttsCommands)')
    expect(source).toContain('ttsBridge.unregister(ttsCommands)')
    // 媒体键只按听书会话占/还：开播占住，停播还系统，暂停不动
    expect(source).toContain('if (active !== ttsMediaKeysHeld) {')
    expect(source).toContain('void window.api.tts?.setMediaKeys?.(active)')
    // 出错后「继续」是重试当前段，不是 resume（resume 在错误态直接返回）
    expect(source).toContain('else if (ttsPaused.value && ttsError.value) ttsRetry()')
    expect(source).toContain('synthesize: (requestId, text, voice) => window.api.tts.synthesize(requestId, text, voice)')
  })
})
