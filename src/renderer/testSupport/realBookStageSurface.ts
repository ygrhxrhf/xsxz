import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * 真实书籍舞台的「源码面」：`RealBookStage.vue` 本体 + 同目录拆出的
 * `realBookStage*.ts` composable（色板/版面/手势/分页/页投影）。
 *
 * 契约测试原本只读 `RealBookStage.vue`；逻辑按域抽到 composable 后，只读
 * 组件文件会让实现断言落空。这里把几份拼起来，断言内容一字不改，保护
 * 强度与拆分前一致（同 readerSurface / browseSurface 先例）。
 *
 * 用 `process.cwd()` 而不是 `import.meta.url`：部分契约测试带
 * `@vitest-environment jsdom`，那个环境下 `import.meta.url` 不是 `file:` 协议，
 * `new URL(...)` 会抛「The URL must be of scheme file」。
 *
 * 拼接顺序固定为「组件在前、composable 按名在后」，只用 `toContain` 的断言不受影响；`indexOf` 切片必须保证两端标记在同一文件内
 * （终点标记若已随逻辑搬到别的模块，切片会越界吞入后续文件、断言假绿），
 * 切片前先断言两端下标有效且终点大于起点；拿不准就显式读真正关心的那个文件。
 */
export async function realBookStageSurface(): Promise<string> {
  const root = join(process.cwd(), 'src/renderer/pages')
  const parts = await Promise.all(
    [
      'RealBookStage.vue',
      // 按域拆出的 composable：手势/版面/分页/页投影/色板。
      'realBookStageGestures.ts',
      'realBookStageLayout.ts',
      'realBookStagePageView.ts',
      'realBookStagePagination.ts',
      'realBookStagePalette.ts',
    ].map(async (name) => (await readFile(join(root, name), 'utf-8')).replace(/\r\n/g, '\n')),
  )
  return parts.join('\n')
}
