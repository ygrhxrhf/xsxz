import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NOVEL_SESSION_PARTITION } from '../shared/session'

const MAIN_DIR = join(__dirname)

function mainSources(): string[] {
  return readdirSync(MAIN_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => name)
}

describe('会话分区名单点化', () => {
  it('常量就是浏览/下载共用的那一个分区', () => {
    // 改这个值等于换掉全部登录态与 Cookie：线上必须仍是 persist:novel。
    expect(NOVEL_SESSION_PARTITION).toBe('persist:novel')
  })

  it('主进程里没有第二份字面量', () => {
    const offenders = mainSources().filter((name) => {
      const text = readFileSync(join(MAIN_DIR, name), 'utf-8')
      return /['"]persist:novel['"]/.test(text)
    })
    expect(offenders).toEqual([])
  })
})
