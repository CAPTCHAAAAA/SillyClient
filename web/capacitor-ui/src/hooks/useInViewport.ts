import { useEffect, useState, type RefObject } from "react";

const listeners = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;

function observeVisibility(element: Element, listener: (visible: boolean) => void) {
  observer ??= new IntersectionObserver(entries => {
    for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
  }, { rootMargin: "96px" });
  listeners.set(element, listener);
  observer.observe(element);

  return () => {
    observer?.unobserve(element);
    listeners.delete(element);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

/** Keep nearby content ready while suspending work for clipped or distant cards. */
export function useInViewport(ref: RefObject<Element | null>, enabled = true) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!enabled || !ref.current || typeof IntersectionObserver === "undefined") return;
    return observeVisibility(ref.current, setVisible);
  }, [enabled, ref]);

  return visible;
}
