import { Capacitor } from "@capacitor/core";
import { getAppliedUiScale } from "../../lib/ui-scale";

const alphaCache = new WeakMap<HTMLImageElement, { src: string; transparent: boolean }>();

export function isKnownClearCover(src?: string) {
  return !src || /cover-clear-|tavern-logo/i.test(src);
}

export function coverIsTransparent(img: HTMLImageElement): boolean {
  const key = img.currentSrc || img.src;
  if (!key) return false;
  const cached = alphaCache.get(img);
  if (cached?.src === key) return cached.transparent;
  if (isKnownClearCover(key)) return true;
  if (!img.complete || img.naturalWidth < 1) return false;
  try {
    const canvas = document.createElement("canvas");
    const width = 24;
    const height = 32;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    context.drawImage(img, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    let clear = 0;
    const total = pixels.length / 4;
    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index] < 240) clear += 1;
    }
    const transparent = clear / total > 0.04;
    alphaCache.set(img, { src: key, transparent });
    return transparent;
  } catch {
    alphaCache.set(img, { src: key, transparent: false });
    return false;
  }
}

export interface FrozenPlateBaseMetrics {
  left: number;
  top: number;
  width: number;
  height: number;
  world: HTMLElement;
}

export function measureFrozenPlateBase(slotEl: HTMLElement): FrozenPlateBaseMetrics | null {
  const world = slotEl.querySelector<HTMLElement>(".cover-frozen-plate .cover-frozen-plate__world");
  if (!world) return null;
  const rect = slotEl.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;
  const zoom = getAppliedUiScale();
  return {
    left: rect.left / zoom,
    top: rect.top / zoom,
    width: rect.width / zoom,
    height: rect.height / zoom,
    world,
  };
}

export function applyFrozenPlateTransformFromBase(
  base: FrozenPlateBaseMetrics,
  offsetX: number,
  lift: number
) {
  const s = 1 + lift * 0.052;
  const invS = 1 / s;
  const curLeft = base.left + offsetX - (s - 1) * 0.5 * base.width;
  const curTop = base.top - lift * 18 - (s - 1) * 0.5 * base.height;
  base.world.style.transform = `scale(${invS.toFixed(5)}) translate3d(${-curLeft.toFixed(2)}px, ${-curTop.toFixed(2)}px, 0)`;
}

export function isAndroidPlatform(node?: Element | null): boolean {
  try {
    if (Capacitor.getPlatform() === "android") return true;
  } catch {}
  if (node?.closest?.('[data-platform="android"]')) return true;
  return typeof document !== "undefined" && Boolean(document.querySelector('[data-platform="android"]'));
}

// DOMRect includes root zoom; offsetWidth and CSS translations are in logical pixels.
function plateTransform(rect: DOMRect, width: number, height: number, zoom: number) {
  // offsetWidth/Height round to integers. Don't stretch a viewport-sized image
  // for a fractional layout pixel on a small, stationary menu.
  const x = Math.abs(width - rect.width / zoom) <= 0.5 ? 1 : width * zoom / rect.width;
  const y = Math.abs(height - rect.height / zoom) <= 0.5 ? 1 : height * zoom / rect.height;
  return `scale(${x.toFixed(5)}, ${y.toFixed(5)}) translate3d(${(-rect.left / zoom).toFixed(2)}px, ${(-rect.top / zoom).toFixed(2)}px, 0)`;
}

function unscaledPlateTransform(element: HTMLElement, rect: DOMRect, zoom: number) {
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  const scaledW = rect.width / zoom;
  const scaledH = rect.height / zoom;
  let left = rect.left / zoom;
  let top = rect.top / zoom;
  // Project a mid-scale shell (e.g. @starting-style scale: 0.976) back to its
  // resting unscaled origin so the sampled world stays at 1.0 raster scale on
  // Android WebView without per-frame Skia tile invalidation.
  if (Math.abs(width - scaledW) > 0.5 || Math.abs(height - scaledH) > 0.5) {
    const origin = typeof getComputedStyle === "function" ? getComputedStyle(element).transformOrigin : "";
    const [oxRaw, oyRaw] = origin.split(/\s+/);
    const ox = Number.parseFloat(oxRaw);
    const oy = Number.parseFloat(oyRaw);
    const sx = width > 0 ? scaledW / width : 1;
    const sy = height > 0 ? scaledH / height : 1;
    const isOriginZero = Number.isFinite(ox) && Number.isFinite(oy) && Math.abs(ox) < 0.5 && Math.abs(oy) < 0.5;
    if (isOriginZero) {
      left -= (width - scaledW) * 0.5;
      top -= (height - scaledH) * 0.5;
    } else {
      left -= (Number.isFinite(ox) ? ox : width * 0.5) * (1 - sx);
      top -= (Number.isFinite(oy) ? oy : height * 0.5) * (1 - sy);
    }
  }
  return `translate3d(${(-Math.round(left)).toFixed(0)}px, ${(-Math.round(top)).toFixed(0)}px, 0)`;
}

