#!/usr/bin/env node
/**
 * R2 P0 真实应用冒烟测试。
 *
 * 启动 debug 版 src-tauri/target/debug/lexora.exe --show，使用隔离的临时
 * LEXORA_DATA_DIR、自动分配端口的 mock OpenAI 服务与独立 CDP 端口（默认 9340），
 * 通过 WebView2 DevTools 协议确认：
 *   1. tauri.localhost 下存在 index.html、picker.html、
 *      picker.html?surface=toolbar、quicktranslate.html 四个页面目标；
 *   2. 四个页面重新加载后真实 DOM 已渲染（旧版标题/关键节点、中文文案、
 *      JS 动态生成的工具栏/语言选项等），且重新加载期间没有未捕获异常、
 *      console.error、错误日志或关键资源加载失败；
 *   3. 设置页的 `#about-data-dir` 与真实 `get_state` 都指向本次临时数据目录；
 *   4. 设置页可通过真实 Tauri IPC 调用 test_online 访问本次启动的 mock OpenAI。
 *
 * 用法：
 *   node tests/r2/p0-smoke.mjs
 *
 * 环境变量：
 *   LEXORA_E2E_EXE           待测 lexora.exe（默认 src-tauri/target/debug/lexora.exe）
 *   LEXORA_CDP_PORT          WebView2 调试端口（默认 9340，必须是空闲端口）
 *   LEXORA_SMOKE_TIMEOUT_MS  启动等待，以及单页加载等待的上限（默认 45000ms）
 *
 * 安全约束：
 *   - 只结束本脚本 spawn 的 app / mock OpenAI 子进程；Windows 上用 taskkill /T
 *     结束 app 自己的进程树（含它的 WebView2 子进程），绝不按映像名杀进程；
 *   - 子进程环境中的 LEXORA_DATA_DIR / LEXORA_MODEL_DIR / LEXORA_LLAMA_DIR
 *     全部指向本次临时目录，且设置 PORTABLE_EXECUTABLE_DIR 避免启动时改写
 *     HKCU 开机自启注册表；
 *   - 退出前关闭 CDP 连接并删除临时目录。
 *
 * 退出码：全部断言通过为 0，任一失败或流程错误为 1。
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, delay, fetchJson, listTargets } from "./lib/cdp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEFAULT_CDP_PORT = 9340;
/** 与 src-tauri/src/settings.rs 的 SETTINGS_VERSION 保持一致，避免触发旧版本迁移。 */
const SETTINGS_VERSION = 11;
/** 这些网络类型属于 Tauri IPC / 事件通道等运行时请求，不计入页面资源加载失败。 */
const IGNORED_NETWORK_FAILURE_TYPES = new Set([
  "Fetch",
  "XHR",
  "EventSource",
  "WebSocket",
  "Ping",
  "CSPViolationReport",
]);

const PAGE_SPECS = [
  { key: "settings", url: "index.html", label: "设置页（index.html）" },
  { key: "picker-panel", url: "picker.html", label: "划词面板（picker.html）" },
  {
    key: "picker-toolbar",
    url: "picker.html?surface=toolbar",
    label: "工具栏（picker.html?surface=toolbar）",
  },
  { key: "quicktranslate", url: "quicktranslate.html", label: "快捷翻译（quicktranslate.html）" },
];

const SETTINGS_SNAPSHOT_EXPRESSION = `(() => {
  const byId = (id) => document.getElementById(id);
  const text = (id) => {
    const node = byId(id);
    return node ? String(node.textContent || "").trim() : "";
  };
  const value = (id) => {
    const node = byId(id);
    return node ? String(node.value || "") : "";
  };
  const badge = byId("provider-badge");
  return {
    href: location.href,
    readyState: document.readyState,
    tauri: Boolean(window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function"),
    settingsApi: Boolean(window.settingsAPI),
    styleSheets: document.styleSheets.length,
    cards: document.querySelectorAll("main.page > section.card").length,
    providerTitle: text("card-provider-title"),
    pickerTitle: text("card-picker-title"),
    quickTitle: text("card-quick-title"),
    providerBadge: text("provider-badge"),
    providerBadgeTone: badge ? String(badge.getAttribute("data-tone") || "") : "",
    onlineBaseUrl: value("online-base-url"),
    aboutVersion: text("about-version"),
    aboutPlatform: text("about-platform"),
    aboutDataDir: text("about-data-dir"),
    skillRows: document.querySelectorAll("#skill-list > *").length,
    targetLangOptions: document.querySelectorAll("#default-target-lang option").length,
    presetOptions: document.querySelectorAll("#online-preset option").length,
    toasts: Array.from(document.querySelectorAll("#toast-stack .toast")).map((node) => String(node.textContent || "").trim()),
  };
})()`;

