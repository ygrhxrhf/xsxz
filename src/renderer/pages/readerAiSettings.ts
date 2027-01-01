import { computed, nextTick, watch, ref, type Ref } from 'vue'
import { type AssistantPanelTab } from './aiAssistantStatus'
import { type Book } from '@shared/types'

/**
 * 阅读器的「AI 侧栏设置」域：侧栏设置弹窗、证据核对开关、连接测试、IMA 知识库与
 * Crafty 联动的配置/测试/断开，以及问答列表的贴底滚动跟随。
 *
 * 从 Reader.vue 整块搬出来；依赖（提示、当前书、助手抽屉状态）由 Reader.vue 注入，
 * 模板沿用同名变量，所以搬动不改变任何界面行为。
 */
export interface ReaderAiSettingsDeps {
  message: {
    error: (text: string) => void
    success: (text: string) => void
    warning: (text: string) => void
    info: (text: string) => void
  }
  book: Ref<Book | null>
  loadAiModelOptions: () => Promise<void>
  aiAssistantTab: Ref<AssistantPanelTab>
  showAiAssistant: Ref<boolean>
}

export function useReaderAiSettings(deps: ReaderAiSettingsDeps) {
  const { message, book, loadAiModelOptions, aiAssistantTab, showAiAssistant } = deps

  /** 侧栏独立设置弹窗：只包含 AI 助手自己的选项，不再跳去全局设置页。 */
  const aiSettingsOpen = ref(false)

  /**
   * 侧栏一打开就读一次模型配置：状态条上的模型名不能等到用户先划过词才出现。
   * 顺带收掉顶栏那个「清正文 / AI 助手 / 聊书」的小面板——抽屉关了它还挂在正文上挡字。
   */
  watch(showAiAssistant, (open) => {
    if (open) {
      void loadAiModelOptions()
      void refreshCraftState()
      void refreshImaState()
    }
    // 抽屉关掉时顺手收起独立设置弹窗，避免它孤零零留在正文上。
    else aiSettingsOpen.value = false
  })

  /** 运行信息面板默认收起：模型与已读边界已经在状态条上，其余按需展开。 */
  const aiRuntimeOpen = ref(false)

  const aiVerifyEvidence = ref(true)
  const aiApiKeyConfigured = ref(false)
  const aiTesting = ref(false)
  async function setAiVerifyEvidence(value: boolean) {
    const previous = aiVerifyEvidence.value
    aiVerifyEvidence.value = value
    try {
      await window.api.settings.set({ ai: { verifyEvidenceAnswers: value } })
      message.success(value ? '已开启：回答后核对原文（会多一次请求）' : '已关闭：回答不再核对原文')
    } catch {
      aiVerifyEvidence.value = previous
      message.error('保存 AI 设置失败，已恢复原值')
    }
  }
  async function testAiConnection() {
    if (aiTesting.value) return
    aiTesting.value = true
    try {
      const res = await window.api.ai.test()
      if (res.ok) message.success('模型服务连接正常')
      else message.error(res.message || '连接失败')
    } catch (error) {
      message.error(`连接失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      aiTesting.value = false
    }
  }

  /**
   * 笔记库（Craft）：端点含私有 linkid，视同凭据。
   * 渲染层只拿「已配置」布尔值，明文永远不回显；填写后立即测试连接。
   */
  const craftTesting = ref(false)
  const craftMessage = ref('')
  const craftMessageType = ref<'success' | 'error'>('success')
  const craftTools = ref<Array<{ toolName: string; title: string; description: string; readOnly: boolean }>>([])
  const craftConfigured = ref(false)
  const craftEndpoint = ref('')

  /**
   * ima（腾讯 ima.copilot）：两个凭据字段 + 可选知识库。
   * 凭据只加密存本机、界面永不回显；知识库 ID 不是凭据，可回显。
   */
  const imaClientId = ref('')
  const imaApiKey = ref('')
  const imaTesting = ref(false)
  const imaMessage = ref('')
  const imaMessageType = ref<'success' | 'error'>('success')
  const imaConfigured = ref(false)
  const imaUnreadable = ref(false)
  const imaKnowledgeBases = ref<Array<{ id: string; name: string }>>([])
  const imaKnowledgeBaseId = ref('')

  async function refreshImaState() {
    try {
      const settings = await window.api.settings.get()
      imaConfigured.value = settings.imaConfigured === true
      imaUnreadable.value = settings.imaUnreadable === true
      imaKnowledgeBaseId.value = settings.imaKnowledgeBaseId ?? ''
      // 重开阅读器时选择器要有选项：只恢复了 configured 与选中 id 的话，下拉框里
      // 只剩「只用笔记检索」，读者没法换库，也没法把清掉的选项恢复回来。
      if (imaConfigured.value) {
        const bases = await window.api.ima.listKnowledgeBases()
        if (bases.ok) imaKnowledgeBases.value = bases.knowledgeBases
      }
    } catch {
      // 读设置失败不打断侧栏。
    }
  }

  async function saveIma() {
    if (imaTesting.value) return
    const clientId = imaClientId.value.trim()
    const apiKey = imaApiKey.value.trim()
    if (!clientId || !apiKey) {
      imaMessage.value = 'Client ID 与 API Key 都要填'
      imaMessageType.value = 'error'
      return
    }
    imaTesting.value = true
    imaMessage.value = ''
    try {
      await window.api.settings.set({ imaClientId: clientId, imaApiKey: apiKey })
      const tested = await window.api.ima.testConnection()
      if (!tested.ok) {
        imaMessage.value = tested.message
        imaMessageType.value = 'error'
        return
      }
      imaKnowledgeBases.value = tested.knowledgeBases
      imaConfigured.value = true
      imaUnreadable.value = false
      imaClientId.value = ''
      imaApiKey.value = ''
      imaMessage.value = `已连接，可检索 ima 笔记${tested.knowledgeBases.length ? `，发现 ${tested.knowledgeBases.length} 个知识库` : ''}`
      imaMessageType.value = 'success'
    } catch (error) {
      imaMessage.value = error instanceof Error ? error.message : '保存失败'
      imaMessageType.value = 'error'
    } finally {
      imaTesting.value = false
    }
  }

  async function pickImaKnowledgeBase(value: string) {
    imaKnowledgeBaseId.value = value
    try {
      await window.api.settings.set({ imaKnowledgeBaseId: value })
      imaMessage.value = value ? '已选定知识库' : '已改为只用笔记检索'
      imaMessageType.value = 'success'
    } catch {
      imaMessage.value = '保存知识库选择失败'
      imaMessageType.value = 'error'
    }
  }

  async function removeIma() {
    imaTesting.value = true
    try {
      await window.api.settings.set({ imaClientId: '', imaApiKey: '', imaKnowledgeBaseId: '' })
      imaConfigured.value = false
      imaUnreadable.value = false
      imaKnowledgeBases.value = []
      imaKnowledgeBaseId.value = ''
      imaMessage.value = '已断开 ima'
      imaMessageType.value = 'success'
    } finally {
      imaTesting.value = false
    }
  }

  async function refreshCraftState() {
    try {
      const res = await window.api.craft.status()
      craftConfigured.value = res.state.configured
      craftEndpoint.value = res.state.endpoint
    } catch {
      // 读状态失败不打断侧栏使用，按未配置显示。
    }
  }

  /** 读侧不另配端点：连的就是「Crafty 联动」里的地址与写入令牌，这里只测试与断开。 */
  async function testCraft() {
    if (craftTesting.value) return
    craftTesting.value = true
    craftMessage.value = ''
    try {
      const tested = await window.api.mcp.testConnection()
      if (!tested.ok) {
        craftMessage.value = tested.message
        craftMessageType.value = 'error'
        return
      }
      const listed = await window.api.mcp.listTools()
      if (listed.ok) craftTools.value = listed.tools
      craftMessage.value = `已连接，${tested.tools} 个只读工具可用`
      craftMessageType.value = 'success'
    } catch (error) {
      craftMessage.value = error instanceof Error ? error.message : '测试失败'
      craftMessageType.value = 'error'
    } finally {
      craftTesting.value = false
    }
  }

  /** 只断开会话，不清 Crafty 连接配置：推送还在用它。 */
  async function disconnectCraftSession() {
    craftTesting.value = true
    try {
      await window.api.mcp.disconnect()
      craftTools.value = []
      craftMessage.value = '已断开本轮连接'
      craftMessageType.value = 'success'
    } finally {
      craftTesting.value = false
    }
  }

  /** 状态条上的「已读至」：没有进度就直说，别显示一个空章节名。 */
  const readUptoTitle = computed(() => {
    const chapterId = book.value?.progress?.chapterId
    if (!chapterId) return '还没有阅读进度'
    return book.value?.chapters.find((chapter) => chapter.id === chapterId)?.title || '未知章节'
  })

  /**
   * 打开「聊书」后把抽屉滚到最底：抽屉内容比窗口高，输入框在对话末尾，
   * 不滚就得先往下翻半屏才找得到在哪里提问。
   */
  /** 问答列表里真正能滚的容器：body 自己 overflow:hidden，得往上找第一个真会滚的祖先。 */
  function chatScrollContainer(): HTMLElement | null {
    // 真正滚动的是消息列表：输入行在 .sider-bottom-dock 里，和消息区是兄弟，
    // 从输入行往上找永远找不到滚动容器。
    const list = document.querySelector<HTMLElement>('.chat-messages')
    if (list) return list
    let el = document.querySelector('.chat-input-row')?.parentElement ?? null
    while (el && el !== document.body) {
      if (el.scrollHeight > el.clientHeight + 4 && getComputedStyle(el).overflowY !== 'visible') break
      el = el.parentElement
    }
    return el && el !== document.body ? el : null
  }

  /** 用户是不是停在底部附近：判断新消息/流式增量要不要跟着往下拉。 */
  function chatNearBottom(el: HTMLElement): boolean {
    return el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  /** 强制到底：打开抽屉、切页签时用，无条件拉回。 */
  async function pinChatToBottom() {
    await nextTick()
    const el = chatScrollContainer()
    if (el) el.scrollTop = el.scrollHeight
  }

  /**
   * 消息级跟随：新消息或流式增量时，只有用户本来停在底部附近才跟着到底。
   * 用户主动上滚翻历史就不打断他，免得回答一出来就被拽回底部。
   */
  async function followChatIfAtBottom() {
    const el = chatScrollContainer()
    // 更新前记录是否停在底部，内容增长后保持跟随。
    const stick = el ? chatNearBottom(el) : false
    await nextTick()
    if (el && stick) el.scrollTop = el.scrollHeight
  }
  watch(showAiAssistant, (open) => {
    if (open) void pinChatToBottom()
  })
  watch(aiAssistantTab, (tab) => {
    if (tab === 'qa' && showAiAssistant.value) void pinChatToBottom()
  })

  return {
    aiSettingsOpen,
    aiRuntimeOpen,
    aiVerifyEvidence,
    aiApiKeyConfigured,
    aiTesting,
    setAiVerifyEvidence,
    testAiConnection,
    craftTesting,
    craftMessage,
    craftMessageType,
    craftTools,
    craftConfigured,
    craftEndpoint,
    imaClientId,
    imaApiKey,
    imaTesting,
    imaMessage,
    imaMessageType,
    imaConfigured,
    imaUnreadable,
    imaKnowledgeBases,
    imaKnowledgeBaseId,
    saveIma,
    pickImaKnowledgeBase,
    removeIma,
    testCraft,
    disconnectCraftSession,
    readUptoTitle,
    followChatIfAtBottom,
  }
}
