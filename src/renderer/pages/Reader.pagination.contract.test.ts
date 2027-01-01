import { readFile } from 'node:fs/promises'
import { readerSurface } from '../testSupport/readerSurface'
import { describe, expect, it } from 'vitest'

const EXISTING_API_CHANNELS = new Set([
  'window.api.annotations.add',
  'window.api.annotations.list',
  'window.api.annotations.remove',
  'window.api.annotations.update',
  'window.api.ai.cancel',
  'window.api.ai.test',
  'window.api.ai.onExternalSources',
  'window.api.ai.onSpoilerRequest',
  'window.api.ai.onSpoilerResolved',
  'window.api.ai.respondSpoilerAccess',
  'window.api.ai.getSpoilerPolicy',
  'window.api.ai.setSpoilerPolicy',
  'window.api.ima.testConnection',
  'window.api.ima.listKnowledgeBases',
  'window.api.craft.status',
  'window.api.mcp.testConnection',
  'window.api.mcp.listTools',
  'window.api.mcp.disconnect',
  'window.api.ai.listModels',
  'window.api.ai.listThreads',
  'window.api.ai.agentChat',
  'window.api.ai.createThread',
  'window.api.ai.deleteThread',
  'window.api.ai.explainText',
  'window.api.ai.generalChat',
  'window.api.ai.replaceChat',
  'window.api.ai.chapterFinished',
  'window.api.ai.findScenes',
  'window.api.ai.generateResumeCard',
  'window.api.ai.chapterNote',
  'window.api.ai.chapterNotes',
  'window.api.ai.chatStream',
  'window.api.ai.clean',
  'window.api.ai.clearChat',
  'window.api.ai.followRetry',
  'window.api.ai.followSet',
  'window.api.ai.getChat',
  'window.api.ai.getMemory',
  'window.api.ai.getMindmap',
  'window.api.ai.generateMindmap',
  'window.api.ai.getMaterialCoverage',
  'window.api.ai.getUsage',
  'window.api.ai.getSummaries',
  'window.api.ai.markMemoryInaccurate',
  'window.api.ai.onBudget',
  'window.api.ai.onChunk',
  'window.api.ai.onDone',
  'window.api.ai.resumeCard',
  'window.api.ai.semanticIndexSet',
  'window.api.ai.semanticIndexStatus',
  'window.api.ai.onStage',
  'window.api.ai.rebuildMemory',
  'window.api.ai.rebuildMemoryFrom',
  'window.api.ai.correctCharacterAliases',
  'window.api.ai.correctMemorySummary',
  'window.api.ai.retrySave',
  'window.api.ai.saveChapterNote',
  'window.api.ai.storySoFar',
  'window.api.ai.summarizeChapter',
  'window.api.ai.timeline',
  'window.api.ai.translateStream',
  'window.api.ai.updateMemory',
  'window.api.download.onProgress',
  'window.api.download.cancel',
  'window.api.download.retryFailed',
  'window.api.library.confirmLegacyReadRange',
  'window.api.library.get',
  'window.api.library.getReadFrontier',
  'window.api.library.markReadFrontier',
  'window.api.library.readBookStats',
  'window.api.library.getReadingStats',
  'window.api.library.pickReaderAsset',
  'window.api.library.readChapter',
  'window.api.library.searchInBook',
  'window.api.library.setProgress',
  'window.api.library.updateChapterBody',
  'window.api.ai.ttsRoles',
  'window.api.settings.get',
  'window.api.dialog.openDirectory',
  'window.api.dialog.saveImage',
  'window.api.annotations.exportMarkdown',
  'window.api.settings.set',
  'window.api.tts',
  'window.api.tts.synthesize',
  'window.api.tts.cancel',
  'window.api.tts.onMediaKey',
  'window.api.tts.setMediaKeys',
])

describe('Reader P3.3 visual pagination wrap-up', () => {
  it('wires readerPager helpers into the screen-page path and keeps scroll paging', async () => {
    const source = await readerSurface()
    expect(source).toContain("from './readerPager'")
    expect(source).toContain('visualPageCount')
    expect(source).toContain('adjacentVisualPage')
    expect(source).toContain('scrollTopForVisualPage')
    // 经典分页现在交给实际页表舞台，页码由 sheet 页脚显示。
    expect(source).toContain("isClassic.value && readingMode.value === 'screen'")
    expect(source).toContain(':variant="isRealBook ? \'book\' : \'sheet\'"')
    expect(source).toContain('realBookStageRef')
    expect(source).toContain("readingMode.value === 'screen'")
    expect(source).toContain('el.scrollTo({ top: scrollTopForVisualPage')
    expect(source).toContain('direction * axis.viewport * 0.9')
    expect(source).toContain('reader-page-indicator')
    expect(source).toContain('@update:page="onRealBookPage"')
    expect(source).toContain('chapterScrollRatio(axis.position, axis.extent, axis.viewport)')
  })

  it('does not use html, css columns, ipcRenderer, or unlisted window.api channels', async () => {
    const source = await readerSurface()
    expect(source).not.toContain('v-html')
    expect(source).not.toContain('column-count')
    expect(source).not.toMatch(/(?<![-\w])columns\s*:/)
    expect(source).not.toContain('ipcRenderer')
    const used = [...source.matchAll(/window\.api\.[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)?/g)].map((m) => m[0])
    expect(used).toContain('window.api.library.setProgress')
    for (const channel of used) {
      expect(EXISTING_API_CHANNELS.has(channel), channel).toBe(true)
    }
  })
})
