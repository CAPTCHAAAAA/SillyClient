const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.join(__dirname, "..");

test("zero-DOM pre-blurred wallpaper sampler avoids cloned worlds, @starting-style scale, and main-thread @property animations", () => {
  const styles = fs.readFileSync(path.join(ROOT, "src/styles.css"), "utf8");
  const consoleCss = fs.readFileSync(path.join(ROOT, "src/components/instance/RunningConsoleCard.css"), "utf8");
  const backdropTsx = fs.readFileSync(path.join(ROOT, "src/components/common/SurfaceBackdrop.tsx"), "utf8");
  const runtimeJs = fs.readFileSync(path.join(ROOT, "public/reviewed-material-runtime.js"), "utf8");
  const routeTsx = fs.readFileSync(path.join(ROOT, "src/routes/index.tsx"), "utf8");
  const stoppedCard = fs.readFileSync(path.join(ROOT, "src/components/instance/InstanceStoppedCard.tsx"), "utf8");

  // SurfaceBackdrop renders a hidden zero-layer anchor and samples pre-blurred wallpaper via CSS vars (no cloned world DOM or rAF loop)
  assert.match(backdropTsx, /export function SurfaceBackdrop\(\)\s*\{\s*return <span ref=\{register\} hidden aria-hidden="true" \/>;\s*\}/);
  assert.equal(backdropTsx.includes("requestAnimationFrame"), false);
  assert.equal(backdropTsx.includes("cover-frozen-plate__world"), false);
  assert.equal(backdropTsx.includes("--sc-panel-wallpaper"), true);
  assert.equal(backdropTsx.includes("--sc-bg-x"), true);
  assert.equal(stoppedCard.includes("<SurfaceBackdrop />"), true);

  // Sampled shells disable backdrop-filter (never bleed card covers/logo) and tile pre-blurred wallpaper in wall mode
  assert.match(styles, /\[data-bg-sampled\][\s\S]*?backdrop-filter:\s*none !important;/);
  assert.match(styles, /\[data-wallpaper-active="true"\] \[data-bg-sampled\][\s\S]*?var\(--sc-panel-wallpaper/);

  // No 400%-wide OKLCH ramp, no background-position repaint, no root fixed ::before
  assert.equal(styles.includes("width: 400%"), false);
  assert.equal(styles.includes("transition: background-position"), false);
  assert.equal(styles.includes("[data-theme-mode]::before"), false);

  // Classic cross-engine @keyframes instead of @starting-style + individual CSS `scale:`
  assert.equal(/@starting-style\s*\{/.test(styles), false);
  assert.match(styles, /@keyframes surface-panel-in/);
  assert.match(styles, /@keyframes surface-center-panel-in/);
  assert.match(styles, /@keyframes surface-overlay-in/);

  // No main-thread @property animations in panel faces, console drawer, or card covers
  assert.equal(styles.includes("@property --panel-presence"), false);
  assert.equal(consoleCss.includes("@property --console-reveal"), false);
  assert.equal(runtimeJs.includes("@property --sc-cover-day"), false);

  // Visual baselines preserved: overlay blur + rounded card drawer + full-bleed expanded card scrim
  assert.match(styles, /\.overlay-backdrop\s*\{[\s\S]*?backdrop-filter:\s*blur\(var\(--overlay-blur,\s*2px\)\)/);
  assert.match(styles, /\.instance-card-drawer__content\s*\{[\s\S]*?border-radius:\s*14px;/);
  assert.match(runtimeJs, /inset:\s*-2px;/);

  // Inactive full-screen backdrop DOM unmounted universally
  assert.equal(routeTsx.includes("(isDynamic || !ambientPaused) && ("), true);
  assert.equal(routeTsx.includes("{wallpaperUrl && ("), true);
});
