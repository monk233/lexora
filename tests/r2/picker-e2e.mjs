#!/usr/bin/env node
/**
 * P3 picker + picker-toolbar real-application gate.
 *
 * Runs the packaged debug build with an isolated data directory, a private mock
 * OpenAI server and WebView2 CDP. The React picker is mounted by real Tauri IPC:
 * real `picker_ready` / `picker_resize` / `picker_close` / `picker_pin` /
 * `picker_translate` / `picker_abort_translate` / `picker_followup` /
 * `picker_copy` / `picker_disable_tool` / `capture_retry` commands are invoked
 * from the React bridge. Because a real cross-application text selection needs
 * Win32 input injection, `picker-data` / `picker-image` / `translate-event`
 * payloads are delivered through the real Tauri event plugin (`emitTo` to the
 * window label), which reaches the React listeners registered with an explicit
 * `{kind:"WebviewWindow", label}` target.
 *
 * Note: screenshot skills currently receive synthetic `picker-image` +
 * `translate-event` payloads (event transport, panel UI, clipboard note, target
 * resolution and streaming rendering are real; the backend capture pipeline is
 * covered by the capture gate in P5). Image retry/switch language therefore
 * hits the real command with no stored capture and is expected to show the
 * error panel; that path is asserted as an explicit failure, not success.
 *
 *   node tests/r2/picker-e2e.mjs
 *
 * Env: LEXORA_E2E_EXE, LEXORA_CDP_PORT (default 9342), LEXORA_E2E_TIMEOUT_MS.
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
const cdpPort = Number(process.env.LEXORA_CDP_PORT || 9342);
const timeoutMs = Math.max(5000, Number(process.env.LEXORA_E2E_TIMEOUT_MS || 30000));
const mockScript = path.join(root, "tests", "mock-openai-server.js");
const checks = [];
let app = null;
let mock = null;
let cdp = null;
let toolbarCdp = null;
let dataDir = "";
const pageErrors = { picker: [], toolbar: [] };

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

function tailLog() {
  try {
    const lines = readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").trim().split(/\r?\n/);
    return `\n--- main.log ---\n${lines.slice(-16).join("\n")}`;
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

async function evalOn(client, expression) {
  ensureAlive();
  return await client.evaluate(expression);
}

async function waitFor(client, description, expression, timeout = timeoutMs) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await evalOn(client, expression);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await delay(80);
  }
  throw new Error(`等待超时：${description}（last=${JSON.stringify(last)}）`);
}

async function click(client, testId) {
  const result = await evalOn(client, `(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) return false;
    if (el.disabled) return "disabled";
    el.click();
    return true;
  })()`);
  assert(result === true, `找不到或无法点击 ${testId}（${JSON.stringify(result)}）`);
}

async function clickSelector(client, selector) {
  const result = await evalOn(client, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert(result === true, `找不到或无法点击 ${selector}`);
}

async function setInput(client, testId, value) {
  await evalOn(client, `(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) throw new Error("missing ${testId}");
    const proto = HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await delay(50);
}

async function setSelect(client, testId, value) {
  await evalOn(client, `(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) throw new Error("missing ${testId}");
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await delay(80);
}

async function invoke(client, command, args = {}) {
  return await evalOn(
    client,
    `window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`
  );
}

async function emitTo(client, label, event, payload) {
  const result = await evalOn(client, `(async () => {
    try {
      await window.__TAURI__.event.emitTo(${JSON.stringify(label)}, ${JSON.stringify(event)}, ${JSON.stringify(payload)});
      return "emitTo";
    } catch (error) {
      return "error:" + String(error);
    }
  })()`);
  assert(result === "emitTo", `事件发送失败 ${event} → ${label}: ${JSON.stringify(result)}`);
  await delay(60);
}

function pickerData(text, overrides = {}) {
  const { config: configOverrides, ...rest } = overrides;
  const config = {
    skills: ["translate", "summarize", "explain", "polish", "read", "copy", "search", "screenshot", "custom-keywords"],
    customSkills: [{ id: "custom-keywords", label: "提取关键词", icon: "key", kind: "text" }],
    compact: false,
    defaultTargetLang: "auto",
    searchEngine: "google",
    suggestionsAvailable: true,
    panelMode: "auto",
    panelPinned: false,
    locale: "zh",
    ...(configOverrides || {}),
  };
  return { text, programName: "Notepad", ...rest, config };
}

async function geometry(client) {
  const raw = await evalOn(client, `(async () => JSON.stringify({
    x: window.screenX, y: window.screenY, w: window.innerWidth, h: window.innerHeight,
    visible: await window.__TAURI__.window.getCurrentWindow().isVisible(),
  }))()`);
  return JSON.parse(raw);
}

async function screenshot(client, name) {
  try {
    const result = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    if (!result?.data) return false;
    const dir = path.join(root, ".tmp-ui");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, name), Buffer.from(result.data, "base64"));
    return true;
  } catch {
    return false;
  }
}

async function revealWindow(client) {
  await evalOn(client, `window.__TAURI__.window.getCurrentWindow().show().then(() => true)`);
  await delay(180);
}

function attachErrorCollection(client, bucket) {
  client.on("Runtime.exceptionThrown", (event) => {
    pageErrors[bucket].push(`exception: ${event.exceptionDetails?.text || "unknown"}`);
  });
  client.on("Runtime.consoleAPICalled", (event) => {
    if (event.type === "error") pageErrors[bucket].push(`console.error: ${JSON.stringify(event.args || [])}`);
  });
  client.on("Log.entryAdded", (event) => {
    if (event.entry?.level === "error") pageErrors[bucket].push(`log: ${event.entry.text}`);
  });
}

async function connectTarget(predicate, timeout = 45000) {
  let target = null;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    ensureAlive();
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await response.json();
      target = list.find((item) => {
        try {
          return predicate(new URL(item.url));
        } catch {
          return false;
        }
      });
      if (target) break;
    } catch {
      /* port not ready */
    }
    await delay(200);
  }
  assert(target, `没有找到目标 CDP target${tailLog()}`);
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.ready;
  await client.send("Runtime.enable");
  await client.send("Log.enable");
  await client.send("Page.enable");
  return client;
}

