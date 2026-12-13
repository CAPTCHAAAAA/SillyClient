import { useEffect, useLayoutEffect } from "react";
import { getAppliedUiScale } from "../../lib/ui-scale";

// Zero-DOM viewport-aligned wallpaper & background sampler.
// Instead of mounting 100vw×100vh cloned DOM worlds + 25 blurred glow nodes
// (which caused Android WebView 158 Skia tile flickering and doubled paint
// layers), we pre-blur the active wallpaper once onto an offscreen canvas and
// expose viewport-aligned CSS background coordinates (--sc-bg-x / --sc-bg-y)
// directly on each sampled shell. Zero extra paint layers, zero mid-animation
// layout loops, and panels/drawers sample ONLY the page wallpaper/background
// (never card covers or logos behind them).

const surfaces = new Set<HTMLElement>();
let settleTimer = 0;
let resizeTimer = 0;
let listenersAttached = false;
let currentBlobUrl: string | null = null;
let currentSourceUrl: string | null = null;
let renderSeq = 0;

function syncViewportVars() {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const zoom = getAppliedUiScale() || 1;
  const vw = Math.max(1, Math.round(window.innerWidth / zoom));
  const vh = Math.max(1, Math.round(window.innerHeight / zoom));
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty("--sc-panel-vw", `${vw}px`);
  rootStyle.setProperty("--sc-panel-vh", `${vh}px`);
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dstW: number,
  dstH: number,
  pad = 0
) {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW < 1 || srcH < 1) return;
  const scale = Math.max((dstW + pad * 2) / srcW, (dstH + pad * 2) / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (dstW - drawW) * 0.5;
  const dy = (dstH - drawH) * 0.5;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

function createPreblurredWallpaper(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined" || typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const vw = Math.max(1, window.innerWidth || 393);
        const vh = Math.max(1, window.innerHeight || 852);
        const maxSide = 420;
        const scale = Math.min(1, maxSide / Math.max(vw, vh));
        const w = Math.max(64, Math.round(vw * scale));
        const h = Math.max(64, Math.round(vh * scale));

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }

        const blurPx = Math.max(8, Math.round(18 * scale));
        const supportsFilter = typeof ctx.filter === "string";
        if (supportsFilter) {
          ctx.filter = `blur(${blurPx}px) saturate(1.15)`;
          drawCover(ctx, img, w, h, blurPx * 2);
          ctx.filter = "none";
        } else {
          // Universal fallback for older WebKit without CanvasRenderingContext2D.filter:
          // two-pass bilinear downscale + upscale yields smooth Gaussian-like blur.
          const tiny = document.createElement("canvas");
          tiny.width = Math.max(24, Math.round(w / 10));
          tiny.height = Math.max(24, Math.round(h / 10));
          const tctx = tiny.getContext("2d");
          if (tctx) {
            tctx.imageSmoothingEnabled = true;
            tctx.imageSmoothingQuality = "high";
            drawCover(tctx, img, tiny.width, tiny.height, 2);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(tiny, -4, -4, w + 8, h + 8);
          } else {
            drawCover(ctx, img, w, h, 0);
          }
        }

        if (typeof canvas.toBlob === "function") {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                resolve(null);
                return;
              }
              resolve(URL.createObjectURL(blob));
            },
            "image/jpeg",
            0.86
          );
        } else {
          resolve(canvas.toDataURL("image/jpeg", 0.86));
        }
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function measureRestingOffset(shell: HTMLElement, zoom: number): { x: number; y: number } | null {
  // Stopped card expanded drawer starts at grid-template-rows: 0fr + translateY(18px).
  // Project directly from its stationary parent card bounds so the wallpaper aligns
  // accurately from frame 0 without per-frame animation writes.
  if (shell.classList.contains("instance-card-drawer__content")) {
    // Measure from the non-tilted outer .flip-card slot so 3D press/rebound tilt
    // on .flip-card__rotor never shifts the sampled wallpaper coordinates.
    const anchor = shell.closest<HTMLElement>(".flip-card") ?? shell.closest<HTMLElement>(".motion-instance-card");
    if (anchor) {
      const cardRect = anchor.getBoundingClientRect();
      if (cardRect.width >= 4 && cardRect.height >= 4) {
        const details = shell.querySelector<HTMLElement>(".instance-card-drawer__details");
        const drawerH = Math.max(shell.scrollHeight || 0, details?.scrollHeight || 0, 108);
        const pad = 14;
        const left = cardRect.left / zoom + pad;
        const top = cardRect.bottom / zoom - pad - drawerH;
        return { x: -Math.round(left), y: -Math.round(top) };
      }
    }
  }

  const rect = shell.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;
  const width = shell.offsetWidth;
  const height = shell.offsetHeight;
  const scaledW = rect.width / zoom;
  const scaledH = rect.height / zoom;
  let left = rect.left / zoom;
  let top = rect.top / zoom;
  if (Math.abs(width - scaledW) > 0.5 || Math.abs(height - scaledH) > 0.5) {
    left -= (width - scaledW) * 0.5;
    top -= (height - scaledH) * 0.5;
  }
  return { x: -Math.round(left), y: -Math.round(top) };
}

