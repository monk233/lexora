#!/usr/bin/env node
/** R2 P2 pin real-application gate (real Tauri IPC, real screenshot crop, real canvas). */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CdpClient, delay } from "./lib/cdp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const exe = path.resolve(process.env.LEXORA_E2E_EXE || path.join(root, "src-tauri", "target", "debug", "lexora.exe"));
const cdpPort = Number(process.env.LEXORA_CDP_PORT || 9342);
const timeoutMs = Math.max(5000, Number(process.env.LEXORA_E2E_TIMEOUT_MS || 20000));
const checks = [];
let app;
let dataDir = "";
let settingsClient;
let pinClient;
let errorEvents = [];

const assert = (ok, message) => { if (!ok) throw new Error(message); };
async function check(name, fn) {
  try { await fn(); checks.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { checks.push({ name, ok: false, message: String(error?.message || error) }); console.log(`FAIL  ${name}: ${error?.message || error}`); }
}
const getFreePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    server.close((error) => (error ? reject(error) : resolve(port)));
  });
});
const assertPortFree = (port) => new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(port, "127.0.0.1", () => server.close(() => resolve()));
});
const tailLog = () => { try { return readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").split(/\r?\n/).slice(-12).join("\n"); } catch { return ""; } };
const ensureAlive = () => { if (app && app.exitCode !== null) throw new Error(`lexora.exe 提前退出 (${app.exitCode})${tailLog()}`); };
async function waitTarget(predicate, description, timeout = timeoutMs * 2) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    ensureAlive();
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const targets = await response.json();
      const found = targets.find((item) => {
        try { return predicate(new URL(item.url)); } catch { return false; }
      });
      if (found) return found;
    } catch { /* port not ready */ }
    await delay(200);
  }
  throw new Error(`等待 ${description} 超时${tailLog() ? `\n${tailLog()}` : ""}`);
}
async function waitFor(description, expression, timeout = timeoutMs) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    ensureAlive();
    try {
      last = await pinClient.evaluate(expression);
      if (last) return last;
    } catch (error) { last = error.message; }
    await delay(80);
  }
  throw new Error(`等待超时：${description}（last=${JSON.stringify(last)}）`);
}
const click = async (testId) => {
  const ok = await pinClient.evaluate(`(() => { const el = document.querySelector('[data-testid="${testId}"]'); if (!el) return false; el.click(); return !el.disabled; })()`);
  assert(ok === true, `无法点击 ${testId}`);
};
const evalJson = async (expr) => JSON.parse(await pinClient.evaluate(`JSON.stringify(${expr})`));
async function shot(name) {
  try {
    const directory = path.join(root, ".tmp-ui");
    mkdirSync(directory, { recursive: true });
    const result = await pinClient.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    writeFileSync(path.join(directory, name), Buffer.from(result.data, "base64"));
  } catch { /* screenshots are evidence only */ }
}
const setRange = async (testId, value) => pinClient.evaluate(`(() => { const el = document.querySelector('[data-testid="${testId}"]'); if (!el) return false; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);

async function main() {
  assert(existsSync(exe), `找不到 ${exe}；先运行 npm run build:e2e`);
  await assertPortFree(cdpPort);
  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-r2-pin-"));
  for (const dir of ["logs", "models", "engine"]) mkdirSync(path.join(dataDir, dir), { recursive: true });
  const settings = {
    version: 11,
    picker: { enabled: true, skills: ["translate", "summarize", "explain", "read", "copy"], compact: false, defaultTargetLang: "auto", blacklist: [], maxChars: 5000 },
    provider: { mode: "online", online: { preset: "custom", baseUrl: "http://127.0.0.1:1/v1", apiKey: "test-key", model: "mock-qwen" }, local: { contextSize: 4096, threads: 0, gpuLayers: 0, autoStart: false } },
    app: { closeToTray: true, startAtLogin: false, theme: "light", language: "zh" },
  };
  writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify(settings, null, 2));
  const env = { ...process.env, LEXORA_DATA_DIR: dataDir, LEXORA_MODEL_DIR: path.join(dataDir, "models"), LEXORA_LLAMA_DIR: path.join(dataDir, "engine"), PORTABLE_EXECUTABLE_DIR: dataDir, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}` };
  app = spawn(exe, ["--show"], { cwd: root, env, stdio: "ignore", windowsHide: true });
  const settingsTarget = await waitTarget((url) => url.hostname === "tauri.localhost" && (url.pathname === "/" || url.pathname === "/index.html"), "settings target");
  settingsClient = new CdpClient(settingsTarget.webSocketDebuggerUrl);
  await settingsClient.ready;
  for (let i = 0; i < 100; i += 1) {
    try { if (await settingsClient.evaluate(`document.readyState === "complete" && (document.body.innerText.includes("模型服务") || !!document.querySelector("[data-settings]"))`)) break; } catch { /* loading */ }
    await delay(150);
  }
  const started = await settingsClient.evaluate(`window.__TAURI__.core.invoke("start_capture", {}).then(r => JSON.stringify(r)).catch(e => JSON.stringify({ok:false,error:String(e)}))`);
  const startResult = JSON.parse(started);
  assert(startResult.ok === true, `start_capture 失败: ${started}`);
  const pinnedRaw = await settingsClient.evaluate(`window.__TAURI__.core.invoke("capture_pin", { index: 0, rect: { x: 60, y: 60, width: 440, height: 300 }, annotations: null, globalRect: null }).then(r => JSON.stringify(r)).catch(e => JSON.stringify({ok:false,error:String(e)}))`);
  const pinned = JSON.parse(pinnedRaw);
  assert(pinned.ok === true && pinned.id > 0, `capture_pin 失败: ${pinnedRaw}`);
  const pinTarget = await waitTarget((url) => url.hostname === "tauri.localhost" && url.pathname === "/pin.html", "pin target");
  pinClient = new CdpClient(pinTarget.webSocketDebuggerUrl);
  await pinClient.ready;
  await pinClient.send("Runtime.enable");
  pinClient.on("Runtime.exceptionThrown", (event) => errorEvents.push(`exception: ${event.exceptionDetails?.text || "unknown"}`));
  pinClient.on("Runtime.consoleAPICalled", (event) => { if (event.type === "error") errorEvents.push(`console.error: ${JSON.stringify(event.args || [])}`); });
  await waitFor("React pin mounted and image loaded", `(() => { const i = document.querySelector('[data-testid="pin-image"]'); return !!document.querySelector('[data-testid="pin-root"]') && !!i && i.complete && i.naturalWidth > 0; })()`);

  let imageRect;
  let beforeEdit;
  await check("A 真实钉图窗口：透明文档、图片加载、hover actions", async () => {
    const info = await evalJson(`(() => { const bg = (el) => getComputedStyle(el).backgroundColor; const img = document.querySelector('[data-testid="pin-image"]'); const r = img.getBoundingClientRect(); return { htmlBg: bg(document.documentElement), bodyBg: bg(document.body), src: img.src.slice(0, 30), natural: [img.naturalWidth, img.naturalHeight], rect: {left:r.left,top:r.top,width:r.width,height:r.height}, inner: [innerWidth,innerHeight], buttons: ["pin-edit","pin-copy","pin-close"].map(id => !!document.querySelector('[data-testid="' + id + '"]')) }; })()`);
    assert(/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(info.htmlBg) && /^rgba\(0, 0, 0, 0\)$|^transparent$/.test(info.bodyBg), `透明背景失败: ${info.htmlBg}/${info.bodyBg}`);
    assert(info.src.startsWith("data:image/png"), `图片不是 PNG data URL: ${info.src}`);
    assert(info.natural[0] > 0 && info.natural[1] > 0 && info.rect.width > 0, "图片尺寸无效");
    assert(info.buttons.every(Boolean), "hover actions 缺失");
    imageRect = info.rect;
    await shot("r2-pin-display.png");
  });

  await check("B 复制图片与右键菜单", async () => {
    await click("pin-copy");
    await waitFor("copy toast", `document.querySelector('[data-testid="pin-toast"]')?.textContent.includes("已复制到剪贴板")`);
    await pinClient.evaluate(`document.querySelector('[data-testid="pin-image"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 70 })); true`);
    await waitFor("context menu", `!!document.querySelector('[data-testid="pin-context-menu"]')`);
    const items = await evalJson(`Array.from(document.querySelectorAll('[data-testid="pin-context-menu"] button')).map(b => b.textContent.trim())`);
    assert(items.includes("复制") && items.includes("关闭"), `菜单项错误: ${items}`);
    await pinClient.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true`);
    await waitFor("menu dismissed by Esc", `!document.querySelector('[data-testid="pin-context-menu"]')`);
  });

  await check("C 滚轮缩放：提示出现、窗口尺寸更新、不关闭", async () => {
    const before = await pinClient.evaluate(`window.innerWidth + "x" + window.innerHeight`);
    for (let i = 0; i < 3; i += 1) {
      await pinClient.evaluate(`window.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true })); true`);
      await delay(160);
    }
    await waitFor("zoom hint", `!!document.querySelector('[data-testid="pin-zoom"]')`);
    const hint = await pinClient.evaluate(`document.querySelector('[data-testid="pin-zoom"]').textContent`);
    const after = await pinClient.evaluate(`window.innerWidth + "x" + window.innerHeight`);
    const stillOpen = await pinClient.evaluate(`!!document.querySelector('[data-testid="pin-root"]')`);
    assert(/%$/.test(hint), `缩放提示无效: ${hint}`);
    assert(stillOpen === true, "缩放后窗口被关闭");
    assert(before !== after || hint !== "100%", `缩放未生效: before=${before}, after=${after}, hint=${hint}`);
  });

  await check("D 真实 IPC 拖动窗口", async () => {
    const before = await evalJson(`({x: window.screenX, y: window.screenY})`);
    await pinClient.evaluate(`(async () => { const img = document.querySelector('[data-testid="pin-image"]'); img.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, screenX: 500, screenY: 300 })); await new Promise(r => setTimeout(r, 30)); document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, screenX: 535, screenY: 318 })); await new Promise(r => setTimeout(r, 150)); document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 })); await new Promise(r => setTimeout(r, 250)); return true; })()`);
    const after = await evalJson(`({x: window.screenX, y: window.screenY})`);
    assert(after.x !== before.x || after.y !== before.y, `拖动未移动窗口: ${JSON.stringify({ before, after })}`);
  });

  await check("E 进入编辑：新工具栏单行、图片位置保持、画布挂载", async () => {
    beforeEdit = await evalJson(`(() => { const img = document.querySelector('[data-testid="pin-image"]'); const r = img.getBoundingClientRect(); return { inner: [innerWidth, innerHeight], screen: [screenX, screenY], rect: {left:r.left,top:r.top,width:r.width,height:r.height} }; })()`);
    await click("pin-edit");
    await waitFor("edit mode mounted", `!!document.querySelector('[data-testid="pin-edit-bar"]') && !!document.querySelector('[data-testid="pin-annotations"]')`);
    await waitFor(
      "edit window expanded",
      `window.innerWidth > ${beforeEdit.inner[0]} || window.innerHeight > ${beforeEdit.inner[1]}`,
      5000
    );
    await delay(180);
    const info = await evalJson(`(() => { const bar = document.querySelector('[data-testid="pin-edit-bar"]'); const br = bar.getBoundingClientRect(); const img = document.querySelector('[data-testid="pin-image"]'); const ir = img.getBoundingClientRect(); const cs = getComputedStyle(bar); return { inner: [innerWidth, innerHeight], bar: {w:br.width,h:br.height,scrollW:bar.scrollWidth,clientW:bar.clientWidth,left:br.left,top:br.top,bottom:br.bottom}, img: {left:ir.left,top:ir.top,width:ir.width,height:ir.height}, wrap: cs.flexWrap, tools: Array.from(bar.querySelectorAll('[data-edit-tool]')).map(b=>b.textContent.trim()) }; })()`);
    assert(info.inner[0] >= beforeEdit.inner[0] && info.inner[1] > beforeEdit.inner[1], `编辑窗口未扩展: ${JSON.stringify({ before: beforeEdit.inner, after: info.inner })}`);
    assert(info.bar.w > 300 && info.bar.h < 70 && info.bar.scrollW <= info.bar.clientW + 1, `工具栏应单行且不溢出: ${JSON.stringify(info.bar)}`);
    assert(info.tools.length === 6, `标注工具数量错误: ${info.tools}`);
    assert(Math.abs(info.img.width - beforeEdit.rect.width) < 1.5, `编辑中图片宽度改变: ${beforeEdit.rect.width} -> ${info.img.width}`);
    assert(Math.abs((beforeEdit.screen[0] + beforeEdit.rect.left) - (await evalJson(`({sx:screenX,sy:screenY})`)).sx - info.img.left) <= 1.5, "编辑中图片屏幕位置发生漂移");
  });

  await check("F 形状工具、属性栏、颜色面板与吸管", async () => {
    await pinClient.evaluate(`document.querySelector('[data-edit-tool="shape"]').click(); true`);
    await waitFor("palette visible", `!!document.querySelector('[data-testid="capture-palette"]')`);
    await waitFor("palette got measured", `(() => { const p = document.querySelector('[data-testid="capture-palette"]'); return p && p.getBoundingClientRect().height > 10; })()`);
    assert((await evalJson(`document.querySelectorAll('[data-shape]').length`)) === 3, "形状子模式按钮不完整");
    await pinClient.evaluate(`document.querySelector('[data-shape="circle"]').click(); true`);
    await pinClient.evaluate(`Array.from(document.querySelectorAll('.pin-text-toggle')).find(b => b.textContent.includes("填充")).click(); true`);
    assert((await pinClient.evaluate(`document.querySelector('[data-shape="circle"]').getAttribute("aria-pressed")`)) === "true", "圆形模式未激活");
    assert((await pinClient.evaluate(`document.querySelector('[data-testid="pin-edit-bar"] [data-edit-tool="shape"]').getAttribute("aria-pressed")`)) === "true", "形状工具未激活");
    await pinClient.evaluate(`document.querySelector('[data-testid="palette-color-button"]').click(); true`);
    await waitFor("preset popover", `!!document.querySelector('[data-testid="palette-color-popover"]')`);
    assert((await evalJson(`document.querySelectorAll('.pin-preset-color').length`)) === 10, "预设色不为 10 个");
    await click("palette-color-custom");
    await waitFor("custom color panel", `!!document.querySelector('[data-testid="palette-custom-color"]')`);
    assert((await evalJson(`document.querySelectorAll('.pin-custom-color input[type="range"]').length`)) === 3, "自定义 HSV 滑条缺失");
    assert((await evalJson(`document.querySelectorAll('.pin-custom-color input[type="number"]').length`)) === 3, "RGB 输入缺失");
    const beforeColor = await pinClient.evaluate(`getComputedStyle(document.querySelector('[data-testid="palette-color-button"] .pin-swatch')).backgroundColor`);
    await click("palette-eyedropper");
    assert((await pinClient.evaluate(`document.querySelector('[data-testid="pin-root"]').classList.contains("is-picking-color")`)) === true, "未进入吸色模式");
    const center = await evalJson(`(() => { const r = document.querySelector('[data-testid="pin-image"]').getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
    await pinClient.evaluate(`document.dispatchEvent(new PointerEvent("pointerdown", { clientX: ${center.x}, clientY: ${center.y}, button: 0, pointerId: 9, bubbles: true })); true`);
    await waitFor("eyedropper applies a color", `!document.querySelector('[data-testid="pin-root"]').classList.contains("is-picking-color")`);
    const afterColor = await pinClient.evaluate(`getComputedStyle(document.querySelector('[data-testid="palette-color-button"] .pin-swatch')).backgroundColor`);
    assert(/^rgb/.test(afterColor) && afterColor !== "rgba(0, 0, 0, 0)", `吸管后颜色异常: ${afterColor}`);
    assert(beforeColor !== afterColor, "吸管未产生新的颜色值");
    await shot("r2-pin-edit-shape.png");
  });

  await check("G 真实画布绘制、撤回/重做、确认应用并复制", async () => {
    const canvasRect = await evalJson(`(() => { const r = document.querySelector('[data-testid="pin-annotations"]').getBoundingClientRect(); return {left:r.left,top:r.top,width:r.width,height:r.height}; })()`);
    const x1 = canvasRect.left + canvasRect.width * 0.28;
    const y1 = canvasRect.top + canvasRect.height * 0.3;
    const x2 = canvasRect.left + canvasRect.width * 0.6;
    const y2 = canvasRect.top + canvasRect.height * 0.6;
    await pinClient.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", buttons: 1, clickCount: 1 });
    await pinClient.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: (x1 + x2) / 2, y: (y1 + y2) / 2, button: "left", buttons: 1 });
    await pinClient.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x2, y: y2, button: "left", buttons: 1 });
    await pinClient.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", buttons: 0, clickCount: 1 });
    await waitFor("annotation recorded (undo enabled)", `document.querySelector('[data-testid="pin-edit-undo"]')?.disabled === false`);
    await click("pin-edit-undo");
    await waitFor("undo disables undo and enables redo", `document.querySelector('[data-testid="pin-edit-undo"]').disabled && !document.querySelector('[data-testid="pin-edit-redo"]').disabled`);
    await click("pin-edit-redo");
    await waitFor("redo restores annotation", `!document.querySelector('[data-testid="pin-edit-undo"]').disabled`);
    const srcBefore = await pinClient.evaluate(`document.querySelector('[data-testid="pin-image"]').src`);
    await click("pin-edit-confirm");
    await waitFor("edit mode closed after apply", `!document.querySelector('[data-testid="pin-edit-bar"]') && !!document.querySelector('[data-testid="pin-toolbar"]')`, 15000);
    await waitFor("annotated image applied to pin", `(() => { const i = document.querySelector('[data-testid="pin-image"]'); return i.complete && i.naturalWidth > 0 && i.src !== ${JSON.stringify(srcBefore)}; })()`, 15000);
    await waitFor("saved/copied toast", `document.querySelector('[data-testid="pin-toast"]')?.textContent.includes("已保存")`, 5000);
    await shot("r2-pin-annotated.png");
  });

  await check("H 取消编辑与 Esc 顺序（工具→退出，不关闭 pin）", async () => {
    await click("pin-edit");
    await waitFor("re-entered edit", `!!document.querySelector('[data-testid="pin-edit-bar"]')`);
    await pinClient.evaluate(`document.querySelector('[data-edit-tool="text"]').click(); true`);
    await waitFor("palette shown for text", `!!document.querySelector('[data-testid="capture-palette"]')`);
    const before = await pinClient.evaluate(`document.querySelector('[data-testid="pin-image"]').src`);
    await pinClient.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true`);
    await waitFor("Esc 1 closes tool palette", `!document.querySelector('[data-testid="capture-palette"]') && !!document.querySelector('[data-testid="pin-edit-bar"]')`);
    await pinClient.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true`);
    await waitFor("Esc 2 exits edit mode without closing pin", `!document.querySelector('[data-testid="pin-edit-bar"]') && !!document.querySelector('[data-testid="pin-toolbar"]')`);
    const after = await pinClient.evaluate(`document.querySelector('[data-testid="pin-image"]').src`);
    assert(after === before, "取消编辑不应改变图片");
  });

  await check("I 关闭按钮销毁 pin 并移除 target", async () => {
    await click("pin-close");
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      try {
        const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        const list = await response.json();
        if (!list.some((item) => item.url.includes("/pin.html"))) break;
      } catch { /* ignore */ }
      await delay(100);
    }
    const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    assert(!list.some((item) => item.url.includes("/pin.html")), "pin target 未被销毁");
  });

  await check("J 页面无未捕获异常/console.error", async () => {
    assert(errorEvents.length === 0, errorEvents.slice(0, 5).join(" | "));
  });
}

main().catch((error) => {
  checks.push({ name: "测试脚本执行", ok: false, message: String(error?.stack || error) });
  console.error(String(error?.stack || error));
  if (tailLog()) console.error(tailLog());
}).finally(async () => {
  const failed = checks.filter((entry) => !entry.ok);
  console.log("\n=== R2 P2 PIN E2E SUMMARY ===");
  for (const entry of failed) console.log(` - ${entry.name}: ${entry.message}`);
  console.log(`${checks.length - failed.length}/${checks.length} 项通过`);
  try { pinClient?.close(); } catch { /* ignore */ }
  try { settingsClient?.close(); } catch { /* ignore */ }
  if (app && app.exitCode === null && app.signalCode === null) {
    await new Promise((resolve) => {
      const killer = spawn("taskkill", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      killer.once("exit", resolve);
      killer.once("error", resolve);
    });
  }
  if (dataDir) {
    try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* ignore */ }
  }
  process.exitCode = failed.length === 0 && checks.length > 0 ? 0 : 1;
});
