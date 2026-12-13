import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { coverIsTransparent, isKnownClearCover, queueFrozenPlate, registerPlate } from "./frozenCoverPlate";

const resizeSubscribers = new Set<() => void>();

const refreshOnResize = () => {
  for (const refresh of resizeSubscribers) refresh();
};

function subscribeResize(refresh: () => void) {
  if (resizeSubscribers.size === 0) window.addEventListener("resize", refreshOnResize);
  resizeSubscribers.add(refresh);
  return () => {
    resizeSubscribers.delete(refresh);
    if (resizeSubscribers.size === 0) window.removeEventListener("resize", refreshOnResize);
  };
}

export function useFrozenCoverPlate(
  isReordering: boolean,
  coverSrc?: string,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const plateRef = useRef<HTMLDivElement>(null);
  const [clearSrc, setClearSrc] = useState<string | null>(null);
  const usePlate = isKnownClearCover(coverSrc) || clearSrc === coverSrc;

  useLayoutEffect(() => {
    const root = rootRef.current;
    const host = plateRef.current;
    if (!usePlate || !root || !host) return;
    const unregister = registerPlate(host, root);
    const unsubscribe = subscribeResize(() => queueFrozenPlate(host, root));
    return () => {
      unsubscribe();
      unregister();
    };
  }, [usePlate, isReordering, coverSrc]);

  useEffect(() => {
    if (!coverSrc || isKnownClearCover(coverSrc)) return;
    const cover = rootRef.current?.querySelector("img");
    if (!cover) return;
    const detect = () => setClearSrc(coverIsTransparent(cover) ? coverSrc : null);
    cover.addEventListener("load", detect);
    if (cover.complete) detect();
    return () => cover.removeEventListener("load", detect);
  }, [coverSrc]);

  return { rootRef, plateRef, usePlate };
}
