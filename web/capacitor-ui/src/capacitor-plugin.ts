import { registerPlugin, PluginListenerHandle } from '@capacitor/core'
import { isOnboardingSandbox } from './lib/onboarding-mode'
import { type RenderEngineSettings, normalizeRenderEngineSettings } from './lib/render-settings'

export { type RenderEngineSettings, normalizeRenderEngineSettings }

/**
 * TarvenEnv 插件 —— 由原生侧 com.sillyclient.plugin.TarvenEnvPlugin 实现。
 *
 * 职责:provision/启动本地 Node 实例、进入/退出沉浸式 WebView(承酒馆,本地或远程)。
 * 端口与目标 URL 由前端实例数据决定,不再硬编码 8000。
 */

/** 本地实例的 SillyTavern 运行配置(映射管理面板全部设置项)。 */
export interface InstanceConfig {
  listen: boolean
  ipv4: boolean
  ipv6: boolean
  dnsIpv6: boolean
  heartbeat: number
  keepAlive: boolean
  /** Node.js V8 堆内存上限（MB）；0 或缺省表示自动默认，自定义范围 512–16384。 */
  maxOldSpaceSizeMb?: number
}

export const DEFAULT_CONFIG: InstanceConfig = {
  listen: false,
  ipv4: true,
  ipv6: false,
  dnsIpv6: false,
  heartbeat: 0,
  keepAlive: false,
  maxOldSpaceSizeMb: 0,
}

/** GitHub release 条目(来自 SillyTavern/SillyTavern releases)。 */
export interface GithubRelease {
  tag: string
  name?: string
  zipballUrl: string
  prerelease: boolean
  isBranch?: boolean
  isBundled?: boolean
}

/** SillyClient 应用自身的更新检查结果。 */
export interface AppUpdateInfo {
  currentVersion: string
  latestVersion: string
  updateAvailable: boolean
  releaseUrl?: string
  publishedAt?: string
  releaseSummary?: string
}

export type ContentOpenMode = 'webview' | 'browser'

/** 自检发现的本地实例。 */
export interface ScannedInstance {
  instanceId: string
  version: string
  path?: string
  sizeBytes: number
  hasServer: boolean
  createdAt?: string
  lastUsedAt?: string
  totalUsageMs?: number
}

/** 实例详情(管理面板「关于」真实数据)。 */
export interface InstanceInfo {
  instanceId: string
  version: string
  path: string
  sizeBytes: number
  createdAt: string
  lastUsedAt?: string
  totalUsageMs?: number
  status: string
}

export interface ImportArchiveSummary {
  importEntries: number
  importBytes: number
  skippedEntries: number
  skippedBytes: number
  hasSecrets: boolean
  hasConfig: boolean
  importable: boolean
}

/** 垃圾清理项。 */
export interface GarbageItem {
  path: string
  token: string
  type: 'orphan_instance' | 'orphan_cover' | 'temp_file' | 'cache'
  sizeBytes: number
  description: string
}

export type MaintenanceKind = 'download_cache' | 'broken_extension' | 'stale_extension_reference'
export type MaintenanceAction = 'delete_cache' | 'quarantine' | 'remove_disabled_reference'

export interface MaintenanceItem {
  id: string
  token: string
  kind: MaintenanceKind
  relativePath: string
  sizeBytes: number
  description: string
  confidence: 'owned' | 'suspected'
  defaultSelected: boolean
  action: MaintenanceAction
}

export interface MaintenanceScan {
  instanceId: string
  scanId: string
  expiresAt: number
  items: MaintenanceItem[]
  warnings: string[]
}

export interface MaintenanceResult {
  id: string
  success: boolean
  action?: MaintenanceAction
  error?: string
  freedBytes: number
  quarantinedBytes: number
  recoveryId?: string
}

export interface MaintenanceApplyResult {
  success: boolean
  results: MaintenanceResult[]
  freedBytes: number
  quarantinedBytes: number
  recoveryIds: string[]
}

export interface MaintenanceRecovery {
  recoveryId: string
  token: string
  createdAt: number
  description: string
  relativePath: string
  kind: MaintenanceKind
  action: MaintenanceAction
  sizeBytes: number
  canRestore: boolean
  conflict?: string
}

export interface CompanionPresetSelection {
  bundleId: 'sc-bordeaux'
  revision: number
}

export type PreinstalledExtensionId = 'tavern-helper' | 'littlewhitebox' | 'prompt-template' | 'dice'

