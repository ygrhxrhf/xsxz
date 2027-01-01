// 收尾自检：当前计划项是否真的做完 + 工作区是否干净。
//
// 用法：
//   npm run plan:status             # 只把未提交的已跟踪文件算失败
//   npm run plan:status -- --strict # 未跟踪文件也算失败
//   npm run plan:status -- --all    # 展开历史归档计划的未完成项明细
//
// 分层：每份计划（TEMPLATE.md 除外）必须在标题下标一处分层标记：
//   > 计划分层：当前        未勾项计入收工门禁，退出码非 0
//   > 计划分层：历史归档    未勾项只作历史记录汇总展示，不计门禁、不删记录
// 没标、标错或标多处都算失败：新计划不能靠漏标被静默藏进历史层。
// 计划做完或被取代时，把标记从「当前」改成「历史归档」。
//
// 为什么存在：模型经常在 turn 边界停下，而「完成」不能靠自述。
// 判据只有两条：当前计划里的勾都有命令证据、工作区没有半成品改动。
// 历史计划里过时未勾项（早已合并的推送项、被取代的方案）不再让它永久红。
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { relative, sep } from 'node:path'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MARKER_PREFIX = /^>\s*计划分层：/
const MARKER = /^>\s*计划分层：(当前|历史归档)(?:\s*[（(].*[）)])?\s*$/
const OPEN_ITEM = /^\s*[-*] \[ \]/
const MARKER_HINT = '标题下加一行 `> 计划分层：当前` 或 `> 计划分层：历史归档`（只能一处）'

/** 解析一份计划：分层标记（当前/历史归档）与未勾项。标记有问题时 tier 为 null、error 说明原因。 */
export function parsePlan(file, text) {
  const lines = text.split(/\r?\n/)
  const markers = lines.filter((line) => MARKER_PREFIX.test(line.trim()))
  const open = lines.filter((line) => OPEN_ITEM.test(line)).map((line) => line.trim())
  let tier = null
  let error = null
  if (markers.length === 0) {
    error = `未标注分层：${MARKER_HINT}`
  } else if (markers.length > 1) {
    error = `分层标记重复 ${markers.length} 处：${MARKER_HINT}`
  } else {
    const matched = markers[0].trim().match(MARKER)
    if (matched) tier = matched[1] === '当前' ? 'current' : 'archived'
    else error = `分层标记无法识别「${markers[0].trim()}」：${MARKER_HINT}`
  }
  return { file, tier, error, open }
}

function defaultGitStatus(root) {
  return execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
}

/**
 * 跑一遍分层自检并返回退出码（0 可收工 / 1 还不能）。
 * gitStatus 可注入（返回 `git status --porcelain` 文本），供测试构造干净/脏工作区。
 */
export function runPlanStatus({ root, strict = false, all = false, log = console.log, gitStatus = defaultGitStatus }) {
  const planDir = join(root, '.multi-agent', 'plan')
  let currentOpen = 0
  let tierProblems = 0
  let workspaceProblems = 0

  if (!existsSync(planDir)) {
    tierProblems += 1
    log('没有 .multi-agent/plan/ 目录')
  } else {
    // 递归扫描子目录、扩展名大小写不敏感：计划放进子目录或写成 .MD
    // 不能绕过分层门禁。TEMPLATE.md（任意大小写、任意层级）除外。
    const files = []
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const child = join(dir, entry.name)
        if (entry.isDirectory()) walk(child)
        else if (/\.md$/i.test(entry.name) && entry.name.toUpperCase() !== 'TEMPLATE.MD') {
          files.push(relative(planDir, child).split(sep).join('/'))
        }
      }
    }
    walk(planDir)
    files.sort()
    const plans = files.map((file) => parsePlan(file, readFileSync(join(planDir, file), 'utf8')))
    const current = plans.filter((plan) => plan.tier === 'current')
    const archived = plans.filter((plan) => plan.tier === 'archived')
    const broken = plans.filter((plan) => plan.error !== null)

    log(`当前计划（${current.length} 份）：`)
    if (current.length === 0) {
      // 零当前判失败：全部归档意味着没人认领正在做的事，新计划漏标当前
      // 或误把当前改归档都会静默绿，必须有人显式标一份当前。
      tierProblems += 1
      log('  无当前计划：至少一份计划须标 `> 计划分层：当前`（全部归档不算收工）')
    }
    for (const plan of current) {
      if (plan.open.length > 0) {
        currentOpen += plan.open.length
        log(`  未完成 ${plan.open.length} 项：.multi-agent/plan/${plan.file}`)
        for (const line of plan.open) log(`    ${line}`)
      } else {
        log(`  完成：.multi-agent/plan/${plan.file}`)
      }
    }

    const archivedOpenPlans = archived.filter((plan) => plan.open.length > 0)
    const archivedOpenItems = archivedOpenPlans.reduce((sum, plan) => sum + plan.open.length, 0)
    log(
      `历史归档（${archived.length} 份）：已完成 ${archived.length - archivedOpenPlans.length} 份；` +
        `含未完成历史项 ${archivedOpenPlans.length} 份 / ${archivedOpenItems} 项` +
        `（仅作历史记录，不计入收工门禁${all ? '' : '；加 --all 看明细'}）`,
    )
    if (all) {
      for (const plan of archivedOpenPlans) {
        log(`  历史未完成 ${plan.open.length} 项：.multi-agent/plan/${plan.file}`)
        for (const line of plan.open) log(`    ${line}`)
      }
    }

    if (broken.length > 0) {
      tierProblems += broken.length
      log(`分层有问题（${broken.length} 份）：`)
      for (const plan of broken) log(`  .multi-agent/plan/${plan.file}：${plan.error}`)
    }
  }

  let statusLines = []
  try {
    statusLines = gitStatus(root)
      .split(/\r?\n/)
      .filter((line) => line !== '')
  } catch (error) {
    workspaceProblems += 1
    log(`工作区状态读取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  const tracked = statusLines.filter((line) => !line.startsWith('??'))
  const untracked = statusLines.filter((line) => line.startsWith('??'))
  if (tracked.length > 0) {
    workspaceProblems += tracked.length
    log(`工作区有未提交改动 ${tracked.length} 个：`)
    for (const line of tracked) log(`  ${line}`)
  }
  if (untracked.length > 0) {
    log(`未跟踪文件 ${untracked.length} 个${strict ? '' : '（加 --strict 才算失败）'}：`)
    for (const line of untracked) log(`  ${line}`)
    if (strict) workspaceProblems += untracked.length
  }

  const problems = currentOpen + tierProblems + workspaceProblems
  if (problems === 0) {
    log('\n可以收工：当前计划项都有证据，工作区干净（历史归档未完成项不计门禁）')
    return 0
  }
  const parts = []
  if (currentOpen > 0) parts.push(`当前计划未完成 ${currentOpen} 项`)
  if (tierProblems > 0) parts.push(`分层问题 ${tierProblems} 项`)
  if (workspaceProblems > 0) parts.push(`工作区 ${workspaceProblems} 个`)
  log(`\n还不能收工：${problems} 项待处理（${parts.join('、')}）`)
  return 1
}

const invokedAsScript = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedAsScript) {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--strict' && arg !== '--all')
  if (unknown.length > 0) {
    console.error(`未知参数：${unknown.join(' ')}（用法：plan-status.mjs [--strict] [--all]）`)
    process.exit(2)
  }
  const root = dirname(dirname(fileURLToPath(import.meta.url)))
  process.exit(runPlanStatus({ root, strict: args.includes('--strict'), all: args.includes('--all') }))
}
