import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RENDERER_STORAGE_KEYS } from './storageKeys'

const RENDERER_DIR = join(__dirname)
const DOC = join(__dirname, '../../docs/renderer-local-state.md')

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules') continue
      sources(full, out)
    } else if (/\.(ts|vue)$/.test(name) && !/\.test\.ts$/.test(name) && name !== 'storageKeys.ts') {
      out.push(full)
    }
  }
  return out
}

describe('渲染端 localStorage 键清单', () => {
  it('键值互不重复', () => {
    expect(new Set(RENDERER_STORAGE_KEYS).size).toBe(RENDERER_STORAGE_KEYS.length)
  })

  it('每个键都落在三族已知前缀里', () => {
    const stray = RENDERER_STORAGE_KEYS.filter((key) => !/^(spbf|spore|xsxz)[.:]/.test(key))
    expect(stray).toEqual([])
  })

  it('清单之外没有第二份键字面量', () => {
    const offenders: string[] = []
    for (const file of sources(RENDERER_DIR)) {
      const text = readFileSync(file, 'utf-8')
      const inline = /localStorage\s*\.\s*(?:getItem|setItem|removeItem)\s*\(\s*['"]([^'"]+)['"]/g
      const defined = /(?:const|let|var)\s+\w*(?:KEY|key)\w*\s*=\s*['"]((?:spbf|spore|xsxz)[.:][^'"]*)['"]/g
      for (const pattern of [inline, defined]) {
        for (const match of text.matchAll(pattern)) {
          offenders.push(`${file.slice(RENDERER_DIR.length + 1)} → ${match[1]}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('文档登记了每一个键', () => {
    const doc = readFileSync(DOC, 'utf-8')
    const missing = RENDERER_STORAGE_KEYS.filter((key) => !doc.includes(`\`${key}\``))
    expect(missing).toEqual([])
  })
})