export interface PreinstallSelection {
  revision: 1
  extensionIds: PreinstalledExtensionId[]
}

export type InstallPathMode = "root" | "exact"

export interface LegacyInstanceLocation {
  instanceId: string
  name: string
  currentPath: string
  targetPath: string
  version?: string
}

export interface InstanceRelocationResult {
  success: boolean
  instanceId: string
  oldPath: string
  newPath: string
  unchanged?: boolean
  retainedSourcePath?: string
}

export type DiagnosticArea =
  | 'picker'
  | 'create'
  | 'launch'
  | 'relocate'
  | 'import'
  | 'export'
  | 'manage'
  | 'settings'
  | 'maintenance'
  | 'cleanup'
  | 'rename'
  | 'terminal'
  | 'auth'
  | 'update'
  | 'onboarding'
  | 'runtime'

export interface DiagnosticReportInput {
  /** 问题发生的业务模块 */
  area: DiagnosticArea
  /** 失败阶段（如 coordinate-selected-directory、provision、start、picker-dismiss 等） */
  stage?: string
  /** 原生或运行态错误码/域（如 NSCocoaErrorDomain:257、PICKER_ABNORMAL_DISMISS、EACCES 等） */
  errorCode?: string
  /** 经客户端脱敏后的技术摘要（已剥离本机路径、用户名、URL、实例名与凭据） */
  summary: string
  /** 面向用户展示的友好提示文案 */
  userMessage?: string
  /** 用户可选填写的简短补充说明（最多 200 字，自动脱敏） */
  userNote?: string
  /** 平台标识（ios / android / windows / web） */
  platform?: string
  /** 客户端版本号 */
  appVersion?: string
  /** 耗时毫秒数（可选，如选择器异常闪退耗时） */
  elapsedMs?: number
  /** 客户端诊断指纹（用于服务端去重与限流） */
  fingerprint?: string
}

export type DiagnosticDeliveryMode =
  | 'native'
  | 'sentry'
  | 'relay'
  | 'local-gh'
  | 'github-prefill'

export interface DiagnosticReportResult {
  ok: boolean
  reportId?: string
  reportUrl?: string
  deliveryMode?: DiagnosticDeliveryMode
  deduplicated?: boolean
  message?: string
}

export interface ProvisionAndStartResult {
  ready: boolean
  error?: string
  cancelled?: boolean
  installPath?: string
  installPathMode?: InstallPathMode
}

export interface ReloadTavernResult {
  success?: boolean;
  reloaded?: boolean;
  reason?: "no-tavern-open" | string;
}

export interface TarvenEnvPlugin {
  provisionAndStart(options: {
    port: number
    instanceId: string
    /** 初始目录显示名；既有实例标识与路径保持不变。 */
    instanceName?: string
    operationId?: string
    version: string
    /**
     * 创建意图仅创建向导声明为 true，且安装源只允许在创建时携带。
     * 启动既有实例绝不携带——后端据此在实例目录丢失/损坏时拒绝静默全新安装顶替用户数据。
     */
    createIntent?: boolean
    zipballUrl?: string
    localZipPath?: string
    /** Complete native installation path; unsupported locations fail without fallback. */
    installPath?: string
    installPathMode?: InstallPathMode
    companionPreset?: CompanionPresetSelection
    preinstall?: PreinstallSelection
    config: InstanceConfig
  }): Promise<ProvisionAndStartResult>

  enterImmersive(options: {
    url: string
    instanceId?: string
    showGestureHint?: boolean
  }): Promise<void>
  /** Open a credential-free HTTP(S) page in the system browser, never the Tavern view. */
  openExternalUrl(options: { url: string }): Promise<void>
  exitImmersive(): Promise<void>
  returnToTavern(): Promise<void>
  closeTavern(options?: { instanceId?: string; operationId?: string }): Promise<void>
  getStatus(): Promise<{ serverReady: boolean; mode: string; url?: string; instanceId?: string; operationId?: string }>

  /** 拉取 GitHub SillyTavern releases 列表。 */
  fetchReleases(): Promise<{ releases: GithubRelease[] }>

  /** Installation selectors return an executable root; source selectors may return document URIs. */
  pickDirectory(options?: { purpose?: "installation" | "source" }): Promise<{
    name: string
    path: string
    installPathMode?: InstallPathMode
  }>

