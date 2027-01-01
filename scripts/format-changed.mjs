// 只对「这次改动涉及的文件」跑 Prettier 检查。
//
// 为什么不是全仓检查：仓库存量样式与 Prettier 输出不一致（480 个文件），一次性全量重排
// 会把评审和并行分支一起冲掉。所以门是**别把格式搞得更差**，不是「全仓立刻合规」：
//   - 新增文件：必须已经合规；
//   - 改动文件：基线版本就不合规的（历史债）放行，基线合规而这次改脏的拦下。
// 想一次性收齐存量就自己跑 `npm run format`。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'

const EXTENSIONS = /\.(ts|vue|mjs|cjs|js|json|md|yml|yaml|css|html)$/
const IGNORED =
  /^(node_modules|out|release|third_party|fixtures|resources|build|cancri-covers|\.multi-agent|\.tmp-agent)\//
const SKIP = new Set(['package-lock.json', 'THIRD-PARTY-NOTICES.md']) // 生成文件，格式由生成脚本决定
const PRETTIER = 'node_modules/prettier/bin/prettier.cjs'

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' })
}

function baseRef() {
  const explicit = process.env.FORMAT_BASE?.trim()
  if (explicit) return explicit
  const ciBase = process.env.GITHUB_BASE_REF?.trim()
  if (ciBase) return `origin/${ciBase}`
  return 'origin/master'
}

/** 返回 prettier 认为不合规的文件；调用失败（语法错误等）也算不合规。 */
function prettierDirty(paths) {
  if (paths.length === 0) return []
  try {
    const out = execFileSync(process.execPath, [PRETTIER, '--list-different', ...paths], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return out
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  } catch (error) {
    const out = String(error.stdout ?? '')
    const listed = out
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    return listed.length > 0 ? listed : paths
  }
}

let base
try {
  base = baseRef()
  git(['rev-parse', '--verify', base])
} catch {
  console.log(`跳过：找不到比对基线 ${baseRef()}（离线或首次克隆），本次不做格式检查`)
  process.exit(0)
}

const mergeBase = git(['merge-base', 'HEAD', base]).trim()
// 已提交改动（mergeBase..HEAD）+ 工作区改动 + 未跟踪文件：本地顺手跑时也要覆盖到。
const listed = [
  ...git(['diff', '--name-only', '--diff-filter=d', mergeBase, 'HEAD']).split('\n'),
  ...git(['diff', '--name-only', '--diff-filter=d', mergeBase]).split('\n'),
  ...git(['ls-files', '--others', '--exclude-standard']).split('\n'),
]
const seen = new Set()
const changed = listed
  .map((line) => line.trim())
  .filter(Boolean)
  .filter((path) => EXTENSIONS.test(path) && !IGNORED.test(path) && !SKIP.has(path))
  .filter((path) => !seen.has(path) && seen.add(path))
  .filter((path) => existsSync(path))

if (changed.length === 0) {
  console.log('没有需要检查格式的改动文件')
  process.exit(0)
}

const dirty = prettierDirty(changed)
if (dirty.length === 0) {
  console.log(`格式检查通过：${changed.length} 个改动文件`)
  process.exit(0)
}

const scratch = mkdtempSync(join(tmpdir(), 'spbf-format-'))
const offenders = []
let tolerated = 0
try {
  for (const file of dirty) {
    let baseText = null
    try {
      baseText = git(['show', `${mergeBase}:${file}`])
    } catch {
      baseText = null
    }
    if (baseText === null) {
      offenders.push(file)
      continue
    }
    const probe = join(scratch, `probe${extname(file)}`)
    writeFileSync(probe, baseText)
    if (prettierDirty([probe]).length > 0) {
      tolerated += 1
    } else {
      offenders.push(file)
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}

if (tolerated > 0) {
  console.log(`放行 ${tolerated} 个基线本就不合规的历史文件（本次改动没有让它更糟）`)
}
if (offenders.length === 0) {
  console.log(`格式检查通过：${changed.length} 个改动文件`)
  process.exit(0)
}
console.error(`\n这些文件格式不合规：\n${offenders.map((file) => `  ${file}`).join('\n')}`)
console.error('\n跑 `npx prettier --write <上面的文件>` 后重新提交。')
process.exit(1)
