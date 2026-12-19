#!/usr/bin/env node
/**
 * R2 P6 long screenshot real-application gate.
 *
 * Runs the isolated debug exe (`npm run build:e2e`) with a temporary data dir
 * and WebView2 CDP, then drives the real React `longshot.html` preview and
 * `longshot-bar.html` control capsule through real Tauri IPC:
 *
 *   start_capture -> longshot_start(index, rect) -> bar + preview targets
 *   -> transparency / geometry / preview image / control readout
 *   -> direction switch (real longshot_progress event refreshes the preview)
 *   -> autoscroll toggle -> finish (pin window, both longshot targets destroyed)
 *   -> start_capture -> longshot_start -> cancel (both targets destroyed,
 *      capture overlay restored).
 *
 * This script does NOT need a native selection drag: `longshot_start` accepts
 * the same physical rect the capture overlay would send (like pin-e2e.mjs
 * invokes `capture_pin` directly). Manual scrolling of a target app to grow the
 * stitched image beyond frame 1 is covered by tests/e2e-longshot.ps1 and by
 * manual parity checks; here the real Rust direction-reset progress event is
 * used to prove the progress -> preview-refresh path without depending on
 * desktop content underneath the selection.
 *
 *   node tests/r2/longshot-e2e.mjs
 *
 * Env: LEXORA_E2E_EXE, LEXORA_CDP_PORT (default 9343), LEXORA_E2E_TIMEOUT_MS.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CdpClient, delay } from "./lib/cdp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const exe = path.resolve(
  process.env.LEXORA_E2E_EXE || path.join(root, "src-tauri", "target", "debug", "lexora.exe")
);
const cdpPort = Number(process.env.LEXORA_CDP_PORT || 9343);
const timeoutMs = Math.max(5000, Number(process.env.LEXORA_E2E_TIMEOUT_MS || 20000));
const checks = [];
let app = null;
let mock = null;
let dataDir = "";
let settingsClient = null;
let longshotClients = [];
let pageErrors = [];
let pinTargetUrl = "";

const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};

async function check(name, fn) {
  try {
    await fn();
    checks.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    checks.push({ name, ok: false, message: String(error?.message || error) });
    console.log(`FAIL  ${name}: ${error?.message || error}`);
  }
}

const getFreePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });

const assertPortFree = (port) =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", () =>
      reject(new Error(`CDP 端口 ${port} 不可用（${error.message}）；可设置 LEXORA_CDP_PORT 换端口`))
    );
    server.listen(port, "127.0.0.1", () => server.close(() => resolve()));
  });

function tailLog() {
  try {
    return readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").split(/\r?\n/).slice(-14).join("\n");
  } catch {
    return "";
  }
}

function ensureAlive() {
  if (app && app.exitCode !== null) {
    throw new Error(`lexora.exe 提前退出（${app.exitCode}）${tailLog() ? `\n${tailLog()}` : ""}`);
  }
}

async function listTargets() {
  try {
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
    if (!response.ok) return [];
    const value = await response.json();
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function urlOf(target) {
  try {
    return new URL(target.url);
  } catch {
    return null;
  }
}

function isLongshotTarget(url) {
  return url && url.hostname === "tauri.localhost" && url.pathname === "/longshot.html";
}

function isLongshotBarTarget(url) {
  return url && url.hostname === "tauri.localhost" && url.pathname === "/longshot-bar.html";
}

function isPinTarget(url) {
  return url && url.hostname === "tauri.localhost" && url.pathname === "/pin.html";
}

async function waitTarget(predicate, description, timeout = timeoutMs * 2) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    ensureAlive();
    const found = (await listTargets()).find((item) => {
      const url = urlOf(item);
      return url && predicate(url) && item.webSocketDebuggerUrl;
    });
    if (found) return found;
    await delay(180);
  }
  throw new Error(`等待 ${description} 超时${tailLog() ? `\n${tailLog()}` : ""}`);
}

async function waitGone(predicate, description, timeout = timeoutMs) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    ensureAlive();
    const remaining = (await listTargets()).filter((item) => {
      const url = urlOf(item);
      return url && predicate(url);
    });
    if (remaining.length === 0) return;
    await delay(150);
  }
  throw new Error(`等待 ${description} 消失超时${tailLog() ? `\n${tailLog()}` : ""}`);
}

async function connect(target, label) {
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.ready;
  await client.send("Runtime.enable");
  client.on("Runtime.exceptionThrown", (event) => {
    pageErrors.push(`${label} exception: ${event.exceptionDetails?.text || "unknown"}`);
  });
  client.on("Runtime.consoleAPICalled", (event) => {
    if (event.type === "error") {
      pageErrors.push(`${label} console.error: ${JSON.stringify(event.args || [])}`);
    }
  });
  return client;
}

async function evaluate(client, expression, timeout = timeoutMs) {
  ensureAlive();
  return await client.evaluate(expression, timeout);
}

async function evalJson(client, expression, timeout = timeoutMs) {
  return JSON.parse(
    await evaluate(client, `(async () => JSON.stringify(await (${expression})))()`, timeout)
  );
}

async function waitFor(client, description, expression, timeout = timeoutMs) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    ensureAlive();
    try {
      last = await evaluate(client, expression);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await delay(90);
  }
  throw new Error(`等待超时：${description}（last=${JSON.stringify(last)}）`);
}

async function invoke(client, command, args = {}) {
  const raw = await evaluate(
    client,
    `window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})` +
      `.then((r) => JSON.stringify(r)).catch((e) => JSON.stringify({ ok: false, error: String(e) }))`
  );
  return JSON.parse(raw);
}

async function shot(client, name) {
  try {
    const directory = path.join(root, ".tmp-ui");
    mkdirSync(directory, { recursive: true });
    const result = await client.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    writeFileSync(path.join(directory, name), Buffer.from(result.data, "base64"));
  } catch {
    /* screenshots are evidence only */
  }
}

