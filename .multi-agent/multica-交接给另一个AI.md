# 任务：在 Multica 中配置「队长 + 开发 + 审查」全自动协作小队

> 把本文件全文发给能操作本机命令行（PowerShell）的 AI 工具。
> 目标机器：Windows，已装好 Multica CLI 和 Multica 桌面端，守护进程已在线。

---

## 0. 背景（你需要知道的全部前提）

用户使用 Multica（人类与 AI 智能体协作平台）管理一个本地项目 **xsxz / spbf（小说浏览器）**，位于 `C:\codes\xsxz`。

**用户想要的工作方式：**
> 我提出需求 → 智能体自动分配任务给不同分工的智能体 → 它们协作完成整套开发流程 → 全程不需要我参与，除非有必须我判断的问题。

**因此本次要配置：**3 个智能体 + 1 个小队，采用「成员直接交接」模式（开发↔审查直接互相 @，不经过队长），实现无人值守的开发闭环。

**已经确定的产品决策（不要更改）：**
| 项 | 决定 |
|---|---|
| 队长运行时 | Claude Code |
| 开发运行时 | Claude Code |
| 审查运行时 | **Codex**（故意与开发不同工具，减少同源盲区） |
| 协作方式 | `direct`（成员直接交接） |
| 自动化程度 | 全自动，只在最后完成或必须判断时找用户 |
| Access | 三人全部 `private`（仅自己） |
| 并发上限 | 队长 2、开发 2、审查 1 |

---

## 1. 执行方式：优先用 CLI，不要点界面

**关键事实：Multica CLI 能完成全部配置，不需要 GUI 操作。**
之前尝试用 GUI 自动化的 agent 因为找不到「共享窗口」入口而失败。请**不要**再尝试操作图形界面，直接用命令行。

> 如果 CLI 某条命令报权限或字段错误，才退回界面，并在报告里说明原因。

---

## 2. 环境准备

### 2.1 关键坑：git 环境变量损坏

本机任何 `git` 命令都会崩溃并报：

```
error: missing config key GIT_CONFIG_KEY_0
fatal: unable to parse command-line config
```

原因是环境里有 `GIT_CONFIG_COUNT=1` 和 `GIT_CONFIG_VALUE_0`，但缺少 `GIT_CONFIG_KEY_0`。
**每个新开的 PowerShell 会话都要先执行：**

```powershell
Remove-Item Env:GIT_CONFIG_COUNT -ErrorAction SilentlyContinue
Remove-Item Env:GIT_CONFIG_VALUE_0 -ErrorAction SilentlyContinue
```

### 2.2 CLI 路径

`multica` 可能不在当前 PATH。用完整路径：

```powershell
$M = "$env:USERPROFILE\.multica\bin\multica.exe"
& $M version          # 期望输出 0.13.x
```

### 2.3 先确认登录与守护进程

```powershell
& $M auth status
& $M daemon status
```

期望：已登录；守护进程 running；**Skipped agents 一栏为空**（说明 6 个运行时全部正常）。

如果 `Skipped agents` 里出现 `dsh: ... context deadline exceeded`，可忽略——那是另一条运行时的已知慢启动现象，与本次任务无关。

---

## 3. 取运行时 ID

```powershell
& $M runtime list --output json
```

找到并记下：
- **Claude 运行时**：`provider` 为 `claude` 的那条的 `id`（用它建队长和开发）
- **Codex 运行时**：`provider` 为 `codex` 的那条的 `id`（用它建审查）

---

## 4. 创建 3 个智能体

**重要：`--instructions` 参数包含大量中文、反引号、`@`、括号，直接写在命令行里在 Windows PowerShell 下极易被转义或截断。**

**请用「文件 + 变量」方式：**

### 4.1 读取指令

三个指令文件已准备好，**直接读取，不要改写内容**：

```
C:\codes\xsxz\.multi-agent\multica-1-队长.txt
C:\codes\xsxz\.multi-agent\multica-2-开发.txt
C:\codes\xsxz\.multi-agent\multica-3-审查.txt
```

