import { spawn, spawnSync, execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
async function windowFrame(client) {
  return JSON.parse(await client.evaluate(`(async () => { const w = window.__TAURI__.window.getCurrentWindow(); const p = await w.outerPosition(); const s = await w.outerSize(); return JSON.stringify({ x: p.x, y: p.y, width: s.width, height: s.height }); })()`));
}
/** OS-level left-button drag (CDP mouse events are not seen by Windows' native move loop). */
function systemDrag(from, to) {
  const steps = [0.3, 0.6, 0.85, 1].map((t) => ({ x: Math.round(from.x + (to.x - from.x) * t), y: Math.round(from.y + (to.y - from.y) * t) }));
  const lines = [
    'Add-Type @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class LexoraMouseDrag {',
    '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);',
    '  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);',
    '  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);',
    '}',
    '"@',
    '[LexoraMouseDrag]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null',
    `[LexoraMouseDrag]::SetCursorPos(${Math.round(from.x)}, ${Math.round(from.y)}) | Out-Null`,
    'Start-Sleep -Milliseconds 160',
    '[LexoraMouseDrag]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)',
    'Start-Sleep -Milliseconds 220',
    ...steps.flatMap((p) => [`[LexoraMouseDrag]::SetCursorPos(${p.x}, ${p.y}) | Out-Null`, 'Start-Sleep -Milliseconds 90']),
    '[LexoraMouseDrag]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)',
  ];
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', lines.join('\n')], { encoding: 'utf8', timeout: 20000 });
  if (result.status !== 0) throw new Error('system drag failed: ' + (result.stderr || result.stdout || String(result.error)));
}
function systemClick(point) {
  const lines = [
    'Add-Type @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class LexoraMouseClick {',
    '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);',
    '  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);',
    '  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);',
    '}',
    '"@',
    '[LexoraMouseClick]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null',
    `[LexoraMouseClick]::SetCursorPos(${Math.round(point.x)}, ${Math.round(point.y)}) | Out-Null`,
    'Start-Sleep -Milliseconds 120',
    '[LexoraMouseClick]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)',
    'Start-Sleep -Milliseconds 90',
    '[LexoraMouseClick]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)',
  ];
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', lines.join('\n')], { encoding: 'utf8', timeout: 20000 });
  if (result.status !== 0) throw new Error('system click failed: ' + (result.stderr || result.stdout || String(result.error)));
}
try {
  const focusBench = process.env.FOCUS_BENCH === "1";
  const benchResId = focusBench ? "record-start-resolution-1080p" : "record-start-resolution-720p";
  const benchQualityId = focusBench ? "record-start-quality-balanced" : "record-start-quality-compact";
  const benchFpsId = focusBench ? "record-start-fps-60" : "record-start-fps-30";
  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-record-smoke-"));
  const recDir = path.join(dataDir, "recordings"); mkdirSync(recDir, { recursive: true });
  mkdirSync(path.join(dataDir, "logs"), { recursive: true });
  writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({
    version: 24,
    app: { language: "zh", closeToTray: true, startAtLogin: false, animations: true, theme: "light" },
    provider: { mode: "online", online: { preset: "custom", baseUrl: "http://127.0.0.1:1/v1", model: "mock" } },
    chat: { enabled: true, hotkey: "Alt+Space", systemPrompt: "", pinned: true },
    tools: { deepseek: { web: { enabled: true, count: 5, fetchPages: false }, tts: { enabled: false, voiceId: "stella" } } },
    record: { hotkey: "Alt+Q", sourceKind: "monitor", sourceId: "monitor-0", sourceLabel: "主屏", fps: focusBench ? 60 : 30, resolution: focusBench ? "1080p" : "720p", quality: focusBench ? "balanced" : "compact", audioMode: "system", microphoneId: "", showCursor: true, autoFocus: true, focusStrength: focusBench ? "strong" : "standard", countdownSecs: 0, outputDir: recDir, ffmpegPath: "" },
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
  console.log("SOURCES", JSON.stringify({ monitors: sources.monitors?.length, monitorNames: sources.monitors?.map((m) => m.name), windows: sources.windows?.length, browsers: sources.windows?.filter((w) => w.kind === "browser").length, mics: sources.microphones?.length, outputs: sources.outputs?.length }));
  if (!status.ffmpegAvailable) throw new Error("ffmpeg unavailable: " + JSON.stringify(status));
  if (!sources.monitors?.length) throw new Error("no monitors");
  if (sources.monitors.some((m) => /DISPLAY\d/i.test(m.name) || m.name.includes("\\\\.\\"))) throw new Error("monitor names should be friendly, not raw device paths: " + JSON.stringify(sources.monitors.map((m) => m.name)));

  await settings.evaluate(`document.querySelector('[data-testid="nav-record"]').click(); true`);
  await waitFor(() => settings.evaluate(`!!document.querySelector('[data-testid="record-panel"]') && document.querySelector('[data-testid="record-panel"]').hidden === false`), "record panel visible");
  await delay(700);
  await shot(settings, "r18-record-settings.png");
  const panelInfo = JSON.parse(await settings.evaluate(`JSON.stringify({ hero: document.querySelector('[data-testid="record-hero"]')?.textContent.slice(0, 120), ffmpegBadge: document.querySelector('[data-testid="record-ffmpeg-badge"]')?.textContent, startDisabled: document.querySelector('[data-testid="record-start"]')?.disabled, hasStartButton: !!document.querySelector('[data-testid="record-start"]'), hotkeyChip: !!document.querySelector('[data-testid="record-hotkey-chip"]'), hotkeyCard: !!document.querySelector('[data-testid="record-hotkey-card"]'), legacySourceCards: document.querySelectorAll('[data-testid^="record-monitor-"], [data-testid^="record-window-"]').length })`));
  console.log("PANEL", JSON.stringify(panelInfo));
  if (!panelInfo.hasStartButton || panelInfo.startDisabled || panelInfo.hotkeyChip || panelInfo.hotkeyCard || panelInfo.legacySourceCards) throw new Error("record settings panel should be slim without shortcut hints/source controls");
  const navRecordLabel = await settings.evaluate(`document.querySelector('[data-testid="nav-record"]')?.textContent.trim() || ''`);
  console.log("NAV_RECORD_LABEL", navRecordLabel);
  if (navRecordLabel !== "快捷录屏") throw new Error("recording nav should be renamed to 快捷录屏: " + navRecordLabel);
  const ffmpegStyle = JSON.parse(await settings.evaluate(`JSON.stringify((() => {
    const control = document.querySelector('.rec-ffmpeg-info');
    const display = document.querySelector('[data-testid="record-ffmpeg-path"]');
    const button = document.querySelector('[data-testid="record-ffmpeg-check"]');
    const cs = control ? getComputedStyle(control) : null; const ds = getComputedStyle(display); const bs = getComputedStyle(button);
    return { tag: display.tagName, text: display.textContent.trim(), title: display.getAttribute('title') || '', infoBorder: cs?.borderTopWidth, infoShadow: cs?.boxShadow, infoBackground: cs?.backgroundColor, displayOutline: ds.outlineStyle, displayWhiteSpace: ds.whiteSpace, displayOverflowWrap: ds.overflowWrap, displayOverflow: ds.textOverflow, displayClientWidth: display.clientWidth, displayScrollWidth: display.scrollWidth, displayClientHeight: display.clientHeight, displayScrollHeight: display.scrollHeight, displayColor: ds.color, buttonBorder: bs.borderTopWidth, buttonBackground: bs.backgroundColor, hasStatusRow: !!document.querySelector('[data-testid="record-ffmpeg-status"]'), hasVersionCopy: (document.querySelector('[data-testid="record-encoding-card"]')?.textContent || '').includes('版本') || (document.querySelector('[data-testid="record-encoding-card"]')?.textContent || '').includes('Version') };
  })())`));
  console.log("FFMPEG_CONTROL_STYLE", JSON.stringify(ffmpegStyle));
  if (ffmpegStyle.tag !== "CODE" || !ffmpegStyle.text.toLowerCase().endsWith("ffmpeg.exe") || ffmpegStyle.text !== status.ffmpegPath || ffmpegStyle.title !== ffmpegStyle.text || ffmpegStyle.infoBorder !== "0px" || ffmpegStyle.infoShadow !== "none" || ffmpegStyle.infoBackground !== "rgba(0, 0, 0, 0)" || ffmpegStyle.displayOutline !== "none" || ffmpegStyle.displayWhiteSpace !== "normal" || !ffmpegStyle.displayOverflowWrap.includes("anywhere") || ffmpegStyle.displayScrollWidth > ffmpegStyle.displayClientWidth + 1 || ffmpegStyle.displayScrollHeight > ffmpegStyle.displayClientHeight + 1 || ffmpegStyle.buttonBorder !== "0px" || ffmpegStyle.buttonBackground !== "rgba(0, 0, 0, 0)" || ffmpegStyle.hasStatusRow || ffmpegStyle.hasVersionCopy) throw new Error("FFmpeg settings should be untruncated plain text info without input styling or version status line: " + JSON.stringify(ffmpegStyle));
  const longFfmpegPath = "C:\\Users\\amazi\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-7.1-full_build\\bin\\ffmpeg.exe";
  const longPathWrap = JSON.parse(await settings.evaluate(`JSON.stringify((() => { const el = document.querySelector('[data-testid="record-ffmpeg-path"]'); const original = el.textContent; el.textContent = ${JSON.stringify(longFfmpegPath)}; const rect = el.getBoundingClientRect(); const cs = getComputedStyle(el); const result = { text: el.textContent, width: rect.width, height: rect.height, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, whiteSpace: cs.whiteSpace, wordBreak: cs.wordBreak, overflowWrap: cs.overflowWrap }; return result; })())`));
  await shot(settings, "r18-record-settings-longpath.png");
  await settings.evaluate(`document.querySelector('[data-testid="record-ffmpeg-path"]').textContent = ${JSON.stringify(status.ffmpegPath)}; true`);
  console.log("FFMPEG_LONG_PATH_WRAP", JSON.stringify({ ...longPathWrap, text: longPathWrap.text.length }));
  if (longPathWrap.text !== longFfmpegPath || longPathWrap.height < 30 || longPathWrap.scrollWidth > longPathWrap.clientWidth + 1 || longPathWrap.scrollHeight > longPathWrap.clientHeight + 1) throw new Error("a long FFmpeg path must wrap onto multiple lines without ellipsis or clipping: " + JSON.stringify(longPathWrap));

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
    dragHandle: !!document.querySelector('[data-testid="record-start-drag"]'),
    autoFocusPressed: document.querySelector('[data-testid="record-start-autofocus"]')?.getAttribute('aria-pressed'),
    autoFocusText: document.querySelector('[data-testid="record-start-autofocus"]')?.textContent.trim() || "",
    sourceTitle: document.querySelector('[data-testid="record-start-source-trigger"]')?.getAttribute('title') || "",
    panelHeight: window.innerHeight,
    panelWidth: window.innerWidth
  })`));
  console.log("START_PANEL", JSON.stringify(startInfo));
  if (!startInfo.capsule || !startInfo.sourceTrigger || !startInfo.qualityTrigger || !startInfo.dragHandle || startInfo.micPressed !== "true" || startInfo.volumePressed !== "true" || startInfo.submitText !== "" || startInfo.hasOldAudioDropdown) throw new Error("start capsule controls not as expected");
  if (startInfo.autoFocusPressed !== "true" || startInfo.autoFocusText !== "") throw new Error("auto-focus capsule toggle should default on and be icon-only: " + JSON.stringify(startInfo));
  if (/DISPLAY\d/i.test(startInfo.sourceTitle) || startInfo.sourceTitle.includes("\\\\.\\")) throw new Error("capsule shows a raw display device name: " + startInfo.sourceTitle);
  await shot(startPanel, "r18-record-start-capsule.png");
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
  if (startTheme.submitShadow !== "none" || startTheme.capsuleShadow !== "none") throw new Error("start capsule should be flush with no glow/shadow ring");
  const collapsedLayout = JSON.parse(await startPanel.evaluate(`JSON.stringify((() => {
    const cap = document.querySelector('[data-testid="record-start-capsule"]').getBoundingClientRect();
    const stack = document.querySelector('.rst-stack').getBoundingClientRect();
    return { innerWidth: window.innerWidth, innerHeight: window.innerHeight, cap: { x: cap.x, y: cap.y, width: cap.width, height: cap.height }, stack: { height: stack.height } };
  })())`));
  console.log("CAPSULE_LAYOUT", JSON.stringify(collapsedLayout));
  if (collapsedLayout.innerWidth !== 660 || collapsedLayout.innerHeight !== 540 || collapsedLayout.cap.height !== 72 || collapsedLayout.cap.width <= 320 || Math.abs(collapsedLayout.cap.x - (collapsedLayout.innerWidth - collapsedLayout.cap.width) / 2) > 1.5 || Math.abs(collapsedLayout.cap.y - (collapsedLayout.innerHeight - 72)) > 1 || collapsedLayout.stack.height !== 72) throw new Error("collapsed capsule should sit at the bottom center of the fixed 660×540 transparent canvas: " + JSON.stringify(collapsedLayout));

  const windowApi = JSON.parse(await startPanel.evaluate(`JSON.stringify((() => { const w = window.__TAURI__?.window?.getCurrentWindow?.(); return { startDragging: typeof w?.startDragging === 'function', minimize: typeof w?.minimize === 'function', toggleMaximize: typeof w?.toggleMaximize === 'function' }; })())`));
  console.log("CAPSULE_WINDOW_API", JSON.stringify(windowApi));
  if (!windowApi.startDragging || !windowApi.minimize || !windowApi.toggleMaximize) throw new Error("window API missing for capsule drag");
  const beforeDrag = await windowFrame(startPanel);
  const dragHandle = JSON.parse(await startPanel.evaluate(`JSON.stringify((() => { const r = document.querySelector('[data-testid="record-start-drag"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })())`));
  const capsuleDpr = Number(await startPanel.evaluate(`window.devicePixelRatio`));
  systemDrag(
    { x: beforeDrag.x + dragHandle.x * capsuleDpr, y: beforeDrag.y + dragHandle.y * capsuleDpr },
    { x: beforeDrag.x + (dragHandle.x - 110) * capsuleDpr, y: beforeDrag.y + (dragHandle.y - 80) * capsuleDpr },
  );
  await delay(350);
  const afterDrag = await windowFrame(startPanel);
  console.log("CAPSULE_DRAG", JSON.stringify({ beforeDrag, afterDrag }));
  if (afterDrag.x === beforeDrag.x && afterDrag.y === beforeDrag.y) throw new Error("dragging the capsule grip did not move the window");
  const draggedBottom = afterDrag.y + afterDrag.height;
  const draggedCenter = afterDrag.x + afterDrag.width / 2;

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
  await shot(startPanel, "r18-record-start-dark.png");
  await startPanel.evaluate(`localStorage.removeItem('lexora.taste.theme.v1'); location.reload(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-panel"]')?.getAttribute('data-ready') === 'true' && !!document.querySelector('[data-testid="record-start-capsule"]')`), "light start panel restored");
  await delay(850);
  const beforeSourceOpen = await windowFrame(startPanel);
  const anchorCenter = beforeSourceOpen.x + beforeSourceOpen.width / 2;
  const anchorBottom = beforeSourceOpen.y + beforeSourceOpen.height;
  console.log("CAPSULE_BEFORE_SOURCE", JSON.stringify(beforeSourceOpen));
  const capsuleBeforeOpen = JSON.parse(await startPanel.evaluate(`JSON.stringify((() => { const r = document.querySelector('[data-testid="record-start-capsule"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })())`));
  // Source dropdown: verify monitors/windows/region and height expansion.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-trigger"]').click(); true`);
  const sourceAnimFrames = [];
  for (let index = 0; index < 12; index += 1) {
    await delay(18);
    try { sourceAnimFrames.push(await windowFrame(startPanel)); } catch {}
  }
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-source-menu"]')?.classList.contains('is-revealed') && document.querySelectorAll('[data-testid^="record-start-monitor-"]').length > 0 && ["monitor","window","region"].every((v) => !!document.querySelector('[data-testid="record-start-source-' + v + '"]'))`), "source menu");
  await delay(350);
  console.log("SOURCE_MENU_HEIGHT", await startPanel.evaluate(`window.innerHeight`));
  const sourceMenuLayout = JSON.parse(await startPanel.evaluate(`JSON.stringify((() => {
    const menu = document.querySelector('[data-testid="record-start-source-menu"]').getBoundingClientRect();
    const cap = document.querySelector('[data-testid="record-start-capsule"]').getBoundingClientRect();
    const stack = document.querySelector('.rst-stack').getBoundingClientRect();
    const root = document.querySelector('[data-testid="record-start-panel"]').getBoundingClientRect();
    const menuStyle = getComputedStyle(document.querySelector('[data-testid="record-start-source-menu"]'));
    return { innerWidth: window.innerWidth, innerHeight: window.innerHeight, rootHeight: root.height, rootBg: getComputedStyle(document.querySelector('[data-testid="record-start-panel"]')).backgroundColor, stackHeight: stack.height, menu: { x: menu.x, y: menu.y, width: menu.width, height: menu.height, bottom: menu.bottom, bg: menuStyle.backgroundColor, shadow: menuStyle.boxShadow, radius: menuStyle.borderRadius, marginBottom: menuStyle.marginBottom, animationName: menuStyle.animationName, animationDuration: menuStyle.animationDuration }, themeRadius: getComputedStyle(document.documentElement).getPropertyValue('--taste-radius').trim(), cap: { x: cap.x, y: cap.y, width: cap.width, height: cap.height, top: cap.top } };
  })())`));
  const afterSourceOpen = await windowFrame(startPanel);
  try {
    const boundsLog = readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").split("\n").filter((line) => line.includes("start panel bounds requested="));
    console.log("SOURCE_BOUNDS_LOG", JSON.stringify(boundsLog.slice(-6).map((line) => line.split("record: ").at(-1))));
  } catch {}
  console.log("SOURCE_MENU_LAYOUT", JSON.stringify({ sourceMenuLayout, afterSourceOpen }));
  console.log("SOURCE_ANIM_FRAMES", JSON.stringify(sourceAnimFrames.map((f) => `${f.width}x${f.height}@${Math.round(f.x + f.width / 2)},${f.y + f.height}`)));
  if (sourceMenuLayout.rootHeight !== sourceMenuLayout.innerHeight || Math.abs(sourceMenuLayout.stackHeight - (sourceMenuLayout.menu.height + 8 + sourceMenuLayout.cap.height)) > 1.5 || sourceMenuLayout.rootBg !== "rgba(0, 0, 0, 0)" || sourceMenuLayout.menu.width < 600 || sourceMenuLayout.menu.width >= sourceMenuLayout.innerWidth || sourceMenuLayout.menu.x <= 0 || sourceMenuLayout.menu.x + sourceMenuLayout.menu.width >= sourceMenuLayout.innerWidth || sourceMenuLayout.cap.width > sourceMenuLayout.innerWidth - 100 || Math.abs(sourceMenuLayout.menu.bottom + 8 - sourceMenuLayout.cap.top) > 1 || sourceMenuLayout.menu.shadow !== "none" || sourceMenuLayout.menu.radius !== sourceMenuLayout.themeRadius || sourceMenuLayout.menu.marginBottom !== "8px") throw new Error("source menu should be an independent rounded popover above the fitted capsule inside the fixed transparent canvas: " + JSON.stringify(sourceMenuLayout));
  if (Math.abs(afterSourceOpen.x + afterSourceOpen.width / 2 - anchorCenter) > 2 || Math.abs(afterSourceOpen.y + afterSourceOpen.height - anchorBottom) > 1) throw new Error("opening the source menu should keep the dragged capsule anchor fixed: " + JSON.stringify({ beforeSourceOpen, afterSourceOpen }));
  if (["x", "y", "width", "height"].some((key) => Math.abs(afterSourceOpen[key] - beforeSourceOpen[key]) > 1)) throw new Error("source menu must open inside the fixed native canvas without resizing it: " + JSON.stringify({ beforeSourceOpen, afterSourceOpen }));
  if (new Set(sourceAnimFrames.map((f) => f.height)).size > 2) throw new Error("native capsule bounds should snap, not animate through intermediate heights: " + JSON.stringify(sourceAnimFrames.map((f) => f.height)));
  if (sourceMenuLayout.menu.animationDuration !== "0.12s" || sourceMenuLayout.menu.animationName === "none") throw new Error("only the dropdown card should carry the light 120ms entrance animation: " + JSON.stringify(sourceMenuLayout.menu));
  const capsuleAbsBefore = beforeSourceOpen.x + capsuleBeforeOpen.x * capsuleDpr;
  const capsuleAbsAfter = afterSourceOpen.x + sourceMenuLayout.cap.x * capsuleDpr;
  if (Math.abs(sourceMenuLayout.cap.width - capsuleBeforeOpen.width) > 1.5 || Math.abs(capsuleAbsAfter - capsuleAbsBefore) > 2) throw new Error("floating capsule itself must not move or resize when the source popover opens: " + JSON.stringify({ capsuleBeforeOpen, capAfter: sourceMenuLayout.cap, beforeSourceOpen, afterSourceOpen }));
  await shot(startPanel, "r18-record-start-source.png");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!document.querySelector('[data-testid="record-start-source-menu"]')`), "source menu closed");
  await delay(250);
  const afterSourceClose = await windowFrame(startPanel);
  console.log("CAPSULE_AFTER_SOURCE", JSON.stringify(afterSourceClose));
  if (afterSourceClose.height !== beforeSourceOpen.height || afterSourceClose.width < beforeSourceOpen.width - 1 || Math.abs(afterSourceClose.x + afterSourceClose.width / 2 - anchorCenter) > 2 || Math.abs(afterSourceClose.y + afterSourceClose.height - anchorBottom) > 1) throw new Error("closing the source menu should fold back to the fitted capsule at the dragged anchor: " + JSON.stringify({ beforeSourceOpen, afterSourceClose }));
  // Quality dropdown: verify options and choose values.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-quality-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-quality-menu"]')?.classList.contains('is-revealed') && !!document.querySelector('[data-testid="${benchResId}"]') && !!document.querySelector('[data-testid="${benchFpsId}"]') && !!document.querySelector('[data-testid="${benchQualityId}"]') && !!document.querySelector('[data-testid="record-start-countdown-0"]')`), "quality menu");
  await delay(350);
  console.log("QUALITY_MENU_HEIGHT", await startPanel.evaluate(`window.innerHeight`));
  const qualityLayout = JSON.parse(await startPanel.evaluate(`JSON.stringify((() => { const stack = document.querySelector('.rst-stack').getBoundingClientRect(); const menuEl = document.querySelector('[data-testid="record-start-quality-menu"]'); const menu = menuEl.getBoundingClientRect(); const cap = document.querySelector('[data-testid="record-start-capsule"]').getBoundingClientRect(); const rootEl = document.querySelector('[data-testid="record-start-panel"]'); const root = rootEl.getBoundingClientRect(); const ms = getComputedStyle(menuEl); return { innerWidth: window.innerWidth, innerHeight: window.innerHeight, rootHeight: root.height, rootBg: getComputedStyle(rootEl).backgroundColor, stackHeight: stack.height, menuBg: ms.backgroundColor, menuWidth: menu.width, menuBottom: menu.bottom, menuShadow: ms.boxShadow, menuRadius: ms.borderRadius, menuMarginBottom: ms.marginBottom, themeRadius: getComputedStyle(document.documentElement).getPropertyValue('--taste-radius').trim(), capTop: cap.top, capWidth: cap.width }; })())`));
  const afterQualityOpen = await windowFrame(startPanel);
  console.log("QUALITY_MENU_LAYOUT", JSON.stringify({ qualityLayout, afterQualityOpen }));
  if (qualityLayout.rootHeight !== qualityLayout.innerHeight || qualityLayout.rootBg !== "rgba(0, 0, 0, 0)" || qualityLayout.menuWidth < 500 || qualityLayout.menuWidth >= qualityLayout.innerWidth || qualityLayout.capWidth > qualityLayout.innerWidth - 100 || Math.abs(qualityLayout.menuBottom + 8 - qualityLayout.capTop) > 1 || qualityLayout.menuShadow !== "none" || qualityLayout.menuRadius !== qualityLayout.themeRadius || qualityLayout.menuMarginBottom !== "8px") throw new Error("quality menu should be an independent rounded popover above the fitted capsule inside the fixed transparent canvas: " + JSON.stringify(qualityLayout));
  if (Math.abs(afterQualityOpen.x + afterQualityOpen.width / 2 - anchorCenter) > 2 || Math.abs(afterQualityOpen.y + afterQualityOpen.height - anchorBottom) > 1) throw new Error("opening the quality menu should keep the dragged capsule anchor fixed: " + JSON.stringify({ beforeSourceOpen, afterQualityOpen }));
  if (["x", "y", "width", "height"].some((key) => Math.abs(afterQualityOpen[key] - beforeSourceOpen[key]) > 1)) throw new Error("quality menu must open inside the fixed native canvas without resizing it: " + JSON.stringify({ beforeSourceOpen, afterQualityOpen }));
  for (const id of [benchResId, benchQualityId, "record-start-countdown-0", benchFpsId]) {
    await startPanel.evaluate(`document.querySelector('[data-testid="${id}"]').click(); true`);
    await delay(120);
  }
  await shot(startPanel, "r18-record-start-quality.png");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-quality-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!document.querySelector('[data-testid="record-start-quality-menu"]')`), "quality menu closed");
  await delay(250);
  const afterQualityClose = await windowFrame(startPanel);
  if (afterQualityClose.height !== beforeSourceOpen.height || afterQualityClose.width < beforeSourceOpen.width - 1 || Math.abs(afterQualityClose.x + afterQualityClose.width / 2 - anchorCenter) > 2 || Math.abs(afterQualityClose.y + afterQualityClose.height - anchorBottom) > 1) throw new Error("quality menu close should fold back to the dragged anchor: " + JSON.stringify({ beforeSourceOpen, afterQualityClose }));

  // Free-region picker: multi-monitor virtual overlay, no crosshair guides, hover highlights and click-to-snap windows.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-source-menu"]')`), "source menu reopened for region");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-region"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-pick-region"]')`), "region pane");
  // Clicking the free-region tab itself launches the overlay; no extra pick click is needed.
  const regionSelect = await connect((p) => p === "/record-select.html", "record-select", 15000);
  await waitFor(() => regionSelect.evaluate(`document.querySelector('[data-testid="record-select-layer"]')?.getAttribute('data-ready') === 'true'`), "region overlay ready");
  await delay(350);
  const regionPaneFrame = await windowFrame(startPanel);
  console.log("REGION_PANE", JSON.stringify({ regionPaneFrame }));
  if (Math.abs(regionPaneFrame.x + regionPaneFrame.width / 2 - anchorCenter) > 2 || Math.abs(regionPaneFrame.y + regionPaneFrame.height - anchorBottom) > 1) throw new Error("switching to the region tab should keep the capsule anchored: " + JSON.stringify({ beforeSourceOpen, regionPaneFrame }));
  await shot(startPanel, "r18-record-start-region.png");
  const regionContext = await invoke(regionSelect, "record_region_context");
  const regionView = JSON.parse(await regionSelect.evaluate(`JSON.stringify({ innerWidth: window.innerWidth, innerHeight: window.innerHeight, dpr: window.devicePixelRatio })`));
  console.log("REGION_CONTEXT", JSON.stringify({ regionContext, regionView }));
  if (!regionContext?.ok || regionContext.width < 3200 || regionContext.height < 1800) throw new Error("region overlay should cover the whole virtual desktop: " + JSON.stringify(regionContext));

  // Free drag across the overlay: only the crop box is drawn, never crosshair guides.
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 240, y: 220 });
  await delay(120);
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 240, y: 220, button: "left", buttons: 1, clickCount: 1 });
  for (const [x, y] of [[300, 280], [380, 360], [460, 420]]) {
    await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
    await delay(60);
  }
  await waitFor(() => regionSelect.evaluate(`!!document.querySelector('[data-testid="record-select-box"]')`), "free drag selection box");
  const dragGuides = await regionSelect.evaluate(`document.querySelectorAll('.rsel-cross-v, .rsel-cross-h').length`);
  console.log("REGION_DRAG_GUIDES", dragGuides);
  if (dragGuides !== 0) throw new Error("region drag should not show crosshair guides");
  await shot(regionSelect, "r18-record-select-drag.png");
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 460, y: 420, button: "left", buttons: 0, clickCount: 1 });
  await waitFor(() => regionSelect.evaluate(`document.querySelector('[data-testid="record-select-layer"]')?.getAttribute('data-selected') === 'true'`), "free drag selection committed");
  const barBeforeMove = JSON.parse(await regionSelect.evaluate(`JSON.stringify((() => { const b = document.querySelector('[data-testid="record-select-box"]').getBoundingClientRect(); const bar = document.querySelector('[data-testid="record-select-actions"]'); const r = bar.getBoundingClientRect(); return { box: { x: b.x, y: b.y, width: b.width, height: b.height, right: b.right, bottom: b.bottom }, bar: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, buttons: Array.from(bar.querySelectorAll('button')).map((btn) => ({ text: btn.textContent.trim(), label: btn.getAttribute('aria-label') })) }; })())`));
  console.log("REGION_ACTION_BAR_BEFORE_MOVE", JSON.stringify(barBeforeMove));
  if (barBeforeMove.buttons.length !== 2 || barBeforeMove.buttons.some((b) => b.text !== "" || !b.label)) throw new Error("selection buttons should be icon-only with accessible labels: " + JSON.stringify(barBeforeMove.buttons));
  if (Math.abs(barBeforeMove.bar.right - barBeforeMove.box.right) > 1 || barBeforeMove.bar.top < barBeforeMove.box.bottom - 1 || barBeforeMove.bar.top - barBeforeMove.box.bottom > 12) throw new Error("icon bar should sit at the selection's bottom-right: " + JSON.stringify(barBeforeMove));
  // Drag inside the selected area to move it; the icon bar follows its bottom-right corner.
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 350, y: 320 });
  await delay(80);
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 350, y: 320, button: "left", buttons: 1, clickCount: 1 });
  for (const [x, y] of [[365, 332], [380, 342], [390, 350]]) {
    await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
    await delay(55);
  }
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 390, y: 350, button: "left", buttons: 0, clickCount: 1 });
  await delay(160);
  const barAfterMove = JSON.parse(await regionSelect.evaluate(`JSON.stringify((() => { const b = document.querySelector('[data-testid="record-select-box"]').getBoundingClientRect(); const r = document.querySelector('[data-testid="record-select-actions"]').getBoundingClientRect(); return { box: { x: b.x, y: b.y, width: b.width, height: b.height, right: b.right, bottom: b.bottom }, bar: { right: r.right, top: r.top } }; })())`));
  console.log("REGION_MOVE", JSON.stringify({ barBeforeMove: barBeforeMove.box, barAfterMove: barAfterMove.box }));
  if (Math.abs(barAfterMove.box.x - barBeforeMove.box.x - 40) > 2 || Math.abs(barAfterMove.box.y - barBeforeMove.box.y - 30) > 2 || Math.abs(barAfterMove.box.width - barBeforeMove.box.width) > 1 || Math.abs(barAfterMove.box.height - barBeforeMove.box.height) > 1) throw new Error("dragging inside the selection should move it without resizing: " + JSON.stringify({ before: barBeforeMove.box, after: barAfterMove.box }));
  if (Math.abs(barAfterMove.bar.right - barAfterMove.box.right) > 1 || barAfterMove.bar.top < barAfterMove.box.bottom - 1 || barAfterMove.bar.top - barAfterMove.box.bottom > 12) throw new Error("icon bar should follow the moved selection's bottom-right corner: " + JSON.stringify({ box: barAfterMove.box, bar: barAfterMove.bar }));
  // Drag the bottom-right resize handle to grow the selection; the icon bar stays attached.
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 500, y: 450 });
  await delay(80);
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 500, y: 450, button: "left", buttons: 1, clickCount: 1 });
  for (const [x, y] of [[515, 462], [530, 472], [540, 480]]) {
    await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
    await delay(55);
  }
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 540, y: 480, button: "left", buttons: 0, clickCount: 1 });
  await delay(160);
  const resizeInfo = JSON.parse(await regionSelect.evaluate(`JSON.stringify((() => { const b = document.querySelector('[data-testid="record-select-box"]').getBoundingClientRect(); const r = document.querySelector('[data-testid="record-select-actions"]').getBoundingClientRect(); return { box: { x: b.x, y: b.y, width: b.width, height: b.height, right: b.right, bottom: b.bottom }, bar: { right: r.right, top: r.top }, handles: Array.from(document.querySelectorAll('[data-testid^="record-select-handle-"]')).map((h) => h.getAttribute('data-testid')) }; })())`));
  console.log("REGION_RESIZE", JSON.stringify(resizeInfo));
  if (Math.abs(resizeInfo.box.x - barAfterMove.box.x) > 1 || Math.abs(resizeInfo.box.y - barAfterMove.box.y) > 1 || Math.abs(resizeInfo.box.width - barAfterMove.box.width - 40) > 2 || Math.abs(resizeInfo.box.height - barAfterMove.box.height - 30) > 2) throw new Error("dragging the bottom-right handle should resize the selection: " + JSON.stringify({ before: barAfterMove.box, after: resizeInfo.box }));
  if (resizeInfo.handles.length !== 8 || Math.abs(resizeInfo.bar.right - resizeInfo.box.right) > 1 || resizeInfo.bar.top < resizeInfo.box.bottom - 1 || resizeInfo.bar.top - resizeInfo.box.bottom > 12) throw new Error("resize should expose 8 handles and keep the icon bar at bottom-right: " + JSON.stringify(resizeInfo));
  await shot(regionSelect, "r18-record-select-resize.png");
  await regionSelect.evaluate(`document.querySelector('[data-testid="record-select-cancel"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-panel"]')?.getAttribute('data-ready') === 'true'`), "start panel after region cancel");
  await delay(250);

  // Reopen the picker and hover a real topmost window under the pointer.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-pick-region"]').click(); true`);
  await waitFor(() => regionSelect.evaluate(`document.querySelector('[data-testid="record-select-layer"]')?.getAttribute('data-ready') === 'true' && !document.querySelector('[data-testid="record-select-box"]')`), "region overlay reopened");
  await delay(300);
  const settingsFrame = await windowFrame(settings);
  const probePoints = [
    [Math.round(settingsFrame.x + settingsFrame.width / 2), Math.round(settingsFrame.y + settingsFrame.height / 2)],
    [1600, 900], [1200, 700], [800, 500],
  ];
  let snapRect = null;
  let snapProbePoint = null;
  for (const [px, py] of probePoints) {
    const hoverProbe = await invoke(regionSelect, "record_region_hover_at", { x: px, y: py });
    if (hoverProbe?.ok && hoverProbe.rect) { snapRect = hoverProbe.rect; snapProbePoint = [px, py]; break; }
  }
  console.log("REGION_SNAP_PROBE", JSON.stringify({ settingsFrame, snapProbePoint, snapRect }));
  if (!snapRect) throw new Error("no snap-able window found under probe points");
  const regionDpr = Number(regionContext.scaleFactor) || regionView.dpr;
  const snapLocal = {
    x: (snapRect.x + snapRect.width / 2 - regionContext.originX) / regionDpr,
    y: (snapRect.y + snapRect.height / 2 - regionContext.originY) / regionDpr,
  };
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: snapLocal.x, y: snapLocal.y });
  await delay(180);
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: snapLocal.x + 1, y: snapLocal.y });
  let hoverShown = false;
  try {
    await waitFor(() => regionSelect.evaluate(`!!document.querySelector('[data-testid="record-select-hover"]')`), "window hover highlight", 4000);
    hoverShown = true;
  } catch {}
  if (!hoverShown) throw new Error("hovering a window did not show the snap highlight");
  const hoverInfo = JSON.parse(await regionSelect.evaluate(`JSON.stringify((() => { const h = document.querySelector('[data-testid="record-select-hover"]'); const r = h.getBoundingClientRect(); return { text: h.textContent, x: r.x, y: r.y, width: r.width, height: r.height }; })())`));
  console.log("REGION_HOVER", JSON.stringify({ hoverInfo, snapLocal }));
  const expectedHoverW = snapRect.width / regionDpr;
  const expectedHoverH = snapRect.height / regionDpr;
  if (!hoverInfo.text.includes(String(Math.round(snapRect.width))) || Math.abs(hoverInfo.width - expectedHoverW) > 2 || Math.abs(hoverInfo.height - expectedHoverH) > 2) throw new Error("hover highlight does not match the snapped window rect: " + JSON.stringify({ hoverInfo, snapRect, regionDpr }));
  await shot(regionSelect, "r18-record-select-hover.png");

  // Click without dragging adopts the snapped window.
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: snapLocal.x, y: snapLocal.y, button: "left", buttons: 1, clickCount: 1 });
  await delay(60);
  await regionSelect.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: snapLocal.x, y: snapLocal.y, button: "left", buttons: 0, clickCount: 1 });
  await waitFor(() => regionSelect.evaluate(`document.querySelector('[data-testid="record-select-layer"]')?.getAttribute('data-selected') === 'true' && !!document.querySelector('[data-testid="record-select-box"]')`), "click-to-snap selection");
  const snapSizeText = await regionSelect.evaluate(`document.querySelector('[data-testid="record-select-size"]')?.textContent.trim() || ''`);
  console.log("REGION_SNAPPED_SIZE", snapSizeText);
  if (snapSizeText !== `${Math.round(snapRect.width)} × ${Math.round(snapRect.height)}`) throw new Error("snapped selection size label mismatch: " + snapSizeText + " vs " + JSON.stringify(snapRect));
  await shot(regionSelect, "r18-record-select-snap.png");
  await regionSelect.evaluate(`document.querySelector('[data-testid="record-select-confirm"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-panel"]')?.getAttribute('data-expanded') === 'none' && (document.querySelector('[data-testid="record-start-source-trigger"]')?.getAttribute('title') || '').includes('框选区域')`), "region selection adopted by start panel");
  console.log("REGION_ADOPTED", await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-trigger"]')?.getAttribute('title') || ''`));
  // Switch back to the monitor source for the recording smoke.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-trigger"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-source-monitor"]')`), "source menu reopen to pick monitor");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-source-monitor"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid^="record-start-monitor-"]')`), "monitor list after region");
  await startPanel.evaluate(`document.querySelector('[data-testid^="record-start-monitor-"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-panel"]')?.getAttribute('data-expanded') === 'none'`), "monitor selected");
  await delay(500);

  // Mic and volume toggles default on; toggle off/on and confirm icons change via aria-pressed.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]').click(); document.querySelector('[data-testid="record-start-volume"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]')?.getAttribute('aria-pressed') === 'false' && document.querySelector('[data-testid="record-start-volume"]')?.getAttribute('aria-pressed') === 'false'`), "mic/volume off");
  await shot(startPanel, "r18-record-start-muted.png");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]').click(); document.querySelector('[data-testid="record-start-volume"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`document.querySelector('[data-testid="record-start-mic"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid="record-start-volume"]')?.getAttribute('aria-pressed') === 'true'`), "mic/volume on");
  const expectedFocusMode = focusBench ? "strong" : "standard";
  const autoFocusInitial = JSON.parse(await startPanel.evaluate(`JSON.stringify((() => { const b = document.querySelector('[data-testid="record-start-autofocus"]'); return { pressed: b?.getAttribute('aria-pressed'), mode: b?.getAttribute('data-focus-mode'), text: b?.textContent.trim() || '', label: b?.getAttribute('aria-label') || '', title: b?.getAttribute('title') || '' }; })())`));
  console.log("AUTOFOCUS_TOGGLE", JSON.stringify(autoFocusInitial));
  if (autoFocusInitial.pressed !== "true" || autoFocusInitial.mode !== expectedFocusMode || autoFocusInitial.text !== "" || !autoFocusInitial.label.includes("跟随鼠标自动聚焦")) throw new Error("auto-focus trigger should be icon-only with the current mode");
  const collapsedFrame = await windowFrame(startPanel);
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-autofocus"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-focus-menu"]')?.classList.contains('is-revealed')`), "focus dropdown open");
  const focusMenuInfo = JSON.parse(await startPanel.evaluate(`JSON.stringify((() => { const menu = document.querySelector('[data-testid="record-start-focus-menu"]'); const caps = document.querySelector('[data-testid="record-start-capsule"]'); const root = document.querySelector('.rst-window'); const mr = menu.getBoundingClientRect(); const cr = caps.getBoundingClientRect(); const tr = document.querySelector('[data-testid="record-start-autofocus"]').getBoundingClientRect(); const cs = getComputedStyle(menu); const rs = getComputedStyle(root); return { order: Array.from(menu.querySelectorAll('[role="radio"]')).map((el) => ({ id: el.getAttribute('data-testid'), text: el.textContent.trim(), checked: el.getAttribute('aria-checked'), iconStroke: el.querySelector('svg')?.getAttribute('stroke-width') || '' })), expanded: document.querySelector('[data-testid="record-start-panel"]')?.getAttribute('data-expanded'), menuWidth: mr.width, menuHeight: mr.height, menuCenterX: mr.left + mr.width / 2, triggerCenterX: tr.left + tr.width / 2, menuRight: mr.right, menuLeft: mr.left, capsuleWidth: cr.width, innerWidth: window.innerWidth, rootBg: rs.backgroundColor, menuRadius: cs.borderRadius, themeRadius: getComputedStyle(document.documentElement).getPropertyValue('--taste-radius').trim(), menuMarginBottom: cs.marginBottom, animationName: cs.animationName, animationDuration: cs.animationDuration }; })())`));
  console.log("FOCUS_MENU", JSON.stringify(focusMenuInfo));
  if (focusMenuInfo.expanded !== "focus" || focusMenuInfo.order.map((o) => o.text).join("|") !== "轻微|标准|较强|关闭" || focusMenuInfo.order.find((o) => o.checked === "true")?.id !== `record-start-focus-${expectedFocusMode}`) throw new Error("focus dropdown should list subtle/standard/strong/off with the current mode checked");
  if (focusMenuInfo.menuWidth > 210 || focusMenuInfo.menuWidth >= focusMenuInfo.capsuleWidth - 150 || focusMenuInfo.rootBg !== "rgba(0, 0, 0, 0)" || focusMenuInfo.menuRadius !== focusMenuInfo.themeRadius || focusMenuInfo.menuMarginBottom !== "8px" || focusMenuInfo.animationDuration !== "0.12s" || focusMenuInfo.animationName === "none") throw new Error("focus dropdown should be a compact content-sized card with a light 120ms entrance animation: " + JSON.stringify(focusMenuInfo));
  if (Math.abs(focusMenuInfo.menuCenterX - focusMenuInfo.triggerCenterX) > 2 || focusMenuInfo.menuLeft < -0.5 || focusMenuInfo.menuRight > focusMenuInfo.innerWidth + 0.5) throw new Error("focus dropdown should open above the focus-strength button and stay within the window: " + JSON.stringify(focusMenuInfo));
  await delay(300);
  const focusMenuFrame = await windowFrame(startPanel);
  console.log("FOCUS_MENU_FRAME", JSON.stringify(focusMenuFrame));
  if (focusMenuFrame.height <= 120) throw new Error("focus dropdown should expand the native window upward");
  if (focusMenuFrame.width > collapsedFrame.width + 3) throw new Error("compact focus dropdown should not widen the capsule window");
  await shot(startPanel, "r18-record-start-focus-menu.png");
  // Pick strong: menu closes, mode + graded icon update locally.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-focus-strong"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!document.querySelector('[data-testid="record-start-focus-menu"]') && document.querySelector('[data-testid="record-start-autofocus"]')?.getAttribute('data-focus-mode') === 'strong' && document.querySelector('[data-testid="record-start-autofocus"] svg')?.getAttribute('stroke-width') === '2.7'`), "strong focus selected");
  // Pick off: icon gets the disabled slash and aria-pressed turns false.
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-autofocus"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-focus-off"]')`), "focus dropdown reopen for off");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-focus-off"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!document.querySelector('[data-testid="record-start-focus-menu"]') && document.querySelector('[data-testid="record-start-autofocus"]')?.getAttribute('data-focus-mode') === 'off' && document.querySelector('[data-testid="record-start-autofocus"]')?.getAttribute('aria-pressed') === 'false' && !!document.querySelector('[data-testid="record-start-autofocus"] .rst-focus-off-slash')`), "focus off selected");
  // Restore the recording mode (standard by default, strong for the focus bench).
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-autofocus"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!!document.querySelector('[data-testid="record-start-focus-${expectedFocusMode}"]')`), "focus dropdown reopen for final mode");
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-focus-${expectedFocusMode}"]').click(); true`);
  await waitFor(() => startPanel.evaluate(`!document.querySelector('[data-testid="record-start-focus-menu"]') && document.querySelector('[data-testid="record-start-autofocus"]')?.getAttribute('data-focus-mode') === '${expectedFocusMode}' && document.querySelector('[data-testid="record-start-autofocus"]')?.getAttribute('aria-pressed') === 'true'`), "final focus mode selected");
  await delay(300);
  await startPanel.evaluate(`document.querySelector('[data-testid="record-start-submit"]').click(); true`);
  const recState = await waitFor(async () => { const r = await invoke(settings, "record_state"); return r.state?.status === "recording" ? r.state : (r.state?.status === "error" ? Promise.reject(new Error(JSON.stringify(r.state))) : null); }, "recording state", 30000);
  console.log("RECORDING", JSON.stringify(recState));
  await delay(180);
  // A real OS-level left click on the settings title bar while recording:
  // exercises GetAsyncKeyState click detection, the record-click overlay
  // window and its theme-colored circular ripple captured into the video.
  const clickPoint = { x: settingsFrame.x + settingsFrame.width * 0.42, y: settingsFrame.y + settingsFrame.height * 0.035 };
  systemClick(clickPoint);
  console.log("CLICK_EFFECT_POINT", JSON.stringify(clickPoint));
  const ripplePage = await connect((p) => p === "/record-click.html", "record-click", 5000);
  await delay(140);
  const rippleAlpha = JSON.parse(await ripplePage.evaluate(`JSON.stringify((() => { const c = document.querySelector('.rec-click-water'); const ctx = c.getContext('2d'); const w = c.width, h = c.height; const d = ctx.getImageData(0, 0, w, h).data; let nonzero = 0, maxA = 0, cornerMax = 0; const cx = w / 2, cy = h / 2, rad = Math.min(w, h) / 2 - 2; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = d[(y * w + x) * 4 + 3]; if (a > 0) nonzero++; if (a > maxA) maxA = a; const dx = x + 0.5 - cx, dy = y + 0.5 - cy; if (dx * dx + dy * dy > rad * rad && a > cornerMax) cornerMax = a; } return { w, h, nonzero, maxA, cornerMax, ratio: nonzero / (w * h), cssWidth: c.clientWidth, cssHeight: c.clientHeight, background: getComputedStyle(c).backgroundColor }; })())`));
  console.log("RIPPLE_ALPHA", JSON.stringify(rippleAlpha));
  if (rippleAlpha.cssWidth < 100 || rippleAlpha.cssWidth > 140 || Math.abs(rippleAlpha.cssHeight - 100) > 1 || rippleAlpha.nonzero === 0 || rippleAlpha.maxA < 20 || rippleAlpha.ratio > 0.60 || rippleAlpha.cornerMax > 2 || rippleAlpha.background !== "rgba(0, 0, 0, 0)") throw new Error("water ripple should be a compact transparent overlay with visible glints only inside the circle: " + JSON.stringify(rippleAlpha));
  const recordFrame = await connect((p) => p === "/record-frame.html", "record-frame", 15000);
  await waitFor(() => recordFrame.evaluate(`!!document.querySelector('[data-testid="record-frame"]')`), "record frame rendered");
  const recordingMonitor = sources.monitors.find((m) => m.id === "monitor-0") || sources.monitors[0];
  const frameWindow = await windowFrame(recordFrame);
  const frameStyle = JSON.parse(await recordFrame.evaluate(`JSON.stringify((() => {
    const el = document.querySelector('[data-testid="record-frame"]');
    const cs = getComputedStyle(el);
    const swatch = document.createElement('div'); swatch.style.color = 'var(--lx-accent)'; document.body.appendChild(swatch);
    const accent = getComputedStyle(swatch).color; swatch.remove();
    return { borderColor: cs.borderTopColor, borderWidth: cs.borderTopWidth, boxShadow: cs.boxShadow, accent };
  })())`));
  console.log("RECORD_FRAME", JSON.stringify({ frameWindow, frameStyle, recordingMonitor }));
  if (frameWindow.x !== recordingMonitor.x || frameWindow.y !== recordingMonitor.y || frameWindow.width !== recordingMonitor.width || frameWindow.height !== recordingMonitor.height) throw new Error("fluorescent frame should cover the selected recording source bounds");
  if (parseFloat(frameStyle.borderWidth) < 1.5 || frameStyle.borderColor !== frameStyle.accent || frameStyle.boxShadow === "none") throw new Error("recording frame should restore the R14 theme-accent fluorescent border/glow: " + JSON.stringify(frameStyle));
  await shot(recordFrame, "r18-record-frame.png");
  // Move the real cursor around a bit using Win32 Add-Type? PowerShell not available in node; use CDP real mouse on settings window (which moves cursor over app).
  for (let i = 0; i < 6; i++) { await settings.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 480 + i * 40, y: 380 + (i % 2) * 80 }); await delay(180); }
  await delay(1600);
  const bar = await connect((p) => p === "/record-bar.html", "record-bar", 20000);
  await waitFor(() => bar.evaluate(`!!document.querySelector('[data-testid="record-bar"]')`), "record bar rendered");
  const barInfo = JSON.parse(await bar.evaluate(`JSON.stringify((() => {
    const root = document.querySelector('[data-testid="record-bar"]'); const r = root.getBoundingClientRect(); const cs = getComputedStyle(root);
    return { status: root?.getAttribute('data-status'), timer: document.querySelector('[data-testid="record-bar-timer"]')?.textContent, source: document.querySelector('[data-testid="record-bar-source"]')?.textContent, innerWidth: window.innerWidth, innerHeight: window.innerHeight, rect: { x: r.x, y: r.y, width: r.width, height: r.height }, shadow: cs.boxShadow, radius: cs.borderTopLeftRadius, themeRadius: getComputedStyle(document.documentElement).getPropertyValue('--taste-radius').trim(), background: cs.backgroundColor };
  })())`));
  const barWindow = await windowFrame(bar);
  console.log("BAR", JSON.stringify({ barInfo, barWindow }));
  if (Math.abs(barInfo.rect.x) > 0.5 || Math.abs(barInfo.rect.y) > 0.5 || Math.abs(barInfo.rect.width - barInfo.innerWidth) > 1 || Math.abs(barInfo.rect.height - barInfo.innerHeight) > 1 || barInfo.shadow !== "none" || barInfo.radius !== barInfo.themeRadius) throw new Error("recording bar should fill its window with theme shape/colors and no transparent rim: " + JSON.stringify(barInfo));
  const expectedBarX = recordingMonitor.x + Math.round((recordingMonitor.width - barWindow.width) / 2);
  const expectedBarY = recordingMonitor.y + Math.round(24 * (recordingMonitor.scaleFactor || 1));
  if (Math.abs(barWindow.x - expectedBarX) > 2 || Math.abs(barWindow.y - expectedBarY) > 2) throw new Error("recording bar should sit at the top center of the selected display: " + JSON.stringify({ barWindow, recordingMonitor, expectedBarX, expectedBarY }));
  await shot(bar, "r18-record-bar.png");
  const stopStartedAt = performance.now();
  await bar.evaluate(`document.querySelector('[data-testid="record-stop"]').click(); true`);
  const preview = await connect((p) => p === "/record-preview.html", "record-preview", 10000);
  let processingPreview = null;
  const processingDeadline = performance.now() + 3000;
  while (performance.now() < processingDeadline) {
    try {
      const state = JSON.parse(await preview.evaluate(`JSON.stringify((() => { const panel = document.querySelector('[data-testid="record-preview-processing"]'); const progress = document.querySelector('[data-testid="record-preview-progress"]'); const bar = document.querySelector('.rcp-progress'); return { processing: !!panel, text: panel?.textContent.trim().slice(0, 100) || '', progress: progress?.textContent.trim() || '', value: bar?.getAttribute('aria-valuenow') || '', hasVideo: !!document.querySelector('[data-testid="record-video"]') }; })())`));
      if (state.processing) { processingPreview = state; break; }
    } catch {}
    await delay(20);
  }
  console.log("PROCESSING_PREVIEW", JSON.stringify(processingPreview));
  if (!processingPreview || !processingPreview.text.includes("正在生成视频") || processingPreview.hasVideo || !processingPreview.value) throw new Error("preview should open immediately and host the rendering progress instead of the old video");
  await shot(preview, "r18-record-preview-processing.png");
  let overlaysDuringProcessing = { barVisible: true, frameVisible: true };
  await waitFor(async () => {
    overlaysDuringProcessing = { barVisible: await bar.evaluate(`window.__TAURI__.window.getCurrentWindow().isVisible()`), frameVisible: await recordFrame.evaluate(`window.__TAURI__.window.getCurrentWindow().isVisible()`) };
    return !overlaysDuringProcessing.barVisible && !overlaysDuringProcessing.frameVisible;
  }, "record bar and frame retire when preview starts rendering", 2500);
  console.log("PROCESSING_OVERLAYS", JSON.stringify(overlaysDuringProcessing));
  const finished = await waitFor(async () => { const r = await invoke(settings, "record_state"); return r.state?.status === "finished" ? r.state : (r.state?.status === "error" ? Promise.reject(new Error(JSON.stringify(r.state))) : null); }, "finished state", 90000);
  console.log("FINISHED", JSON.stringify(finished));
  try {
    const stopLog = readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").split("\n").filter((line) => line.includes("raw capture stopped after")).at(-1) || "";
    console.log("RAW_STOP_PREVIEW_ORDER", stopLog.trim());
  } catch {}
  console.log("STOP_TO_FINISHED_MS", Math.round(performance.now() - stopStartedAt));
  const overlaysAfterFinish = JSON.parse(JSON.stringify({ barVisible: await bar.evaluate(`window.__TAURI__.window.getCurrentWindow().isVisible()`), frameVisible: await recordFrame.evaluate(`window.__TAURI__.window.getCurrentWindow().isVisible()`) }));
  console.log("OVERLAYS_AFTER_FINISH", JSON.stringify(overlaysAfterFinish));
  if (overlaysAfterFinish.barVisible !== false || overlaysAfterFinish.frameVisible !== false) throw new Error("top bar and fluorescent frame should hide when the recording is finished");
  const last = await invoke(settings, "record_last_session");
  const session = last.session;
  console.log("SESSION", JSON.stringify(session));
  if (!session?.path || !existsSync(session.path)) throw new Error("no output file");
  copyFileSync(session.path, path.join(root, ".tmp-ui", "r18-recorded-with-click.mp4"));
  const frameProbePath = path.join(root, ".tmp-ui", "r16-recorded-frame.png");
  const frameShot = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", "0.8", "-i", session.path, "-frames:v", "1", frameProbePath], { encoding: "utf8" });
  console.log("RECORDED_FRAME_SHOT", JSON.stringify({ path: frameProbePath, status: frameShot.status, error: (frameShot.stderr || "").slice(-200) }));
  if (session.autoFocused !== true) throw new Error("default-on auto-focus toggle should produce an auto-focused recording: " + JSON.stringify({ autoFocused: session.autoFocused }));
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration,size:stream=codec_type,codec_name,width,height", "-of", "json", session.path], { encoding: "utf8" });
  console.log("FFPROBE", probe.stdout.replace(/\s+/g, " "));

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
      hasWarning: !!q('[data-testid="record-preview-window"] .rcp-error'),
      hasMaximizeButton: !!q('[data-testid="record-preview-maximize"]'),
      windowShadow: getComputedStyle(q('[data-testid="record-preview-window"]')).boxShadow,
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
  if (previewInfo.hasWarning || previewInfo.windowShadow !== "none") throw new Error("preview should have no warning banner or outer shadow/border");
  if (previewInfo.hasMaximizeButton) throw new Error("preview fullscreen/maximize button should be removed");
  if (!previewInfo.tasteRadius || previewInfo.stageRadius !== previewInfo.tasteRadius || previewInfo.openFolderRadius !== previewInfo.tasteRadius || previewInfo.transportRadius !== previewInfo.tasteRadius || previewInfo.closeRadius !== previewInfo.tasteRadius) throw new Error("preview surfaces do not follow the active Taste radius");
  await shot(preview, "r18-record-preview.png");

  // Real mouse click on the large play overlay (hover transition included).
  const bigPlayRect = JSON.parse(await preview.evaluate(`JSON.stringify((() => { const el = document.querySelector('[data-testid="record-big-play"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })())`));
  if (!bigPlayRect) throw new Error("big play overlay missing");
  await preview.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: bigPlayRect.x, y: bigPlayRect.y });
  await delay(300);
  await preview.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: bigPlayRect.x, y: bigPlayRect.y, button: "left", clickCount: 1 });
  await delay(80);
  await preview.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: bigPlayRect.x, y: bigPlayRect.y, button: "left", clickCount: 1 });
  await delay(800);
  const bigPlayAfter = JSON.parse(await preview.evaluate(`JSON.stringify({ paused: document.querySelector('[data-testid="record-video"]').paused, time: document.querySelector('[data-testid="record-video"]').currentTime, ready: document.querySelector('[data-testid="record-video"]').readyState, overlay: !!document.querySelector('[data-testid="record-big-play"]'), label: document.querySelector('[data-testid="record-play"]').getAttribute('aria-label') })`));
  console.log("BIG_PLAY_AFTER", JSON.stringify(bigPlayAfter));
  if (bigPlayAfter.paused || bigPlayAfter.time <= 0) throw new Error("large play overlay did not start playback");
  await preview.evaluate(`document.querySelector('[data-testid="record-play"]').click(); document.querySelector('[data-testid="record-video"]').currentTime = 0; true`);
  await delay(250);

  // Real mouse drag on the preview's frameless header moves the OS window.
  const previewBeforeDrag = await windowFrame(preview);
  const previewDragPoint = JSON.parse(await preview.evaluate(`JSON.stringify((() => { const r = document.querySelector('.rcp-heading').getBoundingClientRect(); return { x: r.x + Math.min(16, r.width / 2), y: r.y + r.height / 2 }; })())`));
  const previewDpr = Number(await preview.evaluate(`window.devicePixelRatio`));
  systemDrag(
    { x: previewBeforeDrag.x + previewDragPoint.x * previewDpr, y: previewBeforeDrag.y + previewDragPoint.y * previewDpr },
    { x: previewBeforeDrag.x + (previewDragPoint.x + 60) * previewDpr, y: previewBeforeDrag.y + (previewDragPoint.y + 45) * previewDpr },
  );
  await delay(350);
  const previewAfterDrag = await windowFrame(preview);
  console.log("PREVIEW_DRAG", JSON.stringify({ previewBeforeDrag, previewAfterDrag }));
  if (previewAfterDrag.x === previewBeforeDrag.x && previewAfterDrag.y === previewBeforeDrag.y) throw new Error("dragging the preview header did not move the window");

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
  await shot(preview, "r18-record-preview-dark.png");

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

  // Delete button sits before Show in folder; first click confirms, timeout cancels the confirmation.
  const deleteOrder = JSON.parse(await preview.evaluate(`JSON.stringify((() => { const del = document.querySelector('[data-testid="record-delete"]'); const open = document.querySelector('[data-testid="record-open-folder"]'); return { text: del?.textContent.trim(), before: !!(del && open && (del.compareDocumentPosition(open) & Node.DOCUMENT_POSITION_FOLLOWING)), radius: del ? getComputedStyle(del).borderRadius : '' }; })())`));
  console.log("DELETE_BUTTON", JSON.stringify(deleteOrder));
  if (!deleteOrder.before || deleteOrder.text !== "删除") throw new Error("delete button should sit directly before Show in folder");
  await preview.evaluate(`document.querySelector('[data-testid="record-delete"]').click(); true`);
  await waitFor(() => preview.evaluate(`document.querySelector('[data-testid="record-delete"]')?.textContent.trim() === "确认删除"`), "delete confirmation");
  if (!existsSync(session.path)) throw new Error("first delete click must not remove the file before confirmation");
  await shot(preview, "r18-record-preview-delete-confirm.png");
  await waitFor(() => preview.evaluate(`document.querySelector('[data-testid="record-delete"]')?.textContent.trim() === "删除"`), "delete confirmation auto-cancel", 6000);

  // Frameless window controls: minimize via a real click; the fullscreen/maximize button is gone.
  const windowState = async () => JSON.parse(await preview.evaluate(`(async () => { const w = window.__TAURI__.window.getCurrentWindow(); return JSON.stringify({ maximized: await w.isMaximized(), minimized: await w.isMinimized() }); })()`));
  await preview.evaluate(`document.querySelector('[data-testid="record-preview-minimize"]').click(); true`);
  await waitFor(async () => (await windowState()).minimized === true, "preview minimized", 5000);
  console.log("PREVIEW_MINIMIZE", JSON.stringify(await windowState()));

  // Confirm delete: the recording file is removed and the preview window closes directly.
  await preview.evaluate(`document.querySelector('[data-testid="record-delete"]').click(); true`);
  await waitFor(() => preview.evaluate(`document.querySelector('[data-testid="record-delete"]')?.textContent.trim() === "确认删除"`), "delete confirmation after minimize");
  await preview.evaluate(`document.querySelector('[data-testid="record-delete"]').click(); true`);
  await waitFor(async () => (await preview.evaluate(`window.__TAURI__.window.getCurrentWindow().isVisible()`)) === false, "preview closed after delete", 10000);
  await waitFor(() => !existsSync(session.path), "recording file removed", 5000);
  console.log("DELETE_OK", JSON.stringify({ exists: existsSync(session.path), previewVisible: await preview.evaluate(`window.__TAURI__.window.getCurrentWindow().isVisible()`) }));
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
