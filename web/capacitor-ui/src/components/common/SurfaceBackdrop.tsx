// Lightweight universal surface backdrop stub:
// Native CSS translucent glass surfaces + hardware backdrop-filter replace the
// per-panel 100vw×100vh cloned sampled worlds across all platforms (Android,
// Windows, iOS, Web), halving paint layers and eliminating animation-time
// main-thread layout syncs and WebView Skia tile flickering.
export function useSurfaceBackground(
  _mode: "dynamic" | "light" | "dark",
  _wallpaper: string | null,
  _active: boolean,
  _paused: boolean
) {}

export function SurfaceBackdrop() {
  return null;
}
