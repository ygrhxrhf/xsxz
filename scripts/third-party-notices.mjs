// 生成 THIRD-PARTY-NOTICES.md 的依赖许可表：从 package-lock.json 的 license
// 字段取生产依赖（含传递依赖）+ 打进渲染 bundle 的 dev 依赖（vue / naive-ui
// 及其传递依赖），随安装包 extraResources 一起发。
// 依赖变更后重跑：node scripts/third-party-notices.mjs
// CI 校验表是否过期：node scripts/third-party-notices.mjs --check
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
const packages = lock.packages ?? {}

// 打进渲染 bundle 的 dev 依赖：不在生产依赖里，但代码随包发布，许可必须列。
const BUNDLE_ROOTS = ['vue', 'naive-ui']

/** 按 Node 解析规则在 lock 的 packages 里找 fromPath 的依赖 name 落在哪一层。 */
function resolveDep(fromPath, name) {
  let dir = fromPath
  for (;;) {
    const candidate = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`
    if (packages[candidate]) return candidate
    if (!dir) return null
    const cut = dir.lastIndexOf('/node_modules/')
    dir = cut >= 0 ? dir.slice(0, cut) : ''
  }
}

const found = new Map()
const queue = []
for (const name of Object.keys(packages['']?.dependencies ?? {})) queue.push(['', name])
for (const name of BUNDLE_ROOTS) queue.push(['', name])
while (queue.length) {
  const [fromPath, name] = queue.shift()
  const path = resolveDep(fromPath, name)
  if (!path || found.has(path)) continue
  const info = packages[path]
  found.set(path, { name, version: info.version ?? '未知', license: info.license ?? '未知' })
  for (const dep of Object.keys(info.dependencies ?? {})) queue.push([path, dep])
  for (const dep of Object.keys(info.peerDependencies ?? {})) {
    if (!info.peerDependenciesMeta?.[dep]?.optional) queue.push([path, dep])
  }
}

const rows = [...found.values()]
  .filter((row, index, all) => all.findIndex((r) => r.name === row.name && r.version === row.version) === index)
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
const marker = '<!-- 以下为脚本生成的生产依赖许可表，勿手改 -->'
const table = [
  marker,
  '',
  '## 生产依赖许可表',
  '',
  '随包发布的第三方开源组件如下（含打进渲染 bundle 的 vue / naive-ui 等），完整许可文本见安装目录内对应包的 LICENSE 文件与 third_party 目录。',
  '',
  '| 组件 | 版本 | 许可 |',
  '| --- | --- | --- |',
  ...rows.map((r) => `| ${r.name} | ${r.version} | ${r.license} |`),
  '',
].join('\n')
const noticesPath = join(root, 'THIRD-PARTY-NOTICES.md')
let existing = ''
try {
  existing = readFileSync(noticesPath, 'utf8')
} catch {
  // 文件不存在时只写生成表
}
const manual = existing.split(marker)[0].trimEnd()
const next = (manual ? manual + '\n\n' : '') + table
if (process.argv.includes('--check')) {
  if (existing !== next) {
    console.error('THIRD-PARTY-NOTICES.md 许可表已过期，跑 node scripts/third-party-notices.mjs 重新生成')
    process.exit(1)
  }
  console.log(`许可表最新：${rows.length} 个组件`)
} else {
  writeFileSync(noticesPath, next)
  console.log(`已生成 THIRD-PARTY-NOTICES.md：${rows.length} 个组件`)
}
