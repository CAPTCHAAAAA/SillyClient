let observerInstalled = false;

// 测量当前页的自然内容，不能用受限于屏幕高度的滚动视口。
export function observePanelHeight(stack: HTMLElement, content: HTMLElement) {
  const fit = (height: number) => {
    const next = Math.ceil(height);
    if (next <= 0 || stack.style.height === `${next}px`) return;
    stack.style.height = `${next}px`;
  };
  fit(content.offsetHeight);
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(([entry]) => {
    fit(entry?.borderBoxSize?.[0]?.blockSize ?? content.offsetHeight);
  });
  observer.observe(content);
  return () => observer.disconnect();
}

function syncAccordionSize(event: TransitionEvent) {
  const target = event.target;
  if (event.propertyName !== "grid-template-rows" || !(target instanceof HTMLElement)) return;
  if (!target.classList.contains("motion-accordion")) return;
  target.toggleAttribute("data-resizing", event.type === "transitionrun");
}

export function installGlobalPanelDissolveObserver(): void {
  if (observerInstalled || typeof document === "undefined") return;
  observerInstalled = true;

  document.addEventListener("transitionrun", syncAccordionSize);
  document.addEventListener("transitionend", syncAccordionSize);
  document.addEventListener("transitioncancel", syncAccordionSize);
}
