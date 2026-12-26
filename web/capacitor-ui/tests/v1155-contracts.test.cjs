const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { test } = require("node:test");

const ROOT = path.join(__dirname, "..");

function loadTsModule(relativePath, globals = {}, cache = new Map()) {
  const normalizedRel = relativePath.replace(/\\/g, "/");
  if (cache.has(normalizedRel)) {
    return cache.get(normalizedRel).exports;
  }
  const sourcePath = path.join(ROOT, normalizedRel);
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  const compiledModule = { exports: {} };
  cache.set(normalizedRel, compiledModule);
  const context = {
    URL,
    URLSearchParams,
    exports: compiledModule.exports,
    module: compiledModule,
    ...globals,
    require: (id) => {
      if (id === "@capacitor/core") {
        return {
          registerPlugin: () => ({}),
          Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" },
        };
      }
      if (id === "clsx") {
        return { clsx: (...args) => args.filter(Boolean).join(" ") };
      }
      if (id === "tailwind-merge") {
        return { twMerge: (...args) => args.filter(Boolean).join(" ") };
      }
      if (id.startsWith(".")) {
        const baseDir = path.dirname(sourcePath);
        const candidateTs = path.resolve(baseDir, `${id}.ts`);
        if (fs.existsSync(candidateTs)) {
          const nextRel = path.relative(ROOT, candidateTs);
          return loadTsModule(nextRel, globals, cache);
        }
      }
      throw new Error(`Unexpected runtime import in ${relativePath}: ${id}`);
    },
  };
  vm.runInNewContext(compiled, context, { filename: sourcePath });
  return compiledModule.exports;
}

test("remote checks share pending pings and discard late results after switching targets", async () => {
  const { createRemoteStatusPoll } = loadTsModule("src/lib/remote-status.ts");
  const target = { id: "a", url: "https://old.example", username: "" };
  let instances = [{ ...target, type: "remote", status: "offline" }];
  let updates = 0;
  const update = apply => { instances = apply(instances); updates++; };
  const pings = [];
  const first = createRemoteStatusPoll([target], () => new Promise(resolve => pings.push(resolve)), update);
  const timer = first.check();
  const pull = first.check();
  assert.equal(pings.length, 1);
  first.invalidate();
  const changed = { ...target, url: "https://new.example" };
  instances = [{ ...instances[0], url: changed.url }];
  const next = createRemoteStatusPoll([changed], async () => ({ online: true }), update);
  await next.check();
  pings[0]({ online: false });
  await Promise.all([timer, pull]);
  assert.equal(updates, 1);
  assert.equal(instances[0].status, "online");
  const unchanged = instances;
  await next.check();
  assert.equal(updates, 2);
  assert.equal(instances, unchanged);
});

test("instance-persistence validates maxOldSpaceSizeMb (0 or 512-16384 integer)", () => {
  const persistence = loadTsModule("src/lib/instance-persistence.ts");
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(undefined), 0);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(0), 0);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(512), 512);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(4096), 4096);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(16384), 16384);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(511), 0);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(16385), 0);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(1024.5), 0);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(-512), 0);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb(Number.NaN), 0);
  assert.equal(persistence.normalizeMaxOldSpaceSizeMb("2048"), 0);

  const normalized = persistence.normalizeStoredInstances([
    {
      id: "local-1",
      name: "Tavern A",
      type: "local",
      port: 8000,
      config: {
        listen: false,
        ipv4: true,
        ipv6: false,
        dnsIpv6: false,
        heartbeat: 0,
        keepAlive: true,
        maxOldSpaceSizeMb: 4096,
      },
    },
    {
      id: "local-2",
      name: "Tavern B",
      type: "local",
      port: 8001,
      config: {
        listen: false,
        ipv4: true,
        ipv6: false,
        dnsIpv6: false,
        heartbeat: 0,
        keepAlive: true,
        maxOldSpaceSizeMb: 99999,
      },
    },
  ]);

  assert.equal(normalized[0].config.maxOldSpaceSizeMb, 4096);
  assert.equal(normalized[1].config.maxOldSpaceSizeMb, 0);

  const serialized = persistence.serializeInstanceRecords(normalized);
  assert.equal(serialized[0].config.maxOldSpaceSizeMb, 4096);
  assert.equal(serialized[1].config.maxOldSpaceSizeMb, 0);
});

test("onboarding-mode postMessage helpers handle capacitor/custom schemes and preserve strict http(s) origin checks", () => {
  const iosLoc = { origin: "capacitor://localhost", protocol: "capacitor:" };
  const iosMode = loadTsModule("src/lib/onboarding-mode.ts", {
    window: { location: { href: "capacitor://localhost/", ...iosLoc, search: "" } },
  });
  assert.equal(iosMode.getOnboardingTargetOrigin(iosLoc), "*");
  assert.equal(iosMode.isAllowedOnboardingMessageOrigin("capacitor://localhost", iosLoc), true);
  assert.equal(iosMode.isAllowedOnboardingMessageOrigin("null", iosLoc), true);
  assert.equal(iosMode.isAllowedOnboardingMessageOrigin("", iosLoc), true);
  assert.equal(
    iosMode.isAllowedOnboardingMessageOrigin("app://localhost", { origin: "app://localhost", protocol: "app:" }),
    true
  );
  assert.equal(iosMode.isAllowedOnboardingMessageOrigin("https://evil.example", iosLoc), false);

  const webLoc = { origin: "https://app.example.com", protocol: "https:" };
  const webMode = loadTsModule("src/lib/onboarding-mode.ts", {
    window: { location: { href: "https://app.example.com/", ...webLoc, search: "" } },
  });
  assert.equal(webMode.getOnboardingTargetOrigin(webLoc), "https://app.example.com");
  assert.equal(webMode.isAllowedOnboardingMessageOrigin("https://app.example.com", webLoc), true);
  assert.equal(webMode.isAllowedOnboardingMessageOrigin("https://evil.example", webLoc), false);
  assert.equal(webMode.isAllowedOnboardingMessageOrigin("null", webLoc), false);
});

