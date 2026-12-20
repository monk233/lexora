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
async function uiSet(client, selector, value) {
  await client.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if(!el) return false; const p = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(p,'value').set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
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
  await shot(settings, "r7-record-settings.png");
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
  await shot(startPanel, "r7-record-start-capsule.png");
  // Source dropdown: verify monitors/windows/region and height expansion.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-source-menu"]') && document.querySelectorAll('[data-testid^="record-start-monitor-"]').length > 0 && ["monitor","window","region"].every((v) => !!document.querySelector('[data-testid="record-start-source-' + v + '"]'))`), "source menu");
  await delay(350);
  console.log("SOURCE_MENU_HEIGHT", await startPanel.evaluate(`window.innerHeight`));
  await shot(startPanel, "r7-record-start-source.png");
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
  await shot(startPanel, "r7-record-start-quality.png");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-quality-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!document.querySelector('[data-testid="record-start-quality-menu"]')`), "quality menu closed");
  // Mic and volume toggles default on; toggle off/on and confirm icons change via aria-pressed.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]').click(); document.querySelector('[data-testid="record-start-volume"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]')?.getAttribute('aria-pressed') === 'false' && document.querySelector('[data-testid="record-start-volume"]')?.getAttribute('aria-pressed') === 'false'`), "mic/volume off");
  await shot(startPanel, "r7-record-start-muted.png");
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
  await shot(bar, "r7-record-bar.png");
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
  console.log("PREVIEW", await preview.evaluate(`JSON.stringify({ videoSrc: document.querySelector('[data-testid="record-video"]')?.getAttribute('src'), videoReady: document.querySelector('[data-testid="record-video"]')?.readyState, videoError: document.querySelector('[data-testid="record-video"]')?.error?.message || '', start: document.querySelector('[data-testid="record-trim-start"]')?.value, end: document.querySelector('[data-testid="record-trim-end"]')?.value, file: document.querySelector('[data-testid="record-preview-filename"]')?.textContent, state: document.querySelector('[data-testid="record-preview-state"]')?.textContent })`));
  await shot(preview, "r7-record-preview.png");

  // Simple edit through preview UI: trim to 0.4..1.2 and mute.
  await uiSet(preview, '[data-testid="record-trim-start"]', "0.4");
  await delay(200);
  await uiSet(preview, '[data-testid="record-trim-end"]', "1.6");
  await delay(200);
  await preview.evaluate(`document.querySelector('[data-testid="record-mute"]').click(); true`);
  await delay(300);
  await preview.evaluate(`document.querySelector('[data-testid="record-export"]').click(); true`);
  const edited = await waitFor(async () => { const r = await invoke(preview, "record_last_session"); return r.session && r.session.path !== session.path && /edited/.test(r.session.path) ? r.session : null; }, "edited export", 90000);
  console.log("EDITED", JSON.stringify(edited));
  const probe2 = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration,size:stream=codec_type,codec_name,width,height", "-of", "json", edited.path], { encoding: "utf8" });
  console.log("EDITED_FFPROBE", probe2.stdout.replace(/\s+/g, " "));
  console.log("PREVIEW_RESULT", await preview.evaluate(`document.querySelector('[data-testid="record-export-result"]')?.textContent || ''`));
  await delay(700); await shot(preview, "r7-record-preview-edited.png");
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