每个文件的结构：
- 顶部是 `>` 开头的说明行（给用户看的，不要复制）
- 中间的 `---` 分隔线之间 = **智能体指令本身**
- `multica-1-队长.txt` 底部还有一节「**小队指令**」，那是给小队的，不是给智能体的

**处理规则：**
1. 跳过所有以 `>` 开头的行
2. 第一个 `---` 和第二个 `---` 之间的内容 = 智能体指令
3. `multica-1-队长.txt` 里「## 小队指令」之后的内容单独保存，第 5 步用
4. `multica-2-开发.txt` 末尾的「对话开场建议」JSON 单独取出来，用作 `--conversation-starters`

把三段指令分别写进临时文件（UTF-8 无 BOM），再用变量传入：

```powershell
$instrLeader = Get-Content "C:\codes\xsxz\.multi-agent\multica-1-队长.txt" -Raw -Encoding UTF8   # 截取 --- 之间
$instrDev    = Get-Content "C:\codes\xsxz\.multi-agent\multica-2-开发.txt" -Raw -Encoding UTF8   # 截取 --- 之间
$instrReview = Get-Content "C:\codes\xsxz\.multi-agent\multica-3-审查.txt" -Raw -Encoding UTF8   # 截取 --- 之间
```

### 4.2 依次创建

```powershell
& $M agent create `
  --name "xsxz-队长" `
  --runtime-id "<Claude 的 runtime id>" `
  --description "xsxz 小队队长：拆需求、派活、收尾裁决，不写代码" `
  --instructions $instrLeader `
  --max-concurrent-tasks 2 `
  --permission-mode private `
  --output json
```

```powershell
& $M agent create `
  --name "xsxz-开发" `
  --runtime-id "<Claude 的 runtime id>" `
  --description "负责 xsxz 小说浏览器的功能实现与缺陷修复" `
  --instructions $instrDev `
  --max-concurrent-tasks 2 `
  --permission-mode private `
  --conversation-starters '<从 multica-2-开发.txt 末尾取的 JSON>' `
  --output json
```

```powershell
& $M agent create `
  --name "xsxz-审查" `
  --runtime-id "<Codex 的 runtime id>" `
  --description "只审查不改代码，按阻塞/建议/疑问分级" `
  --instructions $instrReview `
  --max-concurrent-tasks 1 `
  --permission-mode private `
  --output json
```

**每创建完一个，从 JSON 输出里记下 `id`。**

> `--model` 和 `--thinking-level` 全部留空，使用运行时默认值。不要自行指定模型。

---

## 5. 创建小队并装配

### 5.1 建小队（先只指定队长）

```powershell
& $M squad create `
  --name "xsxz 小队" `
  --description "小说浏览器完整开发流程：队长拆解、开发实现、审查把关" `
  --leader "xsxz-队长" `
  --output json
```

记下返回的 **squad id**（`$S`）。

### 5.2 添加两名成员

```powershell
& $M squad member add $S --member-id "<xsxz-开发的 id>" --type agent --role member
& $M squad member add $S --member-id "<xsxz-审查的 id>" --type agent --role member
```

### 5.3 设置小队指令 + 协作方式

小队指令取自 `multica-1-队长.txt` 的「## 小队指令」一节：

```powershell
& $M squad update $S `
  --instructions $instrSquad `
  --handoff-mode direct
```

`--handoff-mode direct` 就是用户要的「成员直接交接」：开发和审查互相 @，不唤醒队长；
出现以下任一情况会自动交回队长——同两人来回 3 轮、24 小时内交接超 20 次、成员运行失败、回复没点名下一位。

---

## 6. 关键一步：把 mention UUID 回填进指令

**这是整个任务最容易漏、漏了就等于没配的一步。**

官方规则：队长和成员之间用 `@` 交接，**必须是花名册给出的 mention markdown，纯文本 `@名字` 不会触发任何人**。

三段指令文件里目前写的是占位符 `<花名册里的 uuid>`，必须替换成真实 UUID。

