import { Capacitor } from "@capacitor/core";
import type {
  TarvenEnvPlugin,
  TarvenEvent,
  GarbageItem,
  MaintenanceItem,
  MaintenanceScan,
  MaintenanceRecovery,
} from "../capacitor-plugin";
import { normalizeRenderEngineSettings } from "../lib/render-settings";
import type { RenderEngineSettings } from "../lib/render-settings";
import { exactInstallTarget } from "../lib/install-location";
import { validateExternalUrl } from "../lib/external-url";

type EventName = Parameters<TarvenEnvPlugin["addListener"]>[0];
const listeners = new Map<EventName, Set<(event: TarvenEvent) => void>>();
const calls: { method: string; options?: unknown }[] = [];
const pending = new Map<string, { instanceId: string; port: number; path: string; resolve: (value: { ready: boolean }) => void }>();
const credentials = new Map<string, string>();
let listenerDelay = 0;
let manualProvision = false;
let failDeletes = new Set<string>();
let failCommands = false;
let status: Awaited<ReturnType<TarvenEnvPlugin["getStatus"]>> = { serverReady: false, mode: "launcher" };
let openMode: "webview" | "browser" = "webview";
let renderEngineSettings = normalizeRenderEngineSettings(null);
interface RenderSettingsFixture {
  settings?: Partial<RenderEngineSettings>;
  readDelay?: number;
  writeDelay?: number;
  readError?: string | null;
  writeError?: string | null;
}
let renderSettingsFixture: RenderSettingsFixture = {};
interface DiagnosticReportFixture {
  ok?: boolean;
  reportId?: string;
  message?: string;
  delay?: number;
  rejectMessage?: string | null;
}
let diagnosticReportFixture: DiagnosticReportFixture = {};
let reportCounter = 1041;
let directoryError: string | { message: string; code?: string; stage?: string } | null = null;
let provisionError: string | null = null;
let migrated = new Map<string, string>();
let scannedInstanceIds = ["preview-local", "preview-second"];
type DirectorySelection = Awaited<ReturnType<TarvenEnvPlugin["pickDirectory"]>>;
type ZipSelection = Awaited<ReturnType<TarvenEnvPlugin["pickZipFile"]>>;
type ExportResult = Awaited<ReturnType<TarvenEnvPlugin["exportInstance"]>>;
let platform: "windows" | "android" | "ios" = "windows";
let directorySelection: DirectorySelection | null | undefined;
let directoryDelay = 0;
let zipSelection: ZipSelection | null | undefined;
let exportResult: ExportResult | null = null;
let exportRejectMessage: string | null = null;

function syntheticRoot() {
  return platform === "windows" ? "D:\\Synthetic" : platform === "android"
    ? "/data/user/0/com.sillyclient/files/tarven/installations" : "/private/Synthetic/Documents/instances";
}
interface MaintenanceFixture {
  failIds?: string[];
  expired?: boolean;
  delayByInstance?: Record<string, number>;
  restoreConflict?: boolean;
}
let maintenanceFixture: MaintenanceFixture = {};
let maintenanceCounter = 0;
const maintenanceItems = new Map<string, MaintenanceItem[]>();
const maintenanceScans = new Map<string, MaintenanceScan>();
const maintenanceRecoveries = new Map<string, MaintenanceRecovery[]>();
const garbage: GarbageItem[] = [
  { path: "synthetic/cache-a", token: "preview-token-a", type: "cache", sizeBytes: 1024, description: "合成缓存 A" },
  { path: "synthetic/cache-b", token: "preview-token-b", type: "cache", sizeBytes: 2048, description: "合成缓存 B" },
];

function emit(name: EventName, event: TarvenEvent) {
  for (const listener of listeners.get(name) || []) listener(event);
}

function complete(operationId: string, ready = true) {
  const operation = pending.get(operationId);
  if (!operation) return;
  pending.delete(operationId);
  if (ready) migrated.set(operation.instanceId, operation.path);
  const event = {
    instanceId: operation.instanceId, operationId, ready, port: operation.port,
    url: `http://127.0.0.1:${operation.port}/`,
  };
  if (status.operationId === operationId) status = { ...status, serverReady: ready, url: event.url };
  emit("ready", event);
  operation.resolve({ ready });
}

function redactRecordedOptions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactRecordedOptions);
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = /password|secret|token/i.test(key) ? "[redacted]" : redactRecordedOptions(entry);
  }
  return result;
}

