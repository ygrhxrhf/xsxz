/** 网络代理的共享类型：偏好、内核状态、订阅与测速。 */

/**
 * 内置浏览 / 下载的代理方式。
 *
 * - `off`：直连（默认）。系统代理也不走——很多人装着 PAC / 全局代理但只想让本站直连。
 * - `system`：跟随操作系统代理设置（Chromium 的默认行为）。
 * - `manual`：用下面 `ProxyPrefs.server` 指定的代理。
 */
/**
 * - `subscription`：本应用自己拉 sing-box 内核，用户只贴一条订阅链接。
 *   不依赖任何外部客户端，是「我只有订阅链接」时唯一可行的模式。
 */
export type ProxyMode = 'off' | 'system' | 'manual' | 'subscription'

/** 代理协议。只收这三种：Chromium 的 setProxy 也主要认这几个。 */
export type ProxyProtocol = 'http' | 'https' | 'socks4' | 'socks5'

/**
 * 代理配置。作用范围是浏览与下载共用的 `persist:novel` 分区，
 * 因此「浏览页能打开」与「下载能下」永远走同一条出口。
 */
export interface ProxyPrefs {
  mode: ProxyMode
  /** `http` / `https` / `socks4` / `socks5`。`manual` 模式才有意义。 */
  protocol: ProxyProtocol
  /** 主机名或 IP，不含协议前缀与端口。 */
  host: string
  /** 1–65535。 */
  port: number
  /** 代理认证用户名；留空表示不需要认证。 */
  username: string
  /** 是否已保存密码（渲染进程只拿布尔，明文只在主进程）。 */
  passwordConfigured: boolean
  /** 每行一条不走代理的地址，逗号或换行分隔；支持 `*` 通配与 CIDR。 */
  bypass: string
  /**
   * 订阅地址；`subscription` 模式必填。含节点凭据 token：落盘经 safeStorage
   * 加密为顶层 `proxySubscriptionUrlEnc`，`settings.json` 的 proxy 对象里留空；
   * 明文只经 getSettings 回渲染端 UI，agent 返回与云同步包都不带它。
   */
  subscriptionUrl: string
  /** 上次拉到的订阅正文是否还在（缓存命中与否只影响界面提示）。 */
  subscriptionCached: boolean
  /** 选中的节点序号；越界时按 0 处理。 */
  nodeIndex: number
}

/**
 * 内置代理内核（sing-box）的运行状态。
 *
 * 与 `ProxyPrefs` 是并列的两条来源：`ProxyPrefs` 连用户自己的本地代理，
 * 这个状态描述的是「本应用自己拉起来的内核」。
 */
export interface ProxyKernelState {
  status: 'stopped' | 'starting' | 'running' | 'error'
  /** 内核本地 mixed 端口；只有 running 时有值。 */
  port?: number
  /** 当前选中的节点名。 */
  nodeName?: string
  /** 当前节点的协议。 */
  nodeProtocol?: string
  /** 失败原因。 */
  message?: string
  /** 非致命警告（如当前节点 insecure=1 不验 TLS 证书）；界面在运行状态旁展示。 */
  warning?: string
}

/**
 * 下载并安装内置内核（sing-box）的结果。
 *
 * 安装是「下载官方 Release → 解压 → 落到 userData/proxy-kernel」，
 * 因此成功时带回文件路径与版本，界面不必再猜。
 */
export interface ProxyKernelInstallResult {
  ok: boolean
  message?: string
  /** 安装后的可执行文件路径；成功时有值。 */
  binaryPath?: string
  /** 安装的版本号；成功时有值。 */
  version?: string
}

/** 订阅解析结果概览，给界面显示节点数与协议分布。 */
export interface ProxySubscriptionState {
  total: number
  skipped: number
  byProtocol: Record<string, number>
  nodes: { name: string; protocol: string; insecure?: boolean }[]
}

/**
 * 订阅自动更新：定时重新拉订阅、比对节点、失败原因留给人看。
 *
 * 一期只做「定时重拉」——自动更新不等于自动换节点：换节点要重启内核，
 * 而重启会掐断正在进行的下载，所以换节点仍由本人点。
 */
export interface ProxyAutoUpdatePrefs {
  /** 是否开启定时重拉订阅。缺省 false。 */
  enabled: boolean
  /** 重拉间隔（分钟）。整数，1–1440；缺省 60。 */
  intervalMinutes: number
  /** 上次成功重拉的时间（ISO 字符串）；从未成功过为空串。 */
  lastUpdatedAt: string
  /** 上次重拉的失败原因；成功过或从未跑过为空串。 */
  lastError: string
}

/** 单个节点的测速结果。 */
export interface ProxyNodeSpeed {
  /** 节点序号，对应 `ProxySubscriptionState.nodes` 的下标。 */
  index: number
  name: string
  protocol: string
  /** 握手到首字节的毫秒数；探测失败为 -1。 */
  latencyMs: number
  /** 探测是否成功。 */
  ok: boolean
  /** 失败原因；成功时为空串。 */
  message: string
}

/** 一次多节点测速的完整结果。 */
export interface ProxySpeedTestResult {
  /** 各节点的测速结果，按节点序号升序。 */
  nodes: ProxyNodeSpeed[]
  /** 成功测速的节点数。 */
  succeeded: number
  /** 参与测速的节点总数。 */
  total: number
  /** 最快的节点序号；没有成功节点时为 -1。 */
  fastestIndex: number
}

/** 缺省直连：不改变任何现存用户的网络行为。 */
export const DEFAULT_PROXY_PREFS: ProxyPrefs = {
  mode: 'off',
  protocol: 'http',
  host: '',
  port: 7890,
  username: '',
  passwordConfigured: false,
  bypass: '',
  subscriptionUrl: '',
  subscriptionCached: false,
  nodeIndex: 0,
}
