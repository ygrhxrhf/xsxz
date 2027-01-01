// plan:status 分层门禁：历史归档未勾项不让退出码永久非 0，
// 当前计划未勾、漏标分层、脏工作区仍必须非 0。
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { parsePlan, runPlanStatus } from './plan-status.mjs'

const roots = []

function makeRoot(plans) {
  const root = mkdtempSync(join(tmpdir(), 'spbf-plan-status-'))
  roots.push(root)
  const planDir = join(root, '.multi-agent', 'plan')
  mkdirSync(planDir, { recursive: true })
  for (const [file, text] of Object.entries(plans)) {
    mkdirSync(dirname(join(planDir, file)), { recursive: true })
    writeFileSync(join(planDir, file), text)
  }
  return root
}

function run(root, options = {}) {
  const lines = []
  const code = runPlanStatus({ root, log: (line) => lines.push(line), gitStatus: () => '', ...options })
  return { code, output: lines.join('\n') }
}

const currentDone = '# 当前任务\n\n> 计划分层：当前\n\n- [x] 1. 做完\n'
const currentOpen = '# 当前任务\n\n> 计划分层：当前\n\n- [x] 1. 做完\n- [ ] 2. 还没做\n'
const archivedOpen = '# 旧任务\n\n> 计划分层：历史归档\n\n- [x] 1. 做完\n- [ ] 2. 过时未勾项\n'

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('parsePlan', () => {
  it('识别当前/历史归档标记（可带括注）与未勾项', () => {
    expect(parsePlan('a.md', currentOpen)).toMatchObject({ tier: 'current', error: null, open: ['- [ ] 2. 还没做'] })
    const archived = parsePlan('b.md', '# 旧\n\n> 计划分层：历史归档（已被新计划取代）\n\n  * [ ] 子项\n')
    expect(archived).toMatchObject({ tier: 'archived', error: null, open: ['* [ ] 子项'] })
  })

  it('漏标、标错、重复标都判分层问题，不静默归档', () => {
    expect(parsePlan('a.md', '# 没标\n\n- [x] 1. 做完\n').error).toContain('未标注分层')
    expect(parsePlan('a.md', '# 标错\n\n> 计划分层：以后再说\n\n- [ ] 1. 待办\n').error).toContain('无法识别')
    const duplicated = '# 重复\n\n> 计划分层：当前\n\n> 计划分层：历史归档\n\n- [ ] 1. 待办\n'
    expect(parsePlan('a.md', duplicated).error).toContain('重复')
  })
})

describe('runPlanStatus 分层退出码', () => {
  it('历史归档有未勾项、当前计划已完成、工作区干净 → 0，历史项只汇总不展开', () => {
    const { code, output } = run(makeRoot({ 'now.md': currentDone, 'old.md': archivedOpen }))
    expect(code).toBe(0)
    expect(output).toContain('当前计划（1 份）')
    expect(output).toContain('完成：.multi-agent/plan/now.md')
    expect(output).toContain('历史归档（1 份）')
    expect(output).toContain('含未完成历史项 1 份 / 1 项')
    expect(output).not.toContain('过时未勾项')
    expect(output).toContain('可以收工')
  })

  it('--all 展开历史未完成明细，但仍不计门禁', () => {
    const { code, output } = run(makeRoot({ 'now.md': currentDone, 'old.md': archivedOpen }), { all: true })
    expect(code).toBe(0)
    expect(output).toContain('历史未完成 1 项：.multi-agent/plan/old.md')
    expect(output).toContain('过时未勾项')
  })

  it('当前计划未勾 → 非 0，且只数当前项不数历史项', () => {
    const { code, output } = run(makeRoot({ 'now.md': currentOpen, 'old.md': archivedOpen }))
    expect(code).toBe(1)
    expect(output).toContain('未完成 1 项：.multi-agent/plan/now.md')
    expect(output).toContain('还不能收工：1 项待处理（当前计划未完成 1 项）')
  })

  it('多份当前计划只要一份未勾就非 0', () => {
    const { code } = run(makeRoot({ 'a.md': currentDone, 'b.md': currentOpen, 'old.md': archivedOpen }))
    expect(code).toBe(1)
  })

  it('未标注分层的计划即使全勾也非 0（防新计划漏标被藏）', () => {
    const { code, output } = run(makeRoot({ 'now.md': currentDone, 'forgot.md': '# 漏标\n\n- [x] 1. 做完\n' }))
    expect(code).toBe(1)
    expect(output).toContain('分层有问题（1 份）')
    expect(output).toContain('forgot.md')
  })

  it('TEMPLATE.md 不参与分层（模板里的示例未勾项不算）', () => {
    const { code } = run(makeRoot({ 'TEMPLATE.md': '# 模板\n\n- [ ] 示例\n', 'now.md': currentDone }))
    expect(code).toBe(0)
  })

  it('零当前计划判失败：全部归档不算收工', () => {
    const { code, output } = run(makeRoot({ 'old.md': archivedOpen }))
    expect(code).toBe(1)
    expect(output).toContain('无当前计划')
  })

  it('子目录与大写扩展名的计划也扫描，漏标照样失败', () => {
    const { code, output } = run(
      makeRoot({
        'now.md': currentDone,
        'sub/deep.MD': '# 子目录漏标\n\n- [ ] 1. 待办\n',
        'sub/TEMPLATE.md': '# 模板\n\n- [ ] 示例\n',
      }),
    )
    expect(code).toBe(1)
    expect(output).toContain('sub/deep.MD')
  })

  it('子目录里的当前计划未勾计入门禁', () => {
    const { code, output } = run(makeRoot({ 'sub/now.Md': currentOpen, 'old.md': archivedOpen }))
    expect(code).toBe(1)
    expect(output).toContain('未完成 1 项：.multi-agent/plan/sub/now.Md')
  })

  it('脏工作区仍非 0；未跟踪文件只在 --strict 下非 0', () => {
    const root = makeRoot({ 'now.md': currentDone, 'old.md': archivedOpen })
    expect(run(root, { gitStatus: () => ' M src/main/index.ts\n' }).code).toBe(1)
    expect(run(root, { gitStatus: () => '?? scratch.txt\n' }).code).toBe(0)
    expect(run(root, { gitStatus: () => '?? scratch.txt\n', strict: true }).code).toBe(1)
  })
})

describe('仓库内计划分层', () => {
  it('每份真实计划都有唯一合法分层标记', () => {
    const planDir = join(dirname(dirname(fileURLToPath(import.meta.url))), '.multi-agent', 'plan')
    const files = []
    const walk = (dir, prefix) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name}/`)
        else if (/\.md$/i.test(entry.name) && entry.name.toUpperCase() !== 'TEMPLATE.MD')
          files.push(prefix + entry.name)
      }
    }
    walk(planDir, '')
    expect(files.length).toBeGreaterThan(0)
    const broken = files
      .map((file) => parsePlan(file, readFileSync(join(planDir, file), 'utf8')))
      .filter((plan) => plan.error !== null)
      .map((plan) => `${plan.file}：${plan.error}`)
    expect(broken).toEqual([])
  })
})
