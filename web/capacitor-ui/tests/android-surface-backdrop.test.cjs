const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.join(__dirname, "..");

test("performance-first glass sampling, GPU keyframes, and single-pass 4-corner card clipping stay locked", () => {
  const styles = fs.readFileSync(path.join(ROOT, "src/styles.css"), "utf8");
  const flipCss = fs.readFileSync(path.join(ROOT, "src/components/common/FlipCard.css"), "utf8");
  const consoleCss = fs.readFileSync(path.join(ROOT, "src/components/instance/RunningConsoleCard.css"), "utf8");
  const backdropTsx = fs.readFileSync(path.join(ROOT, "src/components/common/SurfaceBackdrop.tsx"), "utf8");
  const runtimeJs = fs.readFileSync(path.join(ROOT, "public/reviewed-material-runtime.js"), "utf8");
  const routeTsx = fs.readFileSync(path.join(ROOT, "src/routes/index.tsx"), "utf8");
  const stoppedCard = fs.readFileSync(path.join(ROOT, "src/components/instance/InstanceStoppedCard.tsx"), "utf8");

  // SurfaceBackdrop stays a lightweight null stub (native CSS translucent glass sampling, zero cloned worlds or Canvas wallpaper sampling)
  assert.match(backdropTsx, /export function SurfaceBackdrop\(\)\s*\{\s*return null;\s*\}/);
  assert.equal(backdropTsx.includes("requestAnimationFrame"), false);
  assert.equal(backdropTsx.includes("cover-frozen-plate__world"), false);
  assert.equal(backdropTsx.includes("--sc-panel-wallpaper"), false);
  assert.equal(stoppedCard.includes("SurfaceBackdrop"), false);
  assert.equal(styles.includes("[data-bg-sampled]"), false);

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

  // Visual baselines preserved: overlay blur + classic stopped-card gradient veil (no opaque drawer sub-box)
  assert.match(styles, /\.overlay-backdrop\s*\{[\s\S]*?backdrop-filter:\s*blur\(var\(--overlay-blur,\s*2px\)\)/);
  assert.equal(styles.includes(".instance-card-drawer__content"), false);

  // 4-corner clip lock: .flip-card__face owns overflow:hidden + border-radius + isolation + clip-path,
  // .motion-instance-card flattens transform-style, and ::before/::after bleed square (border-radius:0; inset:-3px)
  assert.match(
    flipCss,
    /\.flip-card__face\s*\{[\s\S]*?overflow:\s*hidden;[\s\S]*?border-radius:\s*var\(--fc-radius,\s*26px\);[\s\S]*?isolation:\s*isolate;[\s\S]*?clip-path:\s*inset\(1px round calc\(var\(--fc-radius,\s*26px\) - 1px\)\);/
  );
  assert.match(flipCss, /\.flip-card \.motion-instance-card\s*\{\s*transform-style:\s*flat !important;\s*\}/);
  assert.match(runtimeJs, /\.flip-card__face \.motion-instance-card\s*\{\s*transform-style:\s*flat !important;\s*\}/);
  assert.match(
    runtimeJs,
    /\.flip-card__face \.motion-instance-card:not\(\[data-create-card\]\) > \.relative::after[\s\S]*?border-radius:\s*0 !important;[\s\S]*?inset:\s*-3px !important;/
  );

  // Inactive full-screen backdrop DOM unmounted universally
  assert.equal(routeTsx.includes("(isDynamic || !ambientPaused) && ("), true);
  assert.equal(routeTsx.includes("{wallpaperUrl && ("), true);
});
