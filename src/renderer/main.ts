import { createApp } from 'vue'
import App from './App.vue'
// 霞鹜文楷（屏幕版）：参考站的默认正文字体；按 unicode-range 分片，浏览器只取用到的片。
import 'lxgw-wenkai-screen-webfont/lxgwwenkaiscreen.css'
import './styles.css'

// 不再 app.use(naive) 全量注册：每个 SFC 自己 import 用到的组件（脚本保证一个不缺），
// 整包注册会把 naive-ui 的全部组件打进首包。
createApp(App).mount('#app')
