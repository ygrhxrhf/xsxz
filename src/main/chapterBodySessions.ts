import { createReadStream } from 'node:fs'
import { mkdtemp, open, rm, stat, readdir } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ChapterJsonStream } from './chapterJsonStream'

type Field = 'body' | 'bodyRaw'
type Version = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }
type Session = { owner?: number; dir: string; source: string; version: Version; fields: Record<Field, { file: FileHandle; length: number; present: boolean }>; touched: number }
const sessions = new Map<string, Session>()
const pending = new Map<string, AbortController>()
const prefix = 'spbf-chapter-v2-'
function pendingKey(owner: number, requestId: string): string { return `${owner}:${requestId}` }
export function beginChapterBodyOpen(owner: number, requestId: string): AbortController {
  const key = pendingKey(owner, requestId)
  if (pending.has(key)) throw new Error('章节打开请求编号重复')
  if (pending.size >= MAX_SESSIONS) throw new Error('章节读取会话已满')
  const controller = new AbortController()
  pending.set(key, controller)
  return controller
}
export function endChapterBodyOpen(owner: number, requestId: string, controller: AbortController): void {
  const key = pendingKey(owner, requestId)
  if (pending.get(key) === controller) pending.delete(key)
}
export function cancelChapterBodyOpen(owner: number, requestId: string): void { pending.get(pendingKey(owner, requestId))?.abort() }
export async function destroyChapterBodyOwner(owner: number): Promise<void> {
  for (const [key, controller] of pending) if (key.startsWith(`${owner}:`)) controller.abort()
  const owned = [...sessions].filter(([, session]) => session.owner === owner)
  for (const [id] of owned) sessions.delete(id)
  await Promise.allSettled(owned.map(([, session]) => destroy(session)))
}
/** Only delete our v2 directories whose owning process no longer exists. */
export async function cleanupDeadChapterBodyTemps(root = tmpdir()): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    const match = /^spbf-chapter-v2-([1-9][0-9]*)-[a-zA-Z0-9]{6}$/.exec(entry.name)
    if (!match || !entry.isDirectory() || entry.isSymbolicLink()) continue
    const pid = Number(match[1])
    if (!Number.isSafeInteger(pid) || pid > 2147483647 || pid === process.pid) continue
    try { process.kill(pid, 0); continue } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue
    }
    await rm(join(root, entry.name), { recursive: true, force: true })
  }
}
let building = 0
let activeReads = 0
const MAX_READS = 16
const MAX_SESSIONS = 8
const IDLE_MS = 5 * 60_000
const MAX_READ = 64 * 1024

function same(a: Version, b: Version): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs
}
async function destroy(session: Session): Promise<void> {
  await Promise.allSettled(Object.values(session.fields).map((x) => x.file.close()))
  await rm(session.dir, { recursive: true, force: true })
}
async function expire(): Promise<void> {
  const now = Date.now()
  const stale = [...sessions].filter(([, s]) => now - s.touched > IDLE_MS)
  for (const [id] of stale) sessions.delete(id)
  await Promise.all(stale.map(([, s]) => destroy(s)))
}

// Reclaim idle sessions even if no further IPC requests arrive.
const expiryTimer = setInterval(() => { void expire().catch(() => undefined) }, 60_000)
expiryTimer.unref()

