#!/usr/bin/env node
/**
 * R2 P4 settings real-application gate.
 *
 * Runs the isolated debug build (npm run build:e2e) with a temporary data dir,
 * a private mock OpenAI server, a local mock release API (LEXORA_UPDATE_API)
 * and WebView2 CDP. Every interaction goes through the real React DOM and real
 * Tauri IPC; nothing is mocked in the renderer.
 *
 *   node tests/r2/settings-e2e.mjs
 *
 * Env: LEXORA_E2E_EXE, LEXORA_CDP_PORT (default 9345), LEXORA_E2E_TIMEOUT_MS.
 * The script only exercises UI + local mock servers: it never downloads an
 * engine/model, installs an update or toggles Windows autostart.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CdpClient, delay } from "./lib/cdp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const exe = path.resolve(
  process.env.LEXORA_E2E_EXE || path.join(root, "src-tauri", "target", "debug", "lexora.exe")
);
const cdpPort = Number(process.env.LEXORA_CDP_PORT || 9345);
const timeoutMs = Math.max(5000, Number(process.env.LEXORA_E2E_TIMEOUT_MS || 20000));
const mockScript = path.join(root, "tests", "mock-openai-server.js");
const checks = [];
let cdp = null;
let app = null;
let mock = null;
let updateServer = null;
let dataDir = "";
let pageErrors = [];
let mockPort = 0;
let mockBaseUrl = "";
let updatePort = 0;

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
    const server = createNetServer();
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
    const server = createNetServer();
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

async function click(selector) {
  const result = await evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert(result === true, `找不到或无法点击 ${selector}`);
  await delay(60);
}

async function setInput(selector, value) {
  const result = await evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  assert(result === true, `找不到输入框 ${selector}`);
  await delay(40);
}

async function blur(selector) {
  const result = await evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.blur();
    return true;
  })()`);
  assert(result === true, `找不到输入框 ${selector}`);
  await delay(40);
}

async function setSelect(selector, value) {
  const result = await evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  assert(result === true, `找不到下拉框 ${selector}`);
  await delay(80);
}

async function pickDropdown(id, value) {
  await click(`#${id}`);
  await waitFor(
    `dropdown ${id} shows ${value}`,
    `!!document.querySelector('[data-testid="${id}-option"][data-value="${value}"]')`
  );
  await click(`[data-testid="${id}-option"][data-value="${value}"]`);
  await delay(80);
}

async function pressKey(init) {
  await evalPage(`window.dispatchEvent(new KeyboardEvent("keydown", ${JSON.stringify({
    bubbles: true,
    cancelable: true,
    ...init,
  })})); true`);
  await delay(50);
}

async function invoke(command, args = {}) {
  return await evalPage(
    `window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`
  );
}

async function readSettings(expr = "r.settings") {
  return await evalPage(
    `window.__TAURI__.core.invoke("get_state", {}).then(r => (${expr}))`
  );
}

async function waitSetting(description, expr, timeout = timeoutMs) {
  await waitFor(description, `window.__TAURI__.core.invoke("get_state", {}).then(r => !!(${expr}))`, timeout);
}

async function toastText() {
  return await evalPage(`Array.from(document.querySelectorAll('[data-testid="toast"]')).map(t => t.textContent || "").join(" | ")`);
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

function startUpdateServer() {
  return new Promise((resolve) => {
    const body =
      "## What changed in 9.9.9\n\n" +
      "- A long release note line used to verify the clamp, expand toggle and safe Markdown rendering across the settings window: ".repeat(4) +
      "\n\n- Table support\n\n| Column | Value |\n| --- | --- |\n| one | two |\n\n" +
      "- See [the release page](https://example.com/releases/v9.9.9)\n\n" +
      "- Raw HTML must stay escaped: <script>window.__lexoraPwned = 1</script> **bold**\n";
    updateServer = createServer((request, response) => {
      if (request.method === "GET" && request.url && request.url.startsWith("/releases")) {
        const release = (tag, prerelease, bodyText, draft = false) => ({
          tag_name: tag,
          name: `Lexora ${tag.replace(/^v/, "")}`,
          draft,
          prerelease,
          body: bodyText,
          published_at: "2026-12-19T10:00:00Z",
          assets: [
            {
              name: `Lexora-${tag.replace(/^v/, "")}-win-x64.exe`,
              browser_download_url: `https://example.com/Lexora-${tag.replace(/^v/, "")}-win-x64.exe`,
              size: 9876543,
            },
          ],
        });
        const payload = JSON.stringify([
          release("v9.9.10-rc1", true, "## Preview notes\n\n- rc1"),
          release("v9.9.9", false, body),
          release("v9.9.10-rc2", true, "## What's new in 9.9.10-rc2\n\n- Preview channel notes"),
          release("v9.9.11", false, "## Draft\n\n- must be ignored", true),
        ]);
        response.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "content-length": Buffer.byteLength(payload),
        });
        response.end(payload);
        return;
      }
      response.writeHead(404, { "content-type": "application/json" });
      response.end("{}");
    });
    updateServer.listen(0, "127.0.0.1", () => {
      updatePort = updateServer.address().port;
      resolve();
    });
  });
}

async function main() {
  assert(existsSync(exe), `找不到 ${exe}；请先运行 npm run build:e2e`);
  assert(Number.isInteger(cdpPort) && cdpPort > 1024 && cdpPort < 65536, "LEXORA_CDP_PORT 无效");
  await assertPortFree(cdpPort);

  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-r2-settings-"));
  for (const dir of ["logs", "models", "engine"]) mkdirSync(path.join(dataDir, dir), { recursive: true });
  mockPort = await getFreePort();
  mockBaseUrl = `http://127.0.0.1:${mockPort}/v1`;
  await startUpdateServer();

  const settings = {
    version: 11,
    picker: {
      enabled: true,
      compact: false,
      defaultTargetLang: "auto",
      blacklist: [],
      maxChars: 5000,
      searchEngine: "google",
      panelMode: "auto",
      clipboardFallback: true,
      skills: ["translate", "summarize", "explain", "read", "copy", "search"],
      captureSkills: ["pin", "shape", "arrow", "pen", "text", "mosaic", "ocr", "translate", "explain"],
      prompts: { translate: "", wordLookup: "", summarize: "", explain: "", polish: "" },
      capturePrompts: { translate: "", wordLookup: "", explain: "" },
      customSkills: [],
    },
    provider: {
      mode: "online",
      online: {
        preset: "custom",
        baseUrl: mockBaseUrl,
        modelsBaseUrl: "",
        apiKey: "test-key",
        model: "mock-qwen",
        timeoutMs: 15000,
        temperature: 0.2,
        maxTokens: 512,
      },
      local: { selectedModel: "", contextSize: 4096, threads: 0, gpuLayers: 0, autoStart: false, keepRunning: false },
    },
    app: { closeToTray: true, startAtLogin: false, animations: true, theme: "light", language: "zh" },
    quick: { enabled: true, hotkey: "Alt+X", sourceLang: "auto", targetLang: "zh", prompt: "", wordLookupPrompt: "", pinned: false },
    capture: { regionShortcut: "Win+Shift+X" },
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
  env.LEXORA_UPDATE_API = `http://127.0.0.1:${updatePort}/releases?per_page=100`;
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
          return (
            url.hostname === "tauri.localhost" &&
            (url.pathname === "/index.html" || url.pathname === "/")
          );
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
  assert(target, `没有找到 settings 窗口的 CDP target${tailLog()}`);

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

  await waitFor(
    "React settings mount and first state",
    `!!document.querySelector('.st-shell') && !!document.querySelector('[data-testid="provider-online-panel"]') && !!document.querySelector('#save-status')`
  );
  await waitFor("settings window visible", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
  await delay(300);

  await check("A1 新界面：左侧分组导航 + 右侧单一工作区，真实挂载且为有边框纸面窗口", async () => {
    const info = JSON.parse(
      await evalPage(`(() => {
        const shell = document.querySelector('.st-shell');
        const side = document.querySelector('.st-side').getBoundingClientRect();
        const main = document.querySelector('.st-main').getBoundingClientRect();
        const nav = Array.from(document.querySelectorAll('.st-nav-item')).map((n) => n.getAttribute('data-nav'));
        const groups = Array.from(document.querySelectorAll('.st-nav-label')).map((n) => n.textContent.trim());
        const visiblePanels = Array.from(document.querySelectorAll('[data-panel]')).filter((p) => !p.hidden).map((p) => p.getAttribute('data-panel'));
        return JSON.stringify({
          title: document.title,
          lang: document.documentElement.lang,
          shell: !!shell && shell.getBoundingClientRect().height >= innerHeight - 1,
          side: Math.round(side.width),
          main: Math.round(main.width),
          nav,
          groups,
          visiblePanels,
          htmlBg: getComputedStyle(document.documentElement).backgroundColor,
          bodyBg: getComputedStyle(document.body).backgroundColor,
          shellBg: getComputedStyle(shell).backgroundColor,
          saveState: document.querySelector('#save-status').getAttribute('data-state'),
          saveText: document.querySelector('#save-status').textContent.trim(),
          badgeTone: document.querySelector('[data-testid="provider-badge"]')?.getAttribute('data-tone'),
          overviewBadge: document.querySelector('[data-testid="overview-provider-badge"]')?.textContent.trim(),
          heroCount: document.querySelectorAll('[data-panel="overview"] .st-hero').length,
          titleCopies: Array.from(document.querySelectorAll('#workspace-title, .st-brand-title')).filter((el) => getComputedStyle(el).display !== 'none' && el.textContent.trim() === 'Lexora 设置').length,
          brandTextVisible: (() => { const b = document.querySelector('.st-brand-title'); return !!b && getComputedStyle(b).display !== 'none'; })(),
          openButtonLabels: Array.from(document.querySelectorAll('[data-panel="overview"] .st-link-btn')).map((b) => b.textContent.trim()),
          cardValueSizes: Array.from(document.querySelectorAll('[data-panel="overview"] .st-stat-value')).map((el) => parseFloat(getComputedStyle(el).fontSize)),
          statValueCount: document.querySelectorAll('[data-panel="overview"] .st-stat-value').length,
          rowWeightList: Array.from(document.querySelectorAll('[data-panel="overview"] .st-stat-rows dt, [data-panel="overview"] .st-stat-rows dd')).map((el) => parseInt(getComputedStyle(el).fontWeight, 10) || 400),
          moduleTitleWeights: Array.from(document.querySelectorAll('[data-panel="overview"] .st-stat-title')).map((el) => parseInt(getComputedStyle(el).fontWeight, 10)),
          brandText: document.querySelector('.st-brand-title')?.textContent.trim() || '',
          pageTitleVisible: (() => { const h = document.querySelector('#workspace-title'); if (!h) return false; const r = h.getBoundingClientRect(); const s = getComputedStyle(h); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 2 && r.height > 2; })(),
          rowGroupCount: document.querySelectorAll('[data-panel="overview"] .st-stat-rows').length,
          theme: document.documentElement.dataset.theme,
          hOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        });
      })()`)
    );
    assert(info.title.length > 0 && info.lang.startsWith("zh"), `标题或语言异常: ${info.title}/${info.lang}`);
    assert(info.shell === true, "settings shell 未填满窗口");
    assert(info.side >= 180 && info.main > info.side, `左右布局尺寸异常: ${JSON.stringify(info)}`);
    assert(info.nav.join(",") === "overview,quick,chat,record,notes,picker,provider,tools,hotkey,app,about", `导航项不完整: ${info.nav.join(",")}`);
    assert(info.groups.length >= 2, `分组导航缺少可见分组标签: ${info.groups.join(" / ")}`);
    assert(info.visiblePanels.join(",") === "overview", `初始应只显示 overview: ${info.visiblePanels.join(",")}`);
    assert(info.bodyBg !== "rgba(0, 0, 0, 0)" && info.bodyBg !== "transparent", `普通窗口背景透明异常: ${info.bodyBg}`);
    assert(info.shellBg !== "rgba(0, 0, 0, 0)" && info.shellBg !== "transparent", `shell 背景透明异常: ${info.shellBg}`);
    assert(info.hOverflow === false, "页面存在横向溢出");
    assert(info.saveState === "idle" && info.saveText.length > 0, `保存状态初始异常: ${info.saveState}/${info.saveText}`);
    assert(info.badgeTone === "ok", `在线服务徽标状态异常: ${info.badgeTone}`);
    assert(info.overviewBadge === undefined && info.heroCount === 0, `overview 仍有重复 hero/状态块: ${JSON.stringify(info)}`);
    assert(info.brandTextVisible === true && info.brandText === 'Lexora', `侧栏品牌文字缺失: ${JSON.stringify(info)}`);
    assert(info.pageTitleVisible === false, `概览页顶部仍显示重复标题: ${JSON.stringify(info)}`);
    assert(info.openButtonLabels.every((text) => text === ""), `概览卡片仍重复“打开”文字: ${JSON.stringify(info.openButtonLabels)}`);
    assert(info.statValueCount === 0 && info.cardValueSizes.length === 0, `概览仍有大号主值: ${JSON.stringify(info)}`);
    assert(info.rowGroupCount >= 4 && info.rowWeightList.length >= 7 && info.rowWeightList.every((w) => w <= 400), `概览两列信息存在加粗: ${JSON.stringify(info.rowWeightList)}`);
    assert(info.moduleTitleWeights.length === 4 && info.moduleTitleWeights.every((w) => w >= 600), `模块名称未保持加粗: ${JSON.stringify(info.moduleTitleWeights)}`);
  });

  await check("A2 菜单导航切换唯一工作区、标题与 aria-current；overview 快捷入口可达", async () => {
    const sections = ["provider", "picker", "quick", "hotkey", "app", "about"];
    for (const section of sections) {
      await click(`[data-testid="nav-${section}"]`);
      const state = JSON.parse(
        await evalPage(`(() => {
          const visible = Array.from(document.querySelectorAll('[data-panel]')).filter((p) => !p.hidden).map((p) => p.getAttribute('data-panel'));
          const current = document.querySelector('.st-nav-item[aria-current="page"]')?.getAttribute('data-nav');
          const title = document.querySelector('#workspace-title')?.textContent.trim();
          const overflow = (() => { const el = document.querySelector('#workspace-content'); return el.scrollWidth > el.clientWidth + 1; })();
          return JSON.stringify({ visible, current, title, overflow });
        })()`)
      );
      assert(state.visible.join(",") === section, `${section} 导航后面板可见性错误: ${state.visible.join(",")}`);
      assert(state.current === section, `${section} 缺少 aria-current: ${state.current}`);
      assert(state.title && state.title.length > 0, `${section} 标题为空`);
      assert(state.overflow === false, `${section} 内容区横向溢出`);
    }
    /* overview 快捷打开模型服务 */
    await click('[data-testid="nav-overview"]');
    await evalPage(`document.querySelector('[data-panel="overview"] button[aria-label]').click(); true`);
    await delay(80);
    assert(
      (await evalPage(`!document.querySelector('[data-panel="provider"]').hidden`)) === true,
      "overview 快捷入口未打开模型服务"
    );
  });

  await check("B1 在线服务：真实 test_online 成功、拉取模型与自定义/已有模型持久化", async () => {
    await click('[data-testid="nav-provider"]');
    await click("#test-connection");
    await waitFor(
      "test_online success badge",
      `(() => { const b = document.querySelector('#test-badge'); return b && b.getAttribute('data-tone') === 'ok' && /ms|毫秒/.test(b.textContent); })()`
    );
    assert((await evalPage(`document.querySelector('#test-error').hidden`)) === true, "测试成功仍显示错误");

    await click("#fetch-online-models");
    await waitFor(
      "models fetched with hint",
      `(() => { const h = document.querySelector('#online-model-hint'); return h && !h.hidden && h.textContent.trim().length > 0; })()`
    );
    await waitSetting(
      "fetched models persisted",
      `Array.isArray(r.settings.provider.online.models) && r.settings.provider.online.models.includes("mock-qwen")`
    );
    await waitSetting(
      "model context/output metadata persisted",
      `r.settings.provider.online.modelLimits?.["mock-qwen"]?.contextWindow === 32768 && r.settings.provider.online.modelLimits?.["mock-qwen"]?.maxOutputTokens === 4096`
    );
    await click("#online-model");
    await waitFor(
      "models fetched into dropdown",
      `!!document.querySelector('[data-testid="online-model-option"][data-value="mock-qwen"]')`
    );
    const fetched = JSON.parse(
      await evalPage(`JSON.stringify({ hint: document.querySelector('#online-model-hint').textContent.trim(), hidden: document.querySelector('#online-model-hint').hidden, opts: Array.from(document.querySelectorAll('[data-testid="online-model-option"]')).map(o => o.getAttribute('data-value')) })`)
    );
    assert(fetched.hidden === false && fetched.hint.length > 0, `拉取模型后缺少提示: ${JSON.stringify(fetched)}`);
    assert(fetched.opts.includes("__custom__"), "模型下拉缺少自定义入口");
    /* 模型下拉支持搜索过滤 */
    await setInput("#online-model-search", "not-a-model");
    await waitFor(
      "model search empty state",
      `document.querySelectorAll('[data-testid="online-model-option"]').length === 0 && !!document.querySelector('.st-dropdown-empty')`
    );
    await setInput("#online-model-search", "mock");
    await waitFor(
      "model search filters to mock-qwen",
      `document.querySelectorAll('[data-testid="online-model-option"]').length === 1 && !!document.querySelector('[data-testid="online-model-option"][data-value="mock-qwen"]')`
    );
    await click('[data-testid="online-model-option"][data-value="mock-qwen"]');
    await waitSetting("existing model persisted", `r.settings.provider.online.model === "mock-qwen"`);

    /* 选择自定义模型并 blur 保存 */
    await pickDropdown("online-model", "__custom__");
    await waitFor("custom model input focused", `!!document.querySelector('#online-model-custom') && document.activeElement === document.querySelector('#online-model-custom')`);
    await setInput("#online-model-custom", "  custom-e2e-model  ");
    await blur("#online-model-custom");
    await waitSetting("custom model persisted", `r.settings.provider.online.model === "custom-e2e-model"`);

    /* 切换回已有模型清空自定义模式与草稿 */
    await pickDropdown("online-model", "mock-qwen");
    await waitFor("custom input closed", `!document.querySelector('#online-model-custom')`);
    await waitSetting("existing model persisted", `r.settings.provider.online.model === "mock-qwen"`);

    /* 保存后的模型 API Key 不可查看、不再返回前端，只保留加密标记 */
    const keyUi = JSON.parse(await evalPage(`JSON.stringify({
      type: document.querySelector('#online-api-key').type,
      value: document.querySelector('#online-api-key').value,
      hasClear: !!document.querySelector('#clear-online-key'),
      saveText: document.querySelector('#save-online-key')?.textContent.trim() || "",
      clearText: document.querySelector('#clear-online-key')?.textContent.trim() || "",
      clearIcon: !!document.querySelector('#clear-online-key svg'),
      keyStatus: !!document.querySelector('.st-key-status'),
      keyLink: document.querySelector('[data-testid="online-key-link"]')?.getAttribute('href') || "",
      keyLinkText: document.querySelector('[data-testid="online-key-link"]')?.textContent.trim() || ""
    })`));
    assert(keyUi.type === "password" && keyUi.value === "" && keyUi.hasClear, `模型 API Key 保存后仍可查看: ${JSON.stringify(keyUi)}`);
    assert(keyUi.saveText === "保存" && keyUi.clearText === "清除" && keyUi.clearIcon === false && keyUi.keyStatus === false, `模型 API Key 操作区文案/图标/状态提示错误: ${JSON.stringify(keyUi)}`);
    // The fixture uses the custom preset, which has no known console URL.
    // DeepSeek/OpenAI/... key links are covered by the provider panel unit tests.
    assert(keyUi.keyLink === "" && keyUi.keyLinkText === "", `自定义接口不应显示获取 Key 链接: ${JSON.stringify(keyUi)}`);
    const publicKey = JSON.parse(await readSettings(`JSON.stringify({ apiKey: r.settings.provider.online.apiKey, apiKeySet: r.settings.provider.online.apiKeySet })`));
    assert(publicKey.apiKey === undefined && publicKey.apiKeySet === true, `get_state 泄露模型 Key: ${JSON.stringify(publicKey)}`);
    const rawModelSettings = readFileSync(path.join(dataDir, "settings.json"), "utf8");
    const rawModelSecrets = readFileSync(path.join(dataDir, "secrets.json"), "utf8");
    assert(!rawModelSettings.includes("test-key") && !rawModelSecrets.includes("test-key"), "模型 API Key 明文落盘");
  });

  await check("B2 在线服务：500ms 防抖自动保存、预设切换清空凭据并可恢复", async () => {
    /* 防抖：输入后立刻检查仍是旧值，超过 500ms 后真实落盘且 trim baseUrl */
    const debounceUrl = `${mockBaseUrl}/debounced`;
    await setInput("#online-base-url", `  ${debounceUrl}  `);
    const immediate = await readSettings("r.settings.provider.online.baseUrl");
    assert(immediate === mockBaseUrl, `输入后立即保存（未防抖）: ${immediate}`);
    await waitSetting("debounced baseUrl trimmed and saved", `r.settings.provider.online.baseUrl === ${JSON.stringify(debounceUrl)}`);
    await waitFor(
      "save status reaches saved/idle",
      `['saved', 'idle'].includes(document.querySelector('#save-status').getAttribute('data-state'))`
    );
    /* 还原 mock 地址（blur 立即冲刷） */
    await setInput("#online-base-url", mockBaseUrl);
    await blur("#online-base-url");
    await waitSetting("baseUrl restored after debounce", `r.settings.provider.online.baseUrl === ${JSON.stringify(mockBaseUrl)}`);

    /* 切换预设 openai：清空 key/model 并写入预设 URL */
    await click("#online-preset");
    await waitFor(
      "preset options show provider logos",
      `(() => { const opts = Array.from(document.querySelectorAll('[data-testid="online-preset-option"]')); return opts.length >= 8 && opts.every((opt) => !!opt.querySelector('svg')); })()`
    );
    await click("#online-preset");
    await pickDropdown("online-preset", "openai");
    await waitSetting(
      "preset switch persisted",
      `r.settings.provider.online.preset === "openai" && r.settings.provider.online.baseUrl === "https://api.openai.com/v1" && r.settings.provider.online.apiKeySet === false && r.settings.provider.online.model === ""`
    );
    const afterPreset = JSON.parse(await evalPage(`JSON.stringify({ base: document.querySelector('#online-base-url').value, key: document.querySelector('#online-api-key').value, hint: document.querySelector('.st-field .st-hint')?.textContent || '' })`));
    assert(afterPreset.base === "https://api.openai.com/v1" && afterPreset.key === "", `预设切换后输入框未同步: ${JSON.stringify(afterPreset)}`);

    /* 恢复自定义 + mock 服务配置 */
    await pickDropdown("online-preset", "custom");
    await waitSetting("custom preset persisted", `r.settings.provider.online.preset === "custom" && r.settings.provider.online.baseUrl === ""`);
    await setInput("#online-base-url", mockBaseUrl);
    await blur("#online-base-url");
    await waitSetting("baseUrl restored", `r.settings.provider.online.baseUrl === ${JSON.stringify(mockBaseUrl)}`);
    await waitSetting("apiKey restored securely for custom preset", `r.settings.provider.online.apiKeySet === true`);
    await pickDropdown("online-model", "__custom__");
    await waitFor("custom model input present", `!!document.querySelector('#online-model-custom')`);
    await setInput("#online-model-custom", "mock-qwen");
    await blur("#online-model-custom");
    await waitSetting("model restored", `r.settings.provider.online.model === "mock-qwen"`);

    /* 校验：空地址不调用后端，显示行内错误 */
    await setInput("#online-base-url", "   ");
    await click("#test-connection");
    await waitFor("baseUrl required inline error", `(() => { const e = document.querySelector('#test-error'); return e && !e.hidden && e.textContent.trim().length > 0; })()`);
    await setInput("#online-base-url", mockBaseUrl);
    await blur("#online-base-url");
    await waitSetting("baseUrl final restore", `r.settings.provider.online.baseUrl === ${JSON.stringify(mockBaseUrl)}`);
  });

  await check("B3 工具服务：DeepSeek Key、网页搜索开关/条数/抓取与 TTS 音色持久化", async () => {
    await click('[data-testid="nav-tools"]');
    await waitFor(
      "tools panel visible",
      `!!document.querySelector('[data-panel="tools"]') && document.querySelector('[data-panel="tools"]').hidden === false && !!document.querySelector('#tools-web-api-key') && !!document.querySelector('[data-testid="tools-provider-web"]') && !!document.querySelector('[data-testid="tools-provider-tts"]')`
    );
    const toolsLayout = JSON.parse(
      await evalPage(`JSON.stringify({
        direction: getComputedStyle(document.querySelector('.st-tools-panel')).flexDirection,
        rail: !!document.querySelector('.st-tools-rail'),
        webProvider: document.querySelector('[data-testid="tools-web-provider-deepseek"]')?.getAttribute('aria-pressed'),
        ttsProvider: document.querySelector('[data-testid="tools-tts-provider-deepseek"]')?.getAttribute('aria-pressed'),
        webKey: document.querySelector('[data-testid="tools-provider-web"]')?.getAttribute('data-testid'),
        ttsVoices: !!document.querySelector('[data-testid="tools-tts-voice-stella"]') && !!document.querySelector('[data-testid="tools-tts-voice-tide"]'),
        keyLink: document.querySelector('[data-testid="tools-web-key-link"]')?.getAttribute('href'),
        keyLinkText: document.querySelector('[data-testid="tools-web-key-link"]')?.textContent.trim(),
        webKeyInCard: !!document.querySelector('[data-testid="tools-provider-web"] [data-testid="tools-web-key-block"]'),
        ttsKeyInCard: !!document.querySelector('[data-testid="tools-provider-tts"] [data-testid="tools-tts-key-block"]'),
        topKeyCards: !!document.querySelector('[data-testid="tools-provider-deepseek"]'),
        voiceRadius: (() => {
          const button = document.querySelector('[data-testid="tools-tts-voice-stella"]');
          const probe = document.createElement('div');
          probe.style.borderRadius = 'var(--taste-radius)';
          document.body.appendChild(probe);
          const result = { button: getComputedStyle(button).borderTopLeftRadius, theme: getComputedStyle(probe).borderTopLeftRadius };
          probe.remove();
          return result;
        })(),
      })`)
    );
    assert(
      toolsLayout.direction === "column" && toolsLayout.rail === false && toolsLayout.webProvider === "true" && toolsLayout.ttsProvider === "true" && toolsLayout.ttsVoices === true && toolsLayout.webKeyInCard === true && toolsLayout.ttsKeyInCard === true && toolsLayout.topKeyCards === false,
      `工具服务应为单列卡片，且每项能力展示服务商选择: ${JSON.stringify(toolsLayout)}`
    );
    assert(
      toolsLayout.keyLink === "https://platform.deepseek.com/api_keys" && toolsLayout.keyLinkText === "获取 Key" && toolsLayout.voiceRadius.button === toolsLayout.voiceRadius.theme,
      `工具服务获取 Key 链接或音色按钮主题圆角错误: ${JSON.stringify(toolsLayout)}`
    );
    await setInput("#tools-web-api-key", "tools-e2e-key");
    await click("#tools-web-save-key");
    await waitSetting("tools api key saved", `r.settings.tools.deepseek.apiKeySet === true`);
    const keyPublic = JSON.parse(
      await evalPage(`JSON.stringify({
        rawInState: "apiKey" in (window.__state || {}),
        stateKey: (window.__TAURI__ ? null : null),
        inputValue: document.querySelector('#tools-web-api-key')?.value || "",
        inputType: document.querySelector('#tools-web-api-key')?.type || "",
        reuseButton: !!document.querySelector('#tools-reuse-key')
      })`)
    );
    assert(keyPublic.inputValue === "" && keyPublic.inputType === "password" && keyPublic.reuseButton === false, `工具 Key 保存后仍可查看或存在复用按钮: ${JSON.stringify(keyPublic)}`);
    const publicSettings = await readSettings("JSON.stringify({ apiKey: r.settings.tools.deepseek.apiKey, apiKeySet: r.settings.tools.deepseek.apiKeySet })");
    assert(JSON.parse(publicSettings).apiKey === undefined && JSON.parse(publicSettings).apiKeySet === true, `get_state 泄露工具 Key 或缺 apiKeySet: ${publicSettings}`);
    const rawSettings = readFileSync(path.join(dataDir, "settings.json"), "utf8");
    const rawSecrets = readFileSync(path.join(dataDir, "secrets.json"), "utf8");
    assert(!rawSettings.includes("tools-e2e-key") && !rawSecrets.includes("tools-e2e-key"), "API Key 明文写入磁盘");
    await setInput("#tools-web-count", "3");
    await waitSetting("web result count saved", `r.settings.tools.deepseek.web.count === 3`);
    await click("#tools-web-fetch-pages");
    await waitSetting("fetch pages toggled off", `r.settings.tools.deepseek.web.fetchPages === false`);
    await click("#tools-web-fetch-pages");
    await waitSetting("fetch pages toggled on", `r.settings.tools.deepseek.web.fetchPages === true`);
    await click("#tools-tts-enabled");
    await waitSetting("tts enabled", `r.settings.tools.deepseek.tts.enabled === true`);
    await click('[data-testid="tools-tts-voice-tide"]');
    await waitSetting("tts voice tide saved", `r.settings.tools.deepseek.tts.voiceId === "tide"`);
    await waitFor(
      "tide voice selected",
      `document.querySelector('[data-testid="tools-tts-voice-tide"]')?.getAttribute('aria-checked') === 'true'`
    );

    /* 免费工具服务：SearXNG / Wikipedia / Google 翻译 TTS + Tavily / VoiceRSS 免费额度 Key */
    const freeProviders = JSON.parse(
      await evalPage(`JSON.stringify({
        web: ["deepseek","searxng","wikipedia","tavily"].map((id) => !!document.querySelector('[data-testid="tools-web-provider-' + id + '"]')),
        tts: ["deepseek","google","voicerss"].map((id) => !!document.querySelector('[data-testid="tools-tts-provider-' + id + '"]')),
        badges: Array.from(document.querySelectorAll('.st-tools-free-badge')).map((el) => el.textContent.trim())
      })`)
    );
    assert(
      freeProviders.web.every(Boolean) && freeProviders.tts.every(Boolean) && freeProviders.badges.includes("免费") && freeProviders.badges.includes("免费额度"),
      `免费搜索/语音服务商选项或免费标记缺失: ${JSON.stringify(freeProviders)}`
    );
    const providerIcons = JSON.parse(
      await evalPage(`JSON.stringify((() => { const ids = { web: ["deepseek","searxng","wikipedia","tavily"], tts: ["deepseek","google","voicerss"] }; const out = {}; for (const cap of ["web","tts"]) { for (const id of ids[cap]) { const option = document.querySelector('[data-testid="tools-' + cap + '-provider-' + id + '"]'); const icon = option?.querySelector('.cx-provider-official-icon'); out[cap + "-" + id] = { hasIcon: !!icon, svgTitle: icon?.querySelector('svg title')?.textContent?.trim() || '', svgPaths: icon?.querySelectorAll('svg path').length || 0, imgSrc: icon?.querySelector('img')?.getAttribute('src') || '', globeFallback: !!icon?.querySelector('svg.lucide-globe, svg.lucide-globe2') }; } } return { icons: out, fallbackGlobes: document.querySelectorAll('.st-tools-provider-option .lucide-globe, .st-tools-provider-option .lucide-globe2').length }; })())`)
    );
    console.log("TOOLS_PROVIDER_ICONS", JSON.stringify(providerIcons));
    const icons = providerIcons.icons;
    assert(providerIcons.fallbackGlobes === 0 && Object.values(icons).every((icon) => icon.hasIcon && !icon.globeFallback), `工具服务商仍有通用地球占位: ${JSON.stringify(providerIcons)}`);
    assert(icons["web-searxng"].svgPaths > 0 && icons["web-wikipedia"].svgPaths > 0 && icons["web-tavily"].svgPaths >= 3, `搜索服务商官方品牌图标缺失: ${JSON.stringify(providerIcons)}`);
    assert(icons["web-deepseek"].svgPaths > 0 && icons["tts-deepseek"].svgPaths > 0 && icons["web-tavily"].svgPaths >= 3 && /^data:image\/png;base64,/.test(icons["tts-google"].imgSrc) && /^data:image\/png;base64,/.test(icons["tts-voicerss"].imgSrc), `官方服务商图标类型/资源不正确: ${JSON.stringify(providerIcons)}`);

    await click('[data-testid="tools-web-provider-wikipedia"]');
    await waitSetting("web provider wikipedia saved", `r.settings.tools.webProvider === "wikipedia"`);
    await click('[data-testid="tools-web-provider-searxng"]');
    await waitSetting("web provider searxng saved", `r.settings.tools.webProvider === "searxng"`);
    await waitFor(
      "searxng instance input shown with default",
      `document.querySelector('[data-testid="tools-searxng-instance"]')?.value === "https://searxng.world"`
    );
    await setInput("#tools-searxng-instance", "https://searxng.example");
    await evalPage(`(() => { const input = document.querySelector('#tools-searxng-instance'); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()`);
    await waitSetting("searxng custom instance saved", `r.settings.tools.searxng.instanceUrl === "https://searxng.example"`);
    await setInput("#tools-searxng-instance", "https://searxng.world");
    await evalPage(`(() => { const input = document.querySelector('#tools-searxng-instance'); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()`);
    await waitSetting("searxng default instance restored", `r.settings.tools.searxng.instanceUrl === "https://searxng.world"`);

    await click('[data-testid="tools-web-provider-tavily"]');
    await waitSetting("web provider tavily saved", `r.settings.tools.webProvider === "tavily"`);
    await waitFor("tavily key block appears under web provider", `document.querySelector('[data-testid="tools-web-key-block"]')?.getAttribute('data-provider') === "tavily" && !!document.querySelector('#tools-web-api-key')`);
    const tavilyCard = JSON.parse(await evalPage(`JSON.stringify({ link: document.querySelector('[data-testid="tools-web-key-link"]')?.getAttribute('href'), hint: document.querySelector('[data-testid="tools-provider-web"]')?.textContent || "" })`));
    assert(tavilyCard.link === "https://app.tavily.com/home" && tavilyCard.hint.includes("1,000"), `Tavily 凭证卡片信息错误: ${JSON.stringify(tavilyCard)}`);
    await setInput("#tools-web-api-key", "tvly-e2e-key");
    await click("#tools-web-save-key");
    await waitSetting("tavily key saved encrypted flag", `r.settings.tools.tavily.apiKeySet === true`);
    const tavilyState = JSON.parse(await evalPage(`JSON.stringify({ value: document.querySelector('#tools-web-api-key')?.value, type: document.querySelector('#tools-web-api-key')?.type })`));
    assert(tavilyState.value === "" && tavilyState.type === "password", `Tavily Key 保存后仍可查看: ${JSON.stringify(tavilyState)}`);
    const rawTavilySettings = readFileSync(path.join(dataDir, "settings.json"), "utf8");
    const rawTavilySecrets = readFileSync(path.join(dataDir, "secrets.json"), "utf8");
    assert(!rawTavilySettings.includes("tvly-e2e-key") && !rawTavilySecrets.includes("tvly-e2e-key"), "Tavily API Key 明文写入磁盘");
    await waitFor("tavily clear button visible", `!!document.querySelector('#tools-web-clear-key')`);
    await click("#tools-web-clear-key");
    await waitSetting("tavily key cleared", `r.settings.tools.tavily.apiKeySet === false`);
    await click('[data-testid="tools-web-provider-deepseek"]');
    await waitSetting("web provider back to deepseek", `r.settings.tools.webProvider === "deepseek"`);
    await waitFor("web key block switches back to deepseek", `document.querySelector('[data-testid="tools-web-key-block"]')?.getAttribute('data-provider') === "deepseek" && document.querySelector('[data-testid="tools-web-key-link"]')?.getAttribute('href') === "https://platform.deepseek.com/api_keys"`);

    await click('[data-testid="tools-tts-provider-google"]');
    await waitSetting("tts provider google saved", `r.settings.tools.ttsProvider === "google"`);
    const googleVoices = JSON.parse(await evalPage(`JSON.stringify({
      voices: ["zh-CN","en-US","en-GB","ja-JP","ko-KR"].map((id) => !!document.querySelector('[data-testid="tools-tts-voice-' + id + '"]')),
      active: document.querySelector('[data-testid="tools-tts-voice-zh-CN"]')?.getAttribute('aria-checked'),
      ttsKeyBlock: !!document.querySelector('[data-testid="tools-tts-key-block"]'),
      webKeyBlock: !!document.querySelector('[data-testid="tools-web-key-block"]')
    })`));
    assert(googleVoices.voices.every(Boolean) && googleVoices.active === "true" && googleVoices.ttsKeyBlock === false && googleVoices.webKeyBlock === true, `Google 免费 TTS 音色选项错误: ${JSON.stringify(googleVoices)}`);
    await click('[data-testid="tools-tts-voice-en-US"]');
    await waitSetting("google tts voice saved", `r.settings.tools.google.tts.voiceId === "en-US"`);

    await click('[data-testid="tools-tts-provider-voicerss"]');
    await waitSetting("tts provider voicerss saved", `r.settings.tools.ttsProvider === "voicerss"`);
    await waitFor("voicerss key block appears under tts provider", `document.querySelector('[data-testid="tools-tts-key-block"]')?.getAttribute('data-provider') === "voicerss" && !!document.querySelector('#tools-tts-api-key')`);
    await setInput("#tools-tts-api-key", "vr-e2e-key");
    await click("#tools-tts-save-key");
    await waitSetting("voicerss key saved encrypted flag", `r.settings.tools.voicerss.apiKeySet === true`);
    const rawVoiceRssSettings = readFileSync(path.join(dataDir, "settings.json"), "utf8");
    const rawVoiceRssSecrets = readFileSync(path.join(dataDir, "secrets.json"), "utf8");
    assert(!rawVoiceRssSettings.includes("vr-e2e-key") && !rawVoiceRssSecrets.includes("vr-e2e-key"), "VoiceRSS API Key 明文写入磁盘");
    await waitFor("voicerss clear button visible", `!!document.querySelector('#tools-tts-clear-key')`);
    await click("#tools-tts-clear-key");
    await waitSetting("voicerss key cleared", `r.settings.tools.voicerss.apiKeySet === false`);
    await click('[data-testid="tools-tts-voice-ja-jp"]');
    await waitSetting("voicerss tts voice saved", `r.settings.tools.voicerss.tts.voiceId === "ja-jp"`);
    await click('[data-testid="tools-tts-provider-deepseek"]');
    await waitSetting("tts provider back to deepseek", `r.settings.tools.ttsProvider === "deepseek"`);
    await waitFor(
      "deepseek voice tide restored after switching back",
      `document.querySelector('[data-testid="tools-tts-voice-tide"]')?.getAttribute('aria-checked') === 'true'`
    );
    await waitFor(
      "tts key block switches back to deepseek under tts provider",
      `document.querySelector('[data-testid="tools-tts-key-block"]')?.getAttribute('data-provider') === "deepseek" && document.querySelector('[data-testid="tools-tts-key-link"]')?.getAttribute('href') === "https://platform.deepseek.com/api_keys"`
    );
  });

  await check("C1 划词行为：开关/单一提示词/拖拽排序/搜索引擎/黑名单/目标语言真实持久化", async () => {
    await click('[data-testid="nav-picker"]');
    const compact0 = await readSettings("r.settings.picker.compact");
    await click("#picker-compact");
    await waitSetting("compact toggled", `r.settings.picker.compact === ${!compact0}`);
    await click("#picker-compact");
    await waitSetting("compact restored", `r.settings.picker.compact === ${compact0}`);
    await click("#picker-clipboard-fallback");
    await waitSetting("clipboardFallback off", `r.settings.picker.clipboardFallback === false`);
    await click("#picker-clipboard-fallback");
    await waitSetting("clipboardFallback on", `r.settings.picker.clipboardFallback === true`);

    const panelMode = await readSettings("r.settings.picker.panelMode");
    const panelModeUi = JSON.parse(await evalPage(`JSON.stringify({ auto: !!document.querySelector('#panel-mode-auto'), scroll: !!document.querySelector('#panel-mode-scroll') })`));
    assert(panelModeUi.auto === false && panelModeUi.scroll === false && panelMode === "auto", `面板模式选项未移除或默认值不是自适应: ${JSON.stringify({ ...panelModeUi, panelMode })}`);

    /* 文字技能启停 + 排序（HTML5 drag 在真实 WebView2 中触发） */
    await click('[data-skill-toggle="polish"]');
    await waitSetting("polish enabled", `r.settings.picker.skills.includes("polish")`);
    await click('[data-skill-toggle="polish"]');
    await waitSetting("polish disabled", `!r.settings.picker.skills.includes("polish")`);
    const reordered = await evalPage(`(() => {
      const list = document.querySelector('#skill-list');
      const rows = Array.from(list.querySelectorAll(':scope > li[data-skill]'));
      const from = rows.find((r) => r.getAttribute('data-skill') === 'read');
      const to = rows.find((r) => r.getAttribute('data-skill') === 'summarize');
      if (!from || !to) return false;
      const dt = new DataTransfer();
      const rect = to.getBoundingClientRect();
      const fire = (type, extra = {}) => from.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, ...extra }));
      fire('dragstart');
      to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: rect.top + 2, clientX: rect.left + 20 }));
      to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: rect.top + 2, clientX: rect.left + 20 }));
      from.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return true;
    })()`);
    assert(reordered === true, "找不到技能行用于拖拽");
    await waitSetting("text skill drag order persisted", `r.settings.picker.skills.indexOf("read") < r.settings.picker.skills.indexOf("summarize")`);

    /* 搜索技能配置 */
    await click("[data-search-config]");
    await waitFor("search panel visible", `!!document.querySelector('[data-testid="search-engine-panel"]')`);
    await click('[data-search-engine="bing"]');
    await waitSetting("search engine bing", `r.settings.picker.searchEngine === "bing"`);
    await click('[data-search-engine="google"]');
    await waitSetting("search engine google", `r.settings.picker.searchEngine === "google"`);
    await click("[data-search-config]");

    /* 默认目标语言设置已移除；默认仍是自动识别，目标在划词面板内自由选择 */
    const defaultTargetUi = JSON.parse(await evalPage(`JSON.stringify({ select: !!document.querySelector('#default-target-lang') })`));
    const defaultTargetValue = await readSettings("r.settings.picker.defaultTargetLang");
    assert(defaultTargetUi.select === false && defaultTargetValue === "auto", `默认目标语言选项未移除或默认值不是自动识别: ${JSON.stringify({ ...defaultTargetUi, defaultTargetValue })}`);

    /* 黑名单：Enter 新增、Backspace 移除 */
    await setInput("#blacklist-input", "Notepad.exe");
    await evalPage(`document.querySelector('#blacklist-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); true`);
    await waitSetting("blacklist contains Notepad.exe", `r.settings.picker.blacklist.includes("Notepad.exe")`);
    await waitFor("blacklist chip visible", `document.querySelector('#blacklist-chips').textContent.includes('Notepad.exe')`);
    await evalPage(`document.querySelector('#blacklist-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })); true`);
    await waitSetting("blacklist empty", `r.settings.picker.blacklist.length === 0`);

    /* 技能提示词编辑/重置（translate 两个槽位） */
    await click('[data-prompt-toggle="translate"]');
    await waitFor("translate prompt editor", `!!document.querySelector('[data-prompt-input="translate"]')`);
    const defaultPrompt = await evalPage(`document.querySelector('[data-prompt-input="translate"]').value`);
    assert(typeof defaultPrompt === "string" && defaultPrompt.length > 10, "默认翻译提示词未预填");
    assert((await evalPage(`!!document.querySelector('[data-prompt-input="wordLookup"]')`)) === false, "单词查询提示词输入仍存在");
    await setInput('[data-prompt-input="translate"]', "E2E translate {target}");
    await blur('[data-prompt-input="translate"]');
    await waitSetting("prompt persisted", `r.settings.picker.prompts.translate === "E2E translate {target}"`);
    await click('[data-prompt-reset="translate"]');
    await waitSetting("prompt reset sentinel", `r.settings.picker.prompts.translate === ""`);
    await waitFor("prompt reset restores default", `document.querySelector('[data-prompt-input="translate"]').value === ${JSON.stringify(defaultPrompt)}`);
    await click('[data-prompt-toggle="translate"]');

    /* 图片技能：截图提示词 + 自定义技能生命周期 + 列表同步 */
    await click("#skill-tab-image");
    await waitFor("image tab selected", `document.querySelector('#skill-tab-image').getAttribute('aria-selected') === 'true' && !document.querySelector('#capture-action-list').hidden`);
    await click('[data-capture-prompt-toggle="translate"]');
    await waitFor("capture prompt editor", `!!document.querySelector('[data-capture-prompt-input="translate"]')`);
    const defaultCapture = await evalPage(`document.querySelector('[data-capture-prompt-input="translate"]').value`);
    // The Rust promptDefaults table deliberately shares DEFAULT_TRANSLATE_PROMPT
    // between translate and captureTranslate (engine/prompts.rs default_prompts).
    assert(defaultCapture.length > 10, "截图翻译默认提示词未预填");
    assert((await evalPage(`!!document.querySelector('[data-capture-prompt-input="wordLookup"]')`)) === false, "截图翻译单词提示词输入仍存在");
    await setInput('[data-capture-prompt-input="translate"]', "E2E capture {target}");
    await blur('[data-capture-prompt-input="translate"]');
    await waitSetting("capture prompt persisted", `r.settings.picker.capturePrompts.translate === "E2E capture {target}"`);
    await click('[data-capture-prompt-reset="translate"]');
    await waitSetting("capture prompt reset", `r.settings.picker.capturePrompts.translate === ""`);

    await click("#add-custom-skill");
    await waitFor("custom editor open", `!!document.querySelector('#custom-skill-editor')`);
    await click("#save-custom-skill");
    await waitFor("validation error shown", `(() => { const e = document.querySelector('#custom-skill-error'); return e && !e.hidden && e.textContent.trim().length > 0; })()`);
    /* 编辑器默认沿用当前图片标签页的类型；显式切换为文本技能。 */
    await click("#custom-skill-kind-text");
    await setInput("#custom-skill-name", "E2E Skill");
    await setInput("#custom-skill-prompt", "Extract {text}");
    await click("#save-custom-skill");
    await waitSetting(
      "custom skill saved (text)",
      `r.settings.picker.customSkills.some(s => s.label === "E2E Skill" && s.kind === "text" && s.prompt === "Extract {text}")`
    );
    const customId = await readSettings(`r.settings.picker.customSkills.find(s => s.label === "E2E Skill").id`);
    assert((await readSettings(`r.settings.picker.skills.includes(${JSON.stringify(customId)})`)) === true, "新自定义文本技能未加入 skills");
    await waitFor("custom row visible in text list", `!!document.querySelector('#skill-list [data-testid="skill-row-text-${customId}"]')`);
    await waitFor("save toast mentions skill", `Array.from(document.querySelectorAll('[data-testid="toast"]')).some(t => t.textContent.includes('E2E Skill'))`);

    await click(`[data-custom-edit="${customId}"]`);
    await waitFor("editor edit mode", `document.querySelector('#custom-skill-editor-title').textContent.includes('编辑')`);
    await click("#custom-skill-kind-image");
    await setInput("#custom-skill-prompt", "Describe {target}");
    await click("#save-custom-skill");
    await waitSetting(
      "custom skill re-typed to image",
      `r.settings.picker.customSkills.some(s => s.id === ${JSON.stringify(customId)} && s.kind === "image") && r.settings.picker.captureSkills.includes(${JSON.stringify(customId)}) && !r.settings.picker.skills.includes(${JSON.stringify(customId)})`
    );
    await waitFor("image tab active after save", `document.querySelector('#skill-tab-image').getAttribute('aria-selected') === 'true'`);
    await waitFor("custom row visible in image list", `!!document.querySelector('#capture-action-list [data-testid="skill-row-image-${customId}"]')`);

    /* 删除自定义技能：二次点击确认 */
    await click(`[data-custom-delete="${customId}"]`);
    const armed = await evalPage(`document.querySelector('[data-custom-delete="${customId}"]').getAttribute('data-armed')`);
    assert(armed === "1", "删除按钮首次点击未进入确认态");
    await click(`[data-custom-delete="${customId}"]`);
    await waitSetting(
      "custom skill deleted from both toolbars",
      `r.settings.picker.customSkills.length === 0 && !r.settings.picker.captureSkills.includes(${JSON.stringify(customId)}) && !r.settings.picker.skills.includes(${JSON.stringify(customId)})`
    );
    await waitFor("custom row removed", `!document.querySelector('[data-testid="skill-row-image-${customId}"]')`);
    await click("#skill-tab-text");
  });

  await check("D 快捷翻译：启用开关、单一提示词编辑与重置、清空历史二次确认", async () => {
    await click('[data-testid="nav-quick"]');
    await click("#quick-enabled");
    await waitSetting("quick disabled", `r.settings.quick.enabled === false`);
    await click("#quick-enabled");
    await waitSetting("quick enabled", `r.settings.quick.enabled === true`);

    const defaultQuick = await evalPage(`document.querySelector('#quick-prompt').value`);
    assert(typeof defaultQuick === "string" && defaultQuick.length > 10, "快捷翻译段落默认提示词未预填");
    await setInput("#quick-prompt", "E2E quick {source} -> {target}");
    await blur("#quick-prompt");
    await waitSetting("quick prompt persisted", `r.settings.quick.prompt === "E2E quick {source} -> {target}"`);
    await click("#quick-prompt-reset");
    await waitSetting("quick prompt reset", `r.settings.quick.prompt === ""`);
    await waitFor("quick prompt default restored", `document.querySelector('#quick-prompt').value === ${JSON.stringify(defaultQuick)}`);

    assert((await evalPage(`!!document.querySelector('#quick-word-prompt')`)) === false, "快捷翻译单词提示词输入仍存在");

    await click("#quick-history-clear");
    const armedText = await evalPage(`document.querySelector('#quick-history-clear').textContent.trim()`);
    assert((await evalPage(`document.querySelector('#quick-history-clear').getAttribute('data-armed')`)) === "1", "清空历史首次点击未进入确认态");
    assert(armedText.length > 0, "确认态清空按钮无文案");
    await click("#quick-history-clear");
    await waitFor("history cleared toast", `Array.from(document.querySelectorAll('[data-testid="toast"]')).some(t => t.textContent.trim().length > 0 && /历史|history/i.test(t.textContent))`);
    await waitFor("clear button disarmed", `!document.querySelector('#quick-history-clear').hasAttribute('data-armed')`);
  });

  await check("E 快捷键：录制取消/非法提示保留旧值/真实捕获阶段保存/恢复默认", async () => {
    await click('[data-testid="nav-hotkey"]');
    await waitFor(
      "hotkey panel visible and enabled",
      `!document.querySelector('[data-panel="hotkey"]')?.hidden && document.querySelector('#capture-hotkey')?.disabled === false`
    );
const initialCapture = await readSettings("r.settings.capture.regionShortcut");
const initialQuick = await readSettings("r.settings.quick.hotkey");
assert(initialCapture === "Win+Shift+X" && initialQuick === "Alt+X", `快捷键初始值异常: ${initialCapture}/${initialQuick}`);
    await waitFor(
      "chat hotkey recorder rendered",
      `document.querySelector('#chat-hotkey')?.textContent.includes('Alt + Space')`
    );
    await waitFor(
      "notes hotkey recorder rendered with Alt+R default",
      `document.querySelector('#notes-hotkey')?.textContent.includes('Alt + R')`
    );

    /* 开始录制 → 仅按修饰键继续等待 → 无修饰键报错 → Esc 取消保留旧值 */
    await click("#capture-hotkey");
    await waitFor("capture recording", `document.querySelector('#capture-hotkey').getAttribute('data-recording') === 'true'`);
    assert((await evalPage(`document.querySelector('#quick-hotkey').disabled`)) === true, "录制中另一个快捷键按钮未禁用");
    await pressKey({ key: "Control", code: "ControlLeft", ctrlKey: true });
    assert((await evalPage(`document.querySelector('#capture-hotkey-error').hidden`)) === true, "仅按修饰键不应报错");
    assert((await evalPage(`document.querySelector('#capture-hotkey').getAttribute('data-recording')`)) === "true", "仅按修饰键不应结束录制");
    await pressKey({ key: "a", code: "KeyA" });
    await waitFor("modifier required error", `(() => { const e = document.querySelector('#capture-hotkey-error'); return !e.hidden && e.textContent.includes('修饰') || (e && !e.hidden && e.textContent.trim().length > 0); })()`);
    assert((await evalPage(`document.querySelector('#capture-hotkey').getAttribute('data-recording')`)) === "true", "非法组合后录制意外结束");
    await pressKey({ key: "MediaPlayPause", code: "" });
    await waitFor("unsupported key error", `(() => { const e = document.querySelector('#capture-hotkey-error'); return !e.hidden && e.textContent.trim().length > 0; })()`);
    await pressKey({ key: "Escape", code: "Escape" });
    await waitFor("recording cancelled by Esc", `document.querySelector('#capture-hotkey').getAttribute('data-recording') === 'false' && document.querySelector('#capture-hotkey-error').hidden`);
    assert((await readSettings("r.settings.capture.regionShortcut")) === initialCapture, "Esc 取消后快捷键不应改变");

    /* 有效组合：Ctrl+Alt+F11 */
    await click("#capture-hotkey");
    await waitFor("capture recording again", `document.querySelector('#capture-hotkey').getAttribute('data-recording') === 'true'`);
    await pressKey({ key: "F11", code: "F11", ctrlKey: true, altKey: true });
    await waitSetting("capture hotkey saved", `r.settings.capture.regionShortcut === "Ctrl+Alt+F11"`);
    await waitFor("capture display updated", `document.querySelector('#capture-hotkey').textContent.includes('Ctrl + Alt + F11')`);
    await waitFor("capture saved toast", `Array.from(document.querySelectorAll('[data-testid="toast"]')).some(t => /保存|saved/i.test(t.textContent))`);

    /* 快捷翻译快捷键：Ctrl+Alt+F10，随后恢复默认 */
    await click("#quick-hotkey");
    await waitFor("quick recording", `document.querySelector('#quick-hotkey').getAttribute('data-recording') === 'true'`);
    await pressKey({ key: "F10", code: "F10", ctrlKey: true, altKey: true });
    await waitSetting("quick hotkey saved", `r.settings.quick.hotkey === "Ctrl+Alt+F10"`);
    await waitFor("quick display updated", `document.querySelector('#quick-hotkey').textContent.includes('Ctrl + Alt + F10')`);

    /* 恢复默认：点击后调用对应命令并写回默认值 */
    await waitFor("capture restore button enabled", `document.querySelector('#capture-hotkey-restore')?.disabled === false`);
    await click("#capture-hotkey-restore");
    await waitSetting("capture hotkey restored", `r.settings.capture.regionShortcut === "Win+Shift+X"`);
    await waitFor("quick restore button enabled", `document.querySelector('#quick-hotkey-restore')?.disabled === false`);
    await click("#quick-hotkey-restore");
    await waitSetting("quick hotkey restored", `r.settings.quick.hotkey === "Alt+X"`);
    await waitFor(
      "restore display updated",
      `document.querySelector('#capture-hotkey').textContent.includes('Win + Shift + X') && document.querySelector('#quick-hotkey').textContent.includes('Alt + X')`
    );
  });

  await check("F 应用与启动：界面语言即时切换、主题即时生效、托盘开关、便携提示与重置保留自定义技能", async () => {
    await click('[data-testid="nav-app"]');
    await setSelect("#app-language", "en");
    await waitSetting("language en persisted", `r.settings.app.language === "en"`);
    await waitFor(
      "english UI applied immediately",
      `document.documentElement.lang === 'en' && document.querySelector('[data-testid="nav-provider"]').textContent.includes('Model service') && document.querySelector('#workspace-title').textContent.includes('App and startup')`
    );
    await click('[data-testid="nav-tools"]');
    await waitFor("English tools panel shows localized Google provider name", `document.querySelector('[data-testid="tools-tts-provider-google"]')?.textContent.includes('Google Translate')`);
    const englishProvider = await evalPage(`JSON.stringify({ google: document.querySelector('[data-testid="tools-tts-provider-google"]')?.textContent.trim() || '', voiceRss: document.querySelector('[data-testid="tools-tts-provider-voicerss"]')?.textContent.trim() || '', webSearch: document.querySelector('[data-testid="tools-web-provider-tavily"]')?.textContent.trim() || '', globeFallback: document.querySelectorAll('.st-tools-provider-option .lucide-globe, .st-tools-provider-option .lucide-globe2').length })`);
    console.log("TOOLS_PROVIDER_EN", englishProvider);
    const englishTools = JSON.parse(englishProvider);
    assert(englishTools.google.includes("Google Translate") && !englishTools.google.includes("Google 翻译") && englishTools.voiceRss.includes("VoiceRSS") && englishTools.webSearch.includes("Tavily") && englishTools.globeFallback === 0, `工具服务商名称未正确跟随页面语言或图标回退: ${englishProvider}`);
    await click('[data-testid="nav-app"]');
    await setSelect("#app-language", "zh");
    await waitSetting("language zh persisted", `r.settings.app.language === "zh"`);
    await waitFor(
      "chinese UI applied",
      `document.documentElement.lang === 'zh-CN' && document.querySelector('[data-testid="nav-provider"]').textContent.includes('模型服务')`
    );
    await setSelect("#app-language", "system");
    await waitSetting("language system persisted", `r.settings.app.language === "system"`);

    /* 主题：旧的明暗/跟随系统开关已移除，全部跟随 Taste 默认主题 Horizon + Signal red, white */
    const themeUi = JSON.parse(await evalPage(`JSON.stringify({ themeSwitch: !!document.querySelector('[data-testid="theme-switch"]'), dark: !!document.querySelector('#theme-dark'), light: !!document.querySelector('#theme-light'), system: !!document.querySelector('#theme-system'), open: !!document.querySelector('[data-testid="theme-open"]'), style: document.documentElement.dataset.tasteStyle, palette: document.documentElement.dataset.tastePalette, mode: document.documentElement.dataset.theme, tasteMode: document.documentElement.dataset.tasteMode, expected: (() => { try { return JSON.parse(localStorage.getItem('lexora.taste.theme.v1') || 'null') || { styleId: 'horizon', paletteId: 'white-signal-red' }; } catch { return { styleId: 'horizon', paletteId: 'white-signal-red' }; } })() })`));
    assert(themeUi.themeSwitch === false && themeUi.dark === false && themeUi.light === false && themeUi.system === false, `旧明暗切换仍在: ${JSON.stringify(themeUi)}`);
    assert(themeUi.open === true && themeUi.style === themeUi.expected.styleId && themeUi.palette === themeUi.expected.paletteId && themeUi.mode === themeUi.tasteMode, `Taste 主题跟随异常: ${JSON.stringify(themeUi)}`);

    /* 关闭到托盘开关 */
    const tray0 = await readSettings("r.settings.app.closeToTray");
    await click("#close-to-tray");
    await waitSetting("closeToTray toggled", `r.settings.app.closeToTray === ${!tray0}`);
    await click("#close-to-tray");
    await waitSetting("closeToTray restored", `r.settings.app.closeToTray === ${tray0}`);

    /* 界面动画开关：立即切到根 data 属性并持久化 */
    assert((await readSettings("r.settings.app.animations")) === true, "界面动画默认应开启");
    await click("#app-animations");
    await waitSetting("animations off persisted", `r.settings.app.animations === false`);
    await waitFor("animations off applied to root", `document.documentElement.dataset.animations === "off"`);
    const animationOffStyles = JSON.parse(await evalPage(`JSON.stringify({ root: document.documentElement.dataset.animations, card: getComputedStyle(document.querySelector('.st-panel:not([hidden]) .st-card')).animationName, buttonDuration: getComputedStyle(document.querySelector('#app-animations')).transitionDuration, pillDuration: getComputedStyle(document.querySelector('.st-nav-pill')).transitionDuration, thumbTransition: getComputedStyle(document.querySelector('#app-animations > span')).transitionProperty })`));
    assert(animationOffStyles.root === "off" && animationOffStyles.card === "none" && animationOffStyles.buttonDuration === "0s" && animationOffStyles.pillDuration === "0s" && animationOffStyles.thumbTransition === "none", `关闭动画后仍有 CSS 动画/过渡: ${JSON.stringify(animationOffStyles)}`);
    await click("#app-animations");
    await waitSetting("animations on persisted", `r.settings.app.animations === true`);
    await waitFor("animations on applied to root", `document.documentElement.dataset.animations === "on"`);
    const animationOnStyles = JSON.parse(await evalPage(`JSON.stringify({ thumbTransition: getComputedStyle(document.querySelector('#app-animations > span')).transitionProperty, thumbTiming: getComputedStyle(document.querySelector('#app-animations > span')).transitionTimingFunction, pillTransition: getComputedStyle(document.querySelector('.st-nav-pill')).transitionProperty })`));
    assert(animationOnStyles.thumbTransition.includes("transform") && animationOnStyles.thumbTransition.includes("scale") && /cubic-bezier/.test(animationOnStyles.thumbTiming) && animationOnStyles.pillTransition.includes("transform"), `Switch/导航动效未生效: ${JSON.stringify(animationOnStyles)}`);
    const navMetrics = JSON.parse(await evalPage(`(() => { const n = document.querySelector('.st-nav'); const cs = getComputedStyle(n); return JSON.stringify({ scrollW: n.scrollWidth, clientW: n.clientWidth, overflowX: cs.overflowX, scrollbarWidth: cs.scrollbarWidth }); })()`));
    assert(navMetrics.overflowX === "hidden" && navMetrics.scrollbarWidth === "none" && navMetrics.scrollW <= navMetrics.clientW + 1, `导航栏仍存在滚动条或横向溢出: ${JSON.stringify(navMetrics)}`);

    /* 便携模式下开机自启禁用并提示 */
    const login = JSON.parse(await evalPage(`JSON.stringify({ disabled: document.querySelector('#start-at-login').disabled, noteHidden: document.querySelector('#start-at-login-note').hidden, hint: document.querySelector('#start-at-login-hint').textContent.trim() })`));
    assert(login.disabled === true && login.noteHidden === false && login.hint.length > 0, `便携模式自启提示异常: ${JSON.stringify(login)}`);

    /* 先创建自定义技能，再重置设置，确认自定义技能保留 */
    await click('[data-testid="nav-picker"]');
    await click("#add-custom-skill");
    await waitFor("custom editor open for reset", `!!document.querySelector('#custom-skill-editor')`);
    await setInput("#custom-skill-name", "Reset Keeper");
    await setInput("#custom-skill-prompt", "Keep {text}");
    await click("#save-custom-skill");
    await waitSetting("keeper skill saved", `r.settings.picker.customSkills.some(s => s.label === "Reset Keeper")`);
    await click('[data-testid="nav-app"]');
    await click("#reset-settings");
    assert((await evalPage(`document.querySelector('#reset-settings').getAttribute('data-armed')`)) === "1", "重置按钮首次点击未进入确认态");
    await waitFor("reset armed text present", `document.querySelector('#reset-settings').textContent.trim().length > 0`);
    await click("#reset-settings");
    await waitSetting(
      "reset applied but custom skill preserved",
      `r.settings.picker.customSkills.some(s => s.label === "Reset Keeper") && r.settings.app.theme === "system"`
    );
    await waitFor("reset done toast", `Array.from(document.querySelectorAll('[data-testid="toast"]')).some(t => /默认|default|restor/i.test(t.textContent))`);
    await waitFor("reset button disarmed", `!document.querySelector('#reset-settings').hasAttribute('data-armed')`);
  });

  await check("G 关于：真实版本/数据目录、更新检查、Markdown 安全渲染与展开/忽略", async () => {
    await click('[data-testid="nav-about"]');
    const about = JSON.parse(await evalPage(`JSON.stringify({ version: document.querySelector('#about-version').textContent.trim(), platform: document.querySelector('#about-platform').textContent.trim(), engine: document.querySelector('#about-engine').textContent.trim(), dataDir: document.querySelector('#about-data-dir').textContent.trim(), models: document.querySelector('#about-models').textContent.trim(), license: document.querySelector('#about-license').textContent.trim(), sideLicense: document.querySelector('.st-side-license').textContent.trim(), licenseCopy: Array.from(document.querySelectorAll('.st-about-url')).map((el) => el.textContent.trim()).filter((text) => text.includes('License')).join(' ') })`));
    assert(/^v\d+\.\d+\.\d+/.test(about.version), `版本格式异常: ${about.version}`);
    assert(about.platform.length > 0 && about.engine.length > 0 && about.models.length > 0, `关于信息缺失: ${JSON.stringify(about)}`);
    assert(about.dataDir.includes("lexora-r2-settings-"), `数据目录未显示真实路径: ${about.dataDir}`);
    assert(about.license === "MITNC-1.0" && about.sideLicense === "MITNC-1.0" && about.licenseCopy.includes("MIT + NO CLAUDE License (MITNC-1.0)"), `关于页/侧栏许可证未更新为 MITNC-1.0: ${JSON.stringify({ license: about.license, sideLicense: about.sideLicense, licenseCopy: about.licenseCopy })}`);

    const channelInitial = JSON.parse(await evalPage(`JSON.stringify({ stable: document.querySelector('#update-channel-stable').getAttribute('aria-pressed'), preview: document.querySelector('#update-channel-preview').getAttribute('aria-pressed'), hint: document.querySelector('#update-channel-hint').textContent.trim(), value: document.querySelector('#update-channel-stable').textContent.trim() })`));
    assert(channelInitial.stable === "true" && channelInitial.preview === "false" && channelInitial.hint.length > 0 && channelInitial.value === "正式版", `更新渠道默认应选择正式版: ${JSON.stringify(channelInitial)}`);

    await click("#check-update");
    await waitFor("update available state", `document.querySelector('#update-status').getAttribute('data-state') === 'available'`, 8000);
    const msg = await evalPage(`document.querySelector('#update-message').textContent.trim()`);
    assert(msg.includes("9.9.9"), `更新提示缺少版本: ${msg}`);
    const notes = JSON.parse(await evalPage(`(() => {
      const el = document.querySelector('#update-notes-text');
      return JSON.stringify({ html: el.innerHTML, text: el.textContent, clamped: el.classList.contains('is-clamped'), pwned: !!window.__lexoraPwned, hasToggle: !!document.querySelector('#toggle-update-notes'), links: Array.from(el.querySelectorAll('a')).map(a => a.getAttribute('href')), script: el.querySelectorAll('script').length });
    })()`));
    assert(notes.html.includes("<h2>What changed in 9.9.9</h2>"), "release notes 未渲染标题 Markdown");
    assert(notes.script === 0 && notes.pwned === false, "release notes 中的原始 HTML/script 未转义");
    assert(notes.links.includes("https://example.com/releases/v9.9.9"), "release notes 外链未渲染");
    assert(notes.hasToggle === true && notes.clamped === true, "长 notes 缺少展开按钮或未折叠");
    await click("#toggle-update-notes");
    await waitFor(
      "notes expanded",
      `document.querySelector('#toggle-update-notes').getAttribute('aria-expanded') === 'true' && !document.querySelector('#update-notes-text').classList.contains('is-clamped')`
    );
    /* 不点击安装/外链：仅测试忽略回到 idle */
    await click("#dismiss-update");
    await waitFor("update dismissed", `document.querySelector('#update-status').getAttribute('data-state') === 'idle' && document.querySelector('#update-status').hidden`);

    /* 切换到预览版：正式版与预览版都可被检查到，此时应选择更高的 9.9.10-rc2。 */
    await click("#update-channel-preview");
    await waitSetting("preview channel persisted", `r.settings.app.updateChannel === "preview"`);
    const channelPreviewUi = JSON.parse(await evalPage(`JSON.stringify({ preview: document.querySelector('#update-channel-preview').getAttribute('aria-pressed'), stable: document.querySelector('#update-channel-stable').getAttribute('aria-pressed'), hidden: document.querySelector('#update-status').hidden, state: document.querySelector('#update-status').getAttribute('data-state') })`));
    assert(channelPreviewUi.preview === "true" && channelPreviewUi.stable === "false" && channelPreviewUi.hidden === true && channelPreviewUi.state === "idle", `预览渠道 UI 状态异常: ${JSON.stringify(channelPreviewUi)}`);
    await click("#check-update");
    await waitFor("preview update available", `document.querySelector('#update-status').getAttribute('data-state') === 'available' && document.querySelector('#update-message').textContent.includes('9.9.10-rc2')`, 8000);
    const previewMessage = await evalPage(`document.querySelector('#update-message').textContent.trim()`);
    assert(previewMessage.includes("9.9.10-rc2") && !previewMessage.includes("9.9.11"), `预览渠道更新版本错误: ${previewMessage}`);
    await click("#dismiss-update");
    await waitFor("preview update dismissed", `document.querySelector('#update-status').getAttribute('data-state') === 'idle' && document.querySelector('#update-status').hidden`);

    /* 切回正式版：只能看到正式版更新 9.9.9，不泄露预览版/草稿。 */
    await click("#update-channel-stable");
    await waitSetting("stable channel restored", `r.settings.app.updateChannel === "stable"`);
    await click("#check-update");
    await waitFor("stable update available again", `document.querySelector('#update-status').getAttribute('data-state') === 'available'`, 8000);
    const stableMessage = await evalPage(`document.querySelector('#update-message').textContent.trim()`);
    assert(stableMessage.includes("9.9.9") && !stableMessage.includes("9.9.10") && !stableMessage.includes("9.9.11"), `正式版渠道泄露了预览版或草稿: ${stableMessage}`);
    await click("#dismiss-update");
    await waitFor("stable update dismissed again", `document.querySelector('#update-status').getAttribute('data-state') === 'idle' && document.querySelector('#update-status').hidden`);
  });

  await check("H 本地模型面板：模式切换、硬件推荐与目录列表可用（不触发下载）", async () => {
    await click('[data-testid="nav-provider"]');
    await click("#mode-local");
    await waitSetting("provider mode local", `r.settings.provider.mode === "local"`);
    await waitFor(
      "local panel visible and badge updated",
      `!document.querySelector('#provider-local').hidden && document.querySelector('[data-testid="provider-badge"]').getAttribute('data-tone') !== 'ok'`
    );
    const hw = await evalPage(`document.querySelector('#local-hardware-summary').textContent.trim()`);
    assert(hw.length > 0, "硬件推荐摘要为空");
    assert((await evalPage(`document.querySelector('#toggle-catalog').getAttribute('aria-expanded')`)) === "false", "目录初始应为折叠");
    await click("#toggle-catalog");
    await waitFor("catalog rows rendered", `document.querySelectorAll('#catalog-list .st-catalog-row').length >= 6`);
    const catalogIds = await evalPage(`Array.from(document.querySelectorAll('#catalog-list .st-catalog-row')).map(r => r.getAttribute('data-catalog-id'))`);
    assert(catalogIds.every((id) => /^qwen3\.5-/.test(id)), `目录条目异常: ${catalogIds.join(",")}`);
    await click("#toggle-catalog");
    // Manual inference device: GPU needs its own Vulkan engine package; CPU
    // keeps the legacy-compatible download. Defaults come from the low-resource UX.
    const initialLocal = JSON.parse(await evalPage(`JSON.stringify({ device: document.querySelector('#local-device-cpu')?.getAttribute('aria-pressed'), idle: document.getElementById('local-idle-timeout')?.value, low: document.querySelector('#local-low-resource')?.getAttribute('aria-checked'), title: document.getElementById('engine-title')?.textContent.trim() })`));
    assert(initialLocal.device === "true" && initialLocal.idle === "5" && initialLocal.low === "true", `本地推理默认值错误: ${JSON.stringify(initialLocal)}`);
    assert(initialLocal.title.includes("CPU"), `CPU 引擎状态文案错误: ${JSON.stringify(initialLocal)}`);
    await evalPage(`document.querySelector('[data-testid="local-performance-tip"]').scrollIntoView({ block: 'center' }); true`);
    await delay(160);
    const tipInfo = JSON.parse(await evalPage(`(() => { const t = document.querySelector('[data-testid="local-performance-tip"]'); const b = document.querySelector('[data-testid="local-performance-tip-bubble"]'); const r = t.getBoundingClientRect(); return JSON.stringify({ label: t.getAttribute('aria-label'), expanded: t.getAttribute('aria-expanded'), hidden: b.hidden, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }); })()`));
    assert(tipInfo.label.length > 0 && tipInfo.expanded === "false" && tipInfo.hidden === true, `性能模式 tooltip 初始状态错误: ${JSON.stringify(tipInfo)}`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: tipInfo.x, y: tipInfo.y });
    await waitFor("performance mode tooltip shown on hover", `(() => { const t = document.querySelector('[data-testid="local-performance-tip"]'); const b = document.querySelector('[data-testid="local-performance-tip-bubble"]'); return !b.hidden && t.getAttribute('aria-expanded') === 'true' && b.textContent.includes('首次使用'); })()`);
    const tipRect = JSON.parse(await evalPage(`(() => { const b = document.querySelector('[data-testid="local-performance-tip-bubble"]'); const r = b.getBoundingClientRect(); return JSON.stringify({ parent: b.parentElement?.tagName, left: r.left, top: r.top, right: r.right, bottom: r.bottom, vw: window.innerWidth, vh: window.innerHeight, position: getComputedStyle(b).position }); })()`));
    assert(tipRect.parent === "BODY" && tipRect.position === "fixed" && tipRect.left >= 0 && tipRect.top >= 0 && tipRect.right <= tipRect.vw && tipRect.bottom <= tipRect.vh, `性能模式 tooltip 被遮挡或越界: ${JSON.stringify(tipRect)}`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4 });
    await waitFor("performance mode tooltip hidden after mouse leave", `document.querySelector('[data-testid="local-performance-tip-bubble"]').hidden === true`);
    await click("#local-device-gpu");
    await waitSetting("inference device gpu", `r.settings.provider.local.device === 'gpu'`);
    await waitFor("GPU engine advertised", `document.getElementById('engine-title')?.textContent.includes('GPU') && document.getElementById('download-engine')?.textContent.includes('GPU')`);
    const gpuDownloadLabel = await evalPage(`document.getElementById('download-engine').textContent.trim()`);
    assert(gpuDownloadLabel.length > 0, "缺少 GPU 引擎下载按钮文案");
    await click("#local-device-cpu");
    await waitSetting("inference device cpu", `r.settings.provider.local.device === 'cpu'`);
    await waitFor("CPU engine advertised again", `document.getElementById('engine-title')?.textContent.includes('CPU')`);
    await click("#local-low-resource");
    await waitSetting("low resource off", `r.settings.provider.local.lowResource === false`);
    await click("#local-low-resource");
    await waitSetting("low resource on", `r.settings.provider.local.lowResource === true`);
    const idleChanged = await evalPage(`(() => { const el = document.getElementById('local-idle-timeout'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(el, '30'); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    assert(idleChanged === true, "无法修改闲置卸载时长");
    await waitSetting("idle unload 30 minutes", `r.settings.provider.local.idleTimeoutMinutes === 30`);
    await click("#mode-online");
    await waitSetting("provider mode online", `r.settings.provider.mode === "online"`);
    await waitFor("online panel visible again", `!document.querySelector('#provider-online').hidden && !!document.querySelector('[data-testid="provider-badge"]')`);
  });

  await check("H2 快捷聊天：启用开关与系统提示词编辑器保存/恢复默认", async () => {
    await click('[data-testid="nav-chat"]');
    await waitFor(
      "chat panel visible",
      `!document.querySelector('[data-panel="chat"]')?.hidden && document.querySelector('#chat-enabled')?.getAttribute('aria-checked') === 'true' && !!document.querySelector('#chat-system-prompt')`
    );
    await setInput("#chat-system-prompt", "You are a terse assistant.");
    await waitSetting("chat system prompt saved", `r.settings.chat.systemPrompt === "You are a terse assistant."`);
    await click("#chat-system-prompt-reset");
    await waitSetting("chat system prompt reset", `r.settings.chat.systemPrompt === ""`);
    await click("#chat-enabled");
    await waitSetting("chat disabled", `r.settings.chat.enabled === false`);
    await click("#chat-enabled");
    await waitSetting("chat enabled again", `r.settings.chat.enabled === true`);
    await waitFor(
      "built-in slash instructions rendered",
      `Array.from(document.querySelectorAll('[data-testid^="chat-instruction-row-"]')).length === 5 && !!document.querySelector('#chat-instruction-row-translate, [data-testid="chat-instruction-row-translate"]')`
    );
    await click("#chat-instruction-enabled-polish");
    await waitSetting(
      "preset instruction disabled",
      `r.settings.chat.instructions.find((i) => i.id === "polish")?.enabled === false`
    );
    await click("#chat-instruction-enabled-polish");
    await waitSetting(
      "preset instruction enabled again",
      `r.settings.chat.instructions.find((i) => i.id === "polish")?.enabled === true`
    );
    await click("#chat-instruction-add");
    await waitSetting(
      "custom instruction added",
      `r.settings.chat.instructions.length === 6 && r.settings.chat.instructions.some((i) => i.builtin === false)`
    );
    const customInstructionId = await readSettings(
      `r.settings.chat.instructions.find((i) => i.builtin === false)?.id || ""`
    );
    assert(/^custom-/.test(customInstructionId), `自定义指令 id 异常: ${customInstructionId}`);
    await waitFor(
      "custom instruction row visible",
      `!!document.querySelector('[data-testid="chat-instruction-row-${customInstructionId}"]')`
    );
    const customLayout = JSON.parse(
      await evalPage(`(() => {
        const row = document.querySelector('[data-testid="chat-instruction-row-${customInstructionId}"]');
        const actions = row?.querySelector('.st-chat-instruction-actions');
        const ids = Array.from(actions?.querySelectorAll('button, [role="switch"]') || []).map((el) => el.getAttribute('data-testid') || el.id);
        return JSON.stringify({
          ids,
          icon: !!row?.querySelector('.st-chat-instruction-icon svg'),
          hasPromptLabel: row?.textContent.includes('指令提示词') || false
        });
      })()`)
    );
    assert(
      customLayout.ids.includes(`chat-instruction-edit-${customInstructionId}`) &&
        customLayout.ids.includes(`chat-instruction-enabled-${customInstructionId}`) &&
        customLayout.ids.includes(`chat-instruction-delete-${customInstructionId}`),
      `自定义指令编辑/开关/删除未放在同一行: ${JSON.stringify(customLayout)}`
    );
    assert(customLayout.icon === true && customLayout.hasPromptLabel === false, `指令配置缺少图标或仍显示提示词标题: ${JSON.stringify(customLayout)}`);
    await click(`[data-testid="chat-instruction-edit-${customInstructionId}"]`);
    await waitFor(
      "custom prompt editor opened without reset",
      `!!document.querySelector('#chat-instruction-prompt-${customInstructionId}') && !document.querySelector('[data-testid="chat-instruction-reset-${customInstructionId}"]')`
    );
    const customPromptValue = await evalPage(`document.querySelector('#chat-instruction-prompt-${customInstructionId}')?.value || ""`);
    assert(customPromptValue.includes("Please handle the following content"), `自定义指令默认提示词应为英文: ${customPromptValue}`);
    await setInput(`#chat-instruction-prompt-${customInstructionId}`, "Custom English prompt");
    await evalPage(`document.querySelector('#chat-instruction-prompt-${customInstructionId}')?.blur()`);
    await waitSetting(
      "custom instruction prompt saved",
      `r.settings.chat.instructions.find((i) => i.id === "${customInstructionId}")?.prompt === "Custom English prompt"`
    );
    await click('[data-testid="chat-instruction-edit-translate"]');
    await waitFor(
      "builtin prompt editor shows default reset",
      `!!document.querySelector('[data-testid="chat-instruction-reset-translate"]') && document.querySelector('#chat-instruction-prompt-translate')?.value.includes('Translate the following content')`
    );
    await click('[data-testid="chat-instruction-edit-translate"]');
    await click(`[data-testid="chat-instruction-delete-${customInstructionId}"]`);
    await waitSetting(
      "custom instruction deleted",
      `r.settings.chat.instructions.length === 5 && r.settings.chat.instructions.every((i) => i.builtin)`
    );
  });

  await check("I 运行期间无未捕获异常/console.error", async () => {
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
    console.log("\n=== R2 P4 SETTINGS E2E SUMMARY ===");
    for (const entry of failed) console.log(` - ${entry.name}: ${entry.message}`);
    console.log(`${checks.length - failed.length}/${checks.length} 项通过`);
    try {
      cdp?.close();
    } catch {
      /* ignore */
    }
    await stopChild(app);
    await stopChild(mock);
    try {
      updateServer?.close();
    } catch {
      /* ignore */
    }
    if (dataDir && process.env.LEXORA_KEEP_DATA !== "1") {
      try {
        rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        /* ignore */
      }
    }
    process.exitCode = failed.length === 0 && checks.length > 0 ? 0 : 1;
  });
