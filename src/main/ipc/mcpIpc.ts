/**
 * 外部知识客户端连接的 IPC 注册（Craft 只读 MCP + ima）。
 *
 * 从 `src/main/index.ts` 搬出来纯粹是为了拆巨文件：频道名、入参形状、返回结构
 * 与搬运前逐字一致。两组都是「凭据在设置里，这里只做连接测试与列表」：
 * 凭据明文不进渲染层。
 */

import { disconnectCraft, listCraftTools, testCraftConnection } from '../mcpClient'
import { listImaKnowledgeBases, testImaConnection } from '../imaClient'
import type { IpcRegistrar } from './libraryIpc'

export function registerMcpIpc(register: IpcRegistrar): void {
  // Crafty 只读 MCP 客户端：连接测试 / 工具列表 / 断开。凭据跟随「推送到 Crafty」那一份。
  register('mcp.testConnection', async () => testCraftConnection())
  register('mcp.listTools', async () => listCraftTools())
  register('mcp.disconnect', async () => { await disconnectCraft(); return { ok: true } })
  // ima：凭据存在设置里，这里只做连接测试与知识库列表（都不传凭据明文）。
  register('ima.testConnection', async () => testImaConnection())
  register('ima.listKnowledgeBases', async () => listImaKnowledgeBases())
}
