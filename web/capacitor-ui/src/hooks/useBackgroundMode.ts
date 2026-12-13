import { useEffect, useRef, useState } from "react";
import type { BgMode, ThemeStyle } from "../types";

function opacityFade(element: HTMLElement | null) {
  return element?.getAnimations?.().find(
    animation => "transitionProperty" in animation && animation.transitionProperty === "opacity",
  );
}

export function useBackgroundMode() {
  const [bgMode, setBgMode] = useState<BgMode>(() => {
    try {
      const saved = localStorage.getItem("sillyclient.bgMode") || localStorage.getItem("bgMode");
      if (saved === "dynamic" || saved === "custom") return saved;
    } catch {}
    return "dynamic";
  });
  const [themeStyle, setThemeStyle] = useState<ThemeStyle>(() => {
    try {
      const saved = localStorage.getItem("sillyclient.themeStyle") || localStorage.getItem("theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {}
    return "dark";
  });
  const [dynamicPaused, setDynamicPaused] = useState(false);
  const themeMode: "dynamic" | ThemeStyle = bgMode === "dynamic" ? "dynamic" : themeStyle;
  const ambientRef = useRef<HTMLDivElement>(null);
  const [ambientHidden, setAmbientHidden] = useState(bgMode !== "dynamic");
  const ambientPaused = dynamicPaused || (bgMode !== "dynamic" && ambientHidden);

  // Keep the original drift alive through a fade, even if the user reverses it.
  useEffect(() => {
    if (bgMode === "dynamic") {
      setAmbientHidden(false);
      return;
    }
    let current = true;
    const finish = () => { if (current) setAmbientHidden(true); };
    const fade = opacityFade(ambientRef.current);
    if (fade) fade.finished.then(finish, finish);
    else finish();
    return () => { current = false; };
  }, [bgMode]);

  const wallpaperRef = useRef<HTMLDivElement>(null);
  const [wallpaper, setWallpaper] = useState<{ url: string; removing: boolean } | null>(null);
  const wallpaperUrl = wallpaper?.url ?? null;
  const customWallpaperUrl = wallpaper?.removing ? null : wallpaperUrl;
  const setCustomWallpaperUrl = (url: string | null) => {
    setWallpaper(current => url ? { url, removing: false } : current && { ...current, removing: true });
  };

  // Keep the same image until its actual fade finishes, including a reversed
  // transition. Reduced motion has no transition to wait for.
  useEffect(() => {
    if (!wallpaper?.removing) return;
    const finish = () => setWallpaper(current => current === wallpaper ? null : current);
    const fade = opacityFade(wallpaperRef.current);
    if (fade) fade.finished.then(finish, finish);
    else finish();
  }, [wallpaper]);

  useEffect(() => {
    if (wallpaperUrl) return () => URL.revokeObjectURL(wallpaperUrl);
  }, [wallpaperUrl]);

  useEffect(() => {
    document.documentElement.classList.add("dark");
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("sillyclient.bgMode", bgMode);
      localStorage.setItem("sillyclient.themeStyle", themeStyle);
    } catch {}
  }, [bgMode, themeStyle]);

  return {
    themeMode, bgMode, setBgMode, themeStyle, setThemeStyle, dynamicPaused, setDynamicPaused,
    ambientRef, ambientPaused, wallpaperRef, wallpaperUrl, customWallpaperUrl, setCustomWallpaperUrl,
  };
}