const PICKER_SNAPSHOT_EXPRESSION = `(() => {
  const byId = (id) => document.getElementById(id);
  const text = (node) => (node ? String(node.textContent || "").trim() : "");
  const toolbar = byId("toolbar");
  const translateButton = toolbar ? toolbar.querySelector('[data-skill="translate"]') : null;
  const panel = byId("panel");
  const toast = byId("toast");
  return {
    href: location.href,
    readyState: document.readyState,
    tauri: Boolean(window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function"),
    pickerApi: Boolean(window.pickerAPI),
    surface: window.pickerAPI ? String(window.pickerAPI.surface || "") : "",
    styleSheets: document.styleSheets.length,
    pickerRoot: Boolean(byId("picker")),
    toolbarExists: Boolean(toolbar),
    toolbarButtons: toolbar ? toolbar.querySelectorAll("button.tool-btn").length : 0,
    moreButton: Boolean(toolbar && toolbar.querySelector("button.more-btn")),
    translateLabel: text(translateButton),
    panelExists: Boolean(panel),
    panelHidden: panel ? Boolean(panel.hidden) : null,
    toastVisible: toast ? !toast.hidden : false,
    toastText: toast && !toast.hidden ? text(toast) : "",
  };
})()`;

const QUICK_SNAPSHOT_EXPRESSION = `(() => {
  const byId = (id) => document.getElementById(id);
  const byTestId = (id) => document.querySelector('[data-testid="' + id + '"]');
  const text = (node) => (node ? String(node.textContent || "").trim() : "");
  const value = (id) => {
    const node = byId(id) || byTestId(id.replace(/^qt-/, "quick-"));
    return node ? String(node.value || "") : "";
  };
  const reactWindow = byTestId("quick-window");
  const result = byId("qt-result") || byTestId("quick-result");
  const sourceSelect = byId("qt-source-lang") || byTestId("quick-source-lang");
  const targetSelect = byId("qt-target-lang") || byTestId("quick-target-lang");
  const toastNodes = document.querySelectorAll("#qt-toast-stack .qt-toast, [data-testid='quick-toasts'] [role]");
  return {
    href: location.href,
    readyState: document.readyState,
    tauri: Boolean(window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === "function"),
    quickApi: Boolean(window.quickAPI) || Boolean(reactWindow),
    styleSheets: document.styleSheets.length,
    shell: Boolean(document.querySelector("#qt-win #qt-shell, [data-testid='quick-window'] .qt-shell")),
    sourceTitle: text(byId("qt-source-title") || byId("quick-source-title")),
    resultTitle: text(byId("qt-result-title") || byId("quick-result-title")),
    sourceLang: value("qt-source-lang"),
    targetLang: value("qt-target-lang"),
    sourceOptions: sourceSelect ? sourceSelect.querySelectorAll("option").length : 0,
    targetOptions: targetSelect ? targetSelect.querySelectorAll("option").length : 0,
    resultState: result ? String(result.getAttribute("data-state") || "") : "",
    emptyTitle: text(document.querySelector(".qt-empty-title") || document.querySelector("[data-testid='quick-result'] p")),
    translateLabel: text(byId("qt-translate") || byTestId("quick-translate")),
    toasts: Array.from(toastNodes).map((node) => text(node)),
  };
})()`;

