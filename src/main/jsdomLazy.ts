import { createRequire } from 'node:module'

/**
 * 懒加载的 JSDOM。
 *
 * jsdom 是主进程里最重的一个依赖：本机实测首次 `require` 要 2 秒（上千个小文件 + 杀软）。
 * 它只在「解析页面 / 提取正文 / 镜像 / 付费墙恢复」这些真正抓网页的路径上才需要，
 * 而应用启动时一条网页都没解析。原来五个模块都在顶部 `import { JSDOM } from 'jsdom'`，
 * 等于每次开机先交这 2 秒才能建窗口。
 *
 * 这里用 `createRequire` 在**第一次用到时**同步加载（jsdom 是 CJS，可以同步 require），
 * 调用方仍然写 `new JSDOM(html, { url })`，行为与原来完全一致。
 */
const requireCjs = createRequire(import.meta.url)

let ctor: typeof import('jsdom').JSDOM | null = null

function resolveCtor(): typeof import('jsdom').JSDOM {
  if (!ctor) ctor = requireCjs('jsdom').JSDOM as typeof import('jsdom').JSDOM
  return ctor
}

export const JSDOM = new Proxy(function JSDOMProxy() {} as unknown as typeof import('jsdom').JSDOM, {
  construct: (_target, args: unknown[]) => new (resolveCtor())(...(args as [string, ConstructorParameters<typeof import('jsdom').JSDOM>[1]])),
  apply: (_target, _thisArg, args: unknown[]) => new (resolveCtor())(...(args as [string, ConstructorParameters<typeof import('jsdom').JSDOM>[1]])),
})