### 6.1 取花名册

```powershell
& $M squad briefs $S --output json
```

或者逐个看：

```powershell
& $M squad briefs $S --agent "xsxz-队长"
& $M squad briefs $S --agent "xsxz-开发"
& $M squad briefs $S --agent "xsxz-审查"
```

输出里会有形如下面的 mention markdown：

```
[@xsxz-队长](mention://agent/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)
[@xsxz-开发](mention://agent/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)
[@xsxz-审查](mention://agent/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)
```

### 6.2 回填并更新

把三段指令里的 `<花名册里的 uuid>` **按目标智能体分别替换**（不是全换成同一个）：

- `xsxz-开发` 的指令里，`@审查` 处的 `<花名册里的 uuid>` → **审查** 的 uuid
- `xsxz-审查` 的指令里，`@开发` 处 → **开发** 的 uuid；`@队长` 处 → **队长** 的 uuid

替换后用 `agent update` 写回：

```powershell
& $M agent update "<xsxz-开发的 id>" --instructions $instrDevFixed
& $M agent update "<xsxz-审查的 id>" --instructions $instrReviewFixed
```

> 队长指令里没有 mention 占位符，可不更新。

---

## 7. 验收（必须逐条做完并在报告里给证据）

### 7.1 三个智能体状态

```powershell
& $M agent list --output json
```
期望：三个都在，`xsxz-队长` 和 `xsxz-开发` 挂在 claude 运行时，`xsxz-审查` 挂在 codex 运行时。
并发上限分别为 2 / 2 / 1。

### 7.2 小队组成

```powershell
& $M squad get $S
& $M squad member list $S
```
期望：leader 是 `xsxz-队长`，members 包含开发和审查。

### 7.3 协作方式

```powershell
& $M squad get $S --output json
```
期望：`handoff_mode` 为 `direct`。

### 7.4 指令里已无占位符

遍历三个智能体的 `agent get` 输出，确认 `instructions` 中**不再出现** `<花名册里的 uuid>` 字样。

### 7.5 花名册能看到三行

```powershell
& $M squad briefs $S
```
期望：队长 + 两名成员各一行，每行带可用的 mention markdown。

---

## 8. 不要做的事

- **不要**创建任务、不要触发任何智能体运行。配置完就停，由用户自己下第一条需求。
- **不要**修改 `C:\codes\xsxz` 里的任何文件（三个 txt 只读）。
- **不要**执行 `git push`、不要合并分支。本仓 `master` 领先 origin 26 个提交且已分叉，这是已知状态。
- **不要**创建或修改工作流（Multica 的 workflow 功能）。用户明确要求先不建：小队成员直接交接已覆盖主流程，再叠工作流容易和自动交接冲突。
- **不要**配置自动化/定时任务。这是后续步骤。
- **不要**改动用户已有的其他智能体或运行时设置。
- **不要**尝试 GUI 自动化或「共享窗口」。

---

## 9. 交付报告格式

完成后按下面格式回复（不超过 30 行）：

```
结果: succeeded | failed

做了:
- （3～8 条，每条一句话）

创建的 ID:
- xsxz-队长    agent id: ...
- xsxz-开发    agent id: ...
- xsxz-审查    agent id: ...
- xsxz 小队    squad id: ...

验收证据:
- agent list：...
- squad get handoff_mode：...
- squad briefs 三行：...
- 指令占位符已全部替换：是/否

怎么验:（给用户一条可以自己复核的命令）

风险 / 未完成:
- （列清楚）

下一步建议的第一条命令:
```

**如果任何一步失败，必须明确写 `failed` 并说明卡在哪。不要把没完成的部分说成完成。**

---

## 10. 附：用户接下来会做什么（供你判断任务边界）

配置完成后，用户会自己：
1. 在 Multica 提一条需求，负责人选「xsxz 小队」
2. 观察队长是否拆解、派活，开发是否真读文件，审查是否把关

所以你的任务**到第 7 步验收通过就结束**，不要替用户跑第一个需求。