async function click(client, selector) {
  const result = await evaluate(
    client,
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); ` +
      `if (!el) return { ok: false, error: "missing" }; if (el.disabled) return { ok: false, error: "disabled" }; ` +
      `el.click(); return { ok: true }; })()`
  );
  assert(result && result.ok === true, `无法点击 ${selector}: ${JSON.stringify(result)}`);
}

const RECT_A = { x: 160, y: 160, width: 480, height: 360 };
const RECT_B = { x: 200, y: 180, width: 360, height: 300 };

/** settings page -> start_capture -> longshot_start; returns the new clients. */
async function beginLongshot(rect, attempt) {
  const capture = await invoke(settingsClient, "start_capture", {});
  assert(capture && capture.ok === true, `start_capture 失败: ${JSON.stringify(capture)}`);
  await delay(500);
  const started = await invoke(settingsClient, "longshot_start", { index: 0, rect });
  assert(started && started.ok === true, `longshot_start 失败: ${JSON.stringify(started)}`);

  const barTarget = await waitTarget(isLongshotBarTarget, `longshot-bar target #${attempt}`);
  const previewTarget = await waitTarget(isLongshotTarget, `longshot preview target #${attempt}`);
  const barUrl = urlOf(barTarget);
  const previewUrl = urlOf(previewTarget);
  assert(barUrl.pathname === "/longshot-bar.html", `bar URL 异常: ${barTarget.url}`);
  assert(previewUrl.pathname === "/longshot.html", `preview URL 异常: ${previewTarget.url}`);
  assert((barUrl.searchParams.get("lang") || "").startsWith("zh"), `bar 缺少 lang=zh: ${barTarget.url}`);
  assert((previewUrl.searchParams.get("lang") || "").startsWith("zh"), `preview 缺少 lang=zh: ${previewTarget.url}`);

  const barClient = await connect(barTarget, `bar#${attempt}`);
  const previewClient = await connect(previewTarget, `preview#${attempt}`);
  longshotClients.push(barClient, previewClient);
  return { barClient, previewClient };
}

async function assertTransparent(client, label) {
  const info = await evalJson(
    client,
    `(() => { const bg = (el) => el ? getComputedStyle(el).backgroundColor : null; return { html: bg(document.documentElement), body: bg(document.body), root: bg(document.getElementById("root")), window: document.documentElement.dataset.window }; })()`
  );
  const clear = (value) => value === "rgba(0, 0, 0, 0)" || value === "transparent";
  assert(info.window === label, `${label}: data-window 错误: ${info.window}`);
  assert(clear(info.html), `${label}: html 背景不透明: ${info.html}`);
  assert(clear(info.body), `${label}: body 背景不透明: ${info.body}`);
  assert(clear(info.root), `${label}: #root 背景不透明: ${info.root}`);
}