function alignSurfaces(targets: Iterable<HTMLElement> = surfaces) {
  syncViewportVars();
  const zoom = getAppliedUiScale() || 1;
  const writes: Array<{ shell: HTMLElement; x: string; y: string }> = [];
  for (const shell of targets) {
    if (!shell.isConnected) continue;
    const offset = measureRestingOffset(shell, zoom);
    if (offset) {
      writes.push({ shell, x: `${offset.x}px`, y: `${offset.y}px` });
    }
  }
  for (const { shell, x, y } of writes) {
    if (shell.style.getPropertyValue("--sc-bg-x") !== x) shell.style.setProperty("--sc-bg-x", x);
    if (shell.style.getPropertyValue("--sc-bg-y") !== y) shell.style.setProperty("--sc-bg-y", y);
  }
}

function scheduleSettle(delayMs = 110) {
  if (typeof window === "undefined") return;
  if (settleTimer) window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    settleTimer = 0;
    alignSurfaces();
  }, delayMs);
}

function onWindowResize() {
  if (resizeTimer) window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    resizeTimer = 0;
    alignSurfaces();
  }, 100);
}

function onScrollCapture(event: Event) {
  const target = event.target;
  // Scrolling inside a sampled drawer itself keeps its CSS background fixed
  // to the drawer border box automatically; only ancestor scrolls (e.g. carousel)
  // change viewport alignment, and we align once after scrolling settles.
  if (target instanceof HTMLElement && surfaces.has(target)) return;
  scheduleSettle(120);
}

function onAnimationEnd(event: Event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (surfaces.has(target)) {
    alignSurfaces([target]);
    return;
  }
  for (const shell of surfaces) {
    if (target.contains(shell)) {
      alignSurfaces([shell]);
    }
  }
}

function attachListeners() {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;
  window.addEventListener("resize", onWindowResize);
  document.addEventListener("scroll", onScrollCapture, true);
  document.addEventListener("animationend", onAnimationEnd, true);
  document.addEventListener("transitionend", onAnimationEnd, true);
}

function detachListeners() {
  if (!listenersAttached || typeof window === "undefined") return;
  listenersAttached = false;
  window.removeEventListener("resize", onWindowResize);
  document.removeEventListener("scroll", onScrollCapture, true);
  document.removeEventListener("animationend", onAnimationEnd, true);
  document.removeEventListener("transitionend", onAnimationEnd, true);
  if (settleTimer) {
    window.clearTimeout(settleTimer);
    settleTimer = 0;
  }
  if (resizeTimer) {
    window.clearTimeout(resizeTimer);
    resizeTimer = 0;
  }
}

export function useSurfaceBackground(
  mode: "dynamic" | "light" | "dark",
  wallpaper: string | null,
  active: boolean,
  _paused: boolean
) {
  useLayoutEffect(() => {
    syncViewportVars();
    alignSurfaces();
  }, [mode, wallpaper, active]);

  useEffect(() => {
    const rootStyle = document.documentElement.style;
    if (!wallpaper) {
      renderSeq += 1;
      currentSourceUrl = null;
      if (currentBlobUrl && currentBlobUrl.startsWith("blob:")) {
        URL.revokeObjectURL(currentBlobUrl);
      }
      currentBlobUrl = null;
      rootStyle.removeProperty("--sc-panel-wallpaper");
      return;
    }

    let cancelled = false;
    const seq = ++renderSeq;
    const render = async () => {
      syncViewportVars();
      // Immediately expose raw wallpaper as instant fallback while canvas blur renders (~6ms).
      if (currentSourceUrl !== wallpaper) {
        rootStyle.setProperty("--sc-panel-wallpaper", `url("${wallpaper}")`);
      }
      const blurredUrl = await createPreblurredWallpaper(wallpaper);
      if (cancelled || seq !== renderSeq) {
        if (blurredUrl && blurredUrl.startsWith("blob:")) URL.revokeObjectURL(blurredUrl);
        return;
      }
      if (blurredUrl) {
        if (currentBlobUrl && currentBlobUrl !== blurredUrl && currentBlobUrl.startsWith("blob:")) {
          URL.revokeObjectURL(currentBlobUrl);
        }
        currentBlobUrl = blurredUrl;
        currentSourceUrl = wallpaper;
        rootStyle.setProperty("--sc-panel-wallpaper", `url("${blurredUrl}")`);
      }
    };

    void render();
    const onResizeRefresh = () => {
      void render();
    };
    window.addEventListener("resize", onResizeRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResizeRefresh);
    };
  }, [wallpaper]);
}

function register(anchor: HTMLSpanElement | null) {
  const shell = anchor?.parentElement;
  if (!anchor || !shell) return;
  if (!surfaces.size) attachListeners();
  surfaces.add(shell);
  shell.dataset.bgSampled = "";
  alignSurfaces([shell]);
  return () => {
    surfaces.delete(shell);
    delete shell.dataset.bgSampled;
    shell.style.removeProperty("--sc-bg-x");
    shell.style.removeProperty("--sc-bg-y");
    if (!surfaces.size) detachListeners();
  };
}

export function SurfaceBackdrop() {
  return <span ref={register} hidden aria-hidden="true" />;
}
