export type CoverTone = "light" | "dynamic" | "dark";

export function coverTone(isLight: boolean, isDynamic = false): CoverTone {
  if (isLight) return "light";
  return isDynamic ? "dynamic" : "dark";
}

/**
 * 透明像素底下的实色底板。不透明封面盖住它。
 * 黑夜沿界面墨色。动态不铺色板，透明封面与创建卡一样透出壁纸。
 */
export function coverPlate(tone: CoverTone): string {
  if (tone === "light") return "rgb(var(--app-light-surface-rgb, 240 236 232))";
  if (tone === "dynamic") return "transparent";
  return "linear-gradient(168deg, #1f1c2a 0%, #1c1926 52%, #1a1723 100%)";
}
