import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  getOnboardingTargetOrigin,
  isAllowedOnboardingMessageOrigin,
  ONBOARDING_CHANNEL,
  ONBOARDING_STARTUP_TIMEOUT_MS,
  type OnboardingSeed,
} from "../../lib/onboarding-mode";
import { MENU_GLASS_FILTER, menuShellBackground } from "../../lib/menu-surface";
import { reportGlobalError } from "../../lib/global-error-store";
import { ActionButton } from "../common/ActionButton";
import { LayerBackdrop } from "../common/LayerBackdrop";
import { SurfaceBackdrop } from "../common/SurfaceBackdrop";

interface OnboardingSessionProps extends Omit<OnboardingSeed, "sessionId"> {
  onComplete: () => void;
  onCancel: () => void;
}

type HandshakeStage =
  | "iframe-loading"
  | "waiting-ready"
  | "initialize-sent"
  | "waiting-started"
  | "iframe-error"
  | "sandbox-error"
  | "ready";

function createSessionId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
}

export default function OnboardingSession({ onComplete, onCancel, ...seed }: OnboardingSessionProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const fallbackRef = useRef<HTMLDivElement>(null);
  const failStartupRef = useRef<((stage?: HandshakeStage) => void) | null>(null);
  const handshakeStageRef = useRef<HandshakeStage>("iframe-loading");
  const [sessionId, setSessionId] = useState(createSessionId);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [failedStage, setFailedStage] = useState<HandshakeStage>("iframe-loading");
  const seedRef = useRef(seed);
  seedRef.current = seed;
  const isLight = seed.bgMode === "custom" && seed.themeStyle === "light";

  useLayoutEffect(() => {
    // Warm up the guide chunk into browser memory/disk cache immediately
    void import("./OnboardingGuide");

    const app = document.getElementById("root");
    const previousInert = app?.inert ?? false;
    const previousOverflow = document.documentElement.style.overflow;
    const previousVisibility = app?.style.visibility ?? "";
    const previousFocus = document.activeElement;
    let hideTimer: number | undefined;
    if (app) {
      app.inert = true;
      if (status === "ready") {
        hideTimer = window.setTimeout(() => {
          app.style.visibility = "hidden";
        }, 250);
      } else {
        app.style.visibility = "";
      }
    }
    document.documentElement.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCancel();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
      window.removeEventListener("keydown", handleKeyDown);
      if (app) {
        app.inert = previousInert;
        app.style.visibility = previousVisibility;
      }
      document.documentElement.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [onCancel, status]);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let phase: "loading" | "ready" | "error" = "loading";
    handshakeStageRef.current = "iframe-loading";
    let retryTimer: number | undefined;
    let deadline: number | undefined;
    const stopWaiting = () => {
      window.clearInterval(retryTimer);
      window.clearTimeout(deadline);
    };
    const fail = (explicitStage?: HandshakeStage) => {
      if (phase === "error") return;
      phase = "error";
      const stuckAt = explicitStage ?? handshakeStageRef.current;
      handshakeStageRef.current = stuckAt;
      setFailedStage(stuckAt);
      stopWaiting();
      setStatus("error");
    };
    const initialize = (fromReady = false) => {
      if (phase !== "loading") return;
      if (fromReady || handshakeStageRef.current === "waiting-ready") {
        handshakeStageRef.current = fromReady ? "waiting-started" : "initialize-sent";
      }
      frame.contentWindow?.postMessage({
        channel: ONBOARDING_CHANNEL,
        type: "initialize",
        seed: { ...seedRef.current, sessionId },
      }, getOnboardingTargetOrigin());
    };
    const handleMessage = (event: MessageEvent) => {
      if (
        phase === "error"
        || event.source !== frame.contentWindow
        || !isAllowedOnboardingMessageOrigin(event.origin)
      ) return;
      if (event.data?.channel !== ONBOARDING_CHANNEL || event.data.sessionId !== sessionId) return;
      if (event.data.type === "ready") {
        initialize(true);
      } else if (event.data.type === "started" && phase === "loading") {
        phase = "ready";
        handshakeStageRef.current = "ready";
        stopWaiting();
        setStatus("ready");
      } else if (event.data.type === "error") {
        fail("sandbox-error");
      } else if (event.data.type === "finish" && phase === "ready") {
        onComplete();
      }
    };

    failStartupRef.current = fail;
    window.addEventListener("message", handleMessage);
    retryTimer = window.setInterval(() => initialize(false), 300);
    deadline = window.setTimeout(() => fail(), ONBOARDING_STARTUP_TIMEOUT_MS);
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("onboardingSandbox", "1");
    url.searchParams.set("onboardingSession", sessionId);
    url.hash = "/";
    frame.src = url.href;
    return () => {
      stopWaiting();
      window.removeEventListener("message", handleMessage);
      failStartupRef.current = null;
    };
  }, [onComplete, sessionId]);

  useLayoutEffect(() => {
    if (status === "ready") {
      frameRef.current?.focus();
    } else {
      fallbackRef.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    }
  }, [status]);

  const retry = () => {
    handshakeStageRef.current = "iframe-loading";
    setFailedStage("iframe-loading");
    setStatus("loading");
    setSessionId(createSessionId());
  };

  useEffect(() => {
    if (status !== "error") return;
    reportGlobalError(new Error(`引导加载超时或未能就绪（卡住阶段: ${failedStage}）`), {
      area: "onboarding",
      stage: `startup:${failedStage}`,
      platform: seedRef.current.platform,
      userMessage: "引导暂时没有打开，请稍后重试或提交反馈协助排查",
    });
  }, [failedStage, status]);

  return createPortal(
    <>
      {status !== "error" && <iframe
        key={sessionId}
        ref={frameRef}
        title="交互演练"
        sandbox="allow-scripts allow-same-origin"
        data-onboarding-session
        onLoad={() => {
          if (handshakeStageRef.current === "iframe-loading") {
            handshakeStageRef.current = "waiting-ready";
          }
        }}
        onError={() => failStartupRef.current?.("iframe-error")}
        aria-hidden={status !== "ready"}
        tabIndex={status === "ready" ? 0 : -1}
        style={{
          position: "fixed", inset: 0, width: "100%", height: "100%", border: 0, zIndex: 1000,
          opacity: status === "ready" ? 1 : 0,
          pointerEvents: status === "ready" ? "auto" : "none",
          backgroundColor: isLight ? "#f0ece8" : "#0d0b12",
          transition: "opacity 200ms ease",
        }}
      />}
      <div
        ref={fallbackRef}
        data-onboarding-startup={status}
        className="fixed inset-0 flex items-center justify-center p-6"
        style={{
          zIndex: 1001,
          opacity: status === "ready" ? 0 : 1,
          pointerEvents: status === "ready" ? "none" : "auto",
          transition: "opacity 220ms ease",
        }}
        role="dialog"
        aria-modal={status !== "ready"}
        aria-hidden={status === "ready"}
        aria-label="打开使用引导"
      >
        <LayerBackdrop zIndex={1001} />
        <div
          className={`ios-task-surface reading-flat-surface relative w-full max-w-xs rounded-3xl p-6 ${isLight ? "is-light text-[#1a1625]/80" : "text-white/80"}`}
          style={{
            zIndex: 1002,
            background: menuShellBackground(isLight, seed.bgMode === "dynamic"),
            backdropFilter: MENU_GLASS_FILTER,
            WebkitBackdropFilter: MENU_GLASS_FILTER,
          }}
        >
          <SurfaceBackdrop />
          <div role="status" className="text-sm font-medium">
            {status === "error" ? "引导暂时没有打开" : "正在准备使用引导…"}
          </div>
          {status === "error" && <p className="mt-2 text-xs opacity-65">可以重试，也可以先返回首页。</p>}
          <div className="mt-5 flex items-center justify-end gap-2">
            <ActionButton onClick={onCancel}>返回</ActionButton>
            {status === "error" && (
              <>
                <ActionButton
                  onClick={() =>
                    reportGlobalError(new Error(`引导加载超时或未能就绪（卡住阶段: ${failedStage}）`), {
                      area: "onboarding",
                      stage: `startup:${failedStage}`,
                      platform: seedRef.current.platform,
                      userMessage: "引导暂时没有打开，请稍后重试或提交反馈协助排查",
                      force: true,
                    })
                  }
                >
                  反馈
                </ActionButton>
                <ActionButton onClick={retry}>重试</ActionButton>
              </>
            )}
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