  /** 读取应用级设置；instancesRoot 为当前默认实例存储根（实例是其直接子目录）。 */
  getAppSettings(): Promise<{ instancesRoot?: string; defaultInstancesRoot?: string; configuredInstancesRoot?: string }>

  /** 设置默认实例存储根；path 留空恢复出厂默认。仅影响之后创建的实例。 */
  setInstancesRoot(options?: { path?: string }): Promise<{ instancesRoot: string | null; configured: boolean }>

  /** 调用系统图片选择器,把图片复制到 covers/{instanceId},返回可加载的文件路径。 */
  pickImage(options: { instanceId: string }): Promise<{ path: string; url?: string }>

  /** 调用系统文件选择器，选择 SillyTavern ZIP；数据导入可保留文档 URI。 */
  pickZipFile(options?: { purpose?: "instanceSource" | "dataImport" }): Promise<{
    path: string
    sizeBytes: number
    uri?: string
    direct?: boolean
  }>

  /** 自检:扫描本地已存在的酒馆实例目录。 */
  scanInstances(): Promise<{ instances: ScannedInstance[] }>

  /** 读取实例详情(关于页真实数据)。 */
  getInstanceInfo(options: { instanceId: string; installPath?: string; port?: number; includeSize?: boolean }): Promise<InstanceInfo>

  /** 在当前平台的原生控制台中执行命令。 */
  sendCommand(options: { text: string; instanceId?: string }): Promise<void>

  /** 刷新酒馆 WebView（可选传入 ignoreCache 强刷清缓存；无已打开酒馆时返回 reloaded: false 而不抛错）。 */
  reloadTavern(options?: { ignoreCache?: boolean }): Promise<ReloadTavernResult | void>

  /** 清空宿主 WebView 缓存/Cookie/历史。 */
  clearWebViewData(): Promise<void>

  /** 获取安全 insets(挖孔/状态栏避让)。 */
  getSafeInsets(): Promise<{ top: number; bottom: number; left: number; right: number }>

  /** 启用/禁用酒馆 WebView 下拉刷新（Android / iOS 生效，Windows 为空实现）。 */
  setPullToRefresh(options: { enabled: boolean }): Promise<void>

  /** 获取和设置酒馆沉浸式页面渲染设置（取色开关、全时/单次取色模式、点击光效、性能优化预设）。 */
  getRenderEngineSettings(): Promise<RenderEngineSettings>
  setRenderEngineSettings(options: Partial<RenderEngineSettings>): Promise<void>

  /** Windows: 获取和保存酒馆内容的全局打开方式。 */
  getContentOpenMode(): Promise<{ mode: ContentOpenMode }>
  setContentOpenMode(options: { mode: ContentOpenMode }): Promise<{ mode: ContentOpenMode }>

  /** 只读预检：压缩包里有多少用户数据会被导入、多少依赖/程序文件会被忽略。 */
  inspectImportArchive(options: { archivePath?: string; archiveUri?: string }): Promise<ImportArchiveSummary>

  /** 把压缩包里的用户数据无损导入到已有实例：只覆盖用户数据，依赖与程序文件永不写入。 */
  importInstanceData(options: {
    instanceId: string
    installPath?: string
    archivePath?: string
    archiveUri?: string
    includeOptional?: boolean
    operationId?: string
  }): Promise<{ imported: number; bytes: number; skipped: number }>

  /** 导出实例为 ZIP（支持弹窗选择保存位置），返回保存路径与字节数；取消可能由平台返回 canceled 或 reject。 */
  exportInstance(options: { instanceId: string; installPath?: string; targetZipPath?: string }): Promise<{ path: string; bytes: number; canceled?: boolean; cancelled?: boolean }>

  /** 将远程实例的 Basic Auth 凭据写入平台安全存储。password 省略时保留现有密码。 */
  setRemoteBasicAuth(options: {
    instanceId: string
    username: string
    password?: string
  }): Promise<{ configured: boolean; username: string }>

  /** 查询远程实例是否已经配置 Basic Auth，不返回密码。 */
  getRemoteBasicAuthStatus(options: {
    instanceId: string
  }): Promise<{ configured: boolean; username?: string }>

  /** 删除远程实例对应的 Basic Auth 凭据。 */
  clearRemoteBasicAuth(options: { instanceId: string }): Promise<{ success: boolean }>

  /** 探测远程实例是否在线(原生 HEAD 请求,绕过 WebView CORS)。 */
  pingUrl(options: {
    url: string
    instanceId?: string
    username?: string
    password?: string
  }): Promise<{ online: boolean; statusCode?: number; authRequired?: boolean; error?: string }>

