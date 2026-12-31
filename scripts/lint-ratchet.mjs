// lint 警告棘轮：警告数只降不升。基线在 scripts/lint-baseline.json，
// 修掉警告后把基线调低（脚本会提示当前数）；新增警告让 CI 失败。
// 用法：node scripts/lint-ratchet.mjs [--update]
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const baselinePath = join(root, 'scripts/lint-baseline.json')
const oxlintBin = join(root, 'node_modules', 'oxlint', 'bin', 'oxlint')

let stdout = ''
try {
  stdout = execFileSync(process.execPath, [oxlintBin, 'src', 'scripts', '--format', 'json'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
} catch (err) {
  // oxlint 有 error 时退出码非 0，JSON 仍在 stdout
  stdout = err.stdout ?? ''
  if (!stdout) throw err
}
const { diagnostics } = JSON.parse(stdout)
const errors = diagnostics.filter((d) => d.severity === 'error')
const warnings = diagnostics.filter((d) => d.severity === 'warning')

if (process.argv.includes('--update')) {
  writeFileSync(baselinePath, JSON.stringify({ warnings: warnings.length }, null, 2) + '\n')
  console.log(`lint 基线已更新：${warnings.length} 个 warning`)
  process.exit(errors.length ? 1 : 0)
}

const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')).warnings
console.log(`lint：${errors.length} error / ${warnings.length} warning（基线 ${baseline}）`)
if (errors.length) {
  for (const d of errors) console.log(`  error ${d.filename}: ${d.message}`)
  process.exit(1)
}
if (warnings.length > baseline) {
  console.log(`警告数超过基线 ${baseline}，新增警告请修掉，不要调高基线。`)
  process.exit(1)
}
if (warnings.length < baseline) {
  console.log(`警告已降到 ${warnings.length}，请跑 node scripts/lint-ratchet.mjs --update 锁住新基线。`)
}