export function measurePlateTransform(
  element: HTMLElement,
  zoom = getAppliedUiScale(),
  options?: { allowInverseScale?: boolean }
) {
  const rect = element.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;
  if (options?.allowInverseScale === false) {
    return unscaledPlateTransform(element, rect, zoom);
  }
  return plateTransform(rect, element.offsetWidth, element.offsetHeight, zoom);
}

export function syncFrozenPlatePosition(card: HTMLElement) {
  const world = card.querySelector<HTMLElement>(".cover-frozen-plate .cover-frozen-plate__world");
  if (!world) return;
  const transform = measurePlateTransform(card);
  if (transform) world.style.transform = transform;
}

interface FrozenPlateRefresh {
  host: HTMLElement;
  card: HTMLElement;
  allowWhileReordering: boolean;
}

function readPlateBase(page: Element | null, isLight: boolean) {
  // The page's computed background can still be the previous theme's first frame.
  const tone = page?.getAttribute("data-theme-tone");
  if (tone === "light") return "rgb(var(--app-light-surface-rgb))";
  if (tone === "dark") return "#1a1625";

  const color = page && getComputedStyle(page).backgroundColor;
  if (color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent") return color;
  return isLight ? "#f4f0ed" : "#1a1625";
}

function readPlateTheme(page: Element | null, isLight: boolean) {
  const base = readPlateBase(page, isLight);
  // Only the live page owns the scene. A saved wallpaper can be inactive.
  const ambient = page?.querySelector<HTMLElement>(":scope > [data-app-backdrop='ambient']");
  const wall = page?.querySelector<HTMLElement>(":scope > [data-app-backdrop='image']");
  const wallBg = wall?.style.backgroundImage || "";
  const modeKey = page?.getAttribute("data-theme-mode") === "dynamic"
    ? "ambient"
    : wallBg && page?.hasAttribute("data-wallpaper-active") ? "wall" : "solid";
  return { base, wallBg, ambient, modeKey, paused: ambient?.classList.contains("ambient-paused") ?? false };
}

type PlateTheme = ReturnType<typeof readPlateTheme>;

function applyPlateTheme(host: HTMLElement, card: HTMLElement, scene: PlateTheme) {
  for (const node of host === card ? [host] : [host, card]) {
    if (node.style.getPropertyValue("--plate-base") !== scene.base) {
      node.style.setProperty("--plate-base", scene.base);
    }
  }
  if (host.dataset.plateMode !== scene.modeKey) host.dataset.plateMode = scene.modeKey;
  const wall = host.querySelector<HTMLElement>(".cover-frozen-plate__wall");
  if (wall && wall.style.backgroundImage !== scene.wallBg) wall.style.backgroundImage = scene.wallBg;
  host.querySelector(".cover-frozen-plate__ambient")?.classList.toggle("ambient-paused", scene.paused);
}

// A theme switch does not change geometry or the phase of mounted glow layers.
const mountedPlates = new Map<HTMLElement, HTMLElement>();

export function registerPlate(host: HTMLElement, card: HTMLElement = host) {
  mountedPlates.set(host, card);
  queueFrozenPlate(host, card, host !== card);
  return () => {
    mountedPlates.delete(host);
    pendingRefreshes.delete(host);
  };
}

export function syncPlateThemes() {
  const page = document.querySelector("[data-theme-mode]");
  if (!page) return;
  const theme = readPlateTheme(page, false);
  mountedPlates.forEach((card, host) => applyPlateTheme(host, card, theme));
}

function readBackdropScene(page: Element | null, isLight: boolean) {
  const theme = readPlateTheme(page, isLight);
  const { ambient } = theme;
  const glows = ambient
    ? Array.from(ambient.querySelectorAll<HTMLElement>(".ambient-glow")).map(glow => {
        const animation = glow.getAnimations?.()[0];
        return {
          className: glow.className,
          animation,
          startTime: animation?.startTime ?? null,
          currentTime: animation?.currentTime ?? null,
        };
      })
    : [];
  return { ...theme, glows };
}

function refreshFrozenPlates(targets: FrozenPlateRefresh[]) {
  if (!targets.length) return;
  const zoom = getAppliedUiScale();
  const app = document.querySelector<HTMLElement>("[data-theme-tone]");
  const scenes = new Map<Element, ReturnType<typeof readBackdropScene>>();
  const snapshots = targets.flatMap(target => {
    const { card, host, allowWhileReordering } = target;
    if (!card.isConnected || !host.isConnected) return [];
    if (!allowWhileReordering && card.closest("[data-reordering='true'], [data-dropping='true'], [data-reorder-committing='true']")) return [];
    const isSurfaceBackdrop = host === card && host.classList.contains("surface-backdrop");
    const allowInverseScale = !(isSurfaceBackdrop && isAndroidPlatform(host));
    const measureTarget = isSurfaceBackdrop && host.parentElement ? host.parentElement : card;
    const transform = measurePlateTransform(measureTarget, zoom, { allowInverseScale });
    if (!transform) return [];
    const page = app ?? card.closest(".min-h-screen");
    const sceneKey = page || card;
    let scene = scenes.get(sceneKey);
    if (!scene) {
      scene = readBackdropScene(page, document.body.hasAttribute("data-preview-light") || card.classList.contains("is-light"));
      scenes.set(sceneKey, scene);
    }
    return [{
      ...target, scene, transform,
      world: host.querySelector<HTMLElement>(".cover-frozen-plate__world"),
    }];
  });

  const created = [];
  for (const snapshot of snapshots) {
    const { host, card, scene } = snapshot;
    if (!snapshot.world) {
      const stage = document.createElement("div");
      stage.className = "cover-frozen-plate__stage";
      const world = document.createElement("div");
      world.className = "cover-frozen-plate__world";
      if (scene.ambient) {
        const ambientWrap = document.createElement("div");
        ambientWrap.className = "cover-frozen-plate__ambient";
        if (scene.paused) ambientWrap.classList.add("ambient-paused");
        for (const glow of scene.glows) {
          const copy = document.createElement("div");
          copy.className = glow.className;
          ambientWrap.appendChild(copy);
        }
        world.appendChild(ambientWrap);
      }
      const wallLayer = document.createElement("div");
      wallLayer.className = "cover-frozen-plate__wall";
      world.appendChild(wallLayer);
      stage.appendChild(world);
      const veil = document.createElement("div");
      veil.className = "cover-frozen-plate__veil";
      host.replaceChildren(stage, veil);
      snapshot.world = world;
      created.push({ world, scene });
    }
    applyPlateTheme(host, card, scene);
    snapshot.world.style.transform = snapshot.transform;
  }

  // A resize or drag only moves an existing world. Never restart its drift.
  const animationUpdates = created.flatMap(({ world, scene }) => {
    if (!scene.ambient) return [];
    return Array.from(world.querySelectorAll<HTMLElement>(".ambient-glow")).flatMap((glow, index) => {
      const source = scene.glows[index];
      const animation = glow.getAnimations?.()[0];
      return source?.animation && animation ? [{ animation, source }] : [];
    });
  });
  for (const { animation, source } of animationUpdates) {
    try {
      if (source.animation.playState === "paused" || source.startTime == null) {
        animation.currentTime = source.currentTime;
      } else {
        animation.startTime = source.startTime;
      }
    } catch {
      try {
        animation.currentTime = source.currentTime;
      } catch {}
    }
  }
}

const pendingRefreshes = new Map<HTMLElement, FrozenPlateRefresh>();
let refreshQueued = false;

export function queueFrozenPlate(host: HTMLElement, card: HTMLElement, allowWhileReordering = false) {
  const target = { host, card, allowWhileReordering };
  pendingRefreshes.set(host, target);
  if (!refreshQueued) {
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      const targets = [...pendingRefreshes.values()];
      pendingRefreshes.clear();
      refreshFrozenPlates(targets);
    });
  }
  return () => {
    if (pendingRefreshes.get(host) === target) pendingRefreshes.delete(host);
  };
}

export function fillFrozenPlate(host: HTMLElement, card: HTMLElement, allowWhileReordering = false) {
  pendingRefreshes.delete(host);
  refreshFrozenPlates([{ host, card, allowWhileReordering }]);
}
