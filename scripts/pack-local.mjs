// 跨平台的本地打包入口：走 npmmirror 取 electron-builder 的二进制。
//
// 原来写成 `set VAR=...&& npm run pack`，那是 cmd 专有语法——在 PowerShell、Git Bash、
// 任何非 Windows 环境都会直接把变量名当命令跑。这里改成设环境变量再转调 npm。
import { spawnSync } from 'node:child_process'

const target = process.argv[2] === 'dist' ? 'dist' : 'pack'
process.env.ELECTRON_BUILDER_BINARIES_MIRROR ??= 'https://npmmirror.com/mirrors/electron-builder-binaries/'

console.log(`ELECTRON_BUILDER_BINARIES_MIRROR=${process.env.ELECTRON_BUILDER_BINARIES_MIRROR}`)
const result = spawnSync('npm', ['run', target], { stdio: 'inherit', shell: true })
process.exit(result.status ?? 1)
