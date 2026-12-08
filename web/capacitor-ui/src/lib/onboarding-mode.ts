export const ONBOARDING_CHANNEL = "sillyclient-onboarding";
export const ONBOARDING_STARTUP_TIMEOUT_MS = 12000;

export const isOnboardingSandbox = typeof window !== "undefined"
  && window.parent !== window
  && new URLSearchParams(window.location.search).get("onboardingSandbox") === "1";

export const onboardingSessionId = (typeof window !== "undefined" && isOnboardingSandbox)
  ? new URLSearchParams(window.location.search).get("onboardingSession")
  : null;

export interface OnboardingSeed {
  sessionId: string;
  platform: "web" | "windows" | "android" | "ios";
  bgMode: "dynamic" | "custom";
  themeStyle: "light" | "dark";
  safeInsetTop: number;
}

export function isStandardHttpOrigin(origin: string | null | undefined): boolean {
  return typeof origin === "string" && /^https?:\/\//i.test(origin);
}

export function getOnboardingTargetOrigin(
  loc: Pick<Location, "origin" | "protocol"> | undefined = typeof window !== "undefined" ? window.location : undefined,
): string {
  if (!loc) return "*";
  const origin = loc.origin;
  if (!origin || origin === "null" || !isStandardHttpOrigin(origin)) {
    return "*";
  }
  return origin;
}

export function isAllowedOnboardingMessageOrigin(
  eventOrigin: string,
  loc: Pick<Location, "origin" | "protocol"> | undefined = typeof window !== "undefined" ? window.location : undefined,
): boolean {
  if (!loc) return false;
  const currentOrigin = loc.origin;
  if (!currentOrigin || currentOrigin === "null" || !isStandardHttpOrigin(currentOrigin)) {
    // capacitor:// / app:// / file:// 等自定义 scheme 依赖 event.source + channel + sessionId 校验，
    // 但仍拒绝外部 http(s) 源消息。
    return !eventOrigin || eventOrigin === "null" || eventOrigin === currentOrigin || !isStandardHttpOrigin(eventOrigin);
  }
  return eventOrigin === currentOrigin;
}

export function postOnboardingMessage(type: "ready" | "started" | "error" | "finish") {
  if (typeof window === "undefined" || !isOnboardingSandbox || !onboardingSessionId) return;
  window.parent.postMessage({
    channel: ONBOARDING_CHANNEL,
    type,
    sessionId: onboardingSessionId,
  }, getOnboardingTargetOrigin());
}
