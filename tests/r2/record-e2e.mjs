import { spawn, spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, delay } from "./lib/cdp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const exe = path.join(root, "src-tauri", "target", "debug", "lexora.exe");
const cdpPort = 9494;
let app, dataDir = "";
const clients = [];

async function targetList() {
  try { return await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json(); } catch { return []; }
}
async function connect(match, label, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const list = await targetList();
    const t = list.find((item) => { try { const u = new URL(item.url); return match(u.pathname, item); } catch { return false; } });
    if (t) {
      const c = new CdpClient(t.webSocketDebuggerUrl, { callTimeoutMs: 90000 });
      await c.ready; await c.send("Runtime.enable"); await c.send("Page.enable");
      const client = { cdp: c, label, evaluate: (expr) => c.evaluate(expr), close: () => { try { c.close(); } catch {} } };
      clients.push(client); return client;
    }
    await delay(250);
  }
  throw new Error(`timeout target ${label}`);
}
async function shot(client, name) {
  const res = await client.cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
  writeFileSync(path.join(root, ".tmp-ui", name), Buffer.from(res.data, "base64"));
}
async function invoke(client, command, args = {}) {
  return JSON.parse(await client.evaluate(`window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)}).then(r => JSON.stringify(r), e => JSON.stringify({__error:String(e)}))`));
}
async function waitFor(fn, label, timeout = 60000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await delay(250);
  }
  throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
}
try {
  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-record-smoke-"));
  const recDir = path.join(dataDir, "recordings"); mkdirSync(recDir, { recursive: true });
  mkdirSync(path.join(dataDir, "logs"), { recursive: true });
  writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({
    version: 24,
    app: { language: "zh", closeToTray: true, startAtLogin: false, animations: true, theme: "light" },
    provider: { mode: "online", online: { preset: "custom", baseUrl: "http://127.0.0.1:1/v1", model: "mock" } },
    chat: { enabled: true, hotkey: "Alt+Space", systemPrompt: "", pinned: true },
    tools: { deepseek: { web: { enabled: true, count: 5, fetchPages: false }, tts: { enabled: false, voiceId: "stella" } } },
    record: { hotkey: "Alt+Shift+R", sourceKind: "monitor", sourceId: "monitor-0", sourceLabel: "主屏", fps: 30, resolution: "720p", quality: "compact", audioMode: "system", microphoneId: "", showCursor: true, autoFocus: false, focusStrength: "standard", countdownSecs: 0, outputDir: recDir, ffmpegPath: "" },
  }, null, 2));
  const env = { ...process.env };
  env.LEXORA_DATA_DIR = dataDir; env.PORTABLE_EXECUTABLE_DIR = dataDir;
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${cdpPort}`;
  app = spawn(exe, ["--show"], { cwd: root, env, stdio: "ignore", windowsHide: true });
  const settings = await connect((p) => p === "/index.html" || p === "/", "settings");
  await waitFor(() => settings.evaluate(`!!document.querySelector('[data-testid="nav-record"]')`), "settings nav record");
  const status = await invoke(settings, "record_status");
  const sources = await invoke(settings, "record_sources");
  console.log("STATUS", JSON.stringify({ ffmpegAvailable: status.ffmpegAvailable, ffmpegPath: status.ffmpegPath, version: status.ffmpegVersion, outputDir: status.outputDir }));
  console.log("SOURCES", JSON.stringify({ monitors: sources.monitors?.length, windows: sources.windows?.length, browsers: sources.windows?.filter((w) => w.kind === "browser").length, mics: sources.microphones?.length, outputs: sources.outputs?.length }));
  if (!status.ffmpegAvailable) throw new Error("ffmpeg unavailable: " + JSON.stringify(status));
  if (!sources.monitors?.length) throw new Error("no monitors");

  await settings.evaluate(`document.querySelector('[data-testid="nav-record"]').click(); true`);
  await waitFor(() => settings.evaluate(`!!document.querySelector('[data-testid="record-panel"]') && document.querySelector('[data-testid="record-panel"]').hidden === false`), "record panel visible");
  await delay(700);
  await shot(settings, "r8-record-settings.png");
  const panelInfo = JSON.parse(await settings.evaluate(`JSON.stringify({ hero: document.querySelector('[data-testid="record-hero"]')?.textContent.slice(0, 120), ffmpegBadge: document.querySelector('[data-testid="record-ffmpeg-badge"]')?.textContent, startDisabled: document.querySelector('[data-testid="record-start"]')?.disabled, hasStartButton: !!document.querySelector('[data-testid="record-start"]'), hotkeyChip: !!document.querySelector('[data-testid="record-hotkey-chip"]'), hotkeyCard: !!document.querySelector('[data-testid="record-hotkey-card"]'), legacySourceCards: document.querySelectorAll('[data-testid^="record-monitor-"], [data-testid^="record-window-"]').length })`));
  console.log("PANEL", JSON.stringify(panelInfo));
  if (!panelInfo.hasStartButton || panelInfo.startDisabled || panelInfo.hotkeyChip || panelInfo.hotkeyCard || panelInfo.legacySourceCards) throw new Error("record settings panel should be slim without shortcut hints/source controls");

  // Click the real UI start button: it opens the floating start capsule first.
  await settings.evaluate(`document.querySelector('[data-testid="record-start"]').click(); true`);
  const startPanel = await connect((p) => p === "/record-start.html", "record-start", 30000);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-panel"]')?.getAttribute('data-ready') === 'true'`), "start panel ready");
  await delay(500);
  const startInfo = JSON.parse(await startPanel.evaluate(`JSON.stringify({
    capsule: !!document.querySelector('[data-testid="record-start-capsule"]'),
    sourceTrigger: !!document.querySelector('[data-testid="record-start-source-trigger"]'),
    qualityTrigger: !!document.querySelector('[data-testid="record-start-quality-trigger"]'),
    micPressed: document.querySelector('[data-testid="record-start-mic"]')?.getAttribute('aria-pressed'),
    volumePressed: document.querySelector('[data-testid="record-start-volume"]')?.getAttribute('aria-pressed'),
    submitText: document.querySelector('[data-testid="record-start-submit"]')?.textContent.trim() || "",
    hasOldAudioDropdown: !!document.querySelector('[data-testid="record-start-audio-system"]'),
    panelHeight: window.innerHeight
  })`));
  console.log("START_PANEL", JSON.stringify(startInfo));
  if (!startInfo.capsule || !startInfo.sourceTrigger || !startInfo.qualityTrigger || startInfo.micPressed !== "true" || startInfo.volumePressed !== "true" || startInfo.submitText !== "" || startInfo.hasOldAudioDropdown) throw new Error("start capsule controls not as expected");
  await shot(startPanel, "r8-record-start-capsule.png");
  const startTheme = JSON.parse(await startPanel.evaluate(`(() => {
    const root = getComputedStyle(document.documentElement);
    const radius = (sel) => getComputedStyle(document.querySelector(sel)).borderRadius;
    return JSON.stringify({
      theme: document.documentElement.dataset.theme || '',
      tasteRadius: root.getPropertyValue('--taste-radius').trim(),
      lxBg: root.getPropertyValue('--lx-bg').trim(),
      capsuleRadius: radius('[data-testid="record-start-capsule"]'),
      triggerRadius: radius('[data-testid="record-start-source-trigger"]'),
      micRadius: radius('[data-testid="record-start-mic"]'),
      submitRadius: radius('[data-testid="record-start-submit"]'),
      capsuleBg: getComputedStyle(document.querySelector('[data-testid="record-start-capsule"]')).backgroundColor,
      capsuleShadow: getComputedStyle(document.querySelector('[data-testid="record-start-capsule"]')).boxShadow,
      submitShadow: getComputedStyle(document.querySelector('[data-testid="record-start-submit"]')).boxShadow
    });
  })()`));
  console.log("START_THEME", JSON.stringify(startTheme));
  if (!startTheme.tasteRadius || startTheme.capsuleRadius !== startTheme.tasteRadius || startTheme.triggerRadius !== startTheme.tasteRadius || startTheme.micRadius !== startTheme.tasteRadius || startTheme.submitRadius !== startTheme.tasteRadius) throw new Error("start capsule does not follow the active Taste radius");
  if (startTheme.submitShadow !== "none") throw new Error("start button should not use a fixed colored glow");

  // Switching to a dark Taste palette must repaint the capsule through the same tokens.
  await startPanel.evaluate(`localStorage.setItem('lexora.taste.theme.v1', JSON.stringify({ styleId: 'horizon', paletteId: 'black-crimson' })); location.reload(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-panel"]')?.getAttribute('data-ready') === 'true'`), "dark start panel ready");
  await delay(450);
  const startDark = JSON.parse(await startPanel.evaluate(`(() => {
    const root = getComputedStyle(document.documentElement);
    const capsule = getComputedStyle(document.querySelector('[data-testid="record-start-capsule"]'));
    return JSON.stringify({
      theme: document.documentElement.dataset.theme || '',
      lxBg: root.getPropertyValue('--lx-bg').trim(),
      tasteRadius: root.getPropertyValue('--taste-radius').trim(),
      capsuleBg: capsule.backgroundColor,
      capsuleRadius: capsule.borderRadius
    });
  })()`));
  console.log("START_THEME_DARK", JSON.stringify(startDark));
  if (startDark.theme !== "dark" || startDark.capsuleBg === startTheme.capsuleBg || startDark.capsuleRadius !== startDark.tasteRadius) throw new Error("start capsule does not follow a dark Taste theme");
  await shot(startPanel, "r8-record-start-dark.png");
  await startPanel.evaluate(`localStorage.removeItem('lexora.taste.theme.v1'); location.reload(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-panel"]')?.getAttribute('data-ready') === 'true' && !!document.querySelector('[data-testid="record-start-capsule"]')`), "light start panel restored");
  await delay(400);
  // Source dropdown: verify monitors/windows/region and height expansion.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-source-menu"]') && document.querySelectorAll('[data-testid^="record-start-monitor-"]').length > 0 && ["monitor","window","region"].every((v) => !!document.querySelector('[data-testid="record-start-source-' + v + '"]'))`), "source menu");
  await delay(350);
  console.log("SOURCE_MENU_HEIGHT", await startPanel.evaluate(`window.innerHeight`));
  await shot(startPanel, "r8-record-start-source.png");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!document.querySelector('[data-testid="record-start-source-menu"]')`), "source menu closed");
  // Quality dropdown: verify options and choose values.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-quality-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-quality-menu"]') && !!document.querySelector('[data-testid="record-start-resolution-720p"]') && !!document.querySelector('[data-testid="record-start-fps-30"]') && !!document.querySelector('[data-testid="record-start-quality-compact"]') && !!document.querySelector('[data-testid="record-start-countdown-0"]')`), "quality menu");
  await delay(350);
  console.log("QUALITY_MENU_HEIGHT", await startPanel.evaluate(`window.innerHeight`));
  for (const id of ["record-start-resolution-720p", "record-start-quality-compact", "record-start-countdown-0", "record-start-fps-30"]) {
    await startPanel.evaluate(`document.querySelector('[data-testid="${id}"]').click(); true`);
    await delay(120);
  }
  await shot(startPanel, "r8-record-start-quality.png");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-quality-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!document.querySelector('[data-testid="record-start-quality-menu"]')`), "quality menu closed");
  // Mic and volume toggles default on; toggle off/on and confirm icons change via aria-pressed.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]').click(); document.querySelector('[data-testid="record-start-volume"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]')?.getAttribute('aria-pressed') === 'false' && document.querySelector('[data-testid="record-start-volume"]')?.getAttribute('aria-pressed') === 'false'`), "mic/volume off");
  await shot(startPanel, "r8-record-start-muted.png");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]').click(); document.querySelector('[data-testid="record-start-volume"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid="record-start-volume"]')?.getAttribute('aria-pressed') === 'true'`), "mic/volume on");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-submit"]').click(); true`);
  const recState = await waitFor(async () => { const r = await invoke(settings, "record_state"); return r.state?.status === "recording" ? r.state : (r.state?.status === "error" ? Promise.reject(new Error(JSON.stringify(r.state))) : null); }, "recording state", 30000);
  console.log("RECORDING", JSON.stringify(recState));
  // Move the real cursor around a bit using Win32 Add-Type? PowerShell not available in node; use CDP real mouse on settings window (which moves cursor over app).
  for (let i = 0; i < 6; i++) { await settings.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 480 + i * 40, y: 380 + (i % 2) * 80 }); await delay(180); }
  await delay(1600);
  const bar = await connect((p) => p === "/record-bar.html", "record-bar", 20000);
  await waitFor(() => bar.evaluate(`!!document.querySelector('[data-testid="record-bar"]')`), "record bar rendered");
  const barInfo = await bar.evaluate(`JSON.stringify({ status: document.querySelector('[data-testid="record-bar"]')?.getAttribute('data-status'), timer: document.querySelector('[data-testid="record-bar-timer"]')?.textContent, source: document.querySelector('[data-testid="record-bar-source"]')?.textContent })`);
  console.log("BAR", barInfo);
  await shot(bar, "r8-record-bar.png");
  await bar.evaluate(`document.querySelector('[data-testid="record-stop"]').click(); true`);
  const finished = await waitFor(async () => { const r = await invoke(settings, "record_state"); return r.state?.status === "finished" ? r.state : (r.state?.status === "error" ? Promise.reject(new Error(JSON.stringify(r.state))) : null); }, "finished state", 90000);
  console.log("FINISHED", JSON.stringify(finished));
  const last = await invoke(settings, "record_last_session");
  const session = last.session;
  console.log("SESSION", JSON.stringify(session));
  if (!session?.path || !existsSync(session.path)) throw new Error("no output file");
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration,size:stream=codec_type,codec_name,width,height", "-of", "json", session.path], { encoding: "utf8" });
  console.log("FFPROBE", probe.stdout.replace(/\s+/g, " "));

  const preview = await connect((p) => p === "/record-preview.html", "record-preview", 30000);
  await waitFor(() => preview.evaluate(`!!document.querySelector('[data-testid="record-preview-window"]') && !!document.querySelector('[data-testid="record-video"]')`), "preview rendered");
  await delay(1500);
  const previewMetricsExpr = `(() => {
    const q = (sel) => document.querySelector(sel);
    const root = getComputedStyle(document.documentElement);
    const radius = (sel) => q(sel) ? getComputedStyle(q(sel)).borderRadius : null;
    return JSON.stringify({
      theme: document.documentElement.dataset.theme || '',
      videoSrc: q('[data-testid="record-video"]')?.getAttribute('src'),
      videoReady: q('[data-testid="record-video"]')?.readyState,
      videoError: q('[data-testid="record-video"]')?.error?.message || '',
      duration: q('[data-testid="record-video"]')?.duration,
      file: q('[data-testid="record-preview-filename"]')?.textContent,
      state: q('[data-testid="record-preview-state"]')?.textContent || '',
      hasExport: !!q('[data-testid="record-export"]'),
      hasTrim: !!q('[data-testid="record-trim-panel"]') || !!q('[data-testid="record-trim-start"]') || !!q('[data-testid="record-trim-handle-start"]'),
      hasMute: !!q('[data-testid="record-mute"]'),
      hasEditorText: (q('[data-testid="record-preview-window"]')?.textContent || '').includes('剪辑'),
      tasteRadius: root.getPropertyValue('--taste-radius').trim(),
      stageRadius: radius('[data-testid="record-stage"]'),
      openFolderRadius: radius('[data-testid="record-open-folder"]'),
      transportRadius: radius('[data-testid="record-play"]'),
      closeRadius: radius('[data-testid="record-preview-close"]'),
      windowBg: getComputedStyle(q('[data-testid="record-preview-window"]')).backgroundColor,
      stageBg: getComputedStyle(q('[data-testid="record-stage"]')).backgroundColor,
      meta: q('[data-testid="record-preview-meta"]')?.textContent || ''
    });
  })()`;
  const previewInfo = JSON.parse(await preview.evaluate(previewMetricsExpr));
  console.log("PREVIEW", JSON.stringify(previewInfo));
  if (!previewInfo.videoSrc || previewInfo.videoError || previewInfo.hasExport || previewInfo.hasTrim || previewInfo.hasMute || previewInfo.hasEditorText) throw new Error("preview should be playback-only without editing controls");
  if (!previewInfo.tasteRadius || previewInfo.stageRadius !== previewInfo.tasteRadius || previewInfo.openFolderRadius !== previewInfo.tasteRadius || previewInfo.transportRadius !== previewInfo.tasteRadius || previewInfo.closeRadius !== previewInfo.tasteRadius) throw new Error("preview surfaces do not follow the active Taste radius");
  await shot(preview, "r8-record-preview.png");

  let decorated = "unknown";
  try {
    decorated = await preview.evaluate(`(async () => { const w = window.__TAURI__?.window?.getCurrentWindow?.(); return w?.isDecorated ? String(await w.isDecorated()) : 'unknown'; })()`);
  } catch {}
  console.log("PREVIEW_DECORATED", decorated);
  if (decorated !== "unknown" && decorated !== "false") throw new Error("preview window should be frameless");

  // Dark theme: the frameless preview and its controls repaint from the palette tokens.
  await preview.evaluate(`localStorage.setItem('lexora.taste.theme.v1', JSON.stringify({ styleId: 'horizon', paletteId: 'black-crimson' })); location.reload(); true`);
  await waitFor(() => preview.evaluate(`!!document.querySelector('[data-testid="record-preview-window"]') && !!document.querySelector('[data-testid="record-video"]')`), "dark preview rendered");
  await delay(1200);
  const previewDark = JSON.parse(await preview.evaluate(previewMetricsExpr));
  console.log("PREVIEW_DARK", JSON.stringify({ theme: previewDark.theme, windowBg: previewDark.windowBg, stageBg: previewDark.stageBg, tasteRadius: previewDark.tasteRadius, stageRadius: previewDark.stageRadius }));
  if (previewDark.theme !== "dark" || previewDark.windowBg === previewInfo.windowBg || previewDark.stageBg === previewInfo.stageBg || previewDark.stageRadius !== previewDark.tasteRadius || previewDark.hasExport || previewDark.hasTrim) throw new Error("preview does not follow a dark Taste theme");
  await shot(preview, "r8-record-preview-dark.png");

  // Restore the default light theme, then verify real playback still works.
  await preview.evaluate(`localStorage.removeItem('lexora.taste.theme.v1'); location.reload(); true`);
  await waitFor(() => preview.evaluate(`!!document.querySelector('[data-testid="record-preview-window"]') && !!document.querySelector('[data-testid="record-video"]')`), "light preview restored");
  await delay(900);
  await preview.evaluate(`document.querySelector('[data-testid="record-play"]').click(); true`);
  await delay(700);
  const playback = JSON.parse(await preview.evaluate(`JSON.stringify({ paused: document.querySelector('[data-testid="record-video"]').paused, time: document.querySelector('[data-testid="record-video"]').currentTime, label: document.querySelector('[data-testid="record-play"]').getAttribute('aria-label'), progress: document.querySelector('[data-testid="record-video-time"]').textContent })`));
  console.log("PREVIEW_PLAYBACK", JSON.stringify(playback));
  if (playback.label !== "暂停" && playback.time <= 0) throw new Error("preview play control did not start playback");
  await preview.evaluate(`document.querySelector('[data-testid="record-play"]').click(); true`);
  await delay(250);
  console.log("RECORD SMOKE OK");
} catch (error) {
  console.error(error?.stack || String(error));
  if (dataDir) { try { console.error(readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").slice(-3500)); } catch {} }
  process.exitCode = 1;
} finally {
  for (const c of clients) c.close();
  if (app?.pid) { try { execFileSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} }
  await delay(500);
  if (dataDir) { try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch {} }
}
