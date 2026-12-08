import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

describe('Reader paragraph TTS wiring', () => {
  it('wires the explicit paragraph control to the requested index without a paragraph click binding', async () => {
    const source = await readFile(new URL('./Reader.vue', import.meta.url), 'utf-8')
    expect(source).toContain('function startTtsFromParagraph(index: number)')
    expect(source).toContain('ttsStart(index)')
    expect(source).toContain('@mouseup.stop @click.stop="startTtsFromParagraph(i)"')
    expect(source).not.toContain('@click="startTtsFromParagraph(i)"')
  })

  it('splits voices by speaker only on the online path, and never blocks playback when annotation fails', async () => {
    const source = await readFile(new URL('./Reader.vue', import.meta.url), 'utf-8')
    // 只在在线语音且配了角色音色时才请求标注
    expect(source).toContain("if (ttsSource.value !== 'online' || !Object.keys(ttsRoleVoices.value).length) return")
    expect(source).toContain('window.api.ai.ttsRoles(')
    // 标注失败静默回退旁白：包在 try/catch 里，不阻断朗读
    expect(source).toContain('res = await window.api.ai.ttsRoles(bookId, chapter.id)')
    // 段落下标 → 音色：角色没配就交给主进程用旁白音色
    expect(source).toContain('voiceForParagraph: (index) => {')
    expect(source).toContain("voiceForSpeaker(speaker, ttsRoleVoices.value, ")
    // 播放前先备好角色，换章继续听书也重标
    expect(source).toContain('if (needsTtsRoles()) await ensureTtsRoles()')
    expect(source).toContain('synthesize: (requestId, text, voice) => window.api.tts.synthesize(requestId, text, voice)')
  })
})
