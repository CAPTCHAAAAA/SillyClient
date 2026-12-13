import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, RotateCcw, X } from "lucide-react";
import { TarvenEnv } from "../../capacitor-plugin";
import type { MaintenanceScan, MaintenanceRecovery } from "../../capacitor-plugin";
import type { TavernInstance } from "../../types";
import { cn } from "../../lib/utils";
import { defaultMaintenanceSelection, maintenanceRemaining, maintenanceSelection, MaintenanceSession } from "../../lib/maintenance-plan";
import { LAYERS } from "../../constants/layers";
import { LayerBackdrop } from "../common/LayerBackdrop";
import { ErrorReportAlert } from "../common/ErrorReportAlert";
import { reportGlobalError } from "../../lib/global-error-store";
import {
  createDiagnosticContext,
  humanizeNativeError,
  type DiagnosticContext,
} from "../../lib/native-errors";
import { SurfaceBackdrop } from "../common/SurfaceBackdrop";

interface Props {
  instance: TavernInstance | null;
  isOpen: boolean;
  onClose: () => void;
  onClosingChange?: (closing: boolean) => void;
  isLight: boolean;
  glassBg: string;
  registerLayer: (id: string, onClose: () => void) => () => void;
}

function size(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function InstanceMaintenancePanel({ instance, isOpen, onClose, onClosingChange, isLight, glassBg, registerLayer }: Props) {
  const instanceId = instance?.installDir || instance?.id || null;
  const session = useRef(new MaintenanceSession());
  const [tab, setTab] = useState<"scan" | "recovery">("scan");
  const [scan, setScan] = useState<MaintenanceScan | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [recoveries, setRecoveries] = useState<MaintenanceRecovery[]>([]);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorDiagnostic, setErrorDiagnostic] = useState<DiagnosticContext | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<Awaited<ReturnType<typeof TarvenEnv.getStatus>> | null>(null);
  const secrets = [instance?.subtitle, instance?.name, instance?.installPath];

  const recordError = useCallback((failure: unknown, stage: string) => {
    const friendly = humanizeNativeError(failure);
    const context = createDiagnosticContext(failure, {
      area: "maintenance",
      stage,
      userMessage: friendly,
      extraSecrets: [instance?.subtitle, instance?.name, instance?.installPath],
    });
    setError(friendly);
    setErrorDiagnostic(context);
    reportGlobalError(failure, {
      area: "maintenance",
      stage,
      userMessage: friendly,
      diagnostic: context,
      extraSecrets: [instance?.subtitle, instance?.name, instance?.installPath],
    });
  }, [instance?.installPath, instance?.name, instance?.subtitle]);
  const text = isLight ? "text-[#1a1625]/70" : "text-white/70";
  const subtle = isLight ? "text-[#1a1625]/40" : "text-white/40";
  const control = cn("flat-capsule motion-control h-8 rounded-full px-3 text-[11px] font-medium border-0 disabled:opacity-40 disabled:pointer-events-none",
    isLight ? "text-[#1a1625]/60 hover:text-[#1a1625]" : "text-white/60 hover:text-white");

  const requestClose = useCallback(() => {
    if (busy || closing) return;
    session.current.switchTo(null);
    setClosing(true);
    onClosingChange?.(true);
    closeTimer.current = setTimeout(onClose, 300);
  }, [busy, closing, onClose, onClosingChange]);

  useEffect(() => {
    if (isOpen) return registerLayer("instance_maintenance", requestClose);
  }, [isOpen, registerLayer, requestClose]);

  const refresh = useCallback(async (view: "scan" | "recovery" = "scan") => {
    if (!instanceId || instance?.type !== "local") return;
    const ticket = session.current.next();
    setBusy(true);
    setError(null);
    setErrorDiagnostic(null);
    setSummary(null);
    setWarnings([]);
    setScan(null);
    setSelected(new Set());
    setRecoveries([]);
    setExpired(false);
    try {
      const status = await TarvenEnv.getStatus();
      if (!session.current.current(ticket)) return;
      const running = status.serverReady || !!status.operationId;
      setActiveRun(running ? status : null);
      if (running) throw new Error("存在运行中的实例或任务，维护暂不可用");
      if (view === "recovery") {
        const result = await TarvenEnv.listInstanceMaintenanceRecovery({ instanceId, installPath: instance?.installPath });
        if (!session.current.current(ticket)) return;
        setRecoveries(result.items);
        setWarnings(result.warnings);
      } else {
        const result = await TarvenEnv.scanInstanceMaintenance({ instanceId, installPath: instance?.installPath });
        if (!session.current.current(ticket) || result.instanceId !== instanceId) return;
        setScan(result);
        setSelected(defaultMaintenanceSelection(result));
        setWarnings(result.warnings);
        setExpired(result.expiresAt <= Date.now());
      }
    } catch (failure) {
      if (session.current.current(ticket)) recordError(failure, `refresh-${view}`);
    } finally {
      if (session.current.current(ticket)) setBusy(false);
    }
  }, [instanceId, instance?.installPath, instance?.type, recordError]);

  useEffect(() => {
    session.current.switchTo(isOpen && instance?.type === "local" ? instanceId : null);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
    setClosing(false);
    onClosingChange?.(false);
    setTab("scan");
    setActiveRun(null);
    if (isOpen && instance?.type === "local") void refresh("scan");
    return () => {
      session.current.switchTo(null);
      if (closeTimer.current) clearTimeout(closeTimer.current);
      onClosingChange?.(false);
    };
  }, [instanceId, instance?.type, isOpen, onClosingChange, refresh]);

  useEffect(() => {
    if (!scan) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, scan.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [scan]);

  if (!isOpen || !instance) return null;

  return <>
    <LayerBackdrop onClick={requestClose} isClosing={closing} zIndex={LAYERS.DIALOG_BACKDROP} blur />
    <section role="dialog" aria-modal="true" aria-label="实例维护"
      inert={closing}
      className={cn("ios-task-surface fixed rounded-2xl flex flex-col backdrop-blur-[40px] saturate-180",
        closing ? "animate-clone-panel-exit" : "animate-clone-panel", glassBg, isLight && "is-light")}
      style={{ zIndex: LAYERS.DIALOG_SURFACE, top: "50%", left: "50%", transform: "translate(-50%, -50%)",
        width: "min(460px, calc(var(--ui-vw, 100vw) - 2rem))", maxHeight: "min(calc(var(--ui-vh, 100vh) * 0.84), calc(var(--ui-dvh, 100dvh) - 3rem))" }}>
      <SurfaceBackdrop />
      <header className="flex items-center justify-between gap-3 px-5 h-14 flex-shrink-0">
        <div className="min-w-0">
          <h2 className={cn("text-sm font-semibold", text)}>实例维护</h2>
          <div className={cn("text-[10px] truncate", subtle)}>{instance.subtitle || instance.name}</div>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" disabled={busy} title="刷新" aria-label="刷新" className={cn(control, "px-2")}
            onClick={() => void refresh(tab)}><RefreshCw className="h-3.5 w-3.5" /></button>
          <button type="button" disabled={busy} title="关闭" aria-label="关闭实例维护" className={cn(control, "px-2")}
            onClick={requestClose}><X className="h-3.5 w-3.5" /></button>
        </div>
      </header>
      <div className="flex justify-center px-5 pb-3 flex-shrink-0">
        <div className="ios-choice-track" role="group" aria-label="维护视图">
          {(["scan", "recovery"] as const).map(view => <button key={view} type="button" disabled={busy}
            aria-pressed={tab === view} className="ios-choice-control motion-control h-8 whitespace-nowrap px-3 text-[11px] disabled:pointer-events-none disabled:opacity-40"
            onClick={() => { setTab(view); void refresh(view); }}>{view === "scan" ? "待处理" : "恢复记录"}</button>)}
        </div>
      </div>
      <div className="min-h-0 overflow-y-auto px-5 pb-4 scrollbar-hidden">
        <ErrorReportAlert
          error={error}
          diagnostic={errorDiagnostic}
          area="maintenance"
          isLight={isLight}
          extraSecrets={secrets}
          className="mb-3"
        />
        {summary && <div role="status" className={cn("text-xs mb-3", text)}>{summary}</div>}
        {warnings.map((warning, index) => <div key={index} className={cn("text-[10px] break-words mb-2", subtle)}>{warning}</div>)}
        {expired && tab === "scan" && <div role="status" className={cn("text-[11px] mb-3", subtle)}>扫描已过期</div>}
        {activeRun?.instanceId === instanceId && <button type="button" disabled={busy} className={cn(control, "mb-3")}
          onClick={async () => {
            if (!instanceId) return;
            const ticket = session.current.next();
            setBusy(true);
            try {
              await TarvenEnv.closeTavern({ instanceId, operationId: activeRun.operationId });
              if (session.current.current(ticket)) await refresh(tab);
            } catch (failure) {
              if (session.current.current(ticket)) recordError(failure, "close-running");
            } finally { if (session.current.current(ticket)) setBusy(false); }
          }}>停止实例</button>}
        {busy && <div role="status" className={cn("text-xs py-5 text-center", subtle)}>处理中...</div>}
        {!busy && !error && tab === "scan" && scan?.items.length === 0
          && <div className={cn("text-xs py-5 text-center", subtle)}>未发现待处理项目</div>}
        {!busy && !error && tab === "recovery" && recoveries.length === 0
          && <div className={cn("text-xs py-5 text-center", subtle)}>暂无恢复记录</div>}
        {tab === "scan" && scan?.items.map(item => <label key={item.id}
          className={cn("flex items-start gap-3 py-3", text)}>
          <input type="checkbox" checked={selected.has(item.id)} disabled={busy || expired}
            aria-label={item.description} className="mt-0.5 flex-shrink-0 accent-current"
            onChange={event => setSelected(previous => {
              const next = new Set(previous);
              if (event.target.checked) next.add(item.id); else next.delete(item.id);
              return next;
            })} />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium break-words">{item.description}</div>
            <div className={cn("text-[10px] break-all mt-1", subtle)}>{item.relativePath}</div>
            <div className={cn("flex gap-3 text-[10px] mt-1", subtle)}>
              <span>{item.confidence === "suspected" ? "疑似异常" : "归属已核验"}</span>
              <span>{size(item.sizeBytes)}</span>
              <span>{item.kind === "stale_extension_reference" ? "移除引用" : "隔离"}</span>
            </div>
          </div>
        </label>)}
        {tab === "recovery" && recoveries.map(item => <div key={item.recoveryId} className={cn("flex items-start gap-3 py-3", text)}>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium break-words">{item.description}</div>
            <div className={cn("text-[10px] break-all mt-1", subtle)}>{item.relativePath}</div>
            <div className={cn("text-[10px] mt-1", subtle)}>{size(item.sizeBytes)} · {new Date(item.createdAt).toLocaleString()}</div>
            {item.conflict && <div className={cn("text-[10px] mt-1 break-words", isLight ? "text-red-900/75" : "text-red-300/80")}>{item.conflict}</div>}
          </div>
          <button type="button" title="恢复" aria-label={`恢复 ${item.description}`}
            disabled={busy || !item.canRestore || !item.token} className={cn(control, "px-2")}
            onClick={async () => {
              if (!instanceId) return;
              const ticket = session.current.next();
              setBusy(true);
              setError(null);
              setErrorDiagnostic(null);
              try {
                const result = await TarvenEnv.restoreInstanceMaintenance({
                  instanceId, recoveryId: item.recoveryId, token: item.token, installPath: instance?.installPath,
                });
                if (!session.current.current(ticket)) return;
                if (!result.success) throw new Error(result.error || "恢复未完成");
                const records = await TarvenEnv.listInstanceMaintenanceRecovery({ instanceId, installPath: instance?.installPath });
                if (!session.current.current(ticket)) return;
                setRecoveries(records.items);
                setWarnings(records.warnings);
                setSummary("已恢复");
              } catch (failure) {
                if (session.current.current(ticket)) recordError(failure, "restore");
              } finally { if (session.current.current(ticket)) setBusy(false); }
            }}><RotateCcw className="h-3.5 w-3.5" /></button>
        </div>)}
      </div>
      <footer className="flex items-center justify-end gap-2 px-5 py-3 flex-shrink-0">
        <button type="button" disabled={busy} className={control} onClick={requestClose}>关闭</button>
        {tab === "scan" && <button type="button" disabled={busy || expired || !scan || selected.size === 0}
          className={control} onClick={async () => {
            if (!scan || !instanceId || scan.instanceId !== instanceId) return;
            const ticket = session.current.next();
            setBusy(true);
            setError(null);
            setErrorDiagnostic(null);
            try {
              const result = await TarvenEnv.applyInstanceMaintenance({
                instanceId, scanId: scan.scanId, items: maintenanceSelection(scan, selected),
                installPath: instance?.installPath,
              });
              if (!session.current.current(ticket)) return;
              const remaining = maintenanceRemaining(scan, result);
              setScan({ ...scan, items: remaining, expiresAt: 0 });
              setSelected(new Set());
              setExpired(true);
              const errors = result.results.filter(item => !item.success).map(item => item.error || "项目未处理");
              if (errors.length) {
                const rawCombined = errors.join("\n");
                const friendly = errors.map(item => humanizeNativeError(item)).join("\n");
                setError(friendly);
                setErrorDiagnostic(
                  createDiagnosticContext(rawCombined, {
                    area: "maintenance",
                    stage: "apply-items",
                    userMessage: friendly,
                    extraSecrets: secrets,
                  })
                );
              }
              const completed = result.results.filter(item => item.success).length;
              setSummary(`已处理 ${completed} 项 · 已隔离 ${size(result.quarantinedBytes)}`);
            } catch (failure) {
              if (session.current.current(ticket)) {
                recordError(failure, "apply");
                setSelected(new Set());
                setExpired(true);
              }
            } finally { if (session.current.current(ticket)) setBusy(false); }
          }}>处理所选</button>}
      </footer>
    </section>
  </>;
}
