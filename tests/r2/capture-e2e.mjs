#!/usr/bin/env node
/**
 * R2 P5 capture real-application gate (real Tauri IPC, real capture window,
 * real CDP mouse input, real annotation canvas + real pin/image export).
 *
 * Run after a debug/e2e build that contains the React capture entry:
 *   node tests/r2/capture-e2e.mjs
 *
 * Environment overrides: LEXORA_E2E_EXE, LEXORA_CDP_PORT (default 9345),
 * LEXORA_E2E_TIMEOUT_MS (default 20000).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CdpClient, delay } from "./lib/cdp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const exe = path.resolve(process.env.LEXORA_E2E_EXE || path.join(root, "src-tauri", "target", "debug", "lexora.exe"));
const cdpPort = Number(process.env.LEXORA_CDP_PORT || 9345);
const timeoutMs = Math.max(5000, Number(process.env.LEXORA_E2E_TIMEOUT_MS || 20000));
const checks = [];
let app;
let dataDir = "";
let settingsClient;
let captureClient;
let pinClient;
let errorEvents = [];
let pinErrorEvents = [];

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
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => server.close(() => resolve()));
  });
const tailLog = () => {
  try {
    return readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").split(/\r?\n/).slice(-14).join("\n");
  } catch {
    return "";
  }
};
const ensureAlive = () => {
  if (app && app.exitCode !== null) throw new Error(`lexora.exe 提前退出 (${app.exitCode})${tailLog()}`);
};
async function listTargets() {
  const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  return response.json();
}
function targetUrl(item) {
  try {
    return new URL(item.url);
  } catch {
    return null;
  }
}
async function waitTarget(predicate, description, timeout = timeoutMs * 2) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    ensureAlive();
    try {
      const targets = await listTargets();
      const found = targets.find((item) => {
        const url = targetUrl(item);
        return url ? predicate(url) : false;
      });
      if (found) return found;
    } catch {
      /* port not ready */
    }
    await delay(200);
  }
  throw new Error(`等待 ${description} 超时${tailLog() ? `\n${tailLog()}` : ""}`);
}
async function waitNoTarget(predicate, description, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    ensureAlive();
    try {
      const targets = await listTargets();
      if (!targets.some((item) => {
        const url = targetUrl(item);
        return url ? predicate(url) : false;
      })) return;
    } catch {
      /* retry */
    }
    await delay(150);
  }
  throw new Error(`等待 ${description} 消失超时`);
}
async function waitFor(description, expression, timeout = timeoutMs) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    ensureAlive();
    try {
      last = await captureClient.evaluate(expression);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await delay(70);
  }
  throw new Error(`等待超时：${description}（last=${JSON.stringify(last)}）`);
}
const evalJson = async (expr) => JSON.parse(await captureClient.evaluate(`JSON.stringify(${expr})`));
const pinEvalJson = async (expr) => JSON.parse(await pinClient.evaluate(`JSON.stringify(${expr})`));
const clickTestId = async (testId) => {
  const ok = await captureClient.evaluate(`(() => { const el = document.querySelector('[data-testid="${testId}"]'); if (!el) return false; el.click(); return true; })()`);
  assert(ok === true, `无法点击 ${testId}`);
};
const clickSelector = async (selector) => {
  const ok = await captureClient.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
  assert(ok === true, `无法点击 ${selector}`);
};
const clickText = async (text) => {
  const ok = await captureClient.evaluate(`(() => { const el = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true; })()`);
  assert(ok === true, `无法点击按钮 ${text}`);
};
const documentKey = (key, options = {}) =>
  captureClient.evaluate(
    `document.dispatchEvent(new KeyboardEvent("keydown", ${JSON.stringify({ key, bubbles: true, cancelable: true, ...options })})); true`
  );
const setRange = (selector, value) =>
  captureClient.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(String(value))});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
const setNumberInput = (selector, value) =>
  captureClient.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(String(value))});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
async function shot(name) {
  try {
    const directory = path.join(root, ".tmp-ui");
    mkdirSync(directory, { recursive: true });
    const result = await captureClient.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    writeFileSync(path.join(directory, name), Buffer.from(result.data, "base64"));
  } catch {
    /* screenshots are evidence only */
  }
}
async function invokeOnSettings(command, args = {}) {
  const raw = await settingsClient.evaluate(
    `window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)}).then(r => JSON.stringify(r)).catch(e => JSON.stringify({ok:false,error:String(e)}))`
  );
  return JSON.parse(raw);
}
async function layoutActive() {
  const result = await invokeOnSettings("capture_layout", {});
  return result && result.ok === true;
}
async function waitSessionClosed(description) {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    ensureAlive();
    if (!(await layoutActive())) return;
    await delay(100);
  }
  throw new Error(`等待 ${description} 会话关闭超时（capture_layout 仍 ok）`);
}

/* ---- real CDP mouse helpers --------------------------------------------- */
async function mouseMoveTo(client, point, buttons = 0) {
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
    button: buttons ? "left" : "none",
    buttons,
  });
}
async function mouseDrag(client, from, to, steps = 5) {
  await mouseMoveTo(client, from, 0);
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: from.x,
    y: from.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  for (let index = 1; index <= steps; index += 1) {
    const ratio = index / steps;
    await client.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: from.x + (to.x - from.x) * ratio,
      y: from.y + (to.y - from.y) * ratio,
      button: "left",
      buttons: 1,
    });
    await delay(12);
  }
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: to.x,
    y: to.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await delay(60);
}
async function mouseClick(client, point) {
  await mouseMoveTo(client, point, 0);
  await client.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await client.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await delay(60);
}
const centerOf = (rect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });

/* ---- session helpers ----------------------------------------------------- */
async function getCaptureState() {
  return evalJson(`window.__captureState`);
}
async function armSession(previous, label) {
  const start = await invokeOnSettings("start_capture", {});
  assert(start && start.ok === true, `start_capture 失败(${label}): ${JSON.stringify(start)} ${tailLog()}`);
  const minGen = previous ? previous.generation : 1;
  const minArmed = previous ? previous.armedCount : 0;
  const minReady = previous ? previous.readyCount : 0;
  await waitFor(
    `${label}: new generation armed + screenshot painted + ready reported`,
    `(() => {
      const s = window.__captureState;
      const img = document.querySelector('[data-testid="capture-shot"]');
      return !!s && s.shotReady === true && s.closed === false && s.phase === "selecting" &&
        s.selection === null && s.generation > ${minGen} && s.readyCount > ${minReady} &&
        (${previous ? `s.armedCount > ${minArmed}` : "true"}) &&
        !!img && img.hidden === false && img.complete && img.naturalWidth > 0;
    })()`,
    timeoutMs * 2
  );
  await waitFor(
    `${label}: bar/palette hidden and annotations reset`,
    `(() => {
      const s = window.__captureState;
      const bar = document.querySelector('[data-testid="capture-bar"]');
      const palette = document.querySelector('[data-testid="capture-palette"]');
      const editor = window.__captureEditor;
      return !!bar && bar.hidden === true && !!palette && palette.hidden === true &&
        (!editor || editor.hasAnnotations() === false);
    })()`
  );
  return getCaptureState();
}
function cssSelectionRect(state) {
  const left = (state.selection.x - state.originX) / state.dpr;
  const top = (state.selection.y - state.originY) / state.dpr;
  return { left, top, width: state.selection.width / state.dpr, height: state.selection.height / state.dpr };
}
async function dragSelection(view, fromRatio = [0.2, 0.2], toRatio = [0.52, 0.58]) {
  const from = { x: view.w * fromRatio[0], y: view.h * fromRatio[1] };
  const to = { x: view.w * toRatio[0], y: view.h * toRatio[1] };
  await mouseDrag(captureClient, from, to, 6);
  await waitFor(
    "selection created and editing phase entered",
    `(() => { const s = window.__captureState; return s && s.phase === "editing" && s.selection && s.selection.width >= 8 && s.selection.height >= 8; })()`
  );
  return getCaptureState();
}
async function paletteState() {
  return evalJson(`(() => {
    const s = window.__captureState;
    const palette = document.querySelector('[data-testid="capture-palette"]');
    const editor = window.__captureEditor;
    return {
      paletteHidden: !palette || palette.hidden,
      groups: palette ? Array.from(palette.children).map(n => n.id) : [],
      options: editor ? editor.getOptions() : null,
      tool: s ? s.tool : null,
      color: s ? s.options.color : null,
    };
  })()`);
}