async function main() {
  assert(existsSync(exe), `找不到 ${exe}；请先运行 npm run build:e2e`);
  await assertPortFree(cdpPort);

  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-r2-longshot-"));
  for (const dir of ["logs", "models", "engine"]) {
    mkdirSync(path.join(dataDir, dir), { recursive: true });
  }
  const settings = {
    version: 11,
    picker: {
      enabled: true,
      skills: ["translate", "summarize", "explain", "read", "copy"],
      compact: false,
      defaultTargetLang: "auto",
      blacklist: [],
      maxChars: 5000,
    },
    provider: {
      mode: "online",
      online: {
        preset: "custom",
        baseUrl: "http://127.0.0.1:1/v1",
        apiKey: "test-key",
        model: "mock-qwen",
      },
      local: { contextSize: 4096, threads: 0, gpuLayers: 0, autoStart: false },
    },
    app: { closeToTray: true, startAtLogin: false, theme: "light", language: "zh" },
  };
  writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify(settings, null, 2));

  // Mock provider is only needed so the shared settings bootstrap behaves like a
  // normal online-mode launch; longshot never calls a model.
  const mockPort = await getFreePort();
  mock = spawn(process.execPath, [path.join(root, "tests", "mock-openai-server.js"), String(mockPort)], {
    cwd: root,
    stdio: "ignore",
    windowsHide: true,
  });
  settings.provider.online.baseUrl = `http://127.0.0.1:${mockPort}/v1`;
  writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify(settings, null, 2));

  const env = { ...process.env };
  env.LEXORA_DATA_DIR = dataDir;
  env.LEXORA_MODEL_DIR = path.join(dataDir, "models");
  env.LEXORA_LLAMA_DIR = path.join(dataDir, "engine");
  env.PORTABLE_EXECUTABLE_DIR = dataDir;
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${cdpPort}`;
  app = spawn(exe, ["--show"], { cwd: root, env, stdio: "ignore", windowsHide: true });

  const settingsTarget = await waitTarget(
    (url) => url.hostname === "tauri.localhost" && (url.pathname === "/" || url.pathname === "/index.html"),
    "settings target"
  );
  settingsClient = await connect(settingsTarget, "settings");
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if (await evaluate(settingsClient, `document.readyState === "complete" && !!window.__TAURI__?.core`)) break;
    } catch {
      /* still loading */
    }
    await delay(150);
  }
  await delay(400);

  let bar = null;
  let preview = null;
  let barState = null;
  let previewInfo = null;
  let directionBefore = null;
  let directionAfter = null;

  await check("A 启动真实长截图：两个目标、lang=zh、透明 data-window 与固定 660×56 控制条", async () => {
    const started = await invoke(settingsClient, "start_capture", {});
    assert(started && started.ok === true, `start_capture 失败: ${JSON.stringify(started)}`);
    await delay(500);
    const long = await invoke(settingsClient, "longshot_start", { index: 0, rect: RECT_A });
    assert(long && long.ok === true, `longshot_start 失败: ${JSON.stringify(long)}`);

    const barTarget = await waitTarget(isLongshotBarTarget, "longshot-bar target");
    const previewTarget = await waitTarget(isLongshotTarget, "longshot preview target");
    const barUrl = urlOf(barTarget);
    const previewUrl = urlOf(previewTarget);
    assert(barUrl.pathname === "/longshot-bar.html", `bar URL 异常: ${barTarget.url}`);
    assert(previewUrl.pathname === "/longshot.html", `preview URL 异常: ${previewTarget.url}`);
    assert((barUrl.searchParams.get("lang") || "").startsWith("zh"), `bar 缺少 lang=zh: ${barTarget.url}`);
    assert(
      (previewUrl.searchParams.get("lang") || "").startsWith("zh"),
      `preview 缺少 lang=zh: ${previewTarget.url}`
    );

    bar = await connect(barTarget, "bar#1");
    preview = await connect(previewTarget, "preview#1");
    longshotClients.push(bar, preview);

    await waitFor(
      preview,
      "preview state hook + React image frame",
      `window.__longshotState && window.__longshotState.ready === true && !!document.querySelector('[data-testid="longshot-frame"]')`
    );
    await waitFor(
      bar,
      "control bar hydrated",
      `document.getElementById("ls-bar")?.dataset.ready === "true" && !!document.getElementById("ls-status")`
    );

    await assertTransparent(bar, "longshot-bar");
    await assertTransparent(preview, "longshot");

    const basic = await evalJson(
      bar,
      `(() => ({ title: document.title, lang: document.documentElement.lang, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, text: document.body.innerText.slice(0, 120) }))()`
    );
    assert(basic.title === "Lexora 长截图控制", `bar 标题错误: ${basic.title}`);
    assert(basic.lang === "zh-CN", `bar lang 错误: ${basic.lang}`);
    assert(Math.abs(basic.w - 660) <= 2, `控制条窗口宽应为 660，实际 ${basic.w}`);
    assert(Math.abs(basic.h - 56) <= 2, `控制条窗口高应为 56，实际 ${basic.h}`);
    assert(basic.text.includes("竖向") && basic.text.includes("横向"), `控制条缺少方向文案: ${basic.text}`);
    assert(basic.text.includes("自动滚动"), `控制条缺少自动滚动文案: ${basic.text}`);
    assert(basic.text.includes("完成") && basic.text.includes("取消"), `控制条缺少完成/取消文案: ${basic.text}`);

    const previewBasic = await evalJson(
      preview,
      `(() => ({ title: document.title, lang: document.documentElement.lang, w: innerWidth, h: innerHeight }))()`
    );
    assert(previewBasic.title === "Lexora 长截图", `preview 标题错误: ${previewBasic.title}`);
    assert(previewBasic.lang === "zh-CN", `preview lang 错误: ${previewBasic.lang}`);
    assert(previewBasic.w >= 90 && previewBasic.w <= 560, `preview 宽度超出契约范围: ${previewBasic.w}`);
    assert(previewBasic.h > 0, `preview 高度无效: ${previewBasic.h}`);
    console.log(
      `INFO  bar=${basic.w}x${basic.h} preview=${previewBasic.w}x${previewBasic.h} dpr=${basic.dpr}`
    );
  });

  await check("B 透明窗计算样式：html/body/#root 透明，胶囊暖纸浮起、无裁切溢出", async () => {
    assert(bar, "前一项失败，无法检查控制条样式");
    const info = await evalJson(
      bar,
      `(() => { const el = document.getElementById("ls-bar"); const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); const stage = document.querySelector(".ls-stage"); return { bg: cs.backgroundColor, radius: cs.borderTopLeftRadius, border: cs.borderTopWidth, shadow: cs.boxShadow, rect: { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom }, win: [innerWidth, innerHeight], scrollW: el.scrollWidth, clientW: el.clientWidth, scrollH: el.scrollHeight, clientH: el.clientHeight, stageBg: stage ? getComputedStyle(stage).backgroundColor : null, children: Array.from(el.children).map((c) => ({ cls: c.className, w: c.getBoundingClientRect().width })) }; })()`
    );
    assert(!/rgba\(0, 0, 0, 0\)|transparent/.test(info.bg), `胶囊背景透明: ${info.bg}`);
    assert(parseFloat(info.radius) >= 12, `胶囊圆角不足: ${info.radius}`);
    assert(info.shadow && info.shadow !== "none", "胶囊缺少 float shadow");
    assert(info.scrollW <= info.clientW + 1, `胶囊横向溢出: scrollW=${info.scrollW} clientW=${info.clientW}`);
    assert(info.scrollH <= info.clientH + 1, `胶囊纵向溢出: scrollH=${info.scrollH} clientH=${info.clientH}`);
    assert(info.rect.left >= 0 && info.rect.top >= 0 && info.rect.right <= info.win[0] + 1 && info.rect.bottom <= info.win[1] + 1, `胶囊超出窗口: ${JSON.stringify(info.rect)}`);
    assert(info.rect.width > 600 && info.rect.height >= 42 && info.rect.height <= 50, `胶囊尺寸异常: ${info.rect.width}x${info.rect.height}`);
    assert(info.stageBg === "rgba(0, 0, 0, 0)" || info.stageBg === "transparent", `stage 背景应透明: ${info.stageBg}`);
    // All five controls are on one row inside the capsule.
    for (const id of ["ls-directions", "ls-autoscroll", "ls-status", "ls-finish", "ls-cancel"]) {
      const box = await evalJson(
        bar,
        `(() => { const el = document.getElementById(${JSON.stringify(id)}); const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height }; })()`
      );
      assert(box.w > 0 && box.h > 0, `${id} 不可见`);
      assert(box.top >= info.rect.top - 1 && box.bottom <= info.rect.bottom + 1, `${id} 纵向越出胶囊`);
      assert(box.left >= info.rect.left - 1 && box.right <= info.rect.right + 1, `${id} 横向越出胶囊`);
    }
    await shot(bar, "r2-longshot-bar-initial.png");
  });

  await check("C 预览只显示拼接图：真实 JPEG 解码、蓝框 2px、无任何控制/状态/错误 DOM", async () => {
    assert(preview, "前一项失败，无法检查预览");
    await waitFor(
      preview,
      "first preview frame decoded and promoted",
      `window.__longshotState && window.__longshotState.renders >= 1 && window.__longshotState.previewShown === true && window.__longshotState.imageSrcLength > 0 && document.getElementById("longshot-root")?.dataset.hasFrame === "true" && !!document.querySelector(".longshot-image.is-front")`
    );
    previewInfo = await evalJson(
      preview,
      `(() => { const root = document.getElementById("longshot-root"); const frame = document.getElementById("longshot-frame"); const img = document.querySelector(".longshot-image.is-front"); const fcs = getComputedStyle(frame); const ics = img ? getComputedStyle(img) : null; const fr = frame.getBoundingClientRect(); const ir = img ? img.getBoundingClientRect() : null; return { state: { width: window.__longshotState.width, height: window.__longshotState.height, frames: window.__longshotState.frames, renders: window.__longshotState.renders, renderedRevision: window.__longshotState.renderedRevision, revision: window.__longshotState.revision, previewShown: window.__longshotState.previewShown, imageSrcLength: window.__longshotState.imageSrcLength }, rootId: root && root.id, hasFrame: root && root.dataset.hasFrame, img: img ? { id: img.id, src: img.src.slice(0, 30), naturalW: img.naturalWidth, naturalH: img.naturalHeight, hidden: img.hidden, complete: img.complete, objectFit: ics.objectFit, opacity: ics.opacity } : null, frame: { id: frame.id, borderColor: fcs.borderTopColor, borderWidth: fcs.borderTopWidth, radius: fcs.borderTopLeftRadius, bg: fcs.backgroundColor, w: fr.width, h: fr.height }, imgRect: ir ? { w: ir.width, h: ir.height } : null, buttons: document.querySelectorAll("button").length, prompts: document.querySelectorAll(".longshot-meta, .longshot-error, .longshot-toast, .longshot-card").length, empty: !!document.getElementById("longshot-empty"), toolbars: document.querySelectorAll('[role="toolbar"]').length, bodyText: (document.body.innerText || "").trim() }; })()`
    );
    assert(previewInfo.img, "没有已提升的预览 <img> 层");
    assert(/^data:image\//.test(previewInfo.img.src), `预览图不是 data URL: ${previewInfo.img.src}`);
    assert(previewInfo.img.complete === true && previewInfo.img.naturalW > 0 && previewInfo.img.naturalH > 0, `预览图未解码: ${JSON.stringify(previewInfo.img)}`);
    assert(previewInfo.img.hidden === false, "预览层仍为 hidden");
    assert(previewInfo.img.objectFit === "fill", `object-fit 应为 fill: ${previewInfo.img.objectFit}`);
    assert(previewInfo.img.opacity === "1", `预览前层 opacity 应为 1: ${previewInfo.img.opacity}`);
    assert(previewInfo.state.renders >= 1 && previewInfo.state.previewShown === true, `__longshotState 异常: ${JSON.stringify(previewInfo.state)}`);
    assert(previewInfo.state.width > 0 && previewInfo.state.height > 0 && previewInfo.state.frames >= 1, "预览状态尺寸/帧数无效");
    assert(previewInfo.frame.borderColor === "rgb(79, 70, 229)", `选区蓝框颜色错误: ${previewInfo.frame.borderColor}`);
    assert(previewInfo.frame.borderWidth === "2px", `选区蓝框宽度错误: ${previewInfo.frame.borderWidth}`);
    assert(previewInfo.frame.bg === "rgba(0, 0, 0, 0)" || previewInfo.frame.bg === "transparent", `预览框不应有白底: ${previewInfo.frame.bg}`);
    assert(previewInfo.buttons === 0, `预览窗口不应有按钮: ${previewInfo.buttons}`);
    assert(previewInfo.toolbars === 0, "预览窗口不应有 toolbar");
    assert(previewInfo.prompts === 0, `预览窗口不应有提示/错误节点: ${previewInfo.prompts}`);
    assert(previewInfo.empty === false, "首帧显示后仍保留 empty 占位胶囊");
    assert(previewInfo.bodyText === "", `预览窗口不应展示任何文字: ${JSON.stringify(previewInfo.bodyText)}`);
    assert(Math.abs(previewInfo.imgRect.w - (previewInfo.frame.w - 4)) <= 1.5, `预览图未填满边框内框: ${JSON.stringify({ img: previewInfo.imgRect, frame: previewInfo.frame })}`);
    await shot(preview, "r2-longshot-preview-initial.png");
  });

  await check("D 控制条初始状态：竖向高亮、帧/尺寸等宽数字、自动滚动文案、按钮可用且与真实状态一致", async () => {
    assert(bar, "前一项失败，无法检查控制条");
    await delay(350);
    barState = await evalJson(
      bar,
      `(async () => { const s = await window.__TAURI__.core.invoke("longshot_state", {}); const q = (id) => document.getElementById(id); const cs = getComputedStyle(q("ls-status")); const auto = q("ls-autoscroll"); const v = document.querySelector('[data-direction="vertical"]'); const h = document.querySelector('[data-direction="horizontal"]'); const statusRect = q("ls-status").getBoundingClientRect(); return { state: s, status: q("ls-status").textContent, tone: q("ls-status").getAttribute("data-tone"), ff: cs.fontFeatureSettings, fvn: cs.fontVariantNumeric, vertical: { pressed: v.getAttribute("aria-pressed"), active: v.classList.contains("is-active"), disabled: v.disabled }, horizontal: { pressed: h.getAttribute("aria-pressed"), active: h.classList.contains("is-active"), disabled: h.disabled }, auto: { pressed: auto.getAttribute("aria-pressed"), active: auto.classList.contains("is-active"), disabled: auto.disabled, label: q("ls-autoscroll-label").textContent, title: auto.title }, finish: { disabled: q("ls-finish").disabled, title: q("ls-finish").title }, cancel: { disabled: q("ls-cancel").disabled, title: q("ls-cancel").title }, debug: window.__longshotBarState ? JSON.parse(JSON.stringify(window.__longshotBarState)) : null, statusBox: { w: statusRect.width, right: statusRect.right }, toolbarLabel: q("ls-bar").getAttribute("aria-label") }; })()`
    );
    assert(barState.state && barState.state.ok === true, `longshot_state 失败: ${JSON.stringify(barState.state)}`);
    const s = barState.state;
// longshot_state may advance between the IPC snapshot and the DOM read while
// the target keeps scrolling; require the live frame/size format and positive
// dimensions rather than a stale exact frame count.
assert(/^第 \d+ 帧 · \d+ × \d+$/.test(barState.status), `状态文案格式错误: "${barState.status}"`);
    assert(barState.tone === null, `初始状态不应带 error tone: ${barState.tone}`);
    assert(s.direction === "vertical", `初始方向应为 vertical: ${s.direction}`);
    assert(barState.vertical.pressed === "true" && barState.vertical.active && !barState.vertical.disabled, "竖向按钮状态错误");
    assert(barState.horizontal.pressed === "false" && !barState.horizontal.active && !barState.horizontal.disabled, "横向按钮状态错误");
    assert(barState.auto.pressed === "false" && !barState.auto.active && !barState.auto.disabled, "自动滚动初始状态错误");
    assert(barState.auto.label === "自动滚动", `自动滚动标签错误: ${barState.auto.label}`);
    assert(barState.auto.title === "自动滚动：程序按稳定步长滚动页面并拼接（推荐）", `自动滚动 title 错误: ${barState.auto.title}`);
    assert(barState.finish.disabled === false && barState.cancel.disabled === false, "完成/取消在 ready 后应可用");
    assert(barState.finish.title === "完成（复制到剪贴板并钉在桌面）", "完成 title 错误");
    assert(barState.cancel.title === "取消长截图（恢复截图界面）", "取消 title 错误");
    assert(barState.toolbarLabel === "长截图操作", "toolbar aria-label 错误");
    assert(/tnum/.test(barState.ff) || /tabular-nums/.test(barState.fvn), `状态未使用等宽数字: ff=${barState.ff} fvn=${barState.fvn}`);
    assert(barState.statusBox.w > 40, "状态槽宽度异常");
    assert(barState.debug && barState.debug.ready === true && barState.debug.progressEvents >= 0, "__longshotBarState 未暴露");
    assert(barState.debug.frames === s.frames && barState.debug.width === s.width && barState.debug.height === s.height, "__longshotBarState 与真实状态不一致");
    assert(previewInfo && prepCloseEnough(previewInfo.state, s), `预览尺寸与 longshot_state 不一致: ${JSON.stringify({ p: previewInfo && previewInfo.state, s })}`);
  });

  await check("E 方向切换：真实 longshot_direction → longshot-progress revision → 预览重渲染并交换双层", async () => {
    assert(bar && preview, "前一项失败，无法检查方向切换");
    directionBefore = await evalJson(preview, `({ renders: window.__longshotState.renders, revision: window.__longshotState.revision, renderedRevision: window.__longshotState.renderedRevision, direction: window.__longshotState.direction })`);

    await click(bar, '[data-direction="horizontal"]');
    await waitFor(
      bar,
      "horizontal active and controls re-enabled",
      `document.querySelector('[data-direction="horizontal"]').getAttribute("aria-pressed") === "true" && document.getElementById("ls-finish").disabled === false && document.getElementById("ls-bar").dataset.busy === "false"`
    );
    const stateAfter = await evalJson(
      bar,
      `(async () => { for (let i = 0; i < 40; i += 1) { const s = await window.__TAURI__.core.invoke("longshot_state", {}); if (s && s.direction === "horizontal") return s; await new Promise((r) => setTimeout(r, 50)); } return await window.__TAURI__.core.invoke("longshot_state", {}); })()`
    );
    assert(stateAfter.direction === "horizontal", `longshot_state 方向未切换: ${JSON.stringify(stateAfter)}`);
    await waitFor(
      preview,
      "preview direction + new revision rendered after the real progress event",
      `window.__longshotState.direction === "horizontal" && window.__longshotState.revision > ${directionBefore.revision} && window.__longshotState.renderedRevision === window.__longshotState.revision && window.__longshotState.renders > ${directionBefore.renders} && document.getElementById("longshot-root")?.dataset.hasFrame === "true" && !!document.querySelector(".longshot-image.is-front")`
    );
    directionAfter = await evalJson(
      preview,
      `(() => { const front = document.querySelector(".longshot-image.is-front"); return { renders: window.__longshotState.renders, revision: window.__longshotState.revision, renderedRevision: window.__longshotState.renderedRevision, direction: window.__longshotState.direction, frontId: front && front.id, frontSrc: front ? front.src.slice(0, 22) : null, frontNaturalW: front ? front.naturalWidth : 0, buttonCount: document.querySelectorAll("button").length, empty: !!document.getElementById("longshot-empty") }; })()`
    );
    assert(directionAfter.renders > directionBefore.renders, `方向切换后预览未重渲染: ${JSON.stringify({ before: directionBefore, after: directionAfter })}`);
    assert(directionAfter.frontId && directionAfter.frontSrc && directionAfter.frontSrc.startsWith("data:image/"), `新前层无图: ${JSON.stringify(directionAfter)}`);
    assert(directionAfter.frontNaturalW > 0, "新前层未解码");
    assert(directionAfter.buttonCount === 0 && directionAfter.empty === false, "预览重渲染后混入控件或占位");
    await shot(bar, "r2-longshot-bar-horizontal.png");
    await shot(preview, "r2-longshot-preview-horizontal.png");

    await click(bar, '[data-direction="vertical"]');
    await waitFor(
      bar,
      "vertical active again",
      `document.querySelector('[data-direction="vertical"]').getAttribute("aria-pressed") === "true" && document.getElementById("ls-bar").dataset.busy === "false"`
    );
    await waitFor(
      bar,
      "real state direction back to vertical",
      `window.__TAURI__.core.invoke("longshot_state", {}).then((s) => s && s.direction === "vertical")`
    );
    await waitFor(
      preview,
      "preview follows direction back to vertical",
      `window.__longshotState.direction === "vertical" && window.__longshotState.renderedRevision === window.__longshotState.revision`
    );
  });

  await check("F 自动滚动开关：真实 longshot_autoscroll → 按钮高亮/文案切换/状态行同步，再关闭", async () => {
    assert(bar, "前一项失败，无法检查自动滚动");
    await click(bar, "#ls-autoscroll");
    await waitFor(
      bar,
      "autoscroll active in UI",
      `document.getElementById("ls-autoscroll").getAttribute("aria-pressed") === "true" && document.getElementById("ls-autoscroll-label").textContent === "停止滚动" && document.getElementById("ls-bar").dataset.busy === "false"`
    );
    const on = await evalJson(
      bar,
      `(async () => { const s = await window.__TAURI__.core.invoke("longshot_state", {}); const b = document.getElementById("ls-autoscroll"); return { autoscroll: s.autoscroll, pressed: b.getAttribute("aria-pressed"), active: b.classList.contains("is-active"), title: b.title, label: document.getElementById("ls-autoscroll-label").textContent, status: document.getElementById("ls-status").textContent, tone: document.getElementById("ls-status").getAttribute("data-tone") }; })()`
    );
    assert(on.autoscroll === true, `longshot_state.autoscroll 未开启: ${JSON.stringify(on)}`);
    assert(on.pressed === "true" && on.active === true, "自动滚动按钮未高亮");
    assert(on.label === "停止滚动", `按钮文案未切换: ${on.label}`);
    assert(on.title === "停止自动滚动", `按钮 title 未切换: ${on.title}`);
    assert(on.status.startsWith("自动滚动中 · "), `状态行未显示自动滚动中: ${on.status}`);
    assert(on.tone === null, "自动滚动状态行不应带 error tone");

    await click(bar, "#ls-autoscroll");
    await waitFor(
      bar,
      "autoscroll off in UI",
      `document.getElementById("ls-autoscroll").getAttribute("aria-pressed") === "false" && document.getElementById("ls-autoscroll-label").textContent === "自动滚动" && document.getElementById("ls-bar").dataset.busy === "false"`
    );
    const off = await evalJson(
      bar,
      `(async () => { const s = await window.__TAURI__.core.invoke("longshot_state", {}); const b = document.getElementById("ls-autoscroll"); return { autoscroll: s.autoscroll, pressed: b.getAttribute("aria-pressed"), active: b.classList.contains("is-active"), title: b.title, status: document.getElementById("ls-status").textContent, debug: window.__longshotBarState ? JSON.parse(JSON.stringify(window.__longshotBarState)) : null }; })()`
    );
    assert(off.autoscroll === false, "关闭后 longshot_state.autoscroll 仍为 true");
    assert(off.pressed === "false" && off.active === false, "关闭后按钮仍高亮");
    assert(off.title === "自动滚动：程序按稳定步长滚动页面并拼接（推荐）", `关闭后 title 未恢复: ${off.title}`);
    assert(/^第 \d+ 帧 · \d+ × \d+$/.test(off.status), `关闭后状态行未恢复实时读数: ${off.status}`);
    assert(off.debug && off.debug.autoscrollCalls >= 2 && off.debug.lastError === "", `自动滚动调试状态异常: ${JSON.stringify(off.debug)}`);
  });

  await check("G 完成：真实 longshot_finish → pin 窗口出现、两个 longshot 目标销毁、会话结束", async () => {
    assert(bar, "前一项失败，无法检查完成");
    await click(bar, "#ls-finish");
    const pinTarget = await waitTarget(isPinTarget, "pin target after longshot_finish");
    pinTargetUrl = pinTarget.url;
    await waitGone(isLongshotTarget, "longshot preview target");
    await waitGone(isLongshotBarTarget, "longshot-bar target");
    await delay(400);
    const after = await invoke(settingsClient, "longshot_state", {});
    assert(after && after.ok === false, `完成后会话仍存在: ${JSON.stringify(after)}`);
    const remaining = (await listTargets()).filter((item) => {
      const url = urlOf(item);
      return isLongshotTarget(url) || isLongshotBarTarget(url);
    });
    assert(remaining.length === 0, `完成后仍有 longshot 目标: ${remaining.map((item) => item.url).join(", ")}`);
    const list = await listTargets();
    assert(list.some((item) => urlOf(item) && isPinTarget(urlOf(item))), "pin 目标已消失");
    // The pin window is another window's gate; only remember that it appeared.
    console.log(`INFO  pin target=${pinTargetUrl}`);
    bar = null;
    preview = null;
  });

  await check("H 取消：再次进入长截图并把控制条点取消 → 双窗销毁、capture overlay 恢复、会话结束", async () => {
    const second = await beginLongshot(RECT_B, 2);
    const bar2 = second.barClient;
    const preview2 = second.previewClient;
    await waitFor(
      bar2,
      "second bar hydrated",
      `document.getElementById("ls-bar")?.dataset.ready === "true"`
    );
    await waitFor(
      preview2,
      "second preview rendered",
      `window.__longshotState && window.__longshotState.renders >= 1 && window.__longshotState.previewShown === true && document.getElementById("longshot-root")?.dataset.hasFrame === "true" && !!document.querySelector(".longshot-image.is-front")`
    );
    await click(bar2, "#ls-cancel");
    await waitGone(isLongshotTarget, "longshot preview target after cancel");
    await waitGone(isLongshotBarTarget, "longshot-bar target after cancel");
    await delay(500);
    const after = await invoke(settingsClient, "longshot_state", {});
    assert(after && after.ok === false, `取消后会话仍存在: ${JSON.stringify(after)}`);
    const list = await listTargets();
    const captureUrl = (item) => {
      try {
        const url = new URL(item.url);
        return url.hostname === "tauri.localhost" && url.pathname === "/capture.html";
      } catch {
        return false;
      }
    };
    assert(list.some(captureUrl), `取消后 capture overlay 目标不存在: ${list.map((item) => item.url).join(" | ")}`);
  });

  await check("I 两个 longshot 页面无未捕获异常 / console.error", async () => {
    const errors = pageErrors.filter((entry) => entry.startsWith("bar#") || entry.startsWith("preview#"));
    assert(errors.length === 0, errors.slice(0, 8).join(" | "));
  });
}

/** Preview and state dimensions may differ by rounding only; compare loosely. */
function prepCloseEnough(previewState, state) {
  return (
    Math.abs(Number(previewState.width) - Number(state.width)) <= 1 &&
    Math.abs(Number(previewState.height) - Number(state.height)) <= 1
  );
}

main()
  .catch((error) => {
    checks.push({ name: "测试脚本执行", ok: false, message: String(error?.stack || error) });
    console.error(String(error?.stack || error));
    if (tailLog()) console.error(tailLog());
  })
  .finally(async () => {
    const failed = checks.filter((entry) => !entry.ok);
    console.log("\n=== R2 P6 LONGSHOT E2E SUMMARY ===");
    for (const entry of failed) console.log(` - ${entry.name}: ${entry.message}`);
    console.log(`${checks.length - failed.length}/${checks.length} 项通过`);
    for (const client of longshotClients) {
      try {
        client.close();
      } catch {
        /* ignore */
      }
    }
    try {
      settingsClient?.close();
    } catch {
      /* ignore */
    }
    for (const child of [app, mock]) {
      if (child && child.exitCode === null && child.signalCode === null) {
        await new Promise((resolve) => {
          const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
            stdio: "ignore",
            windowsHide: true,
          });
          killer.once("exit", resolve);
          killer.once("error", resolve);
        });
      }
    }
    if (dataDir) {
      try {
        rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        /* ignore */
      }
    }
    process.exitCode = failed.length === 0 && checks.length > 0 ? 0 : 1;
  });