function record(method: string, options?: unknown) {
  calls.push({ method, options: redactRecordedOptions(options) });
}

function scopedMaintenance(instanceId: string): MaintenanceItem[] {
  const existing = maintenanceItems.get(instanceId);
  if (existing) return existing;
  const items: MaintenanceItem[] = [
    { id: `${instanceId}-cache`, token: "", kind: "download_cache", relativePath: ".sillyclient-maintenance/download-cache/synthetic",
      sizeBytes: 4096, description: "已核验的过期下载缓存", confidence: "owned", defaultSelected: true, action: "delete_cache" },
    { id: `${instanceId}-extension`, token: "", kind: "broken_extension", relativePath: `data/default-user/extensions/${instanceId}-incomplete`,
      sizeBytes: 2048, description: `${instanceId}-incomplete · 缺少 manifest.json`, confidence: "suspected", defaultSelected: false, action: "quarantine" },
    { id: `${instanceId}-reference`, token: "", kind: "stale_extension_reference", relativePath: "data/default-user/settings.json#third-party/synthetic-missing",
      sizeBytes: 512, description: "synthetic-missing · 无对应目录的禁用记录", confidence: "suspected", defaultSelected: false, action: "remove_disabled_reference" },
  ];
  maintenanceItems.set(instanceId, items);
  return items;
}
function maintenanceStopped() {
  if (status.serverReady || status.operationId) throw new Error("Synthetic runtime is busy");
}

function buildNativeError(input: string | { message: string; code?: string; stage?: string }): Error {
  if (typeof input === "string") return new Error(input);
  const error = new Error(input.message) as Error & { code?: string; stage?: string };
  if (input.code) error.code = input.code;
  if (input.stage) error.stage = input.stage;
  return error;
}

