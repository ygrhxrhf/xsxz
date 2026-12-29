/**
 * 主进程状态文件的统一定位。
 *
 * 以前每个模块自己写 `join(app.getPath('userData'), 'xxx.json')`，再各自配一套
 * `overrideDir` / `fileOverride` 测试钩子——同一件事四种写法，谁也说不清 userData 下到底躺了哪些文件。
 * 现在文件名在一处点名，路径由一个函数拼；测试钩子仍留在各自模块里（它们的语义不同：
 * 有的换目录、有的直接指定文件、有的走环境变量），但都落到这里取默认值。
 */
import { app } from 'electron'
import { join } from 'node:path'

/** userData 下的状态文件清单：新增状态文件先在这里登记。 */
export const STATE_FILE = {
  browseState: 'browse-state.json',
  craftPush: 'craft-push.json',
  agentBridge: 'agent-bridge.json',
  agentAudit: 'agent-audit.jsonl',
  mirrorState: 'mirror-state.json',
  autoTaskBudget: 'auto-task-budget.json',
} as const

export type StateFileName = (typeof STATE_FILE)[keyof typeof STATE_FILE]

let dirOverride: string | null = null

/** 整体换掉状态目录（测试与「把数据搬走」的场景）；null 恢复真实 userData。 */
export function setStateDirForTests(dir: string | null): void {
  dirOverride = dir
}

export function stateDir(): string {
  return dirOverride ?? app.getPath('userData')
}

/** 建状态文件路径。`dir` 给了就用它（模块自己的测试钩子），否则用状态目录。 */
export function statePath(name: StateFileName, dir?: string | null): string {
  return join(dir ?? stateDir(), name)
}
