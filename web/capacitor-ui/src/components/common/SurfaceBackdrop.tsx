import { useLayoutEffect } from "react";
import { getAppliedUiScale } from "../../lib/ui-scale";
import { measurePlateTransform, queueFrozenPlate, registerPlate, syncPlateThemes } from "../instance/frozenCoverPlate";

// One registration per open shell. Descendant sections see the same continuous
// scene; never clone the wallpaper or read layout for individual rows/controls.
const surfaces = new Map<HTMLElement, HTMLElement>();
const moving = new Map<Animation, Element>();
const pendingSurfaces = new Set<HTMLElement>();
let observer: ResizeObserver | undefined;
let positions: MutationObserver | undefined;
let frame = 0;

export function useSurfaceBackground(mode: "dynamic" | "light" | "dark", wallpaper: string | null, active: boolean, paused: boolean) {
  useLayoutEffect(syncPlateThemes, [mode, wallpaper, active, paused]);
}

function schedule() {
  if (!frame && surfaces.size) frame = requestAnimationFrame(align);
}

function markPositions(target?: Element) {
  for (const shell of surfaces.keys()) {
    if (!target || target.contains(shell)) pendingSurfaces.add(shell);
  }
  if (pendingSurfaces.size) schedule();
}

function updateSurfacePositions(targets: Iterable<HTMLElement> = surfaces.keys()) {
  const zoom = getAppliedUiScale();
  const updates = [];
  for (const shell of targets) {
    const host = surfaces.get(shell);
    if (!host) continue;
    const world = host.querySelector<HTMLElement>(".cover-frozen-plate__world");
    if (!world) {
      queueFrozenPlate(host, host);
      continue;
    }
    const transform = measurePlateTransform(shell, zoom);
    if (transform) updates.push({ host, world, transform, scroll: shell.scrollTop });
  }
  for (const { host, world, transform, scroll } of updates) {
    // The search results and background drawer are themselves scroll containers.
    const offset = scroll ? `translateY(${scroll}px)` : "";
    if (host.style.transform !== offset) host.style.transform = offset;
    if (world.style.transform !== transform) world.style.transform = transform;
  }
}

function onSurfaceResize(entries: ResizeObserverEntry[]) {
  const targets = new Set<HTMLElement>();
  for (const { target } of entries) {
    const position = getComputedStyle(target).position;
    // A floating shell cannot move its siblings when it changes size. Flow
    // containers can, so keep the full update for those layout changes.
    if (position !== "fixed" && position !== "absolute") {
      updateSurfacePositions();
      return;
    }
    for (const shell of surfaces.keys()) {
      if (target.contains(shell)) targets.add(shell);
    }
  }
  updateSurfacePositions(targets);
}

function align() {
  frame = 0;
  let running = false;
  for (const [animation, target] of moving) {
    if (animation.playState === "running") {
      running = true;
      for (const shell of surfaces.keys()) {
        if (target.contains(shell)) pendingSurfaces.add(shell);
      }
    }
  }
  const targets = [...pendingSurfaces];
  pendingSurfaces.clear();
  updateSurfacePositions(targets);
  if (running) schedule();
}

function affectsSurface(target: Element) {
  for (const shell of surfaces.keys()) if (target.contains(shell)) return true;
  return false;
}

function onScroll({ target }: Event) {
  if (target === document) markPositions();
  else if (target instanceof Element) markPositions(target);
}

const onResize = () => markPositions();

function onMotion(event: Event) {
  const target = event.target;
  if (event instanceof TransitionEvent && (event.pseudoElement ||
      !/^(transform|translate|scale|inset|left|top|right|bottom|width|height|grid-template-rows)$/.test(event.propertyName))) return;
  if (!(target instanceof HTMLElement) || !affectsSurface(target)) return;
  for (const animation of target.getAnimations()) {
    if (event instanceof TransitionEvent && "transitionProperty" in animation &&
        animation.transitionProperty !== event.propertyName) continue;
    if (moving.has(animation) || animation.playState !== "running" ||
        animation.effect?.getTiming().iterations === Infinity) continue;
    moving.set(animation, target);
    const finish = () => {
      moving.delete(animation);
      markPositions(target);
    };
    animation.finished.then(finish, finish);
  }
  markPositions(target);
}

// Dragging a fixed window or changing the root zoom can move it without a resize.
// Observe only shell/ancestor styles, never the sampled world or terminal output.
function observePositions() {
  positions?.disconnect();
  observer?.disconnect();
  const watched = new Set<HTMLElement>();
  for (const shell of surfaces.keys()) {
    for (let node: HTMLElement | null = shell; node && !watched.has(node); node = node.parentElement) {
      watched.add(node);
      observer?.observe(node);
      positions?.observe(node, { attributes: true, attributeFilter: ["style"] });
    }
  }
}

function register(host: HTMLDivElement | null) {
  const shell = host?.parentElement;
  if (!host || !shell) return;
  if (!surfaces.size) {
    // ResizeObserver runs after layout and before paint. Waiting for another
    // frame makes the wallpaper trail the top edge of a resizing dialog.
    if (typeof ResizeObserver !== "undefined") observer = new ResizeObserver(onSurfaceResize);
    positions = new MutationObserver(records => {
      for (const { target } of records) if (target instanceof Element) markPositions(target);
    });
    window.addEventListener("resize", onResize);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("animationstart", onMotion, true);
    document.addEventListener("transitionrun", onMotion, true);
  }
  surfaces.set(shell, host);
  observePositions();
  shell.dataset.bgSampled = "";
  const unregister = registerPlate(host);
  markPositions(shell);
  return () => {
    unregister();
    surfaces.delete(shell);
    pendingSurfaces.delete(shell);
    observePositions();
    delete shell.dataset.bgSampled;
    if (surfaces.size) return;
    window.removeEventListener("resize", onResize);
    document.removeEventListener("scroll", onScroll, true);
    document.removeEventListener("animationstart", onMotion, true);
    document.removeEventListener("transitionrun", onMotion, true);
    cancelAnimationFrame(frame);
    frame = 0;
    moving.clear();
    pendingSurfaces.clear();
  };
}

export function SurfaceBackdrop() {
  return <div ref={register} className="surface-backdrop" aria-hidden="true" />;
}
