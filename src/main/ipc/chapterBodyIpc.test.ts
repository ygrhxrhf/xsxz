import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'

const state = vi.hoisted(() => ({ path: '', gate: undefined as Promise<void> | undefined }))
vi.mock('electron', () => ({ dialog: {} }))
vi.mock('../library', () => ({ chapterBodySourcePath: async () => { await state.gate; return state.path }, setBookMutationGate: () => {} }))
vi.mock('../readFrontier', () => ({}))
vi.mock('../search', () => ({}))
vi.mock('../importTxt', () => ({}))
vi.mock('../coverImage', () => ({}))
vi.mock('../importEpub', () => ({}))
vi.mock('../quality', () => ({}))
vi.mock('../exportBook', () => ({}))
vi.mock('../readingStats', () => ({}))
vi.mock('../settings', () => ({}))
vi.mock('../libraryMaintenance', () => ({}))
vi.mock('../semanticSearch', () => ({}))
vi.mock('../aiEvidenceIndex', () => ({}))
import { registerLibraryIpc } from './libraryIpc'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))) })
describe('chapter body IPC', () => {
  it('cancels an owner request while resolving its source and on sender destruction', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'spbf-ipc-')); dirs.push(dir)
    state.path = join(dir, 'chapter.json'); await writeFile(state.path, '{"body":"x"}')
    const handlers = new Map<string, (...args: any[]) => any>()
    registerLibraryIpc((channel, fn) => handlers.set(channel, fn), {} as never)
    const sender = Object.assign(new EventEmitter(), { id: 23, isDestroyed: () => false })
    const other = Object.assign(new EventEmitter(), { id: 24, isDestroyed: () => false })
    const open = handlers.get('library.openChapterBody')!
    const cancel = handlers.get('library.cancelChapterBodyOpen')!
    let release!: () => void
    state.gate = new Promise<void>((resolve) => { release = resolve })
    const pending = open({ sender }, { bookId: 'book', chapterId: 'ch', requestId: 'req1' })
    await cancel({ sender: other }, { requestId: 'req1' })
    await cancel({ sender }, { requestId: 'req1' })
    expect(await pending).toMatchObject({ ok: false })
    release()
    state.gate = new Promise<void>((resolve) => { release = resolve })
    const pending2 = open({ sender }, { bookId: 'book', chapterId: 'ch', requestId: 'req2' })
    sender.emit('destroyed')
    expect(await pending2).toMatchObject({ ok: false })
    release()
    state.gate = undefined
  })
  it('opens, reads, closes and reports errors through the registered handlers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'spbf-ipc-')); dirs.push(dir)
    state.path = join(dir, 'chapter.json')
    await writeFile(state.path, JSON.stringify({ body: '中\r\n😀', bodyRaw: '原文' }))
    const handlers = new Map<string, (...args: any[]) => any>()
    registerLibraryIpc((channel, fn) => handlers.set(channel, fn), {} as never)
    const event = { sender: Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false }) }
    const other = { sender: Object.assign(new EventEmitter(), { id: 2, isDestroyed: () => false }) }
    const open = handlers.get('library.openChapterBody')!
    const read = handlers.get('library.readChapterBodyChunk')!
    const close = handlers.get('library.closeChapterBody')!
    const session = await open(event, { bookId: 'book', chapterId: 'chapter' })
    expect(session).toMatchObject({ ok: true, bodyLength: 4, bodyRawLength: 2 })
    expect(await read(event, { sessionId: session.sessionId, field: 'body', offset: 0, length: 10 })).toMatchObject({ ok: true, text: '中\n😀', nextOffset: 4 })
    expect(await read(event, { sessionId: session.sessionId, field: 'body', offset: 0, length: 65537 })).toMatchObject({ ok: false })
    expect(await read(other, { sessionId: session.sessionId, field: 'body', offset: 0, length: 1 })).toMatchObject({ ok: false })
    expect(await close(other, { sessionId: session.sessionId })).toMatchObject({ ok: false })
    expect(await open(event, { bookId: '../outside', chapterId: 'x' })).toMatchObject({ ok: false })
    expect(await close(event, { sessionId: session.sessionId })).toEqual({ ok: true })
    expect(await read(event, { sessionId: session.sessionId, field: 'body', offset: 0, length: 1 })).toMatchObject({ ok: false })
    await writeFile(state.path, '{"body":"truncated"')
    expect(await open(event, { bookId: 'book', chapterId: 'chapter' })).toMatchObject({ ok: false })
  })
})
