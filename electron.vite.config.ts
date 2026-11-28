import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

// electron-vite 5 的版本映射表只到 Electron 39，40+ 会静默回退到 chrome142/node22.20。
// 钉死实际运行时版本，避免降级编译且不报错。
const NODE_TARGET = 'node24'
const CHROME_TARGET = 'chrome156'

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
    plugins: [vue()],
    // 首包 2.9MB 未压缩：minify 之后整站少一半字节，开机解析时间跟着降。
    esbuild: { keepNames: true },
    build: {
      target: CHROME_TARGET,
      minify: 'esbuild',
    },
    // electron-vite 5 has no --port CLI; `-- --port` goes to Electron.
    server: {
      port: 5175,
      strictPort: true,
      host: '127.0.0.1',
    },
  },
})
