#!/usr/bin/env node
/**
 * P1 quicktranslate real-application gate.
 *
 * Runs the isolated debug build (npm run build:e2e) with a temporary data dir,
 * a private mock OpenAI server and WebView2 CDP. Every interaction goes through
 * the real React DOM and real Tauri IPC; nothing is mocked in the renderer.
 *
 *   node tests/r2/quicktranslate-e2e.mjs
 *
 * Env: LEXORA_E2E_EXE, LEXORA_CDP_PORT (default 9341), LEXORA_E2E_TIMEOUT_MS.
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
const cdpPort = Number(process.env.LEXORA_CDP_PORT || 9341);
const timeoutMs = Math.max(5000, Number(process.env.LEXORA_E2E_TIMEOUT_MS || 20000));
const mockScript = path.join(root, "tests", "mock-openai-server.js");
const checks = [];
let cdp = null;
let app = null;
let mock = null;
let dataDir = "";
let pageErrors = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function check(name, fn) {
  try {
    await fn();
    checks.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    checks.push({ name, ok: false, message: String(error?.message || error) });
    console.log(`FAIL  ${name}: ${String(error?.message || error)}`);
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function assertPortFree(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error) =>
      reject(new Error(`CDP 端口 ${port} 不可用（${error.message}）；可设置 LEXORA_CDP_PORT 换端口`))
    );
    server.listen(port, "127.0.0.1", () => server.close(() => resolve()));
  });
}

function tailLog() {
  try {
    const lines = readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").trim().split(/\r?\n/);
    return `\n--- main.log ---\n${lines.slice(-14).join("\n")}`;
  } catch {
    return "";
  }
}

function ensureAlive() {
  if (app && app.exitCode !== null) {
    throw new Error(`lexora.exe 提前退出 code=${app.exitCode}${tailLog()}`);
  }
  if (mock && mock.exitCode !== null) throw new Error(`mock 服务提前退出 code=${mock.exitCode}`);
}

async function evalPage(expression) {
  ensureAlive();
  return await cdp.evaluate(expression);
}

async function waitFor(description, expression, timeout = timeoutMs) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await evalPage(expression);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await delay(80);
  }
  throw new Error(`等待超时：${description}（last=${JSON.stringify(last)}）`);
}

async function click(testId) {
  const result = await evalPage(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert(result === true, `找不到或无法点击 ${testId}`);
}

async function setInput(testId, value) {
  await evalPage(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) throw new Error("missing ${testId}");
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await delay(40);
}

async function setSelect(testId, value) {
  await evalPage(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) throw new Error("missing ${testId}");
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await delay(80);
}

async function readSettings(expr = "r.settings") {
  const result = await evalPage(`window.__TAURI__.core.invoke("get_state", {}).then(r => (${expr}))`);
  return result;
}

async function invoke(command, args = {}) {
  return await evalPage(
    `window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`
  );
}

async function waitHistoryCount(count, description = "history count") {
  await waitFor(description, `window.__TAURI__.core.invoke("quick_history_list", {}).then(r => Array.isArray(r.entries) && r.entries.length === ${count})`);
}

async function translateAndWait(text, expect = "[MOCK]") {
  await setInput("quick-source", text);
  await click("quick-translate");
  await waitFor(
    `wait translate result: ${text.slice(0, 24)}`,
    `(() => { const r = document.querySelector('[data-testid="quick-result"]'); const b = document.querySelector('[data-testid="quick-translate"]'); return !!r && r.dataset.state === "ready" && r.textContent.includes(${JSON.stringify(expect)}) && b?.getAttribute("aria-label") === "翻译"; })()`
  );
  await delay(120);
}

function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.once("exit", resolve);
      killer.once("error", resolve);
    } else {
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
      resolve();
    }
  });
}

async function main() {
  assert(existsSync(exe), `找不到 ${exe}；请先运行 npm run build:e2e`);
  assert(Number.isInteger(cdpPort) && cdpPort > 1024 && cdpPort < 65536, "LEXORA_CDP_PORT 无效");
  await assertPortFree(cdpPort);

  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-r2-quick-"));
  for (const dir of ["logs", "models", "engine"]) mkdirSync(path.join(dataDir, dir), { recursive: true });
  const mockPort = await getFreePort();
  const mockBaseUrl = `http://127.0.0.1:${mockPort}/v1`;
  const now = Date.now();
  const longTarget =
    "## 长文测试\n\n" +
    "这是一段用于验证自适应高度、内部滚动与长文本排版的历史译文。它应该让窗口从最小高度增长到上限，并在超过上限后只滚动结果区域。\n\n".repeat(22);
  writeFileSync(
    path.join(dataDir, "quick-history.json"),
    JSON.stringify({
      version: 1,
      entries: [
        { id: "r2-e2e-long", source: "Long history entry", target: longTarget, sourceLang: "en", targetLang: "zh", createdAt: now - 1000, elapsedMs: 900 },
        { id: "r2-e2e-short", source: "Good morning", target: "早上好", sourceLang: "en", targetLang: "zh", createdAt: now - 2000, elapsedMs: 500 },
      ],
    })
  );
  const settings = {
    version: 11,
    picker: { enabled: true, skills: ["translate", "summarize", "explain", "read", "copy"], compact: false, defaultTargetLang: "auto", blacklist: [], maxChars: 5000 },
    provider: {
      mode: "online",
      online: { preset: "custom", baseUrl: mockBaseUrl, apiKey: "test-key", model: "mock-qwen", timeoutMs: 15000, temperature: 0.2, maxTokens: 512 },
      local: { contextSize: 4096, threads: 0, gpuLayers: 0, autoStart: false },
    },
    quick: { enabled: true, sourceLang: "auto", targetLang: "en" },
    app: { closeToTray: true, startAtLogin: false, theme: "light", language: "zh" },
  };
  writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify(settings, null, 2));

  mock = spawn(process.execPath, [mockScript, String(mockPort)], {
    cwd: root,
    stdio: "ignore",
    windowsHide: true,
  });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${mockBaseUrl}/models`);
      if (response.ok) break;
    } catch {
      /* not ready yet */
    }
    await delay(100);
    assert(attempt < 59, "mock OpenAI 服务启动超时");
  }

  const env = { ...process.env };
  env.LEXORA_DATA_DIR = dataDir;
  env.LEXORA_MODEL_DIR = path.join(dataDir, "models");
  env.LEXORA_LLAMA_DIR = path.join(dataDir, "engine");
  env.PORTABLE_EXECUTABLE_DIR = dataDir;
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${cdpPort}`;
  app = spawn(exe, ["--show"], { cwd: root, env, stdio: "ignore", windowsHide: true });

  let target = null;
  for (let attempt = 0; attempt < 180; attempt += 1) {
    ensureAlive();
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await response.json();
      target = list.find((item) => {
        try {
          const url = new URL(item.url);
          return url.hostname === "tauri.localhost" && url.pathname === "/quicktranslate.html";
        } catch {
          return false;
        }
      });
      if (target) break;
    } catch {
      /* port not ready */
    }
    await delay(250);
  }
  assert(target, `没有找到 quicktranslate 的 CDP target${tailLog()}`);

  cdp = new CdpClient(target.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Page.enable");
  cdp.on("Runtime.exceptionThrown", (event) => {
    pageErrors.push(`exception: ${event.exceptionDetails?.text || "unknown"}`);
  });
  cdp.on("Runtime.consoleAPICalled", (event) => {
    if (event.type === "error") pageErrors.push(`console.error: ${JSON.stringify(event.args || [])}`);
  });
  cdp.on("Log.entryAdded", (event) => {
    if (event.entry?.level === "error") pageErrors.push(`log: ${event.entry.text}`);
  });
  // The window was created hidden at app startup; connect before interacting
  // and wait for the React root instead of reloading a Tauri custom-protocol
  // page (reload is not needed for this gate and disrupts the IPC bootstrap).
  await waitFor(
    "React quicktranslate mount",
    `!!document.querySelector('[data-testid="quick-window"]') && !!document.querySelector('[data-testid="quick-source"]')`
  );
  await invoke("quick_open");
  await waitFor("quicktranslate visible", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
  await delay(300);

  let firstRequestText = "";
  let beforeHeight = 420;

  await check("A 初始：React 新界面、透明背景、真实配置与选项", async () => {
    const info = await evalPage(`(() => {
      const bg = (el) => getComputedStyle(el).backgroundColor;
      const shell = document.querySelector(".qt-shell");
      const source = document.querySelector('[data-testid="quick-source-lang"]');
      const target = document.querySelector('[data-testid="quick-target-lang"]');
      return JSON.stringify({
        title: document.title, lang: document.documentElement.lang,
        htmlBg: bg(document.documentElement), bodyBg: bg(document.body),
        shellBg: shell ? bg(shell) : null,
        source: source?.value, target: target?.value,
        sourceOptions: source?.options.length, targetOptions: target?.options.length,
        sourceCount: document.querySelector('[data-testid="quick-source-count"]')?.textContent,
        state: document.querySelector('[data-testid="quick-result"]')?.dataset.state,
        copyDisabled: document.querySelector('[data-testid="quick-copy"]')?.disabled,
        speakDisabled: document.querySelector('[data-testid="quick-speak"]')?.disabled,
        swapDisabled: document.querySelector('[data-testid="quick-swap"]')?.disabled,
        visible: document.visibilityState, height: window.innerHeight,
      });
    })()`);
    const got = JSON.parse(info);
    assert(got.title === "Lexora 快捷翻译" && got.lang === "zh-CN", "标题或语言初始化错误");
    assert(/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(got.htmlBg), `html 背景不透明: ${got.htmlBg}`);
    assert(/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(got.bodyBg), `body 背景不透明: ${got.bodyBg}`);
    assert(got.shellBg && got.shellBg !== "rgba(0, 0, 0, 0)", "shell 卡片没有绘制表面");
    assert(got.source === "auto" && got.target === "en", `配置未应用: ${got.source} → ${got.target}`);
    assert(got.sourceOptions === 67 && got.targetOptions === 38, "语言选项数量不符");
    assert(
      got.sourceCount === undefined && got.state === "empty",
      `初始计数或空态错误: ${JSON.stringify({ count: got.sourceCount, state: got.state })}`
    );
    assert(got.copyDisabled === true && got.speakDisabled === true && got.swapDisabled === true, "空态禁用状态错误");
    assert(got.visible === "visible", "窗口未显示");
    assert(got.height >= 420 && got.height <= 760, `初始高度越界: ${got.height}`);
    beforeHeight = got.height;
  });

  await check("B 真实流式翻译：loading→ready、真实历史写入、mock 输出", async () => {
    await evalPage(`(() => { window.__r2states = []; const id = setInterval(() => { const r = document.querySelector('[data-testid="quick-result"]'); if (r) window.__r2states.push(r.dataset.state); }, 5); window.__r2sampler = id; return true; })()`);
    firstRequestText = "Hello from quicktranslate";
    await setInput("quick-source", firstRequestText);
    assert((await evalPage(`!!document.querySelector('[data-testid="quick-source-count"]')`)) === false, "字符统计文本仍存在");
    const sourceFocus = JSON.parse(await evalPage(`JSON.stringify({ active: document.activeElement?.getAttribute("data-testid"), boxShadow: getComputedStyle(document.querySelector(".qt-source-box")).boxShadow, boxOutline: getComputedStyle(document.querySelector(".qt-source-box")).outlineStyle, textareaOutline: getComputedStyle(document.querySelector('[data-testid="quick-source"]')).outlineStyle, textareaShadow: getComputedStyle(document.querySelector('[data-testid="quick-source"]')).boxShadow })`));
    assert(sourceFocus.active === "quick-source" && sourceFocus.boxShadow.includes("inset") && sourceFocus.textareaOutline === "none" && sourceFocus.textareaShadow === "none", `快捷翻译输入框焦点环应只有一个（外框 inset，内层 textarea 无 outline/阴影）: ${JSON.stringify(sourceFocus)}`);
    await click("quick-translate");
    const during = JSON.parse(
      await evalPage(`JSON.stringify({readOnly: document.querySelector('[data-testid="quick-source"]').readOnly, label: document.querySelector('[data-testid="quick-translate"]').getAttribute('aria-label'), clearDisabled: document.querySelector('[data-testid="quick-source-clear"]').disabled})`)
    );
    assert(during.readOnly === true && during.label === "停止翻译" && during.clearDisabled === true, "翻译中只读/停止/清空禁用未生效");
    await waitFor(
      "real translation completes",
      `(() => { const r = document.querySelector('[data-testid="quick-result"]'); const b = document.querySelector('[data-testid="quick-translate"]'); return r?.dataset.state === "ready" && r.textContent.includes("[MOCK]") && b?.getAttribute("aria-label") === "翻译"; })()`
    );
    await delay(250);
    const finish = JSON.parse(
      await evalPage(`(() => {
        clearInterval(window.__r2sampler);
        return JSON.stringify({
          states: Array.from(new Set(window.__r2states)),
          text: document.querySelector('[data-testid="quick-result"]').textContent.slice(0, 160),
          elapsed: document.querySelector('[data-testid="quick-elapsed"]').textContent,
          readOnly: document.querySelector('[data-testid="quick-source"]').readOnly,
          height: window.innerHeight,
          active: document.activeElement?.getAttribute("data-testid"),
        });
      })()`)
    );
    assert(finish.states.includes("loading") && finish.states.includes("ready"), `未观察到 loading→ready: ${finish.states.join(",")}`);
    assert(finish.text.includes("[MOCK]"), `没有真实 mock 译文: ${finish.text}`);
    assert(!finish.elapsed.includes("—"), `耗时未更新: ${finish.elapsed}`);
    assert(finish.readOnly === false && finish.active === "quick-source", "完成后未恢复输入/聚焦");
    await waitHistoryCount(3, "first real translation written to history");
    const firstHistory = await invoke("quick_history_list");
    assert(firstHistory.entries[0].source === firstRequestText, "历史首条不是本轮原文");
    assert(String(firstHistory.entries[0].target).includes("[MOCK]"), "历史首条不是本轮译文");
    await click("quick-copy");
    await waitFor(
      "real quick_copy success toast",
      `Array.from(document.querySelectorAll('[data-testid="quick-toasts"] [role]')).some(n => n.textContent.includes("已复制译文"))`
    );
  });

  await check("C1 停止保留部分译文，迟到事件不再追加，不写历史", async () => {
    await click("quick-source-clear");
    await waitFor("empty after clear", `document.querySelector('[data-testid="quick-result"]').dataset.state === "empty"`);
    const longText = "Please translate this longer paragraph so streaming stays active long enough to stop. ".repeat(3).trim();
    await setInput("quick-source", longText);
    const countBefore = (await invoke("quick_history_list")).entries.length;
    await click("quick-translate");
    await waitFor(
      "partial translation visible",
      `(() => { const r = document.querySelector('[data-testid="quick-result"]'); const b = document.querySelector('[data-testid="quick-translate"]'); return r?.dataset.state === "ready" && r.textContent.trim().length > 0 && b?.getAttribute("aria-label") === "停止翻译"; })()`,
      5000
    );
    const partial = await evalPage(`document.querySelector('[data-testid="quick-result"]').textContent`);
    await click("quick-translate");
    await waitFor("stopped state", `document.querySelector('[data-testid="quick-translate"]').getAttribute('aria-label') === '翻译'`);
    const stopped = JSON.parse(
      await evalPage(`JSON.stringify({text: document.querySelector('[data-testid="quick-result"]').textContent, elapsed: document.querySelector('[data-testid="quick-elapsed"]').textContent, disabled: document.querySelector('[data-testid="quick-translate"]').disabled})`)
    );
    assert(partial.length > 0 && stopped.text === partial, "停止后部分译文丢失或被改动");
    assert(stopped.elapsed.includes("—"), `停止后耗时应重置: ${stopped.elapsed}`);
    await delay(900);
    const later = await evalPage(`document.querySelector('[data-testid="quick-result"]').textContent`);
    assert(later === partial, "停止后仍有迟到 chunk 追加");
    const countAfter = (await invoke("quick_history_list")).entries.length;
    assert(countAfter === countBefore, "停止的翻译不应写入历史");
  });

  await check("C2 停止后可重新翻译并完成，历史新增", async () => {
    const countBefore = (await invoke("quick_history_list")).entries.length;
    await click("quick-translate");
    await waitFor(
      "resumed translation completes",
      `(() => { const r = document.querySelector('[data-testid="quick-result"]'); const b = document.querySelector('[data-testid="quick-translate"]'); return r?.dataset.state === "ready" && r.textContent.includes("[MOCK]") && b?.getAttribute("aria-label") === "翻译"; })()`
    );
    await delay(250);
    await waitHistoryCount(countBefore + 1, "resumed translation written to history");
  });

  await check("C3 真实错误态与重试（bad-key → 恢复 → 重试成功）", async () => {
    const originalOnline = await readSettings("r.settings.provider.online");
    const bad = await evalPage(`window.__TAURI__.core.invoke("update_settings", { patch: { provider: { online: ${JSON.stringify({ ...originalOnline, apiKey: "bad-key" })} } } }).then(r => !!r.state)`);
    assert(bad === true, "无法通过真实 IPC 写入 bad-key");
    await click("quick-source-clear");
    await setInput("quick-source", "Error path text");
    await click("quick-translate");
    const errorText = await waitFor(
      "error block shown",
      `(() => { const e = document.querySelector('[data-testid="quick-error"]'); return e && e.textContent.trim() ? e.textContent.trim() : ""; })()`
    );
    assert(String(errorText).length > 0, "错误块没有文案");
    assert((await evalPage(`document.querySelector('[data-testid="quick-translate"]').getAttribute('aria-label')`)) === "翻译", "错误后按钮未恢复");
    await click("quick-retry");
    await waitFor("retry still reports error", `(() => { const b = document.querySelector('[data-testid="quick-translate"]'); return b?.getAttribute('aria-label') === '翻译' && !!document.querySelector('[data-testid="quick-error"]'); })()`);
    // Keys are write-only now: the get_state snapshot has no plaintext, so restoring means entering it again.
    const restored = await evalPage(`window.__TAURI__.core.invoke("update_settings", { patch: { provider: { online: ${JSON.stringify({ ...originalOnline, apiKey: "test-key" })} } } }).then(r => !!r.state)`);
    assert(restored === true, "无法恢复 online 配置");
    await click("quick-retry");
    await waitFor(
      "retry succeeds after restoring provider",
      `(() => { const r = document.querySelector('[data-testid="quick-result"]'); const b = document.querySelector('[data-testid="quick-translate"]'); return r?.textContent.includes("[MOCK]") && b?.getAttribute("aria-label") === "翻译" && !document.querySelector('[data-testid="quick-error"]'); })()`
    );
    await delay(200);
  });

  await check("D1 目标/源语言选择真实持久化", async () => {
    await setSelect("quick-target-lang", "ja");
    await waitFor("target ja persisted", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.quick.targetLang === "ja")`);
    await setSelect("quick-source-lang", "de");
    await waitFor("source de persisted", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.quick.sourceLang === "de")`);
  });

  await check("D2 quick-locale 即时切英文且保留已有译文", async () => {
    const resultBefore = await evalPage(`document.querySelector('[data-testid="quick-result"]').textContent`);
    assert(resultBefore.includes("[MOCK]"), "切语言前应有译文");
    await evalPage(`window.__TAURI__.core.invoke("update_settings", { patch: { app: { language: "en" } } }).then(r => !!r.state)`);
    await waitFor("English locale applied", `document.documentElement.lang === "en" && document.querySelector('[data-testid="quick-translate"]').getAttribute("aria-label") === "Translate"`);
    const en = JSON.parse(
      await evalPage(`(() => {
        const opt = (id) => document.querySelector('[data-testid="' + id + '"] option:checked')?.textContent;
        return JSON.stringify({
          title: document.title, lang: document.documentElement.lang,
          source: opt("quick-source-lang"), target: opt("quick-target-lang"),
          history: document.querySelector('[data-testid="quick-history-toggle"]').innerText,
          copy: document.querySelector('[data-testid="quick-copy"]').getAttribute("aria-label"),
          result: document.querySelector('[data-testid="quick-result"]').textContent,
          elapsed: document.querySelector('[data-testid="quick-elapsed"]').textContent,
        });
      })()`)
    );
    assert(en.lang === "en" && en.title === "Lexora Quick Translate", "英文标题/lang 未更新");
    assert(en.source === "German" && en.target === "Japanese", `语言名称未切换: ${en.source}/${en.target}`);
    assert(en.history === "History" && en.copy === "Copy", "工具文案未切英文");
    assert(en.result === resultBefore, "切换语言后译文丢失");
    assert(/Took/.test(en.elapsed), `英文耗时格式错误: ${en.elapsed}`);
    await evalPage(`window.__TAURI__.core.invoke("update_settings", { patch: { app: { language: "zh" } } }).then(r => !!r.state)`);
    await waitFor("Chinese locale restored", `document.documentElement.lang === "zh-CN" && document.querySelector('[data-testid="quick-translate"]').getAttribute("aria-label") === "翻译"`);
  });

  await check("D3 交换源/目标语言并清空旧译文", async () => {
    await click("quick-swap");
    await waitFor("swapped settings", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.quick.sourceLang === "ja" && r.settings.quick.targetLang === "de")`);
    await waitFor("swap cleared result", `document.querySelector('[data-testid="quick-result"]').dataset.state === "empty"`);
    const values = JSON.parse(await evalPage(`JSON.stringify({s:document.querySelector('[data-testid="quick-source-lang"]').value,t:document.querySelector('[data-testid="quick-target-lang"]').value,disabled:document.querySelector('[data-testid="quick-swap"]').disabled})`));
    assert(values.s === "ja" && values.t === "de" && values.disabled === false, `交换后 UI 值错误: ${JSON.stringify(values)}`);
  });

  await check("E Pin 真实持久化与 aria-pressed", async () => {
    await click("quick-pin");
    await waitFor("pinned settings true", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.quick.pinned === true)`);
    assert((await evalPage(`document.querySelector('[data-testid="quick-pin"]').getAttribute("aria-pressed")`)) === "true", "Pin aria-pressed 未变 true");
    await click("quick-pin");
    await waitFor("pinned settings false", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.quick.pinned === false)`);
    assert((await evalPage(`document.querySelector('[data-testid="quick-pin"]').getAttribute("aria-pressed")`)) === "false", "Pin aria-pressed 未恢复 false");
  });

  await check("F1 历史抽屉、搜索、回填、真实持久化与自适应高度", async () => {
    beforeHeight = await evalPage(`window.innerHeight`);
    await click("quick-history-toggle");
    await waitFor("history drawer open", `!!document.querySelector('[data-testid="quick-history-drawer"]')`);
    await waitFor("seeded history visible", `document.querySelectorAll('[data-testid="quick-history-item"]').length >= 4`);
    const seeded = await invoke("quick_history_list");
    assert(seeded.entries.length === (await evalPage(`document.querySelectorAll('[data-testid="quick-history-item"]').length`)), "历史条目数与真实列表不符");
    await setInput("quick-history-search", "Long history entry");
    await waitFor("search filter one item", `document.querySelectorAll('[data-testid="quick-history-item"]').length === 1`);
    const found = await evalPage(`document.querySelector('[data-testid="quick-history-open"]').textContent`);
    assert(found.includes("Long history entry") && found.includes("长文测试"), "历史搜索/摘要错误");
    await setInput("quick-history-search", "");
    await waitFor("search cleared", `document.querySelectorAll('[data-testid="quick-history-item"]').length >= 4`);
    const clicked = await evalPage(`(() => { const btn = Array.from(document.querySelectorAll('[data-testid="quick-history-open"]')).find(b => b.textContent.includes("Long history entry")); if (!btn) return false; btn.click(); return true; })()`);
    assert(clicked === true, "找不到长历史条目");
    await waitFor("backfilled long result", `(() => { const r = document.querySelector('[data-testid="quick-result"]'); return !document.querySelector('[data-testid="quick-history-drawer"]') && r?.dataset.state === "ready" && r.textContent.includes("长文测试"); })()`);
    await waitFor("backfill target zh persisted", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.quick.targetLang === "zh")`);
    await waitFor("backfill source en persisted", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.quick.sourceLang === "en")`);
    assert((await evalPage(`document.querySelector('[data-testid="quick-source"]').value`)) === "Long history entry", "回填原文错误");
    assert((await evalPage(`document.querySelector('[data-testid="quick-elapsed"]').textContent`)).includes("0.9"), "回填耗时错误");
    await waitFor("long result grows window height", `window.innerHeight > ${beforeHeight} && window.innerHeight <= 760`, 5000);
    const geom = JSON.parse(await evalPage(`(() => { const s = document.querySelector('.qt-result-scroll'); return JSON.stringify({inner: innerHeight, client: s.clientHeight, scroll: s.scrollHeight, top: s.scrollTop}); })()`));
    assert(geom.scroll > geom.client, `长译文未产生内部滚动: ${JSON.stringify(geom)}`);
    assert(geom.inner <= 760, `高度超过上限: ${geom.inner}`);
  });

  await check("F2 删除单条与二次确认清空历史", async () => {
    const before = await invoke("quick_history_list");
    assert(before.entries.length >= 4, "删除前历史数量不足");
    await click("quick-history-toggle");
    await waitFor("history drawer reopened", `!!document.querySelector('[data-testid="quick-history-drawer"]')`);
    await waitFor("history items rendered", `document.querySelectorAll('[data-testid="quick-history-item"]').length === ${before.entries.length}`);
    await click("quick-history-delete");
    await waitFor("history entry removed in UI", `document.querySelectorAll('[data-testid="quick-history-item"]').length === ${before.entries.length - 1}`);
    await waitHistoryCount(before.entries.length - 1, "history delete persisted");
    const beforeClear = (await invoke("quick_history_list")).entries.length;
    await click("quick-history-clear");
    await waitFor("clear armed", `document.querySelector('[data-testid="quick-history-clear"]').textContent.includes("确认清空")`);
    assert((await invoke("quick_history_list")).entries.length === beforeClear, "第一次点击清空不应删除");
    await click("quick-history-clear");
    await waitFor("history empty in UI", `document.querySelector('[data-testid="quick-history-list"]').textContent.includes("暂无翻译历史")`);
    await waitHistoryCount(0, "history clear persisted");
    assert((await evalPage(`document.querySelector('[data-testid="quick-history-clear"]').disabled`)) === true, "空历史清空按钮应禁用");
    await click("quick-history-close");
    await waitFor("drawer closed", `!document.querySelector('[data-testid="quick-history-drawer"]')`);
  });

  await check("F3 清空后窗口回落到最小高度", async () => {
    await click("quick-source-clear");
    await waitFor("result cleared", `document.querySelector('[data-testid="quick-result"]').dataset.state === "empty"`);
    await waitFor("height shrinks back", `window.innerHeight <= ${Math.max(430, 420)}`, 5000);
    const height = await evalPage(`window.innerHeight`);
    assert(height >= 420 && height <= 430, `高度未回落到 420 左右: ${height}`);
  });

  await check("G 真实 IPC 拖动窗口", async () => {
    const before = JSON.parse(await evalPage(`JSON.stringify({x:window.screenX,y:window.screenY})`));
    const expression = `(async () => {
      const top = document.querySelector('[data-testid="quick-topbar"]');
      top.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, screenX: 500, screenY: 300 }));
      await new Promise(r => setTimeout(r, 35));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, screenX: 545, screenY: 322 }));
      await new Promise(r => setTimeout(r, 180));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      await new Promise(r => setTimeout(r, 300));
      return JSON.stringify({ x: window.screenX, y: window.screenY });
    })()`;
    const after = JSON.parse(await evalPage(expression));
    assert(after.x !== before.x || after.y !== before.y, `窗口未移动: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    assert(evalPage && true, "noop");
  });

  await check("H1 历史抽屉 Esc 只关闭抽屉，不隐藏窗口", async () => {
    await click("quick-history-toggle");
    await waitFor("history drawer open for Esc", `!!document.querySelector('[data-testid="quick-history-drawer"]')`);
    await evalPage(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true`);
    await waitFor("drawer closed by Esc", `!document.querySelector('[data-testid="quick-history-drawer"]')`);
    assert((await evalPage(`window.__TAURI__.window.getCurrentWindow().isVisible()`)) === true, "Esc 关闭抽屉时不应隐藏窗口");
  });

  await check("H2 关闭按钮隐藏，quick_open 重新显示并恢复交互", async () => {
    await click("quick-close");
    await waitFor("window hidden by close button", `window.__TAURI__.window.getCurrentWindow().isVisible().then(v => v === false)`);
    await invoke("quick_open");
    await waitFor("window shown again", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
    await delay(250);
    const state = JSON.parse(await evalPage(`JSON.stringify({exists: !!document.querySelector('[data-testid="quick-window"]'), source: document.querySelector('[data-testid="quick-source"]').value, visible: document.visibilityState})`));
    assert(state.exists === true && state.visible === "visible", "重新显示后页面状态异常");
    assert(state.source === "", "关闭后再显示不应出现旧输入（上一轮已清空）");
  });

  await check("I 页面运行期间无未捕获异常/console.error", async () => {
    assert(pageErrors.length === 0, `页面错误: ${pageErrors.slice(0, 5).join(" | ")}`);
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
    console.log("\n=== R2 P1 QUICKTRANSLATE E2E SUMMARY ===");
    for (const entry of failed) console.log(` - ${entry.name}: ${entry.message}`);
    console.log(`${checks.length - failed.length}/${checks.length} 项通过`);
    try {
      cdp?.close();
    } catch {
      /* ignore */
    }
    await stopChild(app);
    await stopChild(mock);
    if (dataDir && process.env.LEXORA_KEEP_DATA !== "1") {
      try {
        rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        /* ignore */
      }
    }
    process.exitCode = failed.length === 0 && checks.length > 0 ? 0 : 1;
  });