/* ---- main --------------------------------------------------------------- */
async function main() {
  assert(existsSync(exe), `找不到 ${exe}；先运行 npm run build:e2e`);
  await assertPortFree(cdpPort);
  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-r2-capture-"));
  for (const dir of ["logs", "models", "engine"]) mkdirSync(path.join(dataDir, dir), { recursive: true });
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
      online: { preset: "custom", baseUrl: "http://127.0.0.1:1/v1", apiKey: "test-key", model: "mock-qwen" },
      local: { contextSize: 4096, threads: 0, gpuLayers: 0, autoStart: false },
    },
    app: { closeToTray: true, startAtLogin: false, theme: "light", language: "zh" },
  };
  writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify(settings, null, 2));
  const env = {
    ...process.env,
    LEXORA_DATA_DIR: dataDir,
    LEXORA_MODEL_DIR: path.join(dataDir, "models"),
    LEXORA_LLAMA_DIR: path.join(dataDir, "engine"),
    PORTABLE_EXECUTABLE_DIR: dataDir,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}`,
  };
  app = spawn(exe, ["--show"], { cwd: root, env, stdio: "ignore", windowsHide: true });
  const settingsTarget = await waitTarget(
    (url) => url.hostname === "tauri.localhost" && (url.pathname === "/" || url.pathname === "/index.html"),
    "settings target"
  );
  settingsClient = new CdpClient(settingsTarget.webSocketDebuggerUrl);
  await settingsClient.ready;
  for (let i = 0; i < 100; i += 1) {
    try {
      if (
        await settingsClient.evaluate(
          `document.readyState === "complete" && (document.body.innerText.includes("模型服务") || !!document.querySelector("[data-settings]"))`
        )
      ) {
        break;
      }
    } catch {
      /* loading */
    }
    await delay(150);
  }

  /* First session: create/show the capture overlay and connect to its CDP page. */
  const firstStart = await invokeOnSettings("start_capture", {});
  assert(firstStart && firstStart.ok === true, `start_capture 失败: ${JSON.stringify(firstStart)} ${tailLog()}`);
  const captureTarget = await waitTarget(
    (url) => url.hostname === "tauri.localhost" && url.pathname.endsWith("/capture.html") && url.searchParams.get("monitor") === "0",
    "capture.html?monitor=0 target",
    timeoutMs * 2
  );
  captureClient = new CdpClient(captureTarget.webSocketDebuggerUrl);
  await captureClient.ready;
  await captureClient.send("Runtime.enable");
  captureClient.on("Runtime.exceptionThrown", (event) => errorEvents.push(`exception: ${event.exceptionDetails?.text || "unknown"}`));
  captureClient.on("Runtime.consoleAPICalled", (event) => {
    if (event.type === "error") errorEvents.push(`console.error: ${JSON.stringify(event.args || [])}`);
  });
  await waitFor(
    "React capture mounted with frozen screenshot ready",
    `(() => {
      const s = window.__captureState;
      const img = document.querySelector('[data-testid="capture-shot"]');
      const root = document.querySelector('[data-testid="capture-root"]');
      return !!s && !!root && s.shotReady === true && s.closed === false && s.phase === "selecting" &&
        !!img && img.hidden === false && img.complete && img.naturalWidth > 0 && s.readyCount >= 1;
    })()`,
    timeoutMs * 2
  );
  const view = await evalJson(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`);
  let prev = await getCaptureState();
  assert(prev.monitor === 0, `overlay monitor 索引错误: ${prev.monitor}`);

  await check("A 初始会话：真实截图、透明文档、选择阶段无工具条", async () => {
    const info = await evalJson(`(() => {
      const bg = (el) => getComputedStyle(el).backgroundColor;
      const s = window.__captureState;
      const img = document.querySelector('[data-testid="capture-shot"]');
      const root = document.querySelector('[data-testid="capture-root"]');
      const bar = document.querySelector('[data-testid="capture-bar"]');
      const palette = document.querySelector('[data-testid="capture-palette"]');
      const mask = document.querySelector('[data-testid="capture-mask"]');
      const hint = document.querySelector('[data-testid="capture-hint"]');
      const error = document.querySelector('[data-testid="capture-error"]');
      const selection = document.querySelector('[data-testid="capture-selection"]');
      return {
        htmlBg: bg(document.documentElement), bodyBg: bg(document.body), rootBg: bg(root), rootClass: root.className,
        srcHead: (img.getAttribute("src") || "").slice(0, 24), natural: [img.naturalWidth, img.naturalHeight],
        rect: { left: img.getBoundingClientRect().left, top: img.getBoundingClientRect().top, width: img.getBoundingClientRect().width, height: img.getBoundingClientRect().height },
        barHidden: bar.hidden, paletteHidden: palette.hidden, maskHidden: mask.hidden,
        hintHidden: hint.hidden, hintText: hint.textContent, errorHidden: error.hidden,
        selectionHidden: selection.hidden, canvasHidden: document.querySelector('[data-testid="capture-annotations"]').hidden,
        phase: s.phase, monitor: s.monitor, readyCount: s.readyCount, view: [innerWidth, innerHeight, devicePixelRatio],
        font: getComputedStyle(root).fontFamily,
      };
    })()`);
    assert(/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(info.htmlBg), `html 背景不透明: ${info.htmlBg}`);
    assert(/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(info.bodyBg), `body 背景不透明: ${info.bodyBg}`);
    assert(/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(info.rootBg), `capture-root 背景不透明: ${info.rootBg}`);
    assert(info.srcHead.startsWith("data:image/"), `截图不是 data URL: ${info.srcHead}`);
    assert(info.natural[0] > 0 && info.natural[1] > 0 && info.rect.width > 0 && info.rect.height > 0, "截图未铺满视口");
    assert(Math.abs(info.rect.width - info.view[0]) <= 1 && Math.abs(info.rect.height - info.view[1]) <= 1, `截图未铺满视口: ${JSON.stringify(info.rect)} vs ${info.view}`);
    assert(info.barHidden === true && info.paletteHidden === true, "选择阶段不应显示工具条/属性栏");
    assert(info.selectionHidden === true && info.canvasHidden === true, "选择阶段不应显示选区/标注画布");
    assert(info.maskHidden === false && info.hintHidden === false && info.hintText.includes("点击窗口选择"), `选择阶段遮罩/提示异常: ${info.hintText}`);
    assert(info.errorHidden === true && info.phase === "selecting" && info.monitor === 0 && info.readyCount >= 1, `初始状态异常: ${JSON.stringify(info)}`);
    await shot("r2-capture-selecting.png");
  });

  let sessionAState;
  await check("B 真实拖拽创建选区、动作栏浮在选区外侧、尺寸标签与 8 锚点", async () => {
    sessionAState = await dragSelection(view);
    const s = sessionAState;
    const expectedW = Math.round((view.w * 0.52 - view.w * 0.2) * view.dpr);
    const expectedH = Math.round((view.h * 0.58 - view.h * 0.2) * view.dpr);
    assert(Math.abs(s.selection.width - expectedW) <= 3, `选区宽度偏差: ${s.selection.width} vs ${expectedW}`);
    assert(Math.abs(s.selection.height - expectedH) <= 3, `选区高度偏差: ${s.selection.height} vs ${expectedH}`);
    assert(s.selectionOwner === 0, `选区 owner 错误: ${s.selectionOwner}`);
    const info = await evalJson(`(() => {
      const s = window.__captureState;
      const bar = document.querySelector('[data-testid="capture-bar"]');
      const selection = document.querySelector('[data-testid="capture-selection"]');
      const size = document.querySelector('[data-testid="selection-size"]');
      const palette = document.querySelector('[data-testid="capture-palette"]');
      const b = bar.getBoundingClientRect();
      const handles = Array.from(selection.querySelectorAll('.selection-handle')).map(h => ({ dir: h.getAttribute('data-dir'), hidden: h.hidden, r: (() => { const x = h.getBoundingClientRect(); return { left: x.left, top: x.top, width: x.width, height: x.height }; })() }));
      const edges = Array.from(selection.querySelectorAll('.selection-edge')).map(e => ({ edge: e.getAttribute('data-edge'), hidden: e.hidden }));
      return {
        barHidden: bar.hidden, barRect: { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height },
        sizeHidden: size.hidden, sizeText: size.textContent.trim(), paletteHidden: palette.hidden,
        selectionHidden: selection.hidden, handles, edges, phase: s.phase, selection: s.selection, originX: s.originX, originY: s.originY, dpr: s.dpr, hint: document.querySelector('[data-testid="capture-hint"]').textContent,
      };
    })()`);
    assert(info.barHidden === false, "编辑阶段工具条未显示");
    assert(info.selectionHidden === false, "选区边框未显示");
    assert(info.paletteHidden === true, "未激活工具时属性栏不应显示");
    assert(info.sizeHidden === false && info.sizeText === `${s.selection.width} × ${s.selection.height}`, `尺寸标签错误: ${info.sizeText}`);
    assert(info.handles.length === 8 && info.handles.every((h) => h.hidden === false), `8 个锚点未全部显示: ${JSON.stringify(info.handles)}`);
    assert(info.edges.length === 4 && info.edges.every((e) => e.hidden === false), `选区四边未全部显示: ${JSON.stringify(info.edges)}`);
    const css = cssSelectionRect(s);
    const selLeft = css.left;
    const selTop = css.top;
    const selRight = css.left + css.width;
    const selBottom = css.top + css.height;
    const outside =
      info.barRect.top >= selBottom - 1 ||
      info.barRect.bottom <= selTop + 1 ||
      info.barRect.left >= selRight - 1 ||
      info.barRect.right <= selLeft + 1;
    assert(outside, `工具条遮挡选区: bar=${JSON.stringify(info.barRect)} selection=(${selLeft},${selTop},${selRight},${selBottom})`);
    assert(info.hint.includes("拖动选区移动"), `编辑阶段提示错误: ${info.hint}`);
    await shot("r2-capture-selection.png");
  });

  await check("C 真实移动选区与 8 锚点缩放（se / w / nw）", async () => {
    let s = await getCaptureState();
    const before = s.selection;
    const css = cssSelectionRect(s);
    const center = { x: css.left + css.width / 2, y: css.top + css.height / 2 };
    await mouseDrag(captureClient, center, { x: center.x + 30, y: center.y + 20 }, 4);
    const movedTarget = {
      x: before.x + Math.round(30 * s.dpr),
      y: before.y + Math.round(20 * s.dpr),
      width: before.width,
      height: before.height,
    };
    await waitFor(
      "selection moved",
      `(() => { const x = window.__captureState.selection; return Math.abs(x.x - ${movedTarget.x}) <= 4 && Math.abs(x.y - ${movedTarget.y}) <= 4 && x.width === ${before.width} && x.height === ${before.height}; })()`
    );
    s = await getCaptureState();
    assert(s.phase === "editing" && s.selectionOwner === 0, "移动后应保持编辑阶段");
    const barVisible = await captureClient.evaluate(`document.querySelector('[data-testid="capture-bar"]').hidden === false`);
    assert(barVisible === true, "移动结束后工具条未恢复");
    // Handles animate their transform for 120ms after the selection moves;
    // wait for their visual hit boxes to settle before reading them.
    await delay(220);

    /* se handle: grow width/height */
    const se = centerOf(await evalJson(`(() => { const r = document.querySelector('.selection-handle[data-dir="se"]').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`));
    const beforeSe = s.selection;
    await mouseDrag(captureClient, se, { x: se.x + 40, y: se.y + 30 }, 4);
    const expectSe = { width: beforeSe.width + Math.round(40 * s.dpr), height: beforeSe.height + Math.round(30 * s.dpr), x: beforeSe.x, y: beforeSe.y };
    await waitFor(
      "se handle grew the selection",
      `(() => { const x = window.__captureState.selection; return Math.abs(x.width - ${expectSe.width}) <= 4 && Math.abs(x.height - ${expectSe.height}) <= 4 && x.x === ${expectSe.x} && x.y === ${expectSe.y}; })()`
    );

    /* w handle: shrink width from the west side, x moves right */
    await delay(220);
    s = await getCaptureState();
    const w = centerOf(await evalJson(`(() => { const r = document.querySelector('.selection-handle[data-dir="w"]').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`));
    const beforeW = s.selection;
    await mouseDrag(captureClient, w, { x: w.x + 30, y: w.y }, 4);
    const deltaW = Math.round(30 * s.dpr);
    await waitFor(
      "w handle moved the left edge while keeping the right edge",
      `(() => { const x = window.__captureState.selection; return Math.abs(x.x - ${beforeW.x + deltaW}) <= 4 && Math.abs(x.width - ${beforeW.width - deltaW}) <= 4 && x.height === ${beforeW.height}; })()`
    );

    /* nw handle: move top-left corner outward */
    await delay(220);
    s = await getCaptureState();
    const nw = centerOf(await evalJson(`(() => { const r = document.querySelector('.selection-handle[data-dir="nw"]').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`));
    const beforeNw = s.selection;
    await mouseDrag(captureClient, nw, { x: nw.x - 15, y: nw.y - 10 }, 4);
    await waitFor(
      "nw handle grew the selection from the top-left",
      `(() => { const x = window.__captureState.selection; return Math.abs(x.x - ${beforeNw.x - Math.round(15 * s.dpr)}) <= 4 && Math.abs(x.y - ${beforeNw.y - Math.round(10 * s.dpr)}) <= 4 && Math.abs((x.width + x.x) - (${beforeNw.width} + ${beforeNw.x})) <= 4 && Math.abs((x.height + x.y) - (${beforeNw.height} + ${beforeNw.y})) <= 4; })()`
    );
    const finalState = await getCaptureState();
    assert(finalState.phase === "editing" && finalState.selection.width >= 8 && finalState.selection.height >= 8, "缩放后选区异常");
    assert(await captureClient.evaluate(`document.querySelector('[data-testid="capture-bar"]').hidden === false`), "缩放后工具条未恢复");
  });

  await check("D 默认工具栏顺序、属性栏分组与真实选项控件", async () => {
    const order = await evalJson(`(() => {
      const bar = document.querySelector('[data-testid="capture-bar"]');
      const items = Array.from(bar.querySelectorAll('#capture-bar-items button[data-action], #capture-bar-items button[data-tool]')).map(n => n.getAttribute('data-tool') || n.getAttribute('data-skill-id') || n.getAttribute('data-action'));
      const fixed = ['capture-undo', 'capture-redo'].map(id => !!document.getElementById(id)).concat(!!bar.querySelector('[data-action="cancel"]'), !!bar.querySelector('[data-action="confirm"]'));
      const last = bar.lastElementChild;
      return { items, fixed, lastAction: last ? last.getAttribute('data-action') : null, presetHidden: document.getElementById('capture-preset').hidden, undoDisabled: document.getElementById('capture-undo').disabled, redoDisabled: document.getElementById('capture-redo').disabled };
    })()`);
    assert(
      JSON.stringify(order.items) ===
        JSON.stringify(["pin", "shape", "arrow", "pen", "text", "number", "mosaic", "ocr", "translate", "explain", "longshot"]),
      `默认工具栏顺序错误: ${JSON.stringify(order.items)}`
    );
    assert(order.fixed.every(Boolean) && order.lastAction === "confirm", `固定按钮/确认最右异常: ${JSON.stringify(order)}`);
    assert(order.presetHidden === true, "未预置技能时 preset 按钮应隐藏");
    assert(order.undoDisabled === true && order.redoDisabled === true, "初始 undo/redo 应为 disabled");

    await clickTestId("capture-tool-shape");
    await waitFor("shape tool active + palette visible", `(() => { const s = window.__captureState; const p = document.querySelector('[data-testid="capture-palette"]'); return s.tool === 'shape' && p && p.hidden === false; })()`);
    const shape = await evalJson(`(() => {
      const p = document.querySelector('[data-testid="capture-palette"]');
      const b = document.querySelector('[data-testid="capture-bar"]').getBoundingClientRect();
      const pr = p.getBoundingClientRect();
      return { groups: Array.from(p.children).map(n => n.id), shapeButtons: Array.from(p.querySelectorAll('[data-shape]')).map(n => n.getAttribute('data-shape')), fillButtons: Array.from(p.querySelectorAll('[data-fill]')).map(n => n.getAttribute('data-fill')), palette: { left: pr.left, top: pr.top, bottom: pr.bottom, width: pr.width, height: pr.height }, bar: { left: b.left, top: b.top, bottom: b.bottom, width: b.width, height: b.height }, activeToolPressed: document.querySelector('[data-testid="capture-tool-shape"]').getAttribute('aria-pressed') };
    })()`);
    assert(JSON.stringify(shape.groups) === JSON.stringify(["palette-shapes", "palette-fill", "palette-width-group", "palette-color-group"]), `形状属性栏分组错误: ${JSON.stringify(shape.groups)}`);
    assert(JSON.stringify(shape.shapeButtons) === JSON.stringify(["rect", "circle", "line"]), `形状子模式错误: ${JSON.stringify(shape.shapeButtons)}`);
    assert(JSON.stringify(shape.fillButtons) === JSON.stringify(["outline", "fill"]), `填充子模式错误: ${JSON.stringify(shape.fillButtons)}`);
    assert(shape.activeToolPressed === "true", "激活工具缺少 aria-pressed=true");
    /* The palette floats below the bar by default (or above when it fits there only). */
    const barAndPalette = [shape.bar, shape.palette];
    assert(
      shape.palette.top >= shape.bar.bottom - 1 || shape.palette.bottom <= shape.bar.top + 1 || (shape.bar.width > view.w - 24 || shape.palette.width > view.w - 24),
      `属性栏与工具条重叠: bar=${JSON.stringify(barAndPalette[0])} palette=${JSON.stringify(barAndPalette[1])}`
    );
    /* Left-aligned to the bar, clamped inside the viewport (may shift left only when the bar is near the right edge). */
    assert(shape.palette.left >= 9 && shape.palette.left <= shape.bar.left + 3, `属性栏未与工具条左对齐/夹紧: palette=${shape.palette.left} bar=${shape.bar.left}`);

    await clickSelector('[data-shape="circle"]');
    await waitFor("shape mode circle", `window.__captureEditor.getOptions().shapeMode === 'circle'`);
    await clickSelector('[data-shape="line"]');
    await waitFor("shape mode line", `window.__captureEditor.getOptions().shapeMode === 'line'`);
    assert((await paletteState()).groups.includes("palette-fill") === false, "直线模式应隐藏填充组");
    await clickSelector('[data-shape="rect"]');
    await clickSelector('[data-fill="fill"]');
    await waitFor("fill mode fill", `window.__captureEditor.getOptions().fill === 'fill'`);
    assert((await setRange("#palette-width", 9)) === true, "设置粗细滑块失败");
    await waitFor("width option = 9", `window.__captureEditor.getOptions().width === 9 && window.__captureState.options.width === 9`);
    assert((await captureClient.evaluate(`document.getElementById('palette-width-value').textContent`)) === "9 px", "粗细数值标签错误");

    await clickTestId("palette-color-button");
    await waitFor("preset colour popover", `!!document.querySelector('[data-testid="palette-color-popover"]')`);
    const presetInfo = await evalJson(`(() => { const p = document.querySelector('[data-testid="palette-color-popover"]'); const r = p.getBoundingClientRect(); return { count: p.querySelectorAll('.palette-color').length, r: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, viewport: [innerWidth, innerHeight] }; })()`);
    assert(presetInfo.count === 10, `预设颜色数量错误: ${presetInfo.count}`);
    assert(presetInfo.r.left >= 0 && presetInfo.r.top >= 0 && presetInfo.r.right <= presetInfo.viewport[0] + 1 && presetInfo.r.bottom <= presetInfo.viewport[1] + 1, `颜色弹层超出视口: ${JSON.stringify(presetInfo)}`);
    await clickSelector('[data-color="#2196f3"]');
    await waitFor("preset colour applied", `window.__captureEditor.getOptions().color === '#2196f3' && window.__captureState.options.color === '#2196f3'`);
    assert((await captureClient.evaluate(`!document.querySelector('[data-testid="palette-color-popover"]')`)) === true, "选色后弹层未关闭");

    await clickTestId("palette-color-button");
    await waitFor("preset colour popover re-opened", `!!document.querySelector('[data-testid="palette-color-popover"]')`);
    await clickTestId("palette-color-custom");
    await waitFor("custom colour panel", `!!document.querySelector('[data-testid="palette-custom-color"]') && !document.querySelector('[data-testid="palette-color-popover"]')`);
    const custom = await evalJson(`(() => {
      const p = document.querySelector('[data-testid="palette-custom-color"]');
      return { hsv: !!p.querySelector('#palette-hsv'), hue: !!p.querySelector('#palette-hue'), inputs: p.querySelectorAll('input[type="number"]').length, r: document.getElementById('palette-rgb-r').value, g: document.getElementById('palette-rgb-g').value, b: document.getElementById('palette-rgb-b').value, eyedropper: !!document.querySelector('[data-testid="palette-eyedropper"]') };
    })()`);
    assert(custom.hsv && custom.hue && custom.inputs === 3 && custom.eyedropper, `自定义颜色面板结构错误: ${JSON.stringify(custom)}`);
    assert(custom.r === "33" && custom.g === "150" && custom.b === "243", `RGB 初始值错误: ${JSON.stringify(custom)}`);
    assert((await setNumberInput("#palette-rgb-r", 10)) === true, "设置 RGB 输入失败");
    await waitFor("RGB edit applied", `window.__captureEditor.getOptions().color === '#0a96f3'`);
    /* restore the QQ blue for the annotation drawn in E */
    await clickTestId("palette-color-button");
    await waitFor("preset popover from custom", `!!document.querySelector('[data-testid="palette-color-popover"]')`);
    await clickSelector('[data-color="#2196f3"]');
    await waitFor("blue restored", `window.__captureEditor.getOptions().color === '#2196f3' && window.__captureState.tool === 'shape'`);
    await shot("r2-capture-palette.png");
  });

  let annotationDrag = null;
  await check("E 真实画布绘制填充圆形、撤回/重做、吸色器取色", async () => {
    const s = await getCaptureState();
    const css = cssSelectionRect(s);
    const from = { x: css.left + css.width * 0.3, y: css.top + css.height * 0.34 };
    const to = { x: css.left + css.width * 0.62, y: css.top + css.height * 0.68 };
    annotationDrag = { from, to };
    await mouseDrag(captureClient, from, to, 6);
    await waitFor(
      "annotation committed (undo enabled)",
      `document.querySelector('[data-testid="capture-undo"]').disabled === false && window.__captureEditor.hasAnnotations() === true`
    );
    const ann = await evalJson(`(() => { const list = window.__captureEditor.getAnnotations(); const last = list[list.length - 1]; return { count: list.length, type: last.type, fill: last.fill, color: last.color, canvasHidden: document.querySelector('[data-testid="capture-annotations"]').hidden, undoDisabled: document.querySelector('[data-testid="capture-undo"]').disabled, redoDisabled: document.querySelector('[data-testid="capture-redo"]').disabled }; })()`);
    assert(ann.count === 1 && (ann.type === "circle" || ann.type === "ellipse" || ann.type === "rect"), `标注未记录: ${JSON.stringify(ann)}`);
    assert(ann.fill === "fill" && ann.color === "#2196f3", `标注属性错误: ${JSON.stringify(ann)}`);
    assert(ann.canvasHidden === false && ann.undoDisabled === false && ann.redoDisabled === true, `历史按钮状态错误: ${JSON.stringify(ann)}`);

    await clickTestId("capture-undo");
    await waitFor("undo removes annotation", `window.__captureEditor.hasAnnotations() === false && document.querySelector('[data-testid="capture-redo"]').disabled === false && document.querySelector('[data-testid="capture-undo"]').disabled === true`);
    await clickTestId("capture-redo");
    await waitFor("redo restores annotation", `window.__captureEditor.hasAnnotations() === true && document.querySelector('[data-testid="capture-undo"]').disabled === false`);
    await shot("r2-capture-annotated.png");

    /* Eyedropper: enter picking, click the frozen screenshot outside the annotation */
    await clickTestId("palette-color-button");
    await waitFor("preset popover for eyedropper", `!!document.querySelector('[data-testid="palette-color-popover"]')`);
    await clickTestId("palette-color-custom");
    await waitFor("custom panel for eyedropper", `!!document.querySelector('[data-testid="palette-custom-color"]')`);
    await clickTestId("palette-eyedropper");
    await waitFor("eyedropper picking mode", `window.__captureState.pickingColor === true && document.body.classList.contains('picking-color') && !document.querySelector('[data-testid="palette-custom-color"]')`);
    const samplePoint = { x: css.left + css.width * 0.14, y: css.top + css.height * 0.16 };
    await mouseClick(captureClient, samplePoint);
    await waitFor(
      "eyedropper sampled and applied a colour",
      `(() => { const s = window.__captureState; const t = document.querySelector('[data-testid="capture-toast"]'); return s.pickingColor === false && /^#[0-9a-f]{6}$/.test(s.options.color) && t && t.hidden === false && t.textContent.includes('已吸取颜色') && t.getAttribute('data-tone') === 'success'; })()`
    );
  });

  await check("F Esc 阶梯：关弹层 → 退出工具 → 取消截图（capture_close 清空会话）", async () => {
    await clickTestId("palette-color-button");
    await waitFor("colour popover open before Esc ladder", `!!document.querySelector('[data-testid="palette-color-popover"]')`);
    await documentKey("Escape");
    await waitFor("Esc #1 closes only the colour popover", `!document.querySelector('[data-testid="palette-color-popover"]') && window.__captureState.tool === 'shape' && document.querySelector('[data-testid="capture-palette"]').hidden === false`);
    await documentKey("Escape");
    await waitFor("Esc #2 leaves the tool but keeps the capture", `window.__captureState.tool === null && window.__captureState.closed === false && document.querySelector('[data-testid="capture-palette"]').hidden === true && document.querySelector('[data-testid="capture-bar"]').hidden === false`);
    assert(await captureClient.evaluate(`window.__captureEditor.hasAnnotations() === true`), "退出工具不应丢弃已有标注");
    await documentKey("Escape");
    await waitFor("Esc #3 cancels the capture", `window.__captureState.closed === true && document.querySelector('[data-testid="capture-root"]').classList.contains('is-closed')`);
    await waitSessionClosed("Esc cancel");
    prev = await getCaptureState();
  });

  await check("G 再次 armed 复用窗口：generation/armedCount/readyCount 递增、选区标注重置", async () => {
    const before = prev;
    const next = await armSession(before, "re-arm 1");
    assert(next.generation > before.generation, "generation 未递增");
    assert(next.armedCount > before.armedCount, "armedCount 未递增（capture-armed 未收到）");
    assert(next.readyCount > before.readyCount, "readyCount 未递增（capture_ready 未再次上报）");
    assert(next.phase === "selecting" && next.selection === null && next.tool === null, "重复会话未重置选区/工具");
    assert(next.closed === false && next.busy === false, "重复会话状态未重置");
    prev = next;
  });

  await check("H 钉在桌面：带标注导出、pin 窗口真实图片包含标注像素、关闭 pin 不退出流程", async () => {
    const session = await dragSelection(view, [0.24, 0.24], [0.56, 0.62]);
    const css = cssSelectionRect(session);
    await clickTestId("capture-tool-shape");
    await waitFor("shape tool for pin", `window.__captureState.tool === 'shape'`);
    await clickSelector('[data-shape="circle"]');
    await clickSelector('[data-fill="fill"]');
    await clickTestId("palette-color-button");
    await waitFor("preset popover for pin", `!!document.querySelector('[data-testid="palette-color-popover"]')`);
    await clickSelector('[data-color="#2196f3"]');
    await waitFor("blue + fill for pin annotation", `window.__captureEditor.getOptions().color === '#2196f3' && window.__captureEditor.getOptions().fill === 'fill' && window.__captureEditor.getOptions().shapeMode === 'circle'`);
    const from = { x: css.left + css.width * 0.28, y: css.top + css.height * 0.3 };
    const to = { x: css.left + css.width * 0.66, y: css.top + css.height * 0.7 };
    await mouseDrag(captureClient, from, to, 6);
    await waitFor("pin annotation committed", `window.__captureEditor.hasAnnotations() === true && document.querySelector('[data-testid="capture-undo"]').disabled === false`);
    const sessionBeforePin = await getCaptureState();
    await clickTestId("capture-action-pin");
    await waitFor("capture closed after capture_pin ok", `window.__captureState.closed === true`);
    const pinTarget = await waitTarget((url) => url.hostname === "tauri.localhost" && url.pathname.endsWith("/pin.html"), "pin target", timeoutMs * 2);
    pinClient = new CdpClient(pinTarget.webSocketDebuggerUrl);
    await pinClient.ready;
    await pinClient.send("Runtime.enable");
    pinClient.on("Runtime.exceptionThrown", (event) => pinErrorEvents.push(`exception: ${event.exceptionDetails?.text || "unknown"}`));
    pinClient.on("Runtime.consoleAPICalled", (event) => {
      if (event.type === "error") pinErrorEvents.push(`console.error: ${JSON.stringify(event.args || [])}`);
    });
    const pinEnd = Date.now() + timeoutMs * 2;
    let pinLoaded = false;
    while (Date.now() < pinEnd) {
      ensureAlive();
      try {
        pinLoaded = await pinClient.evaluate(`(() => { const i = document.querySelector('[data-testid="pin-image"]'); return !!document.querySelector('[data-testid="pin-root"]') && !!i && i.complete && i.naturalWidth > 0; })()`);
        if (pinLoaded) break;
      } catch {
        /* pin page loading */
      }
      await delay(120);
    }
    assert(pinLoaded === true, `pin 窗口图片未加载${tailLog() ? `\n${tailLog()}` : ""}`);
    const pinInfo = await pinEvalJson(`(() => { const i = document.querySelector('[data-testid="pin-image"]'); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const sel = ${JSON.stringify(sessionBeforePin.selection)}; const sampleCss = { x: (${from.x} + ${to.x}) / 2, y: (${from.y} + ${to.y}) / 2 }; const selLeftCss = (sel.x - ${sessionBeforePin.originX}) / ${sessionBeforePin.dpr}; const selTopCss = (sel.y - ${sessionBeforePin.originY}) / ${sessionBeforePin.dpr}; const selWCss = sel.width / ${sessionBeforePin.dpr}; const selHCss = sel.height / ${sessionBeforePin.dpr}; const px = Math.max(0, Math.min(i.naturalWidth - 1, Math.round((sampleCss.x - selLeftCss) * i.naturalWidth / selWCss))); const py = Math.max(0, Math.min(i.naturalHeight - 1, Math.round((sampleCss.y - selTopCss) * i.naturalHeight / selHCss))); const data = x.getImageData(px, py, 1, 1).data; return { natural: [i.naturalWidth, i.naturalHeight], display: [i.getBoundingClientRect().width, i.getBoundingClientRect().height], pixel: [data[0], data[1], data[2], data[3]], sample: [px, py], root: !!document.querySelector('[data-testid="pin-root"]') }; })()`);
    assert(pinInfo.root === true && pinInfo.natural[0] > 0 && pinInfo.natural[1] > 0, `pin 图片无效: ${JSON.stringify(pinInfo)}`);
    assert(
      Math.abs(pinInfo.natural[0] - sessionBeforePin.selection.width) <= 2 &&
        Math.abs(pinInfo.natural[1] - sessionBeforePin.selection.height) <= 2,
      `pin 图片尺寸与选区物理尺寸不一致: ${JSON.stringify(pinInfo.natural)} vs ${JSON.stringify(sessionBeforePin.selection)}`
    );
    const [pr, pg, pb, pa] = pinInfo.pixel;
    assert(pa === 255 && pb > 170 && pb > pr + 80 && pg > 90, `pin 导出图片未包含蓝色填充标注（采样像素 ${JSON.stringify(pinInfo.pixel)} @ ${JSON.stringify(pinInfo.sample)}）`);
    await delay(200);
    const closedOk = await pinClient.evaluate(`(() => { const el = document.querySelector('[data-testid="pin-close"]'); if (!el) return false; el.click(); return true; })()`);
    assert(closedOk === true, "无法点击 pin 关闭按钮");
    try { pinClient.close(); } catch { /* ignore */ }
    pinClient = null;
    await waitNoTarget((url) => url.pathname.endsWith("/pin.html"), "pin target");
    assert(pinErrorEvents.length === 0, `pin 页面错误: ${pinErrorEvents.slice(0, 3).join(" | ")}`);
    await waitSessionClosed("pin");
    prev = await getCaptureState();
  });

  await check("I 确认（复制）：带标注 capture_copy 导出、会话关闭且无错误提示", async () => {
    await armSession(prev, "re-arm for copy");
    await dragSelection(view, [0.26, 0.26], [0.58, 0.64]);
    await clickTestId("capture-tool-arrow");
    await waitFor("arrow tool active for copy", `window.__captureState.tool === 'arrow'`);
    const css = cssSelectionRect(await getCaptureState());
    await mouseDrag(captureClient, { x: css.left + css.width * 0.25, y: css.top + css.height * 0.3 }, { x: css.left + css.width * 0.72, y: css.top + css.height * 0.68 }, 6);
    await waitFor("arrow annotation committed for copy", `window.__captureEditor.hasAnnotations() === true && document.querySelector('[data-testid="capture-undo"]').disabled === false`);
    const confirmEnabled = await captureClient.evaluate(`!document.querySelector('[data-testid="capture-confirm"]').disabled`);
    assert(confirmEnabled === true, "确认按钮应可用");
    await clickTestId("capture-confirm");
    await waitFor("copy finished (busy cleared) without error toast", `(() => { const s = window.__captureState; const t = document.querySelector('[data-testid="capture-toast"]'); return s.busy === false && (!t || t.hidden === true); })()`);
    await waitSessionClosed("confirm copy");
    prev = await getCaptureState();
  });

  await check("J 取消按钮：capture_close 隐藏并清空会话；之后仍可再次 armed", async () => {
    await armSession(prev, "re-arm for cancel button");
    await dragSelection(view, [0.28, 0.28], [0.5, 0.54]);
    await clickTestId("capture-cancel");
    await waitFor("cancel button closed the overlay state", `window.__captureState.closed === true`);
    await waitSessionClosed("cancel button");
    prev = await getCaptureState();
    const reused = await armSession(prev, "re-arm after cancel");
    assert(reused.closed === false && reused.shotReady === true, "取消后无法再次 armed");
    prev = reused;
  });

  await check("K 长截图：longshot_start 进入 live 模式，取消事件恢复选区、工具条与冻结截图", async () => {
    const session = await dragSelection(view, [0.3, 0.3], [0.6, 0.62]);
    await clickTestId("capture-action-longshot");
    await waitFor(
      "longshot live mode entered after longshot_start",
      `(() => { const s = window.__captureState; const bar = document.querySelector('[data-testid="capture-bar"]'); return s.longshotActive === true && s.longshotLegacy === false && s.busy === false && bar.hidden === true && document.body.classList.contains('is-longshot-live'); })()`,
      timeoutMs * 2
    );
    const live = await evalJson(`(() => { const s = window.__captureState; const shot = document.querySelector('[data-testid="capture-shot"]'); const sel = document.querySelector('[data-testid="capture-selection"]'); const mask = document.querySelector('[data-testid="capture-mask"]'); return { shotDisplay: getComputedStyle(shot).display, selectionHidden: sel.hidden, maskHidden: mask.hidden, barHidden: document.querySelector('[data-testid="capture-bar"]').hidden, selection: s.selection, phase: s.phase }; })()`);
    assert(live.shotDisplay === "none", `live 模式冻结截图应隐藏: ${live.shotDisplay}`);
    assert(live.selectionHidden === false && live.maskHidden === false, "live 模式应保留选区边框与外侧遮罩");
    assert(live.barHidden === true && live.selection.width === session.selection.width && live.selection.height === session.selection.height, `live 模式状态异常: ${JSON.stringify(live)}`);
    const cancelResult = await invokeOnSettings("longshot_cancel", {});
    assert(cancelResult && cancelResult.ok === true, `longshot_cancel 失败: ${JSON.stringify(cancelResult)}`);
    await waitFor(
      "longshot-cancelled restores frozen UI + bar + selection",
      `(() => { const s = window.__captureState; const bar = document.querySelector('[data-testid="capture-bar"]'); const shot = document.querySelector('[data-testid="capture-shot"]'); const t = document.querySelector('[data-testid="capture-toast"]'); return s.longshotActive === false && s.phase === 'editing' && bar.hidden === false && getComputedStyle(shot).display !== 'none' && !document.body.classList.contains('is-longshot-live') && !!t && t.hidden === false && t.textContent.includes('已取消长截图'); })()`,
      timeoutMs * 2
    );
    const restored = await getCaptureState();
    assert(restored.selection.x === session.selection.x && restored.selection.y === session.selection.y && restored.selection.width === session.selection.width && restored.selection.height === session.selection.height, "取消长截图后选区发生变化");
    await shot("r2-capture-longshot-restored.png");
  });

  await check("M 截图 AI 技能：结果面板居中打开，并可在面板内切换图片技能复用截图", async () => {
    const beforeClick = await evalJson(`(() => { const s = window.__captureState; const b = document.querySelector('[data-testid="capture-action-translate"]'); return { phase: s.phase, busy: s.busy, longshot: s.longshotActive, closed: s.closed, selection: s.selection, buttonDisabled: b?.disabled, barHidden: document.querySelector('[data-testid="capture-bar"]')?.hidden }; })()`);
    assert(beforeClick.buttonDisabled === false && beforeClick.phase === "editing" && beforeClick.busy === false && beforeClick.barHidden === false, `点击翻译前截图状态不可交互: ${JSON.stringify(beforeClick)}`);
    // captureState.selection is in physical virtual-screen pixels; the AI
    // panel's window centre must match the centre of that selection.
    const expected = {
      x: beforeClick.selection.x + beforeClick.selection.width / 2,
      y: beforeClick.selection.y + beforeClick.selection.height / 2,
    };
    await clickTestId("capture-action-translate");
    const pickerTarget = await waitTarget(
      (url) => url.hostname === "tauri.localhost" && url.pathname === "/picker.html" && url.search === "",
      "picker target for screenshot AI skill",
      timeoutMs * 2
    );
    const pickerClient = new CdpClient(pickerTarget.webSocketDebuggerUrl);
    await pickerClient.ready;
    let bounds = null;
    try {
      const end = Date.now() + timeoutMs * 2;
      while (Date.now() < end) {
        try {
          bounds = JSON.parse(await pickerClient.evaluate(`(async () => { const w = window.__TAURI__.window.getCurrentWindow(); const p = await w.outerPosition(); const s = await w.outerSize(); return JSON.stringify({ visible: await w.isVisible(), x: p.x, y: p.y, width: s.width, height: s.height, panel: document.querySelector('[data-testid="picker-panel"]')?.hidden === false, title: document.querySelector('[data-testid="picker-panel-title"]')?.textContent || "" }); })()`));
        } catch { /* page still loading */ }
        if (
          bounds &&
          bounds.visible &&
          bounds.panel &&
          bounds.width > 0 &&
          bounds.height > 0 &&
          Math.abs(bounds.x + bounds.width / 2 - expected.x) <= 8 &&
          Math.abs(bounds.y + bounds.height / 2 - expected.y) <= 8
        ) {
          break;
        }
        await delay(100);
      }
      assert(bounds && bounds.visible && bounds.panel, `截图 AI 面板未打开: ${JSON.stringify(bounds)}\n${tailLog()}`);
      const actual = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      assert(Math.abs(actual.x - expected.x) <= 8 && Math.abs(actual.y - expected.y) <= 8, `截图 AI 面板未居中于选区: expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)} bounds=${JSON.stringify(bounds)}\n${tailLog()}`);
      // Quick-switch the already captured screenshot from translate to OCR.
      await pickerClient.evaluate(`(() => { const b = document.querySelector('[data-testid="picker-skill-switch"]'); if (!b) throw new Error("missing skill switch trigger"); b.click(); return true; })()`);
      const bloomEnd = Date.now() + 8000;
      let bloom = null;
      while (Date.now() < bloomEnd) {
        try {
          bloom = JSON.parse(await pickerClient.evaluate(`(() => { const m = document.querySelector('[data-testid="picker-skill-bloom"]'); if (!m) return JSON.stringify(null); const opts = Array.from(m.querySelectorAll('[data-testid^="picker-skill-option-"]')); return JSON.stringify({ ids: opts.map((o) => o.dataset.skillSwitchOption), active: opts.find((o) => o.getAttribute('aria-checked') === 'true')?.dataset.skillSwitchOption, iconOnly: opts.every((o) => o.textContent.trim() === '' && !!o.querySelector('svg')), kinds: opts.map((o) => o.dataset.skillKind), animation: getComputedStyle(opts[0]).animationName }); })()`));
        } catch { /* page busy */ }
        if (bloom && bloom.ids.length) break;
        await delay(80);
      }
      await delay(720);
      bloom = JSON.parse(await pickerClient.evaluate(`(() => { const m = document.querySelector('[data-testid="picker-skill-bloom"]'); const opts = Array.from(m.querySelectorAll('[data-testid^="picker-skill-option-"]')); return JSON.stringify({ ids: opts.map((o) => o.dataset.skillSwitchOption), active: opts.find((o) => o.getAttribute('aria-checked') === 'true')?.dataset.skillSwitchOption, iconOnly: opts.every((o) => o.textContent.trim() === '' && !!o.querySelector('svg')), kinds: opts.map((o) => o.dataset.skillKind), animation: getComputedStyle(opts[0]).animationName, positions: opts.map((o) => { const r = o.getBoundingClientRect(); return Math.round(r.x) + "," + Math.round(r.y); }) }); })()`));
      assert(JSON.stringify(bloom.ids) === JSON.stringify(["ocr", "translate", "explain"]), `截图面板技能选项不是已启用的图片 AI 技能: ${JSON.stringify(bloom.ids)}`);
      assert(bloom.active === "translate" && bloom.iconOnly === true && bloom.kinds.every((kind) => kind === "image"), `截图技能选项不是纯图标图片技能: ${JSON.stringify(bloom)}`);
      assert(bloom.animation.includes("pk-skill-bloom-in") && new Set(bloom.positions).size === 3, `截图技能快切缺少绽放动画或位置重叠: ${JSON.stringify(bloom)}`);
      await pickerClient.evaluate(`(() => { const o = document.querySelector('[data-testid="picker-skill-option-ocr"]'); if (!o) throw new Error("missing OCR option"); o.click(); return true; })()`);
      const ocrEnd = Date.now() + 15000;
      let switched = null;
      while (Date.now() < ocrEnd) {
        try {
          switched = JSON.parse(await pickerClient.evaluate(`(() => { const body = document.querySelector('[data-testid="picker-body"]'); const result = document.querySelector('[data-testid="picker-result"]'); return JSON.stringify({ title: document.querySelector('[data-testid="picker-panel-title"]')?.textContent || "", state: body?.dataset.state || "", text: result?.textContent?.trim() || "", error: document.querySelector('[data-testid="picker-error"]')?.textContent || "", open: document.querySelector('[data-testid="picker-skill-bloom"]') === null }); })()`));
        } catch { /* page busy */ }
        if (switched && switched.title === "提取文字" && switched.state === "ready" && switched.text.length > 0) break;
        await delay(120);
      }
      assert(switched && switched.title === "提取文字" && switched.state === "ready" && switched.text.length > 0 && switched.open, `截图切换为 OCR 失败: ${JSON.stringify(switched)}\n${tailLog()}`);
    } finally {
      pickerClient.close();
      await invokeOnSettings("picker_close", {});
    }
  });

  await check("L capture 页面无未捕获异常 / console.error", async () => {
    assert(errorEvents.length === 0, errorEvents.slice(0, 6).join(" | "));
  });
}

main()
  .catch((error) => {
    checks.push({ name: "测试脚本执行", ok: false, message: String(error?.stack || error) });
    console.error(String(error?.stack || error));
    if (tailLog()) console.error(tailLog());
  })
  .finally(async () => {
    const failed = checks.filter((entry) => !entry.ok);
    console.log("\n=== R2 P5 CAPTURE E2E SUMMARY ===");
    for (const entry of failed) console.log(` - ${entry.name}: ${entry.message}`);
    console.log(`${checks.length - failed.length}/${checks.length} 项通过`);
    try { pinClient?.close(); } catch { /* ignore */ }
    try { captureClient?.close(); } catch { /* ignore */ }
    try { settingsClient?.close(); } catch { /* ignore */ }
    if (app && app.exitCode === null && app.signalCode === null) {
      await new Promise((resolve) => {
        const killer = spawn("taskkill", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        killer.once("exit", resolve);
        killer.once("error", resolve);
      });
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