/** Full-file validation and materialization; memory is bounded, temporary disk is not. */
export async function openChapterBodySession(source: string, owner?: number, signal?: AbortSignal): Promise<{ sessionId: string; bodyLength: number | null; bodyRawLength: number | null }> {
  await expire()
  if (sessions.size + building >= MAX_SESSIONS) throw new Error('章节读取会话已满')
  building++
  let dir = ''
  let input: FileHandle | undefined
  let body: FileHandle | undefined
  let bodyRaw: FileHandle | undefined
  try {
    signal?.throwIfAborted()
    input = await open(source, 'r')
    const version = await input.stat({ bigint: true })
    dir = await mkdtemp(join(tmpdir(), `${prefix}${process.pid}-`))
    body = await open(join(dir, 'body'), 'w+')
    bodyRaw = await open(join(dir, 'bodyRaw'), 'w+')
    const fields = { body: { file: body, length: 0, present: false }, bodyRaw: { file: bodyRaw, length: 0, present: false } }
    const parser = new ChapterJsonStream()
    signal?.throwIfAborted()
    const stream = createReadStream(source, { fd: input.fd, autoClose: false, highWaterMark: 64 * 1024, encoding: 'utf8', signal })
    for await (const chunk of stream) {
      signal?.throwIfAborted()
      for (const event of parser.push(chunk as string)) {
        signal?.throwIfAborted()
        const field = fields[event.field]
        if (event.reset) {
          await field.file.truncate(0)
          field.length = 0
          field.present = Boolean(event.string)
        }
        if (event.text) {
          const bytes = Buffer.from(event.text, 'utf16le')
          let written = 0
          while (written < bytes.length) {
            const result = await field.file.write(bytes, written, bytes.length - written, field.length * 2 + written)
            if (!result.bytesWritten) throw new Error('章节临时索引写入失败')
            written += result.bytesWritten
          }
          field.length += event.text.length
        }
      }
    }
    parser.finish()
    if (!same(version, await input.stat({ bigint: true })) || !same(version, await stat(source, { bigint: true }))) throw new Error('章节文件已变更，请重新打开')
    signal?.throwIfAborted()
    const id = randomUUID()
    sessions.set(id, { owner, dir, source, version, fields, touched: Date.now() })
    dir = ''; body = undefined; bodyRaw = undefined
    return { sessionId: id, bodyLength: fields.body.present ? fields.body.length : null, bodyRawLength: fields.bodyRaw.present ? fields.bodyRaw.length : null }
  } finally {
    building--
    await input?.close().catch(() => undefined)
    await body?.close().catch(() => undefined)
    await bodyRaw?.close().catch(() => undefined)
    if (dir) await rm(dir, { recursive: true, force: true })
  }
}

export async function readChapterBodySession(sessionId: string, field: Field, offset: number, length: number, owner?: number): Promise<{ text: string; offset: number; nextOffset: number; totalLength: number }> {
  if (typeof sessionId !== 'string' || (field !== 'body' && field !== 'bodyRaw') || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > MAX_READ) throw new Error('章节读取参数无效')
  if (activeReads >= MAX_READS) throw new Error('章节并发读取已满')
  activeReads++
  try {
  const session = sessions.get(sessionId)
  if (!session || Date.now() - session.touched > IDLE_MS) { await closeChapterBodySession(sessionId, owner); throw new Error('章节读取会话不存在或已过期') }
  if (session.owner !== owner) throw new Error('章节读取会话不存在或无权访问')
  session.touched = Date.now()
  let current: Version
  try { current = await stat(session.source, { bigint: true }) } catch { await closeChapterBodySession(sessionId, owner); throw new Error('章节文件已变更，请重新打开') }
  if (!same(session.version, current)) { await closeChapterBodySession(sessionId, owner); throw new Error('章节文件已变更，请重新打开') }
  const value = session.fields[field]
  if (!value.present) throw new Error('章节字段不存在或不是字符串')
  if (offset > value.length) throw new Error('章节读取偏移超出范围')
  const size = Math.min(length, value.length - offset)
  const buffer = Buffer.alloc(size * 2)
  let count = 0
  while (count < buffer.length) {
    const read = await value.file.read(buffer, count, buffer.length - count, offset * 2 + count)
    if (!read.bytesRead) throw new Error('章节临时索引读取失败')
    count += read.bytesRead
  }
  try { current = await stat(session.source, { bigint: true }) } catch { await closeChapterBodySession(sessionId, owner); throw new Error('章节文件已变更，请重新打开') }
  if (!same(session.version, current)) { await closeChapterBodySession(sessionId, owner); throw new Error('章节文件已变更，请重新打开') }
  if (sessions.get(sessionId) !== session) throw new Error('章节读取会话已关闭')
  return { text: buffer.toString('utf16le'), offset, nextOffset: offset + size, totalLength: value.length }
  } finally { activeReads-- }
}
export async function closeChapterBodySession(sessionId: string, owner?: number): Promise<void> {
  if (typeof sessionId !== 'string') throw new Error('章节读取参数无效')
  const session = sessions.get(sessionId)
  if (!session) return
  if (session.owner !== owner) throw new Error('章节读取会话不存在或无权访问')
  sessions.delete(sessionId)
  await destroy(session)
}
