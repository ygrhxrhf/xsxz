import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * 阅读器的「源码面」：`Reader.vue` 本体 + 它引用的 `reader.css`。
 *
 * 契约测试原本只读 `Reader.vue`；样式抽到 `reader.css` 后（`<style scoped src>`），
 * 只读组件文件会让所有 `toContain('.xxx {')` 这类样式断言落空。这里把两份拼起来，
 * 断言内容一字不改，保护强度与拆分前一致。
 *
 * 用 `process.cwd()` 而不是 `import.meta.url`：部分契约测试带
 * `@vitest-environment jsdom`，那个环境下 `import.meta.url` 不是 `file:` 协议，
 * `new URL(...)` 会抛「The URL must be of scheme file」。
 *
 * 拼接顺序固定为「组件在前、样式在后」，只用 `toContain` / `indexOf` 的断言不受影响；
 * 凡是需要按块切片的断言，仍应各自显式读它真正关心的那个文件。
 */
export async function readerSurface(): Promise<string> {
  const root = join(process.cwd(), 'src/renderer/pages')
  const [component, style] = await Promise.all([
    readFile(join(root, 'Reader.vue'), 'utf-8'),
    readFile(join(root, 'reader.css'), 'utf-8'),
  ])
  return `${component.replace(/\r\n/g, '\n')}\n${style.replace(/\r\n/g, '\n')}`
}