export const nativePreview: TarvenEnvPlugin = {
  async addListener(name, callback) {
    if (listenerDelay) await new Promise(resolve => setTimeout(resolve, listenerDelay));
    const group = listeners.get(name) || new Set();
    listeners.set(name, group);
    group.add(callback);
    return { remove: async () => { group.delete(callback); } };
  },
  async provisionAndStart(options) {
    record("provisionAndStart", options);
    if (platform === "ios" && options.localZipPath) {
      throw new Error("iOS 不支持从 ZIP 安装运行时");
    }
    if (provisionError) {
      throw new Error(provisionError);
    }
    const operationId = options.operationId || "legacy-preview";
    status = { serverReady: false, mode: "launcher", instanceId: options.instanceId, operationId };
    emit("log", { instanceId: options.instanceId, operationId, message: "合成运行时：准备启动", level: "info" });
    const result = new Promise<{ ready: boolean }>(resolve => {
      pending.set(operationId, {
        instanceId: options.instanceId, port: options.port, resolve,
        path: exactInstallTarget(options.installPath || syntheticRoot(), options.installPath ? options.installPathMode || "exact" : "root", options.instanceId)!,
      });
    });
    if (!manualProvision) setTimeout(() => complete(operationId), 150);
    return result;
  },
  async closeTavern(options) {
    record("closeTavern", options);
    if (options?.instanceId && status.instanceId && options.instanceId !== status.instanceId) return;
    const stopped = status;
    status = { serverReady: false, mode: "launcher" };
    emit("ready", { ready: false, instanceId: stopped.instanceId, operationId: stopped.operationId });
    emit("mode", { mode: "launcher", tavernRunning: false, instanceId: stopped.instanceId, operationId: stopped.operationId });
  },
  async enterImmersive(options) {
    record("enterImmersive", options);
    const url = validateExternalUrl(options.url);
    if (!options.instanceId?.trim()) {
      await nativePreview.openExternalUrl({ url });
      return;
    }
    const target = new URL(url);
    if (["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)
      && status.serverReady && options.instanceId !== status.instanceId) {
      throw new Error("Synthetic native instance mismatch");
    }
    status = { ...status, mode: "tavern" };
  },
  async openExternalUrl(options) {
    const url = validateExternalUrl(options.url);
    record("openExternalUrl", { url });
  },
  async exitImmersive() { record("exitImmersive"); status = { ...status, mode: "launcher" }; },
  async returnToTavern() { record("returnToTavern"); },
  async getStatus() { record("getStatus"); return { ...status }; },
  async fetchReleases() {
    return {
      releases: [{
        tag: "1.19.0",
        zipballUrl: platform === "ios" ? "" : "https://example.test/synthetic.zip",
        prerelease: false,
      }],
    };
  },
  async getAppSettings() {
    record("getAppSettings", {});
    const instancesRoot = syntheticRoot();
    return { instancesRoot, defaultInstancesRoot: instancesRoot };
  },
  async setInstancesRoot(options) {
    record("setInstancesRoot", options ?? {});
    const instancesRoot = options?.path || syntheticRoot();
    return { instancesRoot, configured: Boolean(options?.path) };
  },
  async pickDirectory(options) {
    record("pickDirectory", options);
    if (directoryDelay) await new Promise(resolve => setTimeout(resolve, directoryDelay));
    if (directoryError) {
      throw buildNativeError(directoryError);
    }
    const selection = directorySelection === undefined ? {
      name: "Synthetic", path: platform === "windows" ? "D:\\Synthetic\\Tavern" : syntheticRoot(),
      ...(options?.purpose === "installation" ? { installPathMode: "root" as const } : {}),
    } : directorySelection;
    if (selection === null) {
      const cancelError = new Error("cancelled") as Error & { code?: string };
      cancelError.code = "PICKER_CANCELLED";
      throw cancelError;
    }
    return { ...selection };
  },
  async pickImage() { return { path: "" }; },
  async pickZipFile() {
    if (zipSelection === null) {
      const cancelError = new Error("cancelled") as Error & { code?: string };
      cancelError.code = "PICKER_CANCELLED";
      throw cancelError;
    }
    return zipSelection || { path: "D:\\Synthetic\\backup.zip", sizeBytes: 1 };
  },
  async scanInstances() {
    return { instances: scannedInstanceIds.map(instanceId => ({
      instanceId, version: "1.19.0", sizeBytes: 1, hasServer: true,
      path: migrated.get(instanceId) || exactInstallTarget(syntheticRoot(), "root", instanceId),
    })) };
  },
  async getInstanceInfo(options) {
    record("getInstanceInfo", options);
    return {
      instanceId: options.instanceId, version: "1.19.0", sizeBytes: 1,
      path: migrated.get(options.instanceId) || options.installPath || exactInstallTarget(syntheticRoot(), "root", options.instanceId)!,
      createdAt: "2026-10-03", status: status.serverReady ? "running" : "stopped",
    };
  },
  async sendCommand(options) {
    record("sendCommand", options);
    if (failCommands) throw new Error("Synthetic command failure");
    emit("log", {
      instanceId: options.instanceId, operationId: status.operationId,
      message: `合成命令已接收: ${options.text}`, level: "info", source: "command",
    });
  },
  async reloadTavern(options?: { ignoreCache?: boolean }) {
    record("reloadTavern", options);
    return { success: true, reloaded: true };
  },
  async clearWebViewData() { record("clearWebViewData"); },
  async exportInstance(options: { instanceId: string; installPath?: string; targetZipPath?: string }) {
    record("exportInstance", options);
    if (exportRejectMessage) throw new Error(exportRejectMessage);
    if (exportResult) return { ...exportResult };
    return { path: options.targetZipPath || `C:\\exports\\${options.instanceId}.zip`, bytes: 1024 };
  },
  async inspectImportArchive(options: { archivePath?: string; archiveUri?: string }) {
    record("inspectImportArchive", options);
    return { importEntries: 10, importBytes: 2048, skippedEntries: 0, skippedBytes: 0, hasSecrets: false, hasConfig: true, importable: true };
  },
  async importInstanceData(options: { instanceId: string; installPath?: string; archivePath?: string; archiveUri?: string; includeOptional?: boolean; operationId?: string }) {
    record("importInstanceData", options);
    return { imported: 10, bytes: 2048, skipped: 0 };
  },
  async getSafeInsets() { return { top: 0, bottom: 0, left: 0, right: 0 }; },
  async setPullToRefresh() {},
  async getRenderEngineSettings() {
    record("getRenderEngineSettings");
    const settings = { ...renderEngineSettings };
    if (renderSettingsFixture.readDelay) await new Promise(resolve => setTimeout(resolve, renderSettingsFixture.readDelay));
    if (renderSettingsFixture.readError) throw new Error(renderSettingsFixture.readError);
    return settings;
  },
  async setRenderEngineSettings(options) {
    record("setRenderEngineSettings", options);
    if (renderSettingsFixture.writeDelay) await new Promise(resolve => setTimeout(resolve, renderSettingsFixture.writeDelay));
    if (renderSettingsFixture.writeError) throw new Error(renderSettingsFixture.writeError);
    renderEngineSettings = normalizeRenderEngineSettings({ ...renderEngineSettings, ...options });
  },
  async getContentOpenMode() { return { mode: openMode }; },
  async setContentOpenMode(options) { openMode = options.mode; return options; },
  async setRemoteBasicAuth(options) {
    credentials.set(options.instanceId, options.username);
    return { configured: true, username: options.username };
  },
  async getRemoteBasicAuthStatus(options) {
    const username = credentials.get(options.instanceId);
    return { configured: !!username, username };
  },
  async clearRemoteBasicAuth(options) { credentials.delete(options.instanceId); return { success: true }; },
  async pingUrl() { return { online: true }; },
  async uninstallInstance(options) {
    record("uninstallInstance", options);
    migrated.delete(options.instanceId);
    credentials.delete(`pwd:${options.instanceId}`);
    scannedInstanceIds = scannedInstanceIds.filter(id => id !== options.instanceId);
    return { success: true, freedBytes: 1, instanceId: options.instanceId };
  },
  async cleanGarbage(options) { record("cleanGarbage", options); return { items: garbage.map(item => ({ ...item })), totalBytes: 3072 }; },
  async deleteGarbageItem(options) {
    record("deleteGarbageItem", options);
    if (failDeletes.has(options.path)) return { success: false, error: "Synthetic deletion refusal" };
    if (!garbage.some(item => item.path === options.path && item.token === options.token)) throw new Error("Invalid scan token");
    return { success: true };
  },
  async scanInstanceMaintenance(options) {
    record("scanInstanceMaintenance", options);
    maintenanceStopped();
    const delay = maintenanceFixture.delayByInstance?.[options.instanceId] || 0;
    const expired = maintenanceFixture.expired;
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    const scanId = `preview-scan-${++maintenanceCounter}`;
    const scan: MaintenanceScan = {
      instanceId: options.instanceId, scanId, expiresAt: Date.now() + (expired ? -1 : 5 * 60_000),
      items: scopedMaintenance(options.instanceId).map(item => ({ ...item, token: `${scanId}-${item.id}` })),
      warnings: ["合成维护数据，不读写真实实例"],
    };
    maintenanceScans.set(options.instanceId, scan);
    return scan;
  },
  async applyInstanceMaintenance(options) {
    record("applyInstanceMaintenance", options);
    maintenanceStopped();
    const scan = maintenanceScans.get(options.instanceId);
    if (!scan || scan.scanId !== options.scanId || scan.expiresAt <= Date.now()) throw new Error("维护扫描已过期");
    if (options.items.some(selection => !scan.items.some(item => item.id === selection.id && item.token === selection.token))) {
      throw new Error("Invalid synthetic maintenance token");
    }
    const results = options.items.map(selection => {
      const item = scan.items.find(candidate => candidate.id === selection.id)!;
      if (maintenanceFixture.failIds?.includes(item.id)) return {
        id: item.id, success: false, action: item.action, error: "Synthetic item changed; preserved",
        freedBytes: 0, quarantinedBytes: 0,
      };
      const recoveryId = `preview-recovery-${++maintenanceCounter}`;
      const recovery: MaintenanceRecovery = {
        recoveryId, token: `restore-${recoveryId}`, createdAt: Date.now(), description: item.description,
        relativePath: item.relativePath, kind: item.kind, action: item.action, sizeBytes: item.sizeBytes, canRestore: true,
      };
      maintenanceRecoveries.set(options.instanceId, [...(maintenanceRecoveries.get(options.instanceId) || []), recovery]);
      return { id: item.id, success: true, action: item.action, freedBytes: 0,
        quarantinedBytes: item.kind === "stale_extension_reference" ? 0 : item.sizeBytes, recoveryId };
    });
    maintenanceScans.delete(options.instanceId);
    const completed = new Set(results.filter(result => result.success).map(result => result.id));
    maintenanceItems.set(options.instanceId, scopedMaintenance(options.instanceId).filter(item => !completed.has(item.id)));
    return { success: results.every(result => result.success), results, freedBytes: 0,
      quarantinedBytes: results.reduce((total, result) => total + result.quarantinedBytes, 0),
      recoveryIds: results.flatMap(result => result.recoveryId ? [result.recoveryId] : []) };
  },
  async listInstanceMaintenanceRecovery(options) {
    record("listInstanceMaintenanceRecovery", options);
    maintenanceStopped();
    return { items: (maintenanceRecoveries.get(options.instanceId) || []).map(item => maintenanceFixture.restoreConflict
      ? { ...item, canRestore: false, token: "", conflict: "同名目录已存在，不能覆盖" } : { ...item }), warnings: [] };
  },
  async restoreInstanceMaintenance(options) {
    record("restoreInstanceMaintenance", options);
    maintenanceStopped();
    const item = maintenanceRecoveries.get(options.instanceId)?.find(candidate => candidate.recoveryId === options.recoveryId);
    if (!item || !options.token || item.token !== options.token || maintenanceFixture.restoreConflict) {
      return { success: false, error: "Synthetic restore refused; destination preserved" };
    }
    maintenanceRecoveries.set(options.instanceId,
      maintenanceRecoveries.get(options.instanceId)!.filter(candidate => candidate.recoveryId !== options.recoveryId));
    return { success: true, recoveryId: options.recoveryId, relativePath: item.relativePath };
  },
  async relocateInstance(options) {
    record("relocateInstance", options);
    maintenanceStopped();
    const oldPath = migrated.get(options.instanceId)
      || options.installPath
      || exactInstallTarget(syntheticRoot(), "root", options.instanceId)!;
    const newPath = options.targetPath || exactInstallTarget(syntheticRoot(), "root", options.instanceId)!;
    migrated.set(options.instanceId, newPath);
    if (!scannedInstanceIds.includes(options.instanceId)) scannedInstanceIds.push(options.instanceId);
    return { success: true, instanceId: options.instanceId, oldPath, newPath, unchanged: oldPath === newPath };
  },
  async renameInstance(options) {
    record("renameInstance", options);
    maintenanceStopped();
    const oldPath = migrated.get(options.instanceId)
      || options.installPath
      || exactInstallTarget(syntheticRoot(), "root", options.instanceId)!;
    const folderName = options.newName.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "-").slice(0, 100) || "instance";
    const newId = platform === "ios" ? options.instanceId : folderName;
    const separatorAt = Math.max(oldPath.lastIndexOf("/"), oldPath.lastIndexOf("\\"));
    const newPath = oldPath.slice(0, separatorAt + 1) + folderName;
    migrated.delete(options.instanceId);
    migrated.set(newId, newPath);
    scannedInstanceIds = [...new Set(scannedInstanceIds.map(id => id === options.instanceId ? newId : id))];
    return {
      success: true,
      oldId: options.instanceId,
      newId,
      oldPath,
      newPath,
    };
  },
  async setInstancePassword(options) {
    record("setInstancePassword", options);
    const existing = credentials.get(`pwd:${options.instanceId}`);
    if (existing && (!options.oldPassword || options.oldPassword !== existing)) {
      throw new Error("原访问密码错误，无法更改或解除");
    }
    if (!options.password || !options.password.trim()) {
      credentials.delete(`pwd:${options.instanceId}`);
      return { success: true, hasPassword: false };
    }
    credentials.set(`pwd:${options.instanceId}`, options.password.trim());
    return { success: true, hasPassword: true };
  },
  async verifyInstancePassword(options) {
    record("verifyInstancePassword", options);
    const existing = credentials.get(`pwd:${options.instanceId}`);
    if (!existing) return { valid: true };
    return { valid: options.password === existing };
  },
  async hasInstancePassword(options) {
    record("hasInstancePassword", options);
    return { hasPassword: credentials.has(`pwd:${options.instanceId}`) };
  },
  async clearInstancePassword(options) {
    record("clearInstancePassword", options);
    const existing = credentials.get(`pwd:${options.instanceId}`);
    if (existing && (!options.oldPassword || options.oldPassword !== existing)) {
      throw new Error("原访问密码错误，无法解除密码保护");
    }
    credentials.delete(`pwd:${options.instanceId}`);
    return { success: true };
  },
  async listInstancePasswordStatus() {
    record("listInstancePasswordStatus", {});
    const result: Record<string, boolean> = {};
    for (const key of credentials.keys()) {
      if (key.startsWith("pwd:")) {
        result[key.slice(4)] = true;
      }
    }
    return result;
  },
  async submitDiagnosticReport(options) {
    record("submitDiagnosticReport", options);
    const delay = diagnosticReportFixture.delay ?? 260;
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    if (diagnosticReportFixture.rejectMessage) {
      throw new Error(diagnosticReportFixture.rejectMessage);
    }
    if (diagnosticReportFixture.ok === false) {
      return {
        ok: false,
        message: diagnosticReportFixture.message || "反馈服务暂时不可用，请稍后重试",
      };
    }
    const reportId = diagnosticReportFixture.reportId || `SC-${++reportCounter}`;
    return { ok: true, reportId };
  },
};

