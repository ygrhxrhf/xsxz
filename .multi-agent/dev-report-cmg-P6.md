# 开发报告：经典模式差距 P6——定时夜间与久坐提醒

日期：2026-12-02　分支：`capy/p6` → PR capy#46（master，已合并 13013ca2）　状态：已完成

## 契约补丁（协调者通道）

`src/shared/types.ts`：
```ts
nightSchedule?: { enabled: boolean; start: string; end: string }  // "HH:mm"，可跨零点
restReminderMinutes?: number                                       // 0 = 关，5–120
```
- `DEFAULT_READER_PREFS` 给缺省 `{ enabled: false, start: '22:00', end: '07:00' }` 与 `0`。
- `normalizeReaderPrefs`（`src/main/settings.ts`）：`nightSchedule` 逐项修复——`enabled` 非布尔回缺省，开始/结束时间非 `"HH:mm"` 各自回退缺省值（一项非法不牵连另一项）；`restReminderMinutes` 非数字回 0、≤0 归 0、其余夹到 5–120 并取整。
- `docs/disk-schema.md` 同步字段与口径。

## 纯逻辑（可单测，零依赖）

`src/shared/readerSchedule.ts`：
- `parseClockMinutes` / `normalizeClockText`：严格 `^([01]\d|2[0-3]):([0-5]\d)$`，`7:00`、`24:00`、`07:60` 一律非法。
- `isWithinNightWindow(minuteOfDay, start, end)`：左闭右开；`start < end` 普通区间，`start > end` 跨零点（晚于开始或早于结束），两者相等视为空窗口（避免填两个相同时刻把整本书刷成夜间）。
- `isNightNow(schedule, date)`：未启用或窗口非法一律 false。

## 渲染端接线（`Reader.vue`）

- 新增状态：`nightSchedule` / `manualTheme` / `nightAutoApplied` / `nightAutoSuppressed` / `restReminderMinutes`，接入 `currentReaderPrefs`、`applyReaderPrefs`、`restoreDefaultReaderPrefs` 与持久化 watch 列表。
- 分钟级心跳 `startReaderTicker()` / `stopReaderTicker()`：`onMounted` 启动、`onUnmounted` 清理，只在阅读器挂载期间跑（不常驻主进程）。
  - `tickNightSchedule`：进窗且当前非深色 → 切夜间（`weread-light` 切 `weread-night`，保持外观包）；出窗且是自动切换的 → 还原 `manualTheme`。已在深色主题（用户手动选夜间）时不覆盖。
  - `watch(theme)`：不是自动切换造成的改动 → 记为 `manualTheme`；若自动夜间已接管但用户改回浅色 → 置 `nightAutoSuppressed`，本窗口不再抢。
  - `watch(nightSchedule, deep)`：设置改动立即对表，不等下一分钟。
  - `tickRestReminder`：`visibilityState === 'hidden'` 不计时；累计到间隔弹一条 `message.info`（10 秒、可关闭）并清零，不打断阅读。
- 面板（背景面板）：新增「定时夜间」开关 + 起止 `HH:mm` 输入（落地即 `normalizeClockText` 校验回退）与「久坐提醒」0–120 分钟滑块（5 分钟步进）。

## 测试

- `src/shared/readerSchedule.test.ts` 9 条：解析边界与非法写法、普通窗口左闭右开、跨零点、起止同值空窗口、NaN/非法输入、未启用。
- `src/main/settings.test.ts` +2 条：时间字段缺省与逐项修复（含单项非法不牵连）、提醒间隔夹紧（0 / 负数 / 3→5 / 45.6→46 / 999→120 / 非数字→0）。
- `src/renderer/pages/Reader.visual.contract.test.ts` +1 条：纯函数导入、启动与清理、手动主题优先与抑制、可见性判断、面板控件与持久化字段接线。

## 验证

- `npm run typecheck` 0
- 全量 `npx vitest run`：248 文件 / 2641 条全绿
- `npm run build` 0

## 评审修复（三轮共 8 条，全部成立）

1. **久坐计时在非阅读页继续累计**：App.vue 用 KeepAlive 保活 ReaderPage，切到书库/设置页时文档仍可见 → 加 `readerActive` 门控（`props.active` + `onActivated/onDeactivated`）。
2. **时间输入逐字符被打回**：每次 `update:value` 都拿旧值规范化 → 改草稿态 `nightStartDraft` / `nightEndDraft`，失焦或回车才 `commitNightClock()`。
3. **类型没导入**：`ReaderNightSchedule` 只出现在使用处（.vue 不参与 tsc，CRLF 又吃掉了替换）→ 补进 `@shared/types` 导入。
4. **时段改动不落盘**：保存 watcher 只观察 ref 本身 → 换成字段级 getter。
5. **手动选的夜间被当成自动**：`byNightAuto` 用「深色即自动」判断 → 改显式 `applyingNightAuto` + `flush: 'sync'`。
6. **关闭定时后停留在夜间**：关闭分支直接 return → 先把 `manualTheme` 还原。
7. **重启后手动主题被猜成浅色**：加载期的启发式是错的。
8. **根因修法（第 7 条的替代）**：`currentReaderPrefs()` 存 `nightAutoApplied ? manualTheme : theme`，落盘一律是用户手动主题；加载时不再猜测，窗口内接管交给心跳。

验证（终版）：typecheck 0；renderer + shared 966 条全绿；build 0；CI 中 `browseState.test.ts` 的超时（本地单跑 2 秒全过）重跑后通过。

## 未验证项 / 风险

- Electron 真机手测（跨零点自动切换、提醒实际弹出）未做。
- 定时夜间按分钟心跳判定，跨过窗口边界最多延迟 1 分钟才切换。
- 提醒计时只按「可见分钟」累计，不区分是否真的在读（发呆也算）。