  /** 卸载实例:删除安装目录和封面图。 */
  uninstallInstance(options: { instanceId: string; installPath?: string; port?: number }): Promise<{ success: boolean; freedBytes: number; instanceId?: string; warning?: string }>

  /** 清理垃圾:扫描孤立文件/目录,返回可清理项。dryRun=true 仅扫描不删除。 */
  cleanGarbage(options: { dryRun: boolean; activeInstanceIds?: string[]; activeCoverPaths?: string[] }): Promise<{ items: GarbageItem[]; totalBytes: number }>

  /** 删除指定垃圾项(按 path)。 */
  deleteGarbageItem(options: { path: string; token?: string }): Promise<{ success: boolean; error?: string }>

  scanInstanceMaintenance(options: { instanceId: string; installPath?: string }): Promise<MaintenanceScan>
  applyInstanceMaintenance(options: {
    instanceId: string
    scanId: string
    items: { id: string; token: string }[]
    installPath?: string
  }): Promise<MaintenanceApplyResult>
  listInstanceMaintenanceRecovery(options: { instanceId: string; installPath?: string }): Promise<{
    items: MaintenanceRecovery[]
    warnings: string[]
  }>
  restoreInstanceMaintenance(options: {
    instanceId: string
    recoveryId: string
    token: string
    installPath?: string
  }): Promise<{ success: boolean; recoveryId?: string; relativePath?: string; error?: string }>

  /** 单个实例无损迁移 / 路径重定位 */
  relocateInstance(options: {
    instanceId: string
    targetPath?: string
    installPath?: string
  }): Promise<InstanceRelocationResult>

  /** 重命名实例并同步修改底层物理存储文件夹与注册表 */
  renameInstance(options: {
    instanceId: string
    newName: string
    installPath?: string
  }): Promise<{
    success: boolean
    oldId: string
    newId: string
    oldPath: string
    newPath: string
  }>

  /** 设置或更新实例访问密码（本地安全开关） */
  setInstancePassword(options: {
    instanceId: string
    password?: string
    oldPassword?: string
  }): Promise<{
    success: boolean
    hasPassword: boolean
  }>

  /** 校验实例访问密码 */
  verifyInstancePassword(options: {
    instanceId: string
    password: string
  }): Promise<{
    valid: boolean
  }>

  /** 查询实例是否设置了访问密码 */
  hasInstancePassword(options: {
    instanceId: string
  }): Promise<{
    hasPassword: boolean
  }>

  /** 解除并清除实例访问密码 */
  clearInstancePassword(options: {
    instanceId: string
    oldPassword?: string
  }): Promise<{
    success: boolean
  }>

  /** 批量获取所有实例的密码保护状态 */
  listInstancePasswordStatus(): Promise<Record<string, boolean>>

  /** 提交脱敏诊断报告（仅在真实异常且用户点击上报时触发，不含实例名、聊天数据、密码、API Key 或敏感本机路径）。 */
  submitDiagnosticReport(options: DiagnosticReportInput): Promise<DiagnosticReportResult>

  addListener(
    eventName: 'log' | 'progress' | 'ready' | 'mode' | 'error',
    listenerFunc: (data: TarvenEvent) => void,
  ): Promise<PluginListenerHandle>
}

export interface TarvenEvent {
  instanceId?: string
  operationId?: string
  source?: 'command'
  message?: string
  line?: string
  text?: string
  level?: string
  percent?: number
  stage?: string
  ready?: boolean
  url?: string
  port?: number
  mode?: string
  tavernRunning?: boolean
  lastUsedAt?: string
  totalUsageMs?: number
}

const nativeEnvironment = registerPlugin<TarvenEnvPlugin>('TarvenEnv',
  import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('nativePreview') === '1'
    ? { web: async () => (await import('./dev/native-preview')).nativePreview }
    : undefined,
)

export const TarvenEnv: TarvenEnvPlugin = isOnboardingSandbox
  ? new Proxy({} as TarvenEnvPlugin, {
      get(_target, property) {
        if (property === 'then') return undefined
        return async (...args: unknown[]) => {
          const { onboardingEnvironment } = await import('./components/onboarding/onboarding-runtime')
          const method = onboardingEnvironment[property as keyof TarvenEnvPlugin]
          return Reflect.apply(method, onboardingEnvironment, args)
        }
      },
    })
  : nativeEnvironment