async function main() {
  assert(existsSync(exe), `找不到 ${exe}；请先运行 npm run build:e2e`);
  assert(Number.isInteger(cdpPort) && cdpPort > 1024 && cdpPort < 65536, "LEXORA_CDP_PORT 无效");
  await assertPortFree(cdpPort);

  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-r2-picker-"));
  for (const dir of ["logs", "models", "engine"]) mkdirSync(path.join(dataDir, dir), { recursive: true });
  const mockPort = await getFreePort();
  const mockBaseUrl = `http://127.0.0.1:${mockPort}/v1`;
  const settings = {
    version: 11,
    picker: {
      enabled: true,
      skills: [
        "translate",
        "summarize",
        "explain",
        "polish",
        "read",
        "copy",
        "search",
        "custom-keywords",
      ],
      customSkills: [
        {
          id: "custom-keywords",
          label: "提取关键词",
          icon: "key",
          kind: "text",
          prompt: "Extract keywords from: {text}",
        },
      ],
      compact: false,
      defaultTargetLang: "auto",
      blacklist: [],
      maxChars: 5000,
      searchEngine: "google",
      panelMode: "auto",
      panelPinned: false,
    },
    provider: {
      mode: "online",
      online: {
        preset: "custom",
        baseUrl: mockBaseUrl,
        apiKey: "test-key",
        model: "mock-qwen",
        timeoutMs: 15000,
        temperature: 0.2,
        maxTokens: 512,
      },
      local: { selectedModel: "", contextSize: 4096, threads: 0, gpuLayers: 0, autoStart: false },
    },
    capture: { regionShortcut: "Win+Shift+X" },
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

  cdp = await connectTarget(
    (url) => url.hostname === "tauri.localhost" && url.pathname === "/picker.html" && url.search === ""
  );
  attachErrorCollection(cdp, "picker");
  await waitFor(cdp, "React picker mount", `!!document.querySelector('[data-testid="picker-root"]')`);

  toolbarCdp = await connectTarget(
    (url) =>
      url.hostname === "tauri.localhost" &&
      url.pathname === "/picker.html" &&
      url.search.includes("surface=toolbar")
  );
  attachErrorCollection(toolbarCdp, "toolbar");
  await waitFor(
    toolbarCdp,
    "React picker-toolbar mount",
    `!!document.querySelector('[data-testid="picker-root"]')`
  );

  // Show through Tauri itself so its window state stays consistent with later
  // picker_close / Escape hiding commands.
  await revealWindow(cdp);
  await waitFor(cdp, "picker window visible", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
  await delay(300);

  await check("A 初始挂载：透明窗口、真实 React 根、旧冒烟钩子与自适应工具条尺寸", async () => {
    const info = JSON.parse(
      await evalOn(cdp, `(() => {
        const bg = (el) => getComputedStyle(el).backgroundColor;
        const toolbar = document.getElementById("toolbar");
        const panel = document.getElementById("panel");
        return JSON.stringify({
          theme: document.documentElement.dataset.theme,
          window: document.documentElement.dataset.window,
          htmlBg: bg(document.documentElement), bodyBg: bg(document.body),
          toolbarBg: toolbar ? bg(toolbar) : null,
          toolbarButtons: toolbar ? toolbar.querySelectorAll("button.tool-btn").length : 0,
          more: Boolean(toolbar && toolbar.querySelector("button.more-btn")),
          translateLabel: toolbar?.querySelector('[data-skill="translate"]')?.textContent?.trim() || "",
          panelExists: Boolean(panel), panelHidden: panel?.hidden,
          toastHidden: document.getElementById("toast")?.hidden,
          lang: document.documentElement.lang,
          surface: document.querySelector('[data-testid="picker-root"]')?.dataset.surface,
          legacyApiSurface: window.pickerAPI?.surface,
        hintText: toolbar?.querySelector('[data-skill="translate"]')?.getAttribute("aria-label") || "",
        });
      })()`)
    );
    assert(["light", "dark"].includes(info.theme), `系统主题未同步: ${info.theme}`);
    assert(info.window === "picker", `透明窗口标记错误: ${info.window}`);
    assert(/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(info.htmlBg), `html 背景不透明: ${info.htmlBg}`);
    assert(/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(info.bodyBg), `body 背景不透明: ${info.bodyBg}`);
    assert(info.toolbarBg && info.toolbarBg !== "rgba(0, 0, 0, 0)", "工具条没有绘制表面");
    assert(info.toolbarButtons >= 1 && info.more, "工具条技能/更多按钮缺失");
    assert(info.translateLabel.length > 0 && info.hintText.length > 0, "翻译按钮缺少可见标签或可访问名称");
    assert(info.panelExists === true && info.panelHidden === true, "初始结果面板应存在且隐藏");
    assert(info.toastHidden === true, "初始 toast 应隐藏");
    assert(info.lang === "zh-CN", `初始语言错误: ${info.lang}`);
    assert(info.surface === "panel" && info.legacyApiSurface === "panel", "panel surface 标记错误");

    await waitFor(
      cdp,
      "initial toolbar resized to its content",
      `window.innerWidth >= 200 && window.innerWidth <= 560 && window.innerHeight >= 30 && window.innerHeight <= 80`
    );
    const geom = await geometry(cdp);
    assert(geom.visible === true, "picker 窗口未显示");
  });

  await check("B 重新取词数据：真实事件投递、语言切换、自定义技能与默认目标语言", async () => {
    await emitTo(cdp, "picker", "picker-data", pickerData("这是中文原文"));
    await waitFor(cdp, "toolbar skills from picker-data", `!!document.querySelector('[data-skill="custom-keywords"]') && !!document.querySelector('[data-skill="screenshot"]')`);
    const zh = JSON.parse(
      await evalOn(cdp, `(() => {
        const t = document.getElementById("toolbar");
        const m = document.querySelector('[data-testid="picker-toolbar-measure"]');
        const q = (sel) => t.querySelector(sel) || m?.querySelector(sel);
        return JSON.stringify({
          translate: t.querySelector('[data-skill="translate"]').textContent.trim(),
          custom: q('[data-skill="custom-keywords"]').textContent.trim(),
          customIcon: Boolean(q('[data-skill="custom-keywords"] svg')),
          screenshotKind: q('[data-skill="screenshot"]').dataset.kind,
          compact: t.dataset.compact,
          panelHidden: document.getElementById("panel").hidden,
        });
      })()`)
    );
    assert(zh.translate === "翻译" && zh.custom === "提取关键词", `工具条中文标签错误: ${JSON.stringify(zh)}`);
    assert(zh.customIcon === true && zh.screenshotKind === "image", "自定义图标或图片技能标记缺失");
    assert(zh.compact === "false" && zh.panelHidden === true, "初始应为展开态且面板隐藏");
    await waitFor(cdp, "toolbar grows for nine skills", `window.innerWidth > 360 && window.innerWidth <= 560`);
    const expanded = await geometry(cdp);

    // Compact + English through the same picker-data event (the real settings switch path).
    await emitTo(cdp, "picker", "picker-data", pickerData("This is English text", { config: { locale: "en", compact: true, skills: ["translate", "summarize", "explain", "polish", "read", "copy", "search"] } }));
    await waitFor(cdp, "English compact toolbar", `document.documentElement.lang === "en" && document.getElementById("toolbar")?.dataset.compact === "true" && document.getElementById("toolbar")?.querySelector('[data-skill="translate"]')?.textContent.includes("Translate")`);
    const en = JSON.parse(
      await evalOn(cdp, `(() => {
        const t = document.getElementById("toolbar");
        const style = getComputedStyle(t.querySelector('[data-skill="translate"] .pk-skill-label'));
        return JSON.stringify({
          compact: t.dataset.compact, width: window.innerWidth, height: window.innerHeight,
          labelDisplay: style.display,
        title: t.querySelector('[data-skill="translate"]').getAttribute("aria-label"),
        });
      })()`)
    );
    assert(en.compact === "true" && en.labelDisplay === "none", "紧凑模式应只显示图标");
    assert(en.width <= 420 && en.width < expanded.w || en.width <= 420, `紧凑工具条宽度越界: ${en.width}`);
    assert(/Translate|Translate|翻译|translat/i.test(en.title) || en.title.length > 0, "按钮可访问名称缺失");

    // Overflow guard: many enabled skills must never visibly flash a wider
    // intermediate toolbar before the overflow calculation settles.
    const manySkills = ["translate", "summarize", "explain", "polish", "read", "copy", "search", "screenshot", "custom-a", "custom-b", "custom-c", "custom-d", "custom-e"];
    const manyCustom = [
      { id: "custom-a", label: "关键词提取", icon: "key", kind: "text" },
      { id: "custom-b", label: "长文摘要", icon: "list", kind: "text" },
      { id: "custom-c", label: "语气润色", icon: "pen", kind: "text" },
      { id: "custom-d", label: "深度解释", icon: "bulb", kind: "text" },
      { id: "custom-e", label: "全文翻译", icon: "languages", kind: "text" },
    ];
    await evalOn(cdp, `(() => { window.__toolbarOverflowSamples = []; const sample = () => { const t = document.getElementById('toolbar'); if (t) window.__toolbarOverflowSamples.push({ settled: t.dataset.settled, visibility: getComputedStyle(t).visibility, skills: t.querySelectorAll(':scope > .pk-skill').length, w: window.innerWidth, h: window.innerHeight }); window.__toolbarOverflowRaf = requestAnimationFrame(sample); }; sample(); return true; })()`);
    await emitTo(cdp, "picker", "picker-data", pickerData("这是中文原文", { config: { skills: manySkills, customSkills: manyCustom } }));
    await waitFor(cdp, "overflow toolbar settled", `document.getElementById('toolbar')?.dataset.settled === 'true' && document.querySelectorAll('#toolbar > .pk-skill').length > 0 && document.querySelectorAll('#toolbar > .pk-skill').length < ${manySkills.length}`);
    await delay(220);
    const overflowSamples = JSON.parse(await evalOn(cdp, `(() => { cancelAnimationFrame(window.__toolbarOverflowRaf); return JSON.stringify(window.__toolbarOverflowSamples); })()`));
    const lastHiddenIndex = overflowSamples.map((sample) => sample.settled === "false").lastIndexOf(true);
    const settledSamples = lastHiddenIndex >= 0 ? overflowSamples.slice(lastHiddenIndex + 1) : overflowSamples;
    const visibleOverflowSamples = settledSamples.filter((sample) => sample.visibility === "visible" || sample.settled === "true");
    console.log("TOOLBAR_OVERFLOW_SAMPLES", JSON.stringify({ total: overflowSamples.length, visibleCount: visibleOverflowSamples.length, visibleSkillCounts: [...new Set(visibleOverflowSamples.map((sample) => sample.skills))], visibleWidths: [...new Set(visibleOverflowSamples.map((sample) => sample.w))], last: overflowSamples.at(-1) }));
    assert(visibleOverflowSamples.length > 0 && visibleOverflowSamples.every((sample) => sample.settled === "true" && sample.visibility === "visible"), "overflowing toolbar was painted before its size/overflow settled");
    assert(new Set(visibleOverflowSamples.map((sample) => sample.skills)).size === 1, "visible toolbar skill count changed after first paint (overflow jitter)");
    assert(overflowSamples.at(-1).skills < manySkills.length, "test setup should actually move enabled skills into overflow");

    // Back to zh expanded for the remaining checks.
    await emitTo(cdp, "picker", "picker-data", pickerData("这是中文原文"));
    await waitFor(cdp, "zh toolbar restored", `document.documentElement.lang === "zh-CN" && document.getElementById("toolbar")?.dataset.compact === "false" && !!document.querySelector('#toolbar [data-skill="translate"]')`);
  });

  await check("C 真实流式翻译：loading→streaming→ready、Markdown 安全渲染、360 阅读宽度与底部动作", async () => {
    await evalOn(cdp, `(() => {
      window.__firstSamples = [];
      const id = setInterval(() => {
        const body = document.querySelector('[data-testid="picker-body"]');
        const panel = document.querySelector('[data-testid="picker-panel"]');
        const stop = document.querySelector('[data-testid="picker-stop"]');
        if (body && panel && !panel.hidden && stop) {
          window.__firstSamples.push({ state: body.dataset.state, stopDisabled: stop.disabled, loading: Boolean(document.querySelector('[data-testid="picker-loading"]')) });
        }
      }, 4);
      window.__firstSampler = id;
      return true;
    })()`);
    await clickSelector(cdp, '#toolbar [data-skill="translate"]');
    await waitFor(cdp, "panel visible with title and source", `(() => { const p = document.querySelector('[data-testid="picker-panel"]'); return p && !p.hidden && document.querySelector('[data-testid="picker-panel-title"]')?.textContent === "翻译" && document.querySelector('[data-testid="picker-source"]')?.textContent.includes("这是中文原文") && document.getElementById("toolbar").hidden; })()`);
    const during = JSON.parse(
      await evalOn(cdp, `(() => JSON.stringify({
        source: document.querySelector('[data-testid="picker-source-lang"]')?.value,
        target: document.querySelector('[data-testid="picker-target-lang"]')?.value,
        langHidden: document.querySelector('[data-testid="picker-lang-control"]')?.hidden,
        retryHidden: document.querySelector('[data-testid="picker-retry"]')?.hidden,
        title: document.title,
      }))()`)
    );
    assert(during.title === "Lexora", `document.title 被意外修改: ${during.title}`);
    assert(during.langHidden === false && during.source === "auto" && during.target === "en", `源/目标语言选择器错误: ${JSON.stringify(during)}`);
    assert(during.retryHidden === false, "翻译进行中重试入口应存在（旧 setPanelRetry 行为）");
    await waitFor(cdp, "real translation completes", `(() => { const r = document.querySelector('[data-testid="picker-result"]'); const stop = document.querySelector('[data-testid="picker-stop"]'); return document.querySelector('[data-testid="picker-body"]')?.dataset.state === "ready" && r?.textContent.includes("[MOCK]") && stop?.disabled === true; })()`);
    await delay(320);
    const done = JSON.parse(
      await evalOn(cdp, `(() => {
        clearInterval(window.__firstSampler);
        return JSON.stringify({
          states: Array.from(new Set(window.__firstSamples.map((sample) => sample.state))),
          sawLoading: window.__firstSamples.some((sample) => sample.loading || sample.state === "loading"),
          sawStopEnabled: window.__firstSamples.some((sample) => sample.stopDisabled === false && sample.state !== "ready"),
          sawStopDisabledAtEnd: window.__firstSamples.some((sample) => sample.stopDisabled === true),
          text: document.querySelector('[data-testid="picker-result"]').textContent.slice(0, 120),
          speakDisabled: document.querySelector('[data-testid="picker-speak"]').disabled,
          copyDisabled: document.querySelector('[data-testid="picker-copy"]').disabled,
          stopDisabled: document.querySelector('[data-testid="picker-stop"]').disabled,
          live: document.querySelector('[data-testid="picker-live-indicator"]').classList.contains("is-live"),
          w: window.innerWidth, h: window.innerHeight,
          panelBg: getComputedStyle(document.querySelector('[data-testid="picker-panel"]')).backgroundColor,
          panelHidden: document.querySelector('[data-testid="picker-panel"]').hidden,
        });
      })()`)
    );
    assert(done.states.includes("ready") && done.sawLoading, `未观察到 loading→ready: ${JSON.stringify(done)}`);
    assert(done.sawStopEnabled && done.sawStopDisabledAtEnd, `停止按钮未在流中启用/结束后禁用: ${JSON.stringify(done)}`);
    assert(done.text.includes("[MOCK]"), `译文不是 mock 流结果: ${done.text}`);
    assert(done.speakDisabled === false && done.copyDisabled === false && done.stopDisabled === true && done.live === false, "完成后底部按钮状态错误");
    assert(done.w === 360, `auto 模式面板宽度应为 360: ${done.w}`);
    assert(done.h >= 240 && done.h <= 760, `auto 模式面板高度越界: ${done.h}`);
    assert(done.panelBg && done.panelBg !== "rgba(0, 0, 0, 0)", "结果面板未绘制纸面表面");
    // Real picker_copy through the footer button.
    await click(cdp, "picker-copy");
    await waitFor(cdp, "copy result toast", `document.querySelector('[data-testid="picker-toast"]')?.textContent === "已复制结果" && document.querySelector('[data-testid="picker-toast"]')?.hidden === false`);
  });

  await check("C2 面板技能快切：左上图标放射展开、纯图标选项、文字技能原地切换", async () => {
    await waitFor(cdp, "skill switch emblem ready", `!!document.querySelector('[data-testid="picker-skill-switch"]') && document.querySelector('[data-testid="picker-panel-title"]')?.textContent === "翻译"`);
    const trigger = JSON.parse(await evalOn(cdp, `(() => { const b = document.querySelector('[data-testid="picker-skill-switch"]'); const r = b.getBoundingClientRect(); const caret = b.querySelector('.pk-skill-switch-caret')?.getBoundingClientRect(); return JSON.stringify({ tag: b.tagName, text: b.textContent.trim(), svg: !!b.querySelector('svg'), caret: !!caret && caret.width >= 10 && caret.height >= 10, expanded: b.getAttribute('aria-expanded'), x: r.x, y: r.y }); })()`));
    assert(trigger.tag === "BUTTON" && trigger.text === "" && trigger.svg === true && trigger.caret === true && trigger.expanded === "false" && trigger.x < 60 && trigger.y < 60, `技能切换入口不是左上角纯图标按钮或缺少可点击角标: ${JSON.stringify(trigger)}`);
    // Hovering the emblem gives a visible Q-bouncy squash/rebound animation
    // on the button, its icon and the little chevron badge.
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(trigger.x + 14), y: Math.round(trigger.y + 14) });
    await delay(140);
    const hovered = JSON.parse(await evalOn(cdp, `(() => { const b = document.querySelector('[data-testid="picker-skill-switch"]'); const icon = b.querySelector('.pk-skill-svg'); const caret = b.querySelector('.pk-skill-switch-caret'); const bs = getComputedStyle(b); return JSON.stringify({ buttonAnimation: bs.animationName, iconAnimation: getComputedStyle(icon).animationName, caretAnimation: getComputedStyle(caret).animationName, transform: bs.transform, bg: bs.backgroundColor, border: bs.borderColor, shadow: bs.boxShadow }); })()`));
    assert(hovered.buttonAnimation.includes("pk-skill-trigger-boing") && hovered.iconAnimation.includes("pk-skill-icon-bop") && hovered.caretAnimation.includes("pk-skill-caret-hop"), `左上角图标悬浮缺少 Q 弹跳动动画: ${JSON.stringify(hovered)}`);
    assert(hovered.transform !== "none" && hovered.shadow !== "none", `左上角图标悬浮反馈不够明显: ${JSON.stringify(hovered)}`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 260, y: 240 });
    await delay(180);
    await click(cdp, "picker-skill-switch");
    await waitFor(cdp, "radial skill bloom expanded", `(() => { const m = document.querySelector('[data-testid="picker-skill-bloom"]'); return !!m && m.querySelectorAll('[data-testid^="picker-skill-option-"]').length === 5 && document.querySelector('[data-testid="picker-skill-switch"]')?.getAttribute('aria-expanded') === 'true'; })()`);
    await delay(780);
    await screenshot(cdp, "r2-picker-skill-bloom.png");
    const bloom = JSON.parse(await evalOn(cdp, `(() => { const m = document.querySelector('[data-testid="picker-skill-bloom"]'); const opts = Array.from(m.querySelectorAll('[data-testid^="picker-skill-option-"]')); const active = opts.find((o) => o.getAttribute('aria-checked') === 'true'); const rects = opts.map((o) => { const r = o.getBoundingClientRect(); const s = getComputedStyle(o); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), animation: s.animationName, radius: s.borderRadius }; }); return JSON.stringify({ ids: opts.map((o) => o.dataset.skillSwitchOption), active: active?.dataset.skillSwitchOption, iconOnly: opts.every((o) => o.textContent.trim() === '' && !!o.querySelector('svg')), labels: opts.map((o) => o.getAttribute('aria-label')), rects, scrim: !!document.querySelector('[data-testid="picker-skill-switcher-scrim"]'), sonar: !!document.querySelector('.pk-skill-bloom-sonar'), triggerColor: getComputedStyle(document.querySelector('[data-testid="picker-skill-switch"]')).backgroundColor }); })()`));
    assert(JSON.stringify(bloom.ids) === JSON.stringify(["translate", "summarize", "explain", "polish", "custom-keywords"]), `技能选项过滤/顺序错误: ${JSON.stringify(bloom.ids)}`);
    assert(bloom.active === "translate" && bloom.iconOnly === true && bloom.scrim === true, `技能选项不是纯图标或当前项错误: ${JSON.stringify(bloom)}`);
    assert(bloom.sonar === false, "展开时仍显示同心圆环（sonar）");
    assert(bloom.labels.every((label) => typeof label === "string" && label.length > 0), "技能图标缺少可访问名称/悬浮文字");
    assert(bloom.rects.every((r) => r.w === 38 && r.h === 38 && Number.parseFloat(r.radius) >= 18), `技能选项不是圆形图标按钮: ${JSON.stringify(bloom.rects)}`);
    assert(bloom.rects.every((r) => r.animation.includes("pk-skill-bloom-in")), `技能选项缺少放射绽放动画: ${JSON.stringify(bloom.rects.map((r) => r.animation))}`);
    const positions = new Set(bloom.rects.map((r) => `${r.x},${r.y}`));
    assert(positions.size === 5 && new Set(bloom.rects.map((r) => r.x)).size >= 4 && new Set(bloom.rects.map((r) => r.y)).size >= 4, `技能选项不是放射/弧形展开: ${JSON.stringify(bloom.rects)}`);
    // Hovering an icon shows one shared caption in the free top-right area —
    // no native title tooltip duplicate and no overlap with the icons or header title.
    const first = bloom.rects[0];
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: first.x + first.w / 2, y: first.y + first.h / 2 });
    await delay(160);
    const caption = JSON.parse(await evalOn(cdp, `(() => { const cap = document.querySelector('[data-testid="picker-skill-bloom-caption"]'); const opts = Array.from(document.querySelectorAll('[data-testid^="picker-skill-option-"]')); const cr = cap?.getBoundingClientRect(); const overlap = cr ? opts.some((o) => { const r = o.getBoundingClientRect(); return !(cr.right <= r.left || cr.left >= r.right || cr.bottom <= r.top || cr.top >= r.bottom); }) : false; return JSON.stringify({ text: cap?.textContent.trim() || "", count: document.querySelectorAll('[data-testid="picker-skill-bloom-caption"]').length, overlap, nativeTitles: opts.filter((o) => o.hasAttribute('title')).length, triggerTitle: document.querySelector('[data-testid="picker-skill-switch"]').hasAttribute('title'), pseudo: getComputedStyle(opts[0], '::after').content }); })()`));
    assert(caption.text === "翻译" && caption.count === 1, `技能选项悬浮标题缺失或重复: ${JSON.stringify(caption)}`);
    assert(caption.overlap === false && caption.nativeTitles === 0 && caption.triggerTitle === false && (caption.pseudo === "none" || caption.pseudo === "normal"), `技能标题与图标重叠或出现原生 tooltip 重复: ${JSON.stringify(caption)}`);
    await screenshot(cdp, "r2-picker-skill-caption.png");
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 265, y: 245 });
    await delay(160);
    const captionCleared = await evalOn(cdp, `document.querySelectorAll('[data-testid="picker-skill-bloom-caption"]').length === 0`);
    assert(captionCleared === true, "鼠标移开后悬浮标题未收起");
    // Switch to summarize: the same selected text is processed without a new picker-data event.
    await click(cdp, "picker-skill-option-summarize");
    await waitFor(cdp, "summarize skill switched on same selection", `document.querySelector('[data-testid="picker-panel-title"]')?.textContent === "总结" && document.querySelector('[data-testid="picker-source"]')?.textContent.includes("这是中文原文") && !document.querySelector('[data-testid="picker-skill-switcher"]')`);
    await waitFor(cdp, "summarize stream finished", `document.querySelector('[data-testid="picker-body"]')?.dataset.state === "ready" && document.querySelector('[data-testid="picker-result"]')?.textContent.includes("[MOCK]")`);
    // Open again and switch to the enabled custom text skill.
    await click(cdp, "picker-skill-switch");
    await waitFor(cdp, "bloom reopened for custom skill", `!!document.querySelector('[data-testid="picker-skill-option-custom-keywords"]')`);
    const activeAfter = await evalOn(cdp, `document.querySelector('[data-testid="picker-skill-option-summarize"]').getAttribute('aria-checked')`);
    assert(activeAfter === "true", `切换后当前技能高亮未更新: ${activeAfter}`);
    await click(cdp, "picker-skill-option-custom-keywords");
    await waitFor(cdp, "custom text skill switched", `document.querySelector('[data-testid="picker-panel-title"]')?.textContent === "提取关键词" && document.querySelector('[data-testid="picker-source"]')?.textContent.includes("这是中文原文")`);
    await waitFor(cdp, "custom skill stream finished", `document.querySelector('[data-testid="picker-body"]')?.dataset.state === "ready" && document.querySelector('[data-testid="picker-result"]')?.textContent.includes("[MOCK]")`);
    // Esc closes the bloom before closing the whole panel.
    await click(cdp, "picker-skill-switch");
    await waitFor(cdp, "bloom open for Esc", `!!document.querySelector('[data-testid="picker-skill-bloom"]')`);
    await evalOn(cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
    await waitFor(cdp, "Esc closes only the bloom", `!document.querySelector('[data-testid="picker-skill-bloom"]') && document.querySelector('[data-testid="picker-panel"]')?.hidden === false`);
  });

  await check("D 停止生成：保留部分译文、显示已停止、迟到内容不追加；重试后成功", async () => {
    const longText = "Please translate this long paragraph so the mock stream stays active long enough to stop it midway. ".repeat(2).trim();
    await emitTo(cdp, "picker", "picker-data", pickerData(longText));
    await waitFor(cdp, "toolbar back after new selection", `document.getElementById("panel").hidden === true && document.getElementById("toolbar").hidden === false`);
    await clickSelector(cdp, '#toolbar [data-skill="translate"]');
    await waitFor(cdp, "partial translation visible", `(() => { const r = document.querySelector('[data-testid="picker-result"]'); const stop = document.querySelector('[data-testid="picker-stop"]'); return document.querySelector('[data-testid="picker-panel"]')?.hidden === false && r?.textContent.includes("[MOCK]") && stop?.disabled === false; })()`, 8000);
    await click(cdp, "picker-stop");
    await waitFor(cdp, "stopped note and stop disabled", `document.querySelector('[data-testid="picker-stop-note"]')?.textContent === "已停止生成" && document.querySelector('[data-testid="picker-stop"]')?.disabled === true`);
    const partial = await evalOn(cdp, `document.querySelector('[data-testid="picker-result"]').textContent`);
    assert(partial.trim().length > 0, "停止后部分译文为空");
    await delay(700);
    const later = await evalOn(cdp, `document.querySelector('[data-testid="picker-result"]').textContent`);
    assert(later === partial, "停止后仍有迟到 chunk 追加");
    assert((await evalOn(cdp, `document.querySelectorAll('[data-testid="picker-stop-note"]').length`)) === 1, "停止说明重复");
    await click(cdp, "picker-retry");
    await waitFor(cdp, "retry completes", `(() => { const r = document.querySelector('[data-testid="picker-result"]'); return document.querySelector('[data-testid="picker-body"]')?.dataset.state === "ready" && r?.textContent.includes("[MOCK]") && document.querySelector('[data-testid="picker-stop"]')?.disabled === true && !document.querySelector('[data-testid="picker-stop-note"]'); })()`, 10000);
  });

  await check("E 真实引擎错误与重试（bad-key → 错误面板 → 恢复 → 重试成功）", async () => {
    const originalOnline = (await invoke(cdp, "get_state")).settings.provider.online;
    const bad = await invoke(cdp, "update_settings", { patch: { provider: { online: { ...originalOnline, apiKey: "bad-key" } } } });
    assert(bad && bad.state, "无法写入 bad-key");
    await emitTo(cdp, "picker", "picker-data", pickerData("Error path text"));
    await waitFor(cdp, "toolbar after bad-key data", `document.getElementById("panel").hidden === true`);
    await clickSelector(cdp, '#toolbar [data-skill="translate"]');
    await waitFor(cdp, "real error panel", `(() => { const e = document.querySelector('[data-testid="picker-error"]'); return e && e.textContent.includes("翻译失败") && e.textContent.length > 20; })()`, 12000);
    const errorInfo = JSON.parse(
      await evalOn(cdp, `(() => {
        const e = document.querySelector('[data-testid="picker-error"]');
        return JSON.stringify({
          text: e.textContent,
          retry: Boolean(e.querySelector('[data-testid="picker-error-retry"]')),
          settings: Boolean(e.querySelector('[data-testid="picker-error-settings"]')),
          stopDisabled: document.querySelector('[data-testid="picker-stop"]').disabled,
        });
      })()`)
    );
    assert(errorInfo.retry && errorInfo.settings, "错误面板缺少重试/打开设置操作");
    assert(errorInfo.stopDisabled === true, "错误态停止按钮应禁用");
    // Keys are write-only now: the get_state snapshot has no plaintext, so restoring means entering it again.
    const restored = await invoke(cdp, "update_settings", { patch: { provider: { online: { ...originalOnline, apiKey: "test-key" } } } });
    assert(restored && restored.state, "无法恢复 online 配置");
    await click(cdp, "picker-error-retry");
    await waitFor(cdp, "retry after restoring provider succeeds", `(() => { const r = document.querySelector('[data-testid="picker-result"]'); return !document.querySelector('[data-testid="picker-error"]') && document.querySelector('[data-testid="picker-body"]')?.dataset.state === "ready" && r?.textContent.includes("[MOCK]"); })()`, 12000);
  });

  await check("F 追问：真实 picker_followup 流式追加、历史输入与服务端失败静默", async () => {
    // The previous answer finished for a payload with suggestionsAvailable=true.
    await waitFor(cdp, "follow-up overlay visible", `!!document.querySelector('[data-testid="picker-followup"]') && document.querySelector('[data-testid="picker-followup-input"]')?.disabled === false`);
    await setInput(cdp, "picker-followup-input", "请进一步解释");
    await evalOn(cdp, `(() => { const el = document.querySelector('[data-testid="picker-followup-input"]'); el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); return true; })()`);
    await waitFor(cdp, "follow-up block streams real answer", `(() => { const b = document.querySelector('[data-testid="picker-followup-block"]'); const a = b?.querySelector('[data-testid="picker-followup-answer"]'); return b && b.textContent.includes("请进一步解释") && a && a.textContent.includes("[MOCK]"); })()`, 12000);
    await waitFor(cdp, "follow-up stream finished", `document.querySelector('[data-testid="picker-followup-input"]')?.disabled === false && document.querySelector('[data-testid="picker-stop"]')?.disabled === true`);
    const follow = JSON.parse(
      await evalOn(cdp, `(() => {
        const blocks = Array.from(document.querySelectorAll('[data-testid="picker-followup-block"]'));
        return JSON.stringify({
          count: blocks.length,
          question: blocks[0]?.querySelector(".pk-turn-question")?.textContent || "",
          answer: blocks[0]?.querySelector('[data-testid="picker-followup-answer"]')?.textContent || "",
          inputValue: document.querySelector('[data-testid="picker-followup-input"]').value,
          suggestionsHidden: !document.querySelector('[data-testid="picker-suggestions"]'),
          footerSpeakDisabled: document.querySelector('[data-testid="picker-speak"]').disabled,
        });
      })()`)
    );
    assert(follow.count === 1, `追问轮次数错误: ${follow.count}`);
    assert(follow.question.includes("请进一步解释") && follow.answer.includes("[MOCK]"), "追问问题/回答缺失");
    assert(follow.inputValue === "", "发送后输入框未清空");
    assert(follow.footerSpeakDisabled === false, "追问完成后朗读按钮应可用");
    // Mock chat completion is not JSON suggestions, so no chips are expected and no error toast either.
    await delay(600);
    const toastText = await evalOn(cdp, `(() => { const el = document.querySelector('[data-testid="picker-toast"]'); return !el || el.hidden ? "" : el.textContent; })()`);
    assert(!/建议|失败/.test(String(toastText || "")), `建议生成失败不应提示: ${toastText}`);
  });

  await check("G 截图结果面板（真实事件投递 + 真实后端错误边界）：标题/便签/目标语言/OCR 纯文本/追问入口", async () => {
    await emitTo(cdp, "picker", "picker-image", {
      requestId: "capture-e2e-translate",
      action: "translate",
      label: "翻译",
      targetLang: "auto",
      clipboard: true,
      hint: "截图已复制到剪贴板",
    });
    await waitFor(cdp, "image translate panel open", `document.querySelector('[data-testid="picker-panel-title"]')?.textContent === "翻译" && document.querySelector('[data-testid="picker-image-note"]')?.textContent === "截图已复制到剪贴板"`);
    const pending = JSON.parse(
      await evalOn(cdp, `(() => { const s = document.querySelector('[data-testid="picker-target-lang"]'); return JSON.stringify({ value: s.value, pending: Array.from(s.options).some(o => o.dataset.pendingTarget === "1" && o.textContent.includes("识别中")), selected: s.options[s.selectedIndex]?.textContent || "", loading: document.querySelector('[data-testid="picker-loading"]')?.textContent || "" }); })()`)
    );
    assert(pending.value === "" && pending.pending && pending.selected.includes("识别中"), `截图翻译识别中占位错误: ${JSON.stringify(pending)}`);
    assert(pending.loading.includes("处理中"), `截图翻译加载文案错误: ${pending.loading}`);

    await emitTo(cdp, "picker", "translate-event", { requestId: "capture-e2e-translate", type: "target", targetLang: "ja" });
    await waitFor(cdp, "image target resolved", `(() => { const s = document.querySelector('[data-testid="picker-target-lang"]'); return s?.value === "ja" && !Array.from(s.options).some(o => o.dataset.pendingTarget === "1"); })()`);
    await emitTo(cdp, "picker", "translate-event", { requestId: "capture-e2e-translate", type: "chunk", text: "## 見出し\n\n本文 **太字**" });
    await waitFor(cdp, "image markdown streamed", `document.querySelector('[data-testid="picker-result"] h2')?.textContent === "見出し" && document.querySelector('[data-testid="picker-result"] strong')?.textContent === "太字"`);
    await emitTo(cdp, "picker", "translate-event", { requestId: "capture-e2e-translate", type: "done" });
    await waitFor(cdp, "image translate done", `document.querySelector('[data-testid="picker-stop"]')?.disabled === true && !!document.querySelector('[data-testid="picker-result"] strong')`);

    // Switching target on a real screenshot translation goes through capture_retry.
    // No capture session exists for this synthetic picker-image request, so the
    // backend must answer with an error that the shared error panel surfaces.
    await setSelect(cdp, "picker-target-lang", "fr");
    await waitFor(cdp, "capture_retry rejects missing capture session", `(() => { const e = document.querySelector('[data-testid="picker-error"]'); return e && (e.textContent.includes("翻译失败") || e.textContent.includes("截图") || e.textContent.includes("重试失败")); })()`, 8000);

    await emitTo(cdp, "picker", "picker-image", {
      requestId: "capture-e2e-ocr",
      action: "ocr",
      label: "提取文字",
      targetLang: "auto",
      clipboard: true,
      hint: "",
    });
    await waitFor(cdp, "ocr panel open", `document.querySelector('[data-testid="picker-panel-title"]')?.textContent === "提取文字" && document.querySelector('[data-testid="picker-lang-control"]')?.hidden === true`);
    assert((await evalOn(cdp, `document.querySelector('[data-testid="picker-loading"]')?.textContent.includes("正在识别文字")`)) === true, "OCR loading 文案错误");
    await emitTo(cdp, "picker", "translate-event", { requestId: "capture-e2e-ocr", type: "chunk", text: "**literal** <b>tag</b>" });
    await waitFor(cdp, "ocr literal text rendered", `document.querySelector('[data-testid="picker-result"]')?.textContent === "**literal** <b>tag</b>"`);
    const literal = await evalOn(cdp, `(() => { const r = document.querySelector('[data-testid="picker-result"]'); return !r.querySelector("strong") && !r.querySelector("b"); })()`);
    assert(literal === true, "OCR 结果不应按 Markdown/HTML 渲染");
    await emitTo(cdp, "picker", "translate-event", { requestId: "capture-e2e-ocr", type: "done" });
    await waitFor(cdp, "ocr done shows follow-up", `document.querySelector('[data-testid="picker-stop"]')?.disabled === true && !!document.querySelector('[data-testid="picker-followup"]')`);
  });

  await check("H Pin 真实持久化（picker_pin remember=true）与取消固定", async () => {
    const pressedBefore = await evalOn(cdp, `document.querySelector('[data-testid="picker-pin"]').getAttribute("aria-pressed")`);
    assert(pressedBefore === "false", "初始应为未固定");
    await click(cdp, "picker-pin");
    await waitFor(cdp, "pin persisted", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.picker.panelPinned === true)`);
    assert((await evalOn(cdp, `document.querySelector('[data-testid="picker-pin"]').getAttribute("aria-pressed")`)) === "true", "Pin aria-pressed 未变 true");
    assert((await evalOn(cdp, `document.querySelector('[data-testid="picker-pin"]').getAttribute("aria-label")`)) === "取消固定", "固定后 aria-label 未切换");
    await click(cdp, "picker-pin");
    await waitFor(cdp, "unpin persisted", `window.__TAURI__.core.invoke("get_state", {}).then(r => r.settings.picker.panelPinned === false)`);
    assert((await evalOn(cdp, `document.querySelector('[data-testid="picker-pin"]').getAttribute("aria-pressed")`)) === "false", "取消固定后 aria-pressed 未恢复");
  });

  await check("I 标题栏真实 IPC 拖动窗口（picker_drag_panel）", async () => {
    await emitTo(cdp, "picker", "picker-data", pickerData("拖动测试原文"));
    await waitFor(cdp, "toolbar after data for drag", `document.getElementById("panel").hidden === true`);
    await clickSelector(cdp, '#toolbar [data-skill="summarize"]');
    await waitFor(cdp, "panel open for drag", `document.querySelector('[data-testid="picker-panel"]')?.hidden === false`);
    const before = await geometry(cdp);
    await evalOn(cdp, `(async () => {
      const head = document.querySelector('[data-testid="picker-panel-head"]');
      head.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, screenX: 400, screenY: 300 }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, screenX: 436, screenY: 318 }));
      await new Promise((resolve) => setTimeout(resolve, 180));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      await new Promise((resolve) => setTimeout(resolve, 280));
      return true;
    })()`);
    const after = await geometry(cdp);
    assert(after.x !== before.x || after.y !== before.y, `标题栏拖动未移动窗口: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    const draggingCleared = await evalOn(cdp, `!document.body.classList.contains("is-dragging-panel") && document.querySelector('[data-testid="picker-root"]').dataset.dragging === "false"`);
    assert(draggingCleared === true, "拖动结束后状态未清理");
  });

  await check("J 滚动模式缩放手柄：picker_resize 真实应用、lexora.panelSize 记忆、双击恢复 520×360", async () => {
    await evalOn(cdp, `localStorage.removeItem("lexora.panelSize"); true`);
    await emitTo(cdp, "picker", "picker-data", pickerData("滚动模式原文", { config: { panelMode: "scroll" } }));
    await waitFor(cdp, "toolbar in scroll data", `document.getElementById("panel").hidden === true`);
    await clickSelector(cdp, '#toolbar [data-skill="polish"]');
    await waitFor(cdp, "scroll panel opened", `document.querySelector('[data-testid="picker-panel"]')?.dataset.panelMode === "scroll" && document.querySelector('[data-testid="picker-resize-grip"]')?.hidden === false`);
    // Normalize any persisted manual size left by a previous test run, then
    // assert the product's default scroll size through the real double-click reset.
    await evalOn(cdp, `(() => { const grip = document.querySelector('[data-testid="picker-resize-grip"]'); grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, button: 0 })); return true; })()`);
    await waitFor(cdp, "scroll panel default 520x360", `window.innerWidth === 520 && window.innerHeight === 360 && localStorage.getItem("lexora.panelSize") === null`);
    await evalOn(cdp, `(async () => {
      const grip = document.querySelector('[data-testid="picker-resize-grip"]');
      grip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, screenX: 300, screenY: 300 }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, screenX: 390, screenY: 360 }));
      await new Promise((resolve) => setTimeout(resolve, 180));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      return true;
    })()`);
    const resized = JSON.parse(
      await evalOn(cdp, `JSON.stringify({ w: window.innerWidth, h: window.innerHeight, saved: localStorage.getItem("lexora.panelSize") })`)
    );
    assert(resized.w === 610 && resized.h === 420, `缩放手柄尺寸错误: ${JSON.stringify(resized)}`);
    assert(resized.saved, "缩放手柄未持久化 lexora.panelSize");
    assert(JSON.parse(resized.saved).width === 610 && JSON.parse(resized.saved).height === 420, `panelSize 值错误: ${resized.saved}`);

    // Double click the grip: forgets manual size and returns to default scroll size.
    await evalOn(cdp, `(() => { const grip = document.querySelector('[data-testid="picker-resize-grip"]'); grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, button: 0 })); return true; })()`);
    await waitFor(cdp, "double click resets panel to 520x360", `window.innerWidth === 520 && window.innerHeight === 360 && localStorage.getItem("lexora.panelSize") === null`);

    // New panel in scroll mode keeps the remembered manual size (resize then reopen).
    await evalOn(cdp, `(async () => {
      const grip = document.querySelector('[data-testid="picker-resize-grip"]');
      grip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, screenX: 300, screenY: 300 }));
      await new Promise((resolve) => setTimeout(resolve, 30));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, screenX: 330, screenY: 330 }));
      await new Promise((resolve) => setTimeout(resolve, 150));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      await new Promise((resolve) => setTimeout(resolve, 200));
      return true;
    })()`);
    const remembered = JSON.parse(await evalOn(cdp, `JSON.stringify({ w: window.innerWidth, h: window.innerHeight })`));
    assert(remembered.w === 550 && remembered.h === 390, `第二段手动尺寸错误: ${JSON.stringify(remembered)}`);
    // Close via the close button (hides the whole picker; API.close).
    await click(cdp, "picker-close");
    await waitFor(cdp, "close button hides picker", `window.__TAURI__.window.getCurrentWindow().isVisible().then(v => v === false)`);
    await revealWindow(cdp);
    await waitFor(cdp, "picker shown again", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
    await delay(200);
    // A fresh panel in scroll mode re-applies the remembered size.
    await emitTo(cdp, "picker", "picker-data", pickerData("滚动模式原文", { config: { panelMode: "scroll" } }));
    await waitFor(cdp, "toolbar after re-show", `document.getElementById("panel").hidden === true && document.getElementById("toolbar").hidden === false`);
    await clickSelector(cdp, '#toolbar [data-skill="polish"]');
    await waitFor(cdp, "remembered 550x390 applied", `window.innerWidth === 550 && window.innerHeight === 390`, 6000);
  });

  await check("K Esc 层级：先关面板并隐藏窗口；再按 Esc 只会关闭隐藏中的 picker", async () => {
    await waitFor(cdp, "panel open before Escape", `document.querySelector('[data-testid="picker-panel"]')?.hidden === false`);
    await evalOn(cdp, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true`);
    await waitFor(cdp, "Escape closes panel and hides window", `document.querySelector('[data-testid="picker-panel"]')?.hidden === true && window.__TAURI__.window.getCurrentWindow().isVisible().then(v => v === false)`);
    // Show again without data: toolbar returns; Escape with no panel/menu hides the window through picker_close.
    await revealWindow(cdp);
    await waitFor(cdp, "picker visible again with toolbar", `window.__TAURI__.window.getCurrentWindow().isVisible().then(v => v === true && document.getElementById("toolbar").hidden === false)`);
    await evalOn(cdp, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true`);
    await waitFor(cdp, "Escape with toolbar hides window", `window.__TAURI__.window.getCurrentWindow().isVisible().then(v => v === false)`);
    // Restore data for the screenshot pass.
    await revealWindow(cdp);
    await delay(200);
    await emitTo(cdp, "picker", "picker-data", pickerData("安静的桌面工具，像纸面阅读一样专注。"));
  });

  await check("L picker-toolbar 独立窗口：surface=toolbar、picker-toolbar-data、委托主 picker 与溢出菜单", async () => {
    await invoke(cdp, "picker_close", { surface: "panel" });
    await delay(150);
    await revealWindow(toolbarCdp);
    await waitFor(toolbarCdp, "toolbar window visible", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
    await emitTo(cdp, "picker-toolbar", "picker-toolbar-data", pickerData("工具栏窗口选中文本", { config: { compact: true } }));
    await waitFor(toolbarCdp, "toolbar surface renders picker-toolbar-data", `document.documentElement.lang === "zh-CN" && document.querySelector('[data-testid="picker-root"]')?.dataset.surface === "toolbar" && document.getElementById("toolbar")?.dataset.compact === "true" && !!document.querySelector('#toolbar [data-skill="translate"]')`);
    await waitFor(toolbarCdp, "toolbar surface resized to compact content", `window.innerWidth >= 200 && window.innerWidth <= 420 && window.innerHeight >= 30 && window.innerHeight <= 80`);
    const bg = JSON.parse(
      await evalOn(toolbarCdp, `(() => {
        const css = (el) => getComputedStyle(el).backgroundColor;
        return JSON.stringify({
          window: document.documentElement.dataset.window, html: css(document.documentElement), body: css(document.body),
          capsule: css(document.getElementById("toolbar")), panelHidden: document.getElementById("panel").hidden,
          w: window.innerWidth, h: window.innerHeight,
        });
      })()`)
    );
    assert(bg.window === "picker-toolbar", `工具栏窗口标记错误: ${bg.window}`);
    assert(/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(bg.html) && /^(rgba\(0, 0, 0, 0\)|transparent)$/.test(bg.body), "工具栏窗口文档背景不透明");
    assert(bg.capsule && bg.capsule !== "rgba(0, 0, 0, 0)" && bg.panelHidden === true, "工具栏表面或面板隐藏状态错误");
    assert(bg.w <= 420 && bg.h >= 28 && bg.h <= 80, `compact 工具栏窗口尺寸异常: ${bg.w}x${bg.h}`);

    // Clicking a panel-opening skill delegates to the main picker through picker_toolbar_run_skill.
    // There is no live selection cached in this synthetic run, so the real backend returns an error toast.
    await clickSelector(toolbarCdp, '#toolbar [data-skill="translate"]');
    await waitFor(toolbarCdp, "delegation failure toast", `document.querySelector('[data-testid="picker-toast"]')?.hidden === false && document.querySelector('[data-testid="picker-toast"]')?.textContent.includes("无法打开工具面板")`, 8000);
    assert((await evalOn(toolbarCdp, `document.getElementById("panel").hidden`)) === true, "工具栏窗口不应自行展开面板");

    // Copy runs locally with the real picker_copy command.
    await clickSelector(toolbarCdp, '#toolbar [data-skill="copy"]');
    await waitFor(toolbarCdp, "toolbar copy toast", `document.querySelector('[data-testid="picker-toast"]')?.textContent === "已复制选中文本"`, 6000);

    // Overflow menu opens, widens the surface and lists remaining skills + configuration items.
    await click(toolbarCdp, "picker-more");
    await waitFor(toolbarCdp, "toolbar menu visible", `document.querySelector('[data-testid="picker-menu"]')?.dataset.visible === "true"`, 6000);
    const menu = JSON.parse(
      await evalOn(toolbarCdp, `(() => {
        const m = document.querySelector('[data-testid="picker-menu"]');
        return JSON.stringify({
          skills: m.querySelectorAll("[data-skill]").length,
          disableInApp: m.querySelector('[data-testid="picker-menu-disable-in-app"]')?.textContent || "",
          disableInAppDisabled: m.querySelector('[data-testid="picker-menu-disable-in-app"]')?.disabled,
          settings: m.querySelector('[data-testid="picker-menu-open-settings"]')?.textContent || "",
          disableTool: m.querySelector('[data-testid="picker-menu-disable-tool"]')?.textContent || "",
          h: window.innerHeight, w: window.innerWidth,
          top: m.getBoundingClientRect().top, bottom: m.getBoundingClientRect().bottom,
          viewportH: window.innerHeight,
        });
      })()`)
    );
    assert(menu.disableInApp.includes("在此应用中禁用") && menu.disableInApp.includes("Notepad") && menu.disableInAppDisabled === false, `禁用当前应用菜单项错误: ${JSON.stringify(menu)}`);
    assert(menu.settings.includes("划词设置") && menu.disableTool.includes("禁用划词工具"), "配置菜单项缺失");
    assert(menu.h > 80 && menu.h <= 620, `菜单展开后窗口高度异常: ${menu.h}`);
    assert(menu.bottom <= menu.viewportH + 1, `菜单被窗口底部裁切: bottom=${menu.bottom} viewport=${menu.viewportH}`);
    console.log("PICKER_MENU_GEOM", await evalOn(toolbarCdp, `(() => { const m = document.querySelector('[data-testid="picker-menu"]'); const t = document.getElementById('toolbar'); const mr = m.getBoundingClientRect(), tr = t.getBoundingClientRect(), cs = getComputedStyle(m); const st = document.getElementById('picker'); const sr = st.getBoundingClientRect(), ss = getComputedStyle(st); return JSON.stringify({ stage: { left: sr.left, right: sr.right, width: sr.width, padding: ss.padding, gap: ss.gap, overflow: ss.overflow, scrollWidth: st.scrollWidth, clientWidth: st.clientWidth, alignItems: ss.alignItems }, innerWidth: window.innerWidth, innerHeight: window.innerHeight, dpr: devicePixelRatio, toolbar: { left: tr.left, right: tr.right, width: tr.width, settled: t.getAttribute('data-settled'), visibility: getComputedStyle(t).visibility, shadow: getComputedStyle(t).boxShadow }, menu: { left: mr.left, right: mr.right, width: mr.width, top: mr.top, bottom: mr.bottom, offsetLeft: m.offsetLeft, offsetWidth: m.offsetWidth, position: cs.position, alignSelf: cs.alignSelf, marginRight: cs.marginRight, marginTop: cs.marginTop, shadow: cs.boxShadow, radius: cs.borderRadius, bg: cs.backgroundColor, opacity: cs.opacity, transform: cs.transform, animationDuration: cs.transitionDuration }, docScrollWidth: document.documentElement.scrollWidth, labels: Array.from(m.querySelectorAll('.pk-menu-item-label')).map((el) => ({ text: el.textContent, right: el.getBoundingClientRect().right, width: el.getBoundingClientRect().width })) }); })()`));
    await screenshot(toolbarCdp, "r2-picker-toolbar-menu.png");

    // Esc closes the menu first without hiding the window.
    await evalOn(toolbarCdp, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true`);
    await waitFor(toolbarCdp, "Escape closes toolbar menu", `!document.querySelector('[data-testid="picker-menu"]')`);
    assert((await evalOn(toolbarCdp, `window.__TAURI__.window.getCurrentWindow().isVisible()`)) === true, "Esc 关闭菜单时不应隐藏工具栏窗口");
    // Real disable-tool action persists picker.enabled=false and hides the toolbar; restore afterwards.
    await evalOn(toolbarCdp, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true`);
    await waitFor(toolbarCdp, "Escape with no menu hides toolbar", `window.__TAURI__.window.getCurrentWindow().isVisible().then(v => v === false)`);
    const disabled = await invoke(toolbarCdp, "picker_disable_tool");
    assert(disabled.ok === true, "picker_disable_tool 调用失败");
    const state = await invoke(toolbarCdp, "get_state");
    assert(state.settings.picker.enabled === false, "禁用划词工具未持久化");
    const restored = await invoke(toolbarCdp, "update_settings", { patch: { picker: { enabled: true } } });
    assert(restored && restored.state, "无法恢复 picker.enabled=true");
  });

  await check("M 视觉证据：面板有译文/追问与工具栏截图", async () => {
    await revealWindow(cdp);
    await waitFor(cdp, "picker visible for screenshot", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
    const geom = await geometry(cdp);
    if (geom.x < 0 || geom.y < 0 || geom.x > 900 || geom.y > 700) {
      await evalOn(cdp, `(async () => { try { const P = window.__TAURI__.dpi?.LogicalPosition; if (P) await window.__TAURI__.window.getCurrentWindow().setPosition(new P(180, 160)); } catch (error) {} return true; })()`);
      await delay(200);
    }
    await emitTo(cdp, "picker", "picker-data", pickerData("安静的桌面工具，像纸面阅读一样专注。", { config: { locale: "zh" } }));
    await waitFor(cdp, "toolbar for screenshot", `document.getElementById("panel").hidden === true && !document.getElementById("toolbar").hidden`);
    await delay(350);
    const toolbarShot = await screenshot(cdp, "r2-picker-toolbar.png");
    await clickSelector(cdp, '#toolbar [data-skill="translate"]');
    await waitFor(cdp, "translated result for screenshot", `document.querySelector('[data-testid="picker-body"]')?.dataset.state === "ready" && document.querySelector('[data-testid="picker-result"]')?.textContent.includes("[MOCK]")`, 12000);
    await delay(350);
    const panelShot = await screenshot(cdp, "r2-picker-panel.png");
    if (!toolbarShot || !panelShot) console.log("NOTE  截图未能写入 .tmp-ui（不影响真实 DOM 断言）");
  });

  await check("N 页面运行期间无未捕获异常/console.error", async () => {
    assert(pageErrors.picker.length === 0, `picker 页面错误: ${pageErrors.picker.slice(0, 5).join(" | ")}`);
    // The toolbar page legitimately receives an error-state toast from delegation; only exceptions are fatal there.
    const toolbarExceptions = pageErrors.toolbar.filter((entry) => entry.startsWith("exception:"));
    assert(toolbarExceptions.length === 0, `toolbar 页面异常: ${toolbarExceptions.slice(0, 5).join(" | ")}`);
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
    console.log("\n=== R2 P3 PICKER E2E SUMMARY ===");
    for (const entry of failed) console.log(` - ${entry.name}: ${entry.message}`);
    console.log(`${checks.length - failed.length}/${checks.length} 项通过`);
    try {
      cdp?.close();
    } catch {
      /* ignore */
    }
    try {
      toolbarCdp?.close();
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
