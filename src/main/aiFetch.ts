/**
 * AI / 向量 / TTS / 封面图出口：统一走 `sessionFetch`（net.fetch 认 session 代理，
 * 明文 HTTP 带凭据警告）。保留本模块名兼容既有 import。
 */
export { sessionFetch as aiFetch } from './sessionFetch'