test("UI and route contracts remain intact across modals, onboarding, and port preservation", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.version, "1.16.0");

  const onboardingSession = fs.readFileSync(
    path.join(ROOT, "src/components/onboarding/OnboardingSession.tsx"),
    "utf8"
  );
  assert.equal(onboardingSession.includes("inert={status !== \"ready\"}"), false);
  assert.equal(onboardingSession.includes("isAllowedOnboardingMessageOrigin"), true);
  assert.equal(onboardingSession.includes("getOnboardingTargetOrigin"), true);
  assert.equal(onboardingSession.includes("handshakeStageRef"), true);

  const cardActionMenu = fs.readFileSync(
    path.join(ROOT, "src/components/modals/CardActionMenu.tsx"),
    "utf8"
  );
  assert.equal(cardActionMenu.includes("onReturnToTavern"), true);
  assert.equal(cardActionMenu.includes("TarvenEnv.returnToTavern"), false);

  const routeSource = fs.readFileSync(path.join(ROOT, "src/routes/index.tsx"), "utf8");
  assert.equal(routeSource.includes("onReturnToTavern={handleReturnToTavern}"), true);
  const setInstancePortOverwrites = routeSource.match(/setInstances\([^;]*?port:\s*result\.port/gs) || [];
  assert.equal(setInstancePortOverwrites.length, 0);
  assert.equal(/setLastLaunchParams\([^)]*port:\s*result\.port/.test(routeSource), false);

  const settingsDrawer = fs.readFileSync(
    path.join(ROOT, "src/components/modals/AppSettingsDrawer.tsx"),
    "utf8"
  );
  assert.equal(settingsDrawer.includes("!isWindows && ("), true);
  assert.equal(settingsDrawer.includes("TarvenEnv.reloadTavern({ ignoreCache: true })"), true);
  assert.equal(settingsDrawer.includes("TarvenEnv.reloadTavern()"), true);

  const manageModal = fs.readFileSync(
    path.join(ROOT, "src/components/modals/ManageInstanceModal.tsx"),
    "utf8"
  );
  assert.equal(manageModal.includes("draftConfig.maxOldSpaceSizeMb"), true);
  assert.equal(manageModal.includes("自动（系统管理）"), true);
});

test("reloadTavern no-tavern-open guard aligns plugin contract, route prop, button disablement, and non-error state", () => {
  const pluginSource = fs.readFileSync(path.join(ROOT, "src/capacitor-plugin.ts"), "utf8");
  assert.equal(pluginSource.includes("export interface ReloadTavernResult"), true);
  assert.equal(
    pluginSource.includes("reloadTavern(options?: { ignoreCache?: boolean }): Promise<ReloadTavernResult | void>"),
    true
  );

  const previewSource = fs.readFileSync(path.join(ROOT, "src/dev/native-preview.ts"), "utf8");
  assert.match(previewSource, /async reloadTavern[\s\S]*?return\s*\{\s*success:\s*true,\s*reloaded:\s*true\s*\}/);

  const onboardingRuntime = fs.readFileSync(
    path.join(ROOT, "src/components/onboarding/onboarding-runtime.ts"),
    "utf8"
  );
  assert.match(onboardingRuntime, /async reloadTavern[\s\S]*?return\s*\{\s*success:\s*true,\s*reloaded:\s*true\s*\}/);

  const routeSource = fs.readFileSync(path.join(ROOT, "src/routes/index.tsx"), "utf8");
  assert.match(
    routeSource,
    /canReloadTavern=\{instances\.some\(\(inst\)\s*=>\s*inst\.status === "running"\)\s*&&\s*contentOpenMode !== "browser"\}/
  );

  const settingsDrawer = fs.readFileSync(
    path.join(ROOT, "src/components/modals/AppSettingsDrawer.tsx"),
    "utf8"
  );
  assert.equal(settingsDrawer.includes("canReloadTavern?: boolean"), true);
  assert.equal(settingsDrawer.includes("if (!canReloadTavern || reloadTavernState === \"reloading\") return;"), true);
  const disabledMatches =
    settingsDrawer.match(/disabled=\{!canReloadTavern \|\| reloadTavernState === "reloading"\}/g) || [];
  assert.equal(disabledMatches.length, 2);

  const reloadHandlerMatch = settingsDrawer.match(/const handleReloadTavern =[\s\S]*?^\s{2}\};/m);
  assert.ok(reloadHandlerMatch, "handleReloadTavern handler should exist");
  const reloadHandler = reloadHandlerMatch[0];
  assert.equal(reloadHandler.includes("result.reloaded === false"), true);
  assert.match(
    reloadHandler,
    /if\s*\(result && result\.reloaded === false\)\s*\{\s*setReloadTavernState\("unavailable"\);\s*return;\s*\}/
  );
  assert.match(
    reloadHandler,
    /if\s*\(NO_TAVERN_OPEN_ERROR_RE\.test\(rawMessage\)\)\s*\{\s*setReloadTavernState\("unavailable"\);\s*return;\s*\}/
  );
  // Confirm unavailable branch returns before reportGlobalError
  assert.ok(reloadHandler.indexOf('setReloadTavernState("unavailable")') < reloadHandler.indexOf("reportGlobalError"));
  assert.equal(settingsDrawer.includes("当前没有已打开的酒馆页面，请先打开酒馆"), true);
  assert.equal(settingsDrawer.includes("请先启动并打开酒馆后再刷新页面"), true);
});
