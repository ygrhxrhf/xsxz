import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile, rename, readdir, mkdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openChapterBodySession, readChapterBodySession, closeChapterBodySession, cleanupDeadChapterBodyTemps, destroyChapterBodyOwner } from './chapterBodySessions'
import { ChapterJsonStream } from './chapterJsonStream'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))) })
async function fixture(raw: string) {
  const dir = await mkdtemp(join(tmpdir(), 'spbf-test-')); dirs.push(dir)
  const file = join(dir, 'chapter.json'); await writeFile(file, raw)
  return { dir, file }
}

describe('bounded chapter body sessions', () => {
  it('matches JSON.parse for long strings, escaped keys, duplicates, CR and UTF-16 offsets', async () => {
    const raw = '{"body":"old","ignored":"' + 'x'.repeat(180000) + '","bodyRaw":"raw\\r\\n😀","bo\\u0064y":"' + ('中😀\\r\\n\\uD800').repeat(15000) + '","nested":{"body":"ignored"}}'
    const obj = JSON.parse(raw)
    const expected = obj.body.replace(/\r\n?/g, '\n')
    const { file } = await fixture(raw)
    const opened = await openChapterBodySession(file)
    try {
      expect(opened.bodyLength).toBe(expected.length)
      expect(opened.bodyRawLength).toBe(obj.bodyRaw.replace(/\r\n?/g, '\n').length)
      let text = ''
      for (let offset = 0; offset < expected.length; offset += 4093) text += (await readChapterBodySession(opened.sessionId, 'body', offset, 4093)).text
      expect(text).toBe(expected)
      await expect(readChapterBodySession(opened.sessionId, 'body', 0, 65537)).rejects.toThrow()
    } finally { await closeChapterBodySession(opened.sessionId) }
  })
  it('validates entire JSON, duplicate non-strings and nesting', async () => {
    for (const raw of ['{"body":"abc"}x', '{"body":"ok",}', '{"body":01}', '{"body":"unterminated}', '{"a":[true,false,null,-12.3e+4]} trailing']) {
      const { file } = await fixture(raw)
      await expect(openChapterBodySession(file)).rejects.toThrow()
    }
    const { file } = await fixture('{"body":"abc","body":null,"bodyRaw":"x"}')
    const s = await openChapterBodySession(file)
    expect(s.bodyLength).toBeNull()
    await expect(readChapterBodySession(s.sessionId, 'body', 0, 1)).rejects.toThrow()
    await closeChapterBodySession(s.sessionId)
  })
  it('handles UTF-8 split at the disk block edge and long bodyRaw', async () => {
    const raw = '{"pad":"' + 'a'.repeat(65527) + '😀","body":"x","bodyRaw":"' + ('😀\\r\\n中').repeat(30000) + '"}'
    const { file } = await fixture(raw)
    const session = await openChapterBodySession(file)
    try {
      const expected = JSON.parse(raw).bodyRaw.replace(/\r\n?/g, '\n')
      expect(session.bodyRawLength).toBe(expected.length)
      let actual = ''
      for (let i = 0; i < expected.length; i += 8191) actual += (await readChapterBodySession(session.sessionId, 'bodyRaw', i, 8191)).text
      expect(actual).toBe(expected)
    } finally { await closeChapterBodySession(session.sessionId) }
  })
  it('caps simultaneous sessions and rejects access after close', async () => {
    const { file } = await fixture('{"body":"abc"}')
    const all = []
    try {
      for (let i = 0; i < 8; i++) all.push(await openChapterBodySession(file))
      await expect(openChapterBodySession(file)).rejects.toThrow(/会话已满/)
      await closeChapterBodySession(all[0].sessionId)
      await expect(readChapterBodySession(all[0].sessionId, 'body', 0, 1)).rejects.toThrow()
    } finally { await Promise.all(all.map((s) => closeChapterBodySession(s.sessionId))) }
  })
  it('rejects changed and replaced sources', async () => {
    const { dir, file } = await fixture('{"body":"abc"}')
    const s = await openChapterBodySession(file)
    await writeFile(join(dir, 'next'), '{"body":"xyz"}')
    await rename(join(dir, 'next'), file)
    await expect(readChapterBodySession(s.sessionId, 'body', 0, 1)).rejects.toThrow(/变更/)
  })
  it('cleans temporary files on close and malformed input', async () => {
    const before = new Set(await readdir(tmpdir()))
    const { file } = await fixture('{"body":"hello"}')
    const s = await openChapterBodySession(file)
    const created = (await readdir(tmpdir())).filter((name) => name.startsWith('spbf-chapter-') && !before.has(name))
    expect(created.length).toBe(1)
    await closeChapterBodySession(s.sessionId)
    expect((await readdir(tmpdir())).includes(created[0])).toBe(false)
    await writeFile(file, '{"body":"broken')
    await expect(openChapterBodySession(file)).rejects.toThrow()
    expect((await readdir(tmpdir())).filter((name) => name.startsWith('spbf-chapter-') && !before.has(name))).toEqual([])
  })
  it('aborts an in-progress scan and removes temporary files', async () => {
    const { file } = await fixture('{"body":"' + 'x'.repeat(8 * 1024 * 1024) + '"}')
    const before = new Set(await readdir(tmpdir()))
    const controller = new AbortController()
    const opening = openChapterBodySession(file, 567, controller.signal)
    setTimeout(() => controller.abort(), 5)
    await expect(opening).rejects.toThrow()
    expect((await readdir(tmpdir())).filter((name) => name.startsWith(`spbf-chapter-v2-${process.pid}-`) && !before.has(name))).toEqual([])
  })
  it('destroys all sessions owned by a closed window', async () => {
    const { file } = await fixture('{"body":"x"}')
    const session = await openChapterBodySession(file, 987)
    await destroyChapterBodyOwner(987)
    await expect(readChapterBodySession(session.sessionId, 'body', 0, 1, 987)).rejects.toThrow()
  })
  it('only cleans dead-process temporary directories, never symlinks or live processes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'spbf-cleanup-test-')); dirs.push(root)
    const dead = 'spbf-chapter-v2-2147483647-Abc123'
    const live = `spbf-chapter-v2-${process.pid}-Abc123`
    const link = 'spbf-chapter-v2-2147483646-Abc123'
    const outside = await mkdtemp(join(tmpdir(), 'spbf-outside-')); dirs.push(outside)
    await mkdir(join(root, dead)); await mkdir(join(root, live)); await symlink(outside, join(root, link), 'dir')
    await writeFile(join(outside, 'keep'), 'safe')
    await cleanupDeadChapterBodyTemps(root)
    expect(await readdir(root)).toEqual(expect.arrayContaining([live, link]))
    expect(await readdir(root)).not.toContain(dead)
    expect(await readdir(outside)).toContain('keep')
  })
  it('does not return a chunk after a concurrent close', async () => {
    const { file } = await fixture('{"body":"hello"}')
    const s = await openChapterBodySession(file)
    const pending = readChapterBodySession(s.sessionId, 'body', 0, 5)
    const closed = closeChapterBodySession(s.sessionId)
    await expect(pending).rejects.toThrow()
    await closed
  })
  it('decodes invalid UTF-8 like the legacy Node decoder', async () => {
    const { file } = await fixture('{}')
    await writeFile(file, Buffer.concat([Buffer.from('{"body":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}')]))
    const s = await openChapterBodySession(file)
    try { expect((await readChapterBodySession(s.sessionId, 'body', 0, 10)).text).toBe('\ufffd(') }
    finally { await closeChapterBodySession(s.sessionId) }
  })
  it('handles multi-megabyte body without whole-body reads', async () => {
    const { file } = await fixture('{"body":"' + 'x'.repeat(8 * 1024 * 1024) + '"}')
    const s = await openChapterBodySession(file)
    try {
      expect(s.bodyLength).toBe(8 * 1024 * 1024)
      expect((await readChapterBodySession(s.sessionId, 'body', s.bodyLength! - 5, 5)).text).toBe('xxxxx')
    } finally { await closeChapterBodySession(s.sessionId) }
  }, 30000)
  it('enforces key and nesting limits', () => {
    expect(() => new ChapterJsonStream().push('{"' + 'x'.repeat(4097) + '":0}')).toThrow(/4096/)
    expect(() => new ChapterJsonStream().push('{"x":' + '['.repeat(128))).toThrow(/128/)
  })
  it('handles all split positions for JSON grammar', () => {
    const raw = '{"body":"a\\r\\n😀","x":[{},-0.25e-2,true,false,null,"\\u1234"]}'
    for (let i = 0; i <= raw.length; i++) {
      const parser = new ChapterJsonStream()
      const events = [...parser.push(raw.slice(0, i)), ...parser.push(raw.slice(i))]
      parser.finish()
      expect(events.filter((x) => x.field === 'body').map((x) => x.text ?? '').join('')).toBe('a\n😀')
    }
  })
})