function check(checks, name, ok, detail = "") {
  const passed = Boolean(ok);
  checks.push({ name, ok: passed, detail: String(detail ?? "") });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}  ${detail}`);
}

function samePath(left, right) {
  const normalize = (value) =>
    String(value || "")
      .trim()
      .replace(/[\\/]+/g, "/")
      .replace(/\/+$/g, "")
      .toLowerCase();
  const normalized = normalize(left);
  return normalized !== "" && normalized === normalize(right);
}

function parseCdpPort(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return DEFAULT_CDP_PORT;
  const text = String(raw).trim();
  const port = Number(text);
  if (!/^\d+$/.test(text) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`LEXORA_CDP_PORT 无效：${raw}（应为 1-65535 的整数）`);
  }
  return port;
}

function readTimeouts() {
  const raw = process.env.LEXORA_SMOKE_TIMEOUT_MS;
  if (raw === undefined || String(raw).trim() === "") {
    return { startupMs: 45000, pageMs: 20000 };
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1000) {
    throw new Error(`LEXORA_SMOKE_TIMEOUT_MS 无效：${raw}（应为不小于 1000 的毫秒数）`);
  }
  return { startupMs: value, pageMs: Math.max(5000, Math.min(value, 30000)) };
}

async function assertPortFree(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", (error) => {
      if (error && error.code === "EADDRINUSE") {
        reject(
          new Error(
            `CDP 端口 127.0.0.1:${port} 已被占用；请关闭占用该端口的程序，或设置环境变量 LEXORA_CDP_PORT 指定其他空闲端口`
          )
        );
      } else {
        reject(new Error(`无法检查 CDP 端口 127.0.0.1:${port}：${error && error.message ? error.message : error}`));
      }
    });
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => {
      server.close(() => resolve());
    });
  });
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", (error) => reject(new Error(`无法分配本地空闲端口：${error.message}`)));
    server.listen({ port: 0, host: "127.0.0.1", exclusive: true }, () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close((error) => {
        if (error) reject(new Error(`释放临时端口失败：${error.message}`));
        else if (!port) reject(new Error("未能分配本地空闲端口"));
        else resolve(port);
      });
    });
  });
}

async function pickFreePort(excluded) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const port = await getFreePort();
    if (!excluded.includes(port)) return port;
  }
  throw new Error("未能分配与 CDP 端口不同的 mock OpenAI 端口");
}

function buildSettings(mockBaseUrl) {
  return {
    version: SETTINGS_VERSION,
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
        baseUrl: mockBaseUrl,
        apiKey: "test-key",
        model: "mock-qwen",
        timeoutMs: 10000,
        temperature: 0.2,
        maxTokens: 512,
      },
      local: { contextSize: 4096, threads: 0, gpuLayers: 0, autoStart: false },
    },
    // targetLang 故意设为非默认的 en：快捷翻译页面只有真正通过 quick_ready
    // 拿到后端配置后，目标语言下拉框才会从默认 zh 变为 en。
    quick: { enabled: true, sourceLang: "auto", targetLang: "en" },
    app: { closeToTray: true, startAtLogin: false, theme: "light", language: "zh" },
  };
}

function buildAppEnv(dataDir, cdpPort) {
  const env = {};
  const blocked = new Set([
    "lexora_data_dir",
    "lexora_model_dir",
    "lexora_llama_dir",
    "webview2_additional_browser_arguments",
    "portable_executable_dir",
  ]);
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || blocked.has(key.toLowerCase())) continue;
    env[key] = value;
  }
  env.LEXORA_DATA_DIR = dataDir;
  env.LEXORA_MODEL_DIR = path.join(dataDir, "models");
  env.LEXORA_LLAMA_DIR = path.join(dataDir, "engine");
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${cdpPort}`;
  // 便携模式：本次冒烟不读写 HKCU 开机自启项（见 src-tauri/src/commands.rs portable_mode）。
  env.PORTABLE_EXECUTABLE_DIR = dataDir;
  return env;
}

function classifyTargetUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ""));
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname.toLowerCase() !== "tauri.localhost") return null;
  // Tauri resolves the configured "index.html" to "/" for the settings window.
  if ((url.pathname === "/" || url.pathname === "/index.html") && url.search === "") {
    return "settings";
  }
  if (url.pathname === "/picker.html") {
    if (url.search === "") return "picker-panel";
    if (url.searchParams.get("surface") === "toolbar" && Array.from(url.searchParams.keys()).length === 1) {
      return "picker-toolbar";
    }
    return null;
  }
  if (url.pathname === "/quicktranslate.html" && url.search === "") return "quicktranslate";
  return null;
}

function groupTargets(targets) {
  const grouped = Object.fromEntries(PAGE_SPECS.map((spec) => [spec.key, []]));
  for (const target of targets) {
    if (!target || typeof target !== "object" || !target.webSocketDebuggerUrl) continue;
    const key = classifyTargetUrl(target.url);
    if (key) grouped[key].push(target);
  }
  return grouped;
}

