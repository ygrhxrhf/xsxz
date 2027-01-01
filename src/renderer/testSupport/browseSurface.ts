import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * 浏览页的「源码面」：`Browse.vue` 本体 + `browse/` 下拆出的组件与 composable。
 *
 * 契约测试原本只读 `Browse.vue`（阅读模式那份早已拼 `browse/` 目录）；逻辑按域
 * 抽到 `browse/useBrowse*.ts` 后，只读组件文件会让实现断言落空。这里把几份拼
 * 起来，断言内容一字不改，保护强度与拆分前一致。
 *
 * 用 `process.cwd()` 而不是 `import.meta.url`：部分契约测试带
 * `@vitest-environment jsdom`，那个环境下 `import.meta.url` 不是 `file:` 协议，
 * `new URL(...)` 会抛「The URL must be of scheme file」。
 *
 * 拼接顺序固定为「组件在前、`browse/` 文件按名在后」，只用 `toContain` 的断言不受影响；`indexOf` 切片必须保证两端标记在同一文件内
 * （终点标记若已随逻辑搬到别的模块，切片会越界吞入后续文件、断言假绿），
 * 切片前先断言两端下标有效且终点大于起点；拿不准就显式读真正关心的那个文件。
 */
export async function browseSurface(): Promise<string> {
  const root = join(process.cwd(), 'src/renderer/pages')
  const parts = await Promise.all(
    [
      'Browse.vue',
      'browse/WebReadingAiGuide.vue',
      'browse/WebReadingCatalog.vue',
      'browse/WebReadingFindBar.vue',
      'browse/WebReadingMarksDrawer.vue',
      'browse/WebReadingPanel.vue',
      'browse/WebReadingSelectionPopup.vue',
      // 按域拆出的 composable：起始页/下载/阅读视口/标注/AI/自动滚动/听书/目录排版。
      'browse/useBrowseAutoScroll.ts',
      'browse/useBrowseCatalogPrefs.ts',
      'browse/useBrowseDownload.ts',
      'browse/useBrowseReadingViewport.ts',
      'browse/useBrowseStartPage.ts',
      'browse/useBrowseTts.ts',
      'browse/useBrowseWebAi.ts',
      'browse/useBrowseWebMarks.ts',
      'browse/useWebReading.ts',
    ].map(async (name) => (await readFile(join(root, name), 'utf-8')).replace(/\r\n/g, '\n')),
  )
  return parts.join('\n')
}
