<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useMessage } from 'naive-ui'

/**
 * 损坏 JSON 隔离提示桥：主进程隔离设置/批注/站点规则/网页标注/同步账号时
 * 登记中文提示，这里经 Naive message 显示。先订阅推送再 drain 排队提示，
 * 两路按 label+隔离路径去重，同一提示不重复弹。
 */
const message = useMessage()
const shown = new Set<string>()
let unsub: (() => void) | null = null

function show(notice: { label: string; message: string; quarantinedTo: string | null }): void {
  const key = `${notice.label}|${notice.quarantinedTo ?? ''}|${notice.message}`
  if (shown.has(key)) return
  shown.add(key)
  message.warning(notice.message, { duration: 12000, closable: true })
}

onMounted(() => {
  unsub = window.api.app.onCorruptNotice(show)
  void window.api.app
    .corruptNotices()
    .then(({ notices }) => notices.forEach(show))
    .catch(() => {})
})

onUnmounted(() => unsub?.())
</script>

<template>
  <span hidden aria-hidden="true"></span>
</template>