function formatLogTail(dataDir, maxLines = 12) {
  try {
    const logPath = path.join(dataDir, "logs", "main.log");
    if (!existsSync(logPath)) return "";
    const lines = readFileSync(logPath, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean);
    if (!lines.length) return "";
    return `\n--- logs/main.log 末尾 ---\n${lines.slice(-maxLines).join("\n")}\n---`;
  } catch {
    return "";
  }
}

async function waitForMock({ mockBaseUrl, timeoutMs, fatal }) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  for (;;) {
    const fatalError = fatal();
    if (fatalError) throw fatalError;
    try {
      const models = await fetchJson(`${mockBaseUrl}/models`, 1000);
      const list = models && Array.isArray(models.data) ? models.data : [];
      if (list.some((item) => item && item.id === "mock-qwen")) return;
      lastError = new Error("mock /v1/models 响应中缺少 mock-qwen");
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `等待 mock OpenAI 服务就绪超时（${timeoutMs}ms，${mockBaseUrl}）` +
          (lastError ? `：${lastError.message}` : "")
      );
    }
    await delay(100);
  }
}

async function waitForAppTargets({ cdpPort, fatal, timeoutMs, dataDir }) {
  const deadline = Date.now() + timeoutMs;
  let lastTargets = [];
  let lastError = null;
  for (;;) {
    const fatalError = fatal();
    if (fatalError) throw fatalError;
    try {
      lastTargets = await listTargets(cdpPort, 1500);
      lastError = null;
      const grouped = groupTargets(lastTargets);
      if (PAGE_SPECS.every((spec) => grouped[spec.key].length > 0)) return grouped;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      const seen = lastTargets.map((target) => String(target.url || "")).join(", ") || "无";
      throw new Error(
        `等待 WebView2 调试目标超时（${timeoutMs}ms，端口 ${cdpPort}）。已看到目标：[${seen}]` +
          (lastError ? `；最后一次读取 /json/list 错误：${lastError.message}` : "") +
          `；请确认 ${cdpPort} 是本次启动的 lexora.exe 打开的调试端口，并检查构建是否包含 WebView2 调试参数` +
          formatLogTail(dataDir)
      );
    }
    await delay(250);
  }
}

function describeRemote(arg) {
  if (!arg || typeof arg !== "object") return String(arg ?? "");
  if (typeof arg.value === "string") return arg.value;
  if (arg.value !== undefined) {
    try {
      return JSON.stringify(arg.value);
    } catch {
      return String(arg.value);
    }
  }
  return String(arg.description || arg.type || "");
}

