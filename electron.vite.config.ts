import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import type { Plugin } from 'vite'

// electron-vite 5 的版本映射表只到 Electron 39，40+ 会静默回退到 chrome142/node22.20。
// 钉死实际运行时版本，避免降级编译且不报错。
const NODE_TARGET = 'node24'
const CHROME_TARGET = 'chrome156'

// 生产构建才注入 CSP：开发模式要放行 Vite 的 HMR 内联脚本与 ws 连接，硬套会直接把 dev 打死。
// 渲染进程只加载本机资源：脚本全部来自打包产物；样式要 'unsafe-inline'（naive-ui 运行时注入 <style>）；
// 图片/字体/地图走应用自己的 spbf-* 协议。
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: spbf-cover: spbf-image: spbf-atlas: spbf-font: https:",
  "font-src 'self' data: spbf-font: spbf-image:",
  "connect-src 'self' spbf-map: spbf-atlas: spbf-image: spbf-cover: data: blob:",
  "media-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  // 只许同源本地帧（腾讯地图隔离页 map-frame.html）；远程脚本在帧内自带 CSP，
  // 主渲染进程 script-src 仍 'self'，不因地图放宽。
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')

function productionCsp(): Plugin {
  return {
    name: 'spbf-production-csp',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      // 地图隔离页自带只放行腾讯域的 CSP；主 CSP 叠上去会把帧内远程脚本一并拦死。
      if (ctx.filename.endsWith('map-frame.html')) return html
      return html.replace(
        '<head>',
        `<head>
    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`,
      )
    },
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
      },
    },
    // 主进程的 index.js 未压缩时有 1MB，开机要先解析完它才建窗口。
    // keepNames 保住函数 / 类名：Vue 的组件名推断与错误日志都读名字。
    esbuild: { keepNames: true },
    build: {
      target: NODE_TARGET,
      minify: 'esbuild',
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
      },
    },
    // package.json "type": "module" would emit ESM index.mjs. Electron
    // sandbox cannot parse ESM preloads, so force CJS bytes at the path
    // main already loads (join(__dirname, '../preload/index.mjs')).
    esbuild: { keepNames: true },
    build: {
      target: NODE_TARGET,
      minify: 'esbuild',
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: 'index.mjs',
          chunkFileNames: '[name]-[hash].cjs',
        },
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer'),
        '@shared': resolve('src/shared'),
      },
    },
    plugins: [vue(), productionCsp()],
    // 首包 2.9MB 未压缩：minify 之后整站少一半字节，开机解析时间跟着降。
    esbuild: { keepNames: true },
    build: {
      target: CHROME_TARGET,
      minify: 'esbuild',
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          // 腾讯地图 sandbox 隔离帧页面，与 index 同目录产出。
          'map-frame': resolve('src/renderer/map-frame.html'),
        },
      },
    },
    // electron-vite 5 has no --port CLI; `-- --port` goes to Electron.
    server: {
      port: 5175,
      strictPort: true,
      host: '127.0.0.1',
    },
  },
})
