import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * 阅读器的「源码面」：`Reader.vue` 本体 + 从它拆出的 composable 模块 + 它引用的 `reader.css`。
 *
 * 契约测试原本只读 `Reader.vue`；样式抽到 `reader.css`、逻辑按域抽到
 * `reader*.ts` composable 后，只读组件文件会让样式与实现断言落空。这里把几份拼起来，
 * 断言内容一字不改，保护强度与拆分前一致。
 *
 * 用 `process.cwd()` 而不是 `import.meta.url`：部分契约测试带
 * `@vitest-environment jsdom`，那个环境下 `import.meta.url` 不是 `file:` 协议，
 * `new URL(...)` 会抛「The URL must be of scheme file」。
 *
 * 拼接顺序固定为「组件在前、样式在后」，只用 `toContain` 的断言不受影响；`indexOf` 切片必须保证两端标记在同一文件内
 * （终点标记若已随逻辑搬到别的模块，切片会越界吞入后续文件、断言假绿），
 * 切片前先断言两端下标有效且终点大于起点；拿不准就显式读真正关心的那个文件。
 */
export async function readerSurface(): Promise<string> {
  const root = join(process.cwd(), 'src/renderer/pages')
  const parts = await Promise.all(
    [
      'Reader.vue',
      // 按域拆出的 composable（原在 Reader.vue 里的顺序）：窗口化渲染在最前。
      'readerRenderWindow.ts',
      'readerTts.ts',
      'readerSelectionPanel.ts',
      'readerPagedStage.ts',
      'readerScrollProgress.ts',
      'readerSearch.ts',
      'readerMindmapPanel.ts',
      'readerMemoryPanel.ts',
      'readerAiSettings.ts',
      'readerSchedule.ts',
      'readerAssistant.ts',
      'readerSelection.ts',
      'reader.css',
    ].map(async (name) => (await readFile(join(root, name), 'utf-8')).replace(/\r\n/g, '\n')),
  )
  return parts.join('\n')
}