function oneLine(text, maxLength = 300) {
  const compact = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}…` : compact;
}

/**
 * 打开 Runtime/Log/Page/Network 事件收集并强制重新加载当前页面。
 * 只收集重新加载之后产生的页面错误，返回的 errors 在 stop() 前持续累积。
 */
async function startReloadCapture(client) {
  const errors = [];
  const requestUrls = new Map();
  let collecting = false;
  const pushError = (message) => {
    if (!collecting) return;
    const text = oneLine(message);
    if (text && !errors.includes(text) && errors.length < 20) errors.push(text);
  };

  client.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
    const details = exceptionDetails || {};
    const exception = details.exception || {};
    const text = exception.description || exception.value || details.text || "uncaught exception";
    pushError(`未捕获异常：${String(text)}`);
  });
  client.on("Runtime.consoleAPICalled", ({ type, args }) => {
    if (type !== "error" && type !== "assert") return;
    const text = (Array.isArray(args) ? args : []).map(describeRemote).join(" ");
    pushError(`console.${type}：${text}`);
  });
  client.on("Log.entryAdded", ({ entry }) => {
    const item = entry || {};
    if (item.level !== "error") return;
    pushError(`页面日志(${item.source || "unknown"})：${item.text || ""}`);
  });
  client.on("Network.requestWillBeSent", ({ requestId, request }) => {
    if (requestId && request) requestUrls.set(requestId, String(request.url || ""));
  });
  client.on("Network.loadingFailed", ({ requestId, type, errorText, canceled }) => {
    if (canceled) return;
    if (type && IGNORED_NETWORK_FAILURE_TYPES.has(type)) return;
    const url = requestUrls.get(requestId) || "";
    if (/^(?:https?:\/\/ipc\.localhost(?:[:/]|$)|ipc:)/i.test(url)) return;
    pushError(`资源加载失败(${type || "unknown"})：${errorText || "unknown"}${url ? ` ${url}` : ""}`);
  });

  await client.send("Runtime.enable");
  await client.send("Log.enable");
  await client.send("Page.enable");
  await client.send("Network.enable");
  // 给 enable 命令可能回放的旧日志留出到达时间，再开始只收集本次 reload 的错误。
  await delay(100);
  collecting = true;
  try {
    await client.send("Page.reload", { ignoreCache: true });
  } catch (error) {
    collecting = false;
    throw new Error(`重新加载页面失败：${error.message}`);
  }
  return {
    errors,
    stop() {
      collecting = false;
      requestUrls.clear();
    },
  };
}

async function pollSnapshot({ read, isReady, description, timeoutMs, fatal, intervalMs = 150 }) {
  const deadline = Date.now() + timeoutMs;
  let lastSnapshot = null;
  let lastError = null;
  for (;;) {
    const fatalError = fatal();
    if (fatalError) throw fatalError;
    try {
      lastSnapshot = await read();
      lastError = null;
      if (isReady(lastSnapshot)) return lastSnapshot;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      let snapshotText = "";
      if (lastSnapshot !== null && lastSnapshot !== undefined) {
        try {
          snapshotText = JSON.stringify(lastSnapshot).slice(0, 800);
        } catch {
          snapshotText = String(lastSnapshot);
        }
      }
      throw new Error(
        `等待${description}超时（${timeoutMs}ms）` +
          (lastError ? `；最后一次读取错误：${lastError.message}` : "") +
          (snapshotText ? `；最后快照：${snapshotText}` : "")
      );
    }
    await delay(intervalMs);
  }
}

function settingsIpcExpression(mockBaseUrl) {
  return `(async () => {
    const core = window.__TAURI__ && window.__TAURI__.core;
    if (!core || typeof core.invoke !== "function") {
      return { ok: false, error: "window.__TAURI__.core.invoke 不可用" };
    }
    let state;
    try {
      state = await core.invoke("get_state");
    } catch (error) {
      return { ok: false, error: "get_state 失败：" + String(error) };
    }
    const online = state && state.settings && state.settings.provider && state.settings.provider.online
      ? state.settings.provider.online
      : {};
    let tested;
    try {
      tested = await core.invoke("test_online", {
        baseUrl: ${JSON.stringify(mockBaseUrl)},
        apiKey: "test-key",
        model: "mock-qwen",
        timeoutMs: 5000,
      });
    } catch (error) {
      tested = { ok: false, error: String(error) };
    }
    return {
      ok: true,
      version: state && state.app ? state.app.version : "",
      dataDir: state && state.app ? state.app.dataDir : "",
      locale: state && state.app ? state.app.locale : "",
      onlineBaseUrl: online.baseUrl || "",
      tested,
    };
  })()`;
}

async function verifyPage({ spec, target, checks, context }) {
  const { version, mockBaseUrl, dataDir, timeoutMs, fatal } = context;
  const client = new CdpClient(target.webSocketDebuggerUrl);
  let capture = null;
  try {
    await client.ready;
    capture = await startReloadCapture(client);

    if (spec.key === "settings") {
      let snapshot;
      try {
        snapshot = await pollSnapshot({
          read: () => client.evaluate(SETTINGS_SNAPSHOT_EXPRESSION),
          isReady: (value) =>
            Boolean(
              value &&
                value.tauri &&
                value.readyState === "complete" &&
                value.styleSheets > 0 &&
                value.aboutVersion === `v${version}` &&
                value.onlineBaseUrl === mockBaseUrl &&
                value.skillRows > 0
            ),
          description: "设置页加载真实状态并完成渲染",
          timeoutMs,
          fatal,
        });
      } catch (error) {
        check(checks, "设置页 DOM 已渲染", false, error.message);
        return;
      }
      await delay(150);
      capture.stop();

      const domOk = Boolean(
        snapshot.tauri &&
          snapshot.settingsApi &&
          snapshot.readyState === "complete" &&
          snapshot.styleSheets > 0 &&
          snapshot.cards >= 6 &&
          snapshot.providerTitle === "翻译服务" &&
          snapshot.pickerTitle === "划词行为" &&
          snapshot.quickTitle === "快捷翻译" &&
          snapshot.aboutVersion === `v${version}` &&
          snapshot.onlineBaseUrl === mockBaseUrl &&
          snapshot.targetLangOptions > 0 &&
          snapshot.presetOptions > 0 &&
          snapshot.skillRows > 0 &&
          snapshot.providerBadge !== "" &&
          snapshot.providerBadge !== "读取中…" &&
          snapshot.providerBadgeTone !== "error" &&
          snapshot.toasts.length === 0
      );
      check(
        checks,
        "设置页 DOM 已渲染",
        domOk,
        `cards=${snapshot.cards}, skills=${snapshot.skillRows}, title="${snapshot.providerTitle}", version=${snapshot.aboutVersion}, badge="${snapshot.providerBadge}", toasts=${snapshot.toasts.length}`
      );

      check(
        checks,
        "设置页使用隔离临时数据目录",
        samePath(snapshot.aboutDataDir, dataDir),
        `about-data-dir=${snapshot.aboutDataDir || "（空）"}`
      );

      let ipc;
      try {
        ipc = await client.evaluate(settingsIpcExpression(mockBaseUrl));
      } catch (error) {
        ipc = { ok: false, error: error.message };
      }
      const stateOk = Boolean(
        ipc &&
          ipc.ok === true &&
          ipc.version === version &&
          samePath(ipc.dataDir, dataDir) &&
          ipc.onlineBaseUrl === mockBaseUrl &&
          ipc.locale === "zh"
      );
      check(
        checks,
        "真实 Tauri IPC get_state 与隔离配置一致",
        stateOk,
        ipc && ipc.ok === true
          ? `version=${ipc.version}, locale=${ipc.locale}, onlineBaseUrl=${ipc.onlineBaseUrl}, dataDir=${ipc.dataDir}`
          : `错误：${ipc ? ipc.error : "无结果"}`
      );
      const tested = ipc && ipc.tested;
      const models = tested && Array.isArray(tested.models) ? tested.models.join(",") : "（无）";
      const mockOk = Boolean(tested && tested.ok === true && Array.isArray(tested.models) && tested.models.includes("mock-qwen"));
      check(
        checks,
        "mock OpenAI test_online 可用",
        mockOk,
        tested
          ? `ok=${tested.ok}, models=${models}${tested.error ? `, error=${tested.error}` : ""}`
          : "未取得 test_online 结果"
      );
      return;
    }

    if (spec.key === "picker-panel" || spec.key === "picker-toolbar") {
      const expectedSurface = spec.key === "picker-toolbar" ? "toolbar" : "panel";
      let snapshot;
      try {
        snapshot = await pollSnapshot({
          read: () => client.evaluate(PICKER_SNAPSHOT_EXPRESSION),
          isReady: (value) =>
            Boolean(
              value &&
                value.tauri &&
                value.pickerApi &&
                value.readyState === "complete" &&
                value.styleSheets > 0 &&
                value.surface === expectedSurface &&
                value.toolbarButtons >= 1 &&
                value.moreButton &&
                value.translateLabel.length > 0
            ),
          description: `${spec.label} 工具栏渲染`,
          timeoutMs,
          fatal,
        });
      } catch (error) {
        check(checks, `${spec.label} DOM 已渲染`, false, error.message);
        return;
      }
      await delay(150);
      capture.stop();

      const domOk = Boolean(
        snapshot.tauri &&
          snapshot.pickerApi &&
          snapshot.readyState === "complete" &&
          snapshot.styleSheets > 0 &&
          snapshot.surface === expectedSurface &&
          snapshot.pickerRoot &&
          snapshot.toolbarExists &&
          snapshot.panelExists &&
          snapshot.toolbarButtons >= 1 &&
          snapshot.moreButton &&
          snapshot.translateLabel.length > 0 &&
          snapshot.panelHidden === true &&
          snapshot.toastVisible === false
      );
      check(
        checks,
        `${spec.label} DOM 已渲染`,
        domOk,
        `surface=${snapshot.surface}, toolbarButtons=${snapshot.toolbarButtons}, more=${snapshot.moreButton}, translateLabel="${snapshot.translateLabel}", panelHidden=${snapshot.panelHidden}, toastVisible=${snapshot.toastVisible}`
      );
      return;
    }

    if (spec.key === "quicktranslate") {
      let snapshot;
      try {
        snapshot = await pollSnapshot({
          read: () => client.evaluate(QUICK_SNAPSHOT_EXPRESSION),
          isReady: (value) =>
            Boolean(
              value &&
                value.tauri &&
                value.quickApi &&
                value.readyState === "complete" &&
                value.styleSheets > 0 &&
                value.targetLang === "en" &&
                value.sourceOptions > 1 &&
                value.targetOptions > 1
            ),
          description: "快捷翻译页面从 quick_ready 应用配置并渲染",
          timeoutMs,
          fatal,
        });
      } catch (error) {
        check(checks, `${spec.label} DOM 已渲染`, false, error.message);
        return;
      }
      await delay(150);
      capture.stop();

      const domOk = Boolean(
        snapshot.tauri &&
          snapshot.quickApi &&
          snapshot.readyState === "complete" &&
          snapshot.styleSheets > 0 &&
          snapshot.shell &&
          snapshot.sourceTitle === "原文" &&
          snapshot.resultTitle === "译文" &&
          snapshot.sourceOptions > 1 &&
          snapshot.targetOptions > 1 &&
          snapshot.targetLang === "en" &&
          snapshot.resultState === "empty" &&
          snapshot.emptyTitle.length > 0 &&
          snapshot.translateLabel.length > 0 &&
          snapshot.toasts.length === 0
      );
      check(
        checks,
        `${spec.label} DOM 已渲染`,
        domOk,
        `source="${snapshot.sourceTitle}", result="${snapshot.resultTitle}", sourceLang="${snapshot.sourceLang}", targetLang="${snapshot.targetLang}", languages=${snapshot.sourceOptions}/${snapshot.targetOptions}, resultState=${snapshot.resultState}, toasts=${snapshot.toasts.length}`
      );
    }
  } catch (error) {
    if (capture) capture.stop();
    check(checks, `${spec.label} 页面校验`, false, error && error.message ? error.message : String(error));
  } finally {
    if (capture) capture.stop();
    client.close();
    if (capture) {
      check(
        checks,
        `${spec.label} 加载无错误`,
        capture.errors.length === 0,
        capture.errors.length ? capture.errors.slice(0, 5).join(" | ") : "0 个未捕获异常 / console.error / 关键资源加载失败"
      );
    }
  }
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener("exit", onExit);
      resolve(value);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once("exit", onExit);
  });
}

async function terminateChild(child, { tree = false } = {}) {
  if (!child) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (tree && process.platform === "win32") {
    // 只按本次 spawn 得到的 PID 结束它自己的进程树；绝不使用 taskkill /IM。
    const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      killer.once("error", finish);
      killer.once("exit", finish);
    });
  } else {
    try {
      child.kill();
    } catch {
      // 进程已退出。
    }
  }
  const exited = await waitForExit(child, 5000);
  if (!exited && child.exitCode === null && child.signalCode === null) {
    // 兜底仍只作用于同一个子进程句柄，不扩大范围。
    try {
      child.kill();
    } catch {
      // 忽略。
    }
    await waitForExit(child, 2000);
  }
}

function removeDir(dir) {
  try {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  } catch (error) {
    console.error(`[WARN] 清理临时目录失败：${dir}：${error.message}`);
  }
}

async function main() {
  const checks = [];
  let mock = null;
  let app = null;
  let dataDir = "";
  let mockSpawnError = null;
  let appSpawnError = null;

  try {
    const cdpPort = parseCdpPort(process.env.LEXORA_CDP_PORT);
    const timeouts = readTimeouts();
    const exe = path.resolve(
      process.env.LEXORA_E2E_EXE || path.join(root, "src-tauri", "target", "debug", "lexora.exe")
    );
    if (!existsSync(exe)) {
      throw new Error(`找不到待测程序：${exe}。请先运行 npm run build:debug，或设置 LEXORA_E2E_EXE 指向已构建的 lexora.exe`);
    }
    const tauriConfigPath = path.join(root, "src-tauri", "tauri.conf.json");
    let tauriConfig;
    try {
      tauriConfig = JSON.parse(readFileSync(tauriConfigPath, "utf8"));
    } catch (error) {
      throw new Error(`读取 ${tauriConfigPath} 失败：${error.message}`);
    }
    const version = String((tauriConfig && tauriConfig.version) || "").trim();
    if (!version) throw new Error(`${tauriConfigPath} 缺少 version 字段，无法校验设置页版本`);
    const mockScript = path.join(root, "tests", "mock-openai-server.js");
    if (!existsSync(mockScript)) throw new Error(`找不到 mock OpenAI 服务脚本：${mockScript}`);

    await assertPortFree(cdpPort);

    dataDir = mkdtempSync(path.join(tmpdir(), "lexora-r2-p0-"));
    for (const name of ["logs", "models", "engine"]) {
      mkdirSync(path.join(dataDir, name), { recursive: true });
    }

    const mockPort = await pickFreePort([cdpPort]);
    const mockBaseUrl = `http://127.0.0.1:${mockPort}/v1`;
    writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify(buildSettings(mockBaseUrl), null, 2));

    const fatal = () => {
      if (mockSpawnError) return new Error(`无法启动 mock OpenAI 服务：${mockSpawnError.message}`);
      if (mock && (mock.exitCode !== null || mock.signalCode !== null)) {
        return new Error(`mock OpenAI 服务提前退出（exitCode=${mock.exitCode}, signal=${mock.signalCode}）`);
      }
      if (appSpawnError) return new Error(`无法启动 lexora.exe：${appSpawnError.message}`);
      if (app && (app.exitCode !== null || app.signalCode !== null)) {
        return new Error(
          `lexora.exe 提前退出（exitCode=${app.exitCode}, signal=${app.signalCode}）。` +
            "可能已有 Lexora 实例正在运行（single-instance 插件会把新进程转发给旧实例），或其他原因导致启动失败；" +
            `请先关闭已有 Lexora 实例后重试，或检查日志：${path.join(dataDir, "logs", "main.log")}` +
            formatLogTail(dataDir)
        );
      }
      return null;
    };

    mock = spawn(process.execPath, [mockScript, String(mockPort)], {
      cwd: root,
      env: process.env,
      stdio: "ignore",
      windowsHide: true,
    });
    mock.once("error", (error) => {
      mockSpawnError = error;
    });
    await waitForMock({ mockBaseUrl, timeoutMs: 10000, fatal });

    app = spawn(exe, ["--show"], {
      cwd: root,
      env: buildAppEnv(dataDir, cdpPort),
      stdio: "ignore",
      windowsHide: true,
    });
    app.once("error", (error) => {
      appSpawnError = error;
    });

    const grouped = await waitForAppTargets({
      cdpPort,
      fatal,
      timeoutMs: timeouts.startupMs,
      dataDir,
    });

    for (const spec of PAGE_SPECS) {
      const matches = grouped[spec.key] || [];
      const detail =
        matches.length === 1
          ? matches[0].url
          : `期望 1 个，实际 ${matches.length} 个${matches.length ? `：${matches.map((item) => item.url).join(", ")}` : ""}`;
      check(checks, `tauri.localhost 目标存在：${spec.url}`, matches.length === 1, detail);
    }

    for (const spec of PAGE_SPECS) {
      const matches = grouped[spec.key] || [];
      if (matches.length === 0) {
        check(checks, `${spec.label} DOM 已渲染`, false, "页面目标不存在，跳过校验");
        continue;
      }
      await verifyPage({
        spec,
        target: matches[0],
        checks,
        context: { version, mockBaseUrl, dataDir, timeoutMs: timeouts.pageMs, fatal },
      });
    }
  } catch (error) {
    check(checks, "冒烟流程", false, error && error.message ? error.message : String(error));
  } finally {
    await terminateChild(mock, { tree: false });
    await terminateChild(app, { tree: true });
    if (dataDir) removeDir(dataDir);
  }

  const failed = checks.filter((item) => !item.ok);
  const passed = checks.length - failed.length;
  console.log("\n=== R2 P0 SMOKE SUMMARY ===");
  console.log(`${passed}/${checks.length} 项通过`);
  if (failed.length) {
    console.log("失败项：");
    for (const item of failed) console.log(` - ${item.name}: ${item.detail}`);
  }
  process.exitCode = failed.length === 0 && checks.length > 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