export function installNativePreview() {
  const global = window as typeof window & {
    __SILLYCLIENT_PLATFORM__?: string;
    __SILLYCLIENT_TEST__?: unknown;
    __SILLYCLIENT_PREVIEW_FIXTURE__?: {
      scannedInstanceIds?: string[];
      status?: Awaited<ReturnType<TarvenEnvPlugin["getStatus"]>>;
      contentOpenMode?: "webview" | "browser";
      maintenance?: MaintenanceFixture;
      platform?: "windows" | "android" | "ios";
      directorySelection?: DirectorySelection | null;
      directoryDelay?: number;
      directoryError?: string | { message: string; code?: string; stage?: string } | null;
      provisionError?: string | null;
      zipSelection?: ZipSelection | null;
      exportResult?: ExportResult | null;
      exportRejectMessage?: string | null;
      renderSettings?: RenderSettingsFixture;
      diagnosticReport?: DiagnosticReportFixture;
    };
  };
  const params = new URLSearchParams(window.location?.search || "");
  if (global.__SILLYCLIENT_PREVIEW_FIXTURE__?.scannedInstanceIds) {
    scannedInstanceIds = [...global.__SILLYCLIENT_PREVIEW_FIXTURE__.scannedInstanceIds];
  }
  if (global.__SILLYCLIENT_PREVIEW_FIXTURE__?.status) {
    status = { ...global.__SILLYCLIENT_PREVIEW_FIXTURE__.status };
  }
  if (global.__SILLYCLIENT_PREVIEW_FIXTURE__?.contentOpenMode) {
    openMode = global.__SILLYCLIENT_PREVIEW_FIXTURE__.contentOpenMode;
  }
  if (global.__SILLYCLIENT_PREVIEW_FIXTURE__?.maintenance) {
    maintenanceFixture = { ...global.__SILLYCLIENT_PREVIEW_FIXTURE__.maintenance };
  }
  const queryPlatform = params.get("platform");
  platform = global.__SILLYCLIENT_PREVIEW_FIXTURE__?.platform
    || (queryPlatform === "ios" || queryPlatform === "android" || queryPlatform === "windows" ? queryPlatform : "windows");
  directorySelection = global.__SILLYCLIENT_PREVIEW_FIXTURE__?.directorySelection;
  directoryDelay = global.__SILLYCLIENT_PREVIEW_FIXTURE__?.directoryDelay || 0;

  const pickerErrorParam = params.get("pickerError");
  if (global.__SILLYCLIENT_PREVIEW_FIXTURE__?.directoryError !== undefined) {
    directoryError = global.__SILLYCLIENT_PREVIEW_FIXTURE__.directoryError;
  } else if (pickerErrorParam === "permission") {
    directoryError = {
      message: "Installation folder selection failed at coordinate-selected-directory [NSCocoaErrorDomain:257]: The operation couldn't be completed.",
      code: "NSCocoaErrorDomain:257",
      stage: "coordinate-selected-directory",
    };
  } else if (pickerErrorParam === "abnormal") {
    directoryError = {
      message: "Picker dismissed unexpectedly without selection",
      code: "PICKER_ABNORMAL_DISMISS",
      stage: "present-document-picker",
    };
  } else if (pickerErrorParam === "cancel") {
    directoryError = {
      message: "User cancelled directory picker",
      code: "PICKER_CANCELLED",
    };
  }

  const provisionErrorParam = params.get("provisionError");
  provisionError = global.__SILLYCLIENT_PREVIEW_FIXTURE__?.provisionError
    ?? (provisionErrorParam ? "ETIMEDOUT: failed to fetch release archive" : null);

  if ("zipSelection" in (global.__SILLYCLIENT_PREVIEW_FIXTURE__ || {})) {
    zipSelection = global.__SILLYCLIENT_PREVIEW_FIXTURE__?.zipSelection;
  }
  if ("exportResult" in (global.__SILLYCLIENT_PREVIEW_FIXTURE__ || {})) {
    exportResult = global.__SILLYCLIENT_PREVIEW_FIXTURE__?.exportResult || null;
  }
  exportRejectMessage = global.__SILLYCLIENT_PREVIEW_FIXTURE__?.exportRejectMessage || null;
  renderSettingsFixture = { ...global.__SILLYCLIENT_PREVIEW_FIXTURE__?.renderSettings };
  renderEngineSettings = normalizeRenderEngineSettings(renderSettingsFixture.settings);

  const reportModeParam = params.get("reportMode");
  if (global.__SILLYCLIENT_PREVIEW_FIXTURE__?.diagnosticReport) {
    diagnosticReportFixture = { ...global.__SILLYCLIENT_PREVIEW_FIXTURE__.diagnosticReport };
  } else if (reportModeParam === "timeout") {
    diagnosticReportFixture = { delay: 150, rejectMessage: "Request timed out while uploading diagnostic summary" };
  } else if (reportModeParam === "error") {
    diagnosticReportFixture = { ok: false, delay: 150, message: "上报通道繁忙，请稍后再试" };
  } else {
    diagnosticReportFixture = {};
  }

  global.__SILLYCLIENT_PLATFORM__ = platform;
  Capacitor.isNativePlatform = () => true;
  Capacitor.getPlatform = () => platform;
  global.__SILLYCLIENT_TEST__ = {
    calls, emit, complete,
    configure(options: {
      manualProvision?: boolean; listenerDelay?: number; failDeletes?: string[];
      failCommands?: boolean;
      scannedInstanceIds?: string[];
      maintenance?: MaintenanceFixture;
      status?: Awaited<ReturnType<TarvenEnvPlugin["getStatus"]>>;
      directorySelection?: DirectorySelection | null;
      directoryDelay?: number;
      directoryError?: string | { message: string; code?: string; stage?: string } | null;
      provisionError?: string | null;
      zipSelection?: ZipSelection | null;
      exportResult?: ExportResult | null;
      exportRejectMessage?: string | null;
      renderSettings?: RenderSettingsFixture;
      diagnosticReport?: DiagnosticReportFixture;
    }) {
      manualProvision = options.manualProvision ?? manualProvision;
      listenerDelay = options.listenerDelay ?? listenerDelay;
      if (options.failDeletes) failDeletes = new Set(options.failDeletes);
      failCommands = options.failCommands ?? failCommands;
      if (options.scannedInstanceIds) scannedInstanceIds = [...options.scannedInstanceIds];
      if (options.maintenance) maintenanceFixture = { ...maintenanceFixture, ...options.maintenance };
      if (options.status) status = { ...options.status };
      if ("directorySelection" in options) directorySelection = options.directorySelection;
      if (options.directoryDelay !== undefined) directoryDelay = options.directoryDelay;
      if ("directoryError" in options) directoryError = options.directoryError ?? null;
      if ("provisionError" in options) provisionError = options.provisionError ?? null;
      if ("zipSelection" in options) zipSelection = options.zipSelection;
      if ("exportResult" in options) exportResult = options.exportResult || null;
      if (options.exportRejectMessage !== undefined) exportRejectMessage = options.exportRejectMessage;
      if (options.renderSettings) {
        renderSettingsFixture = { ...renderSettingsFixture, ...options.renderSettings };
        if (options.renderSettings.settings) {
          renderEngineSettings = normalizeRenderEngineSettings({ ...renderEngineSettings, ...options.renderSettings.settings });
        }
      }
      if (options.diagnosticReport) {
        diagnosticReportFixture = { ...diagnosticReportFixture, ...options.diagnosticReport };
      }
    },
    pending: () => Array.from(pending.keys()),
    listeners: () => Object.fromEntries(Array.from(listeners, ([name, group]) => [name, group.size])),
  };
  localStorage.setItem("sillyclient.onboarding.version", "6");
  localStorage.setItem("sillyclient.instances.version", "2");
  if (!localStorage.getItem("sillyclient.instances")) {
    localStorage.setItem("sillyclient.instances", JSON.stringify(["preview-local", "preview-second"].map((id, index) => ({
      id, installDir: id, name: "SillyTavern", subtitle: `合成实例 ${index + 1}`, type: "local",
      status: "stopped", color: "#6366f1", version: "1.19.0", port: 8000 + index,
      createdAt: "2026-10-03", lastUsed: "—", totalUsage: "0s",
    }))));
  }
}
