#!/usr/bin/env node
/**
 * R4 quick-chat real-application gate.
 *
 * Launches the isolated debug build with a temporary data dir and the shared
 * mock OpenAI server. Exercises the real chat window, Tauri IPC, streaming
 * Markdown events, session persistence and provider entry.
 *
 *   node tests/r2/chat-e2e.mjs
 *
 * Env: LEXORA_E2E_EXE, LEXORA_CDP_PORT (default 9347), LEXORA_E2E_TIMEOUT_MS.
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
const cdpPort = Number(process.env.LEXORA_CDP_PORT || 9347);
const timeoutMs = Math.max(5000, Number(process.env.LEXORA_E2E_TIMEOUT_MS || 25000));
const mockScript = path.join(root, "tests", "mock-openai-server.js");
const checks = [];
let cdp = null;
let settingsCdp = null;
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

function tailLog() {
  try {
    const lines = readFileSync(path.join(dataDir, "logs", "main.log"), "utf8").trim().split(/\r?\n/);
    return `\n--- main.log ---\n${lines.slice(-12).join("\n")}`;
  } catch {
    return "";
  }
}

function ensureAlive() {
  if (app && app.exitCode !== null) throw new Error(`lexora.exe exited code=${app.exitCode}${tailLog()}`);
  if (mock && mock.exitCode !== null) throw new Error(`mock server exited code=${mock.exitCode}`);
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
  throw new Error(`等待超时：${description}（last=${JSON.stringify(last)}）${tailLog()}`);
}

async function click(testId) {
  const result = await evalPage(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert(result === true, `找不到或无法点击 ${testId}`);
  await delay(50);
}

async function setInput(testId, value) {
  const result = await evalPage(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) return false;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  assert(result === true, `找不到输入框 ${testId}`);
  await delay(50);
}

const COMPOSER_TEXTAREA = '[data-testid="chat-composer"] textarea';
const SEND_BUTTON = '[data-testid="chat-composer"] button[aria-label="Send message"]';
const STOP_BUTTON = '[data-testid="chat-composer"] button[aria-label="Stop generating"]';

async function setComposer(value) {
  const result = await evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(COMPOSER_TEXTAREA)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  assert(result === true, "找不到 Rare ChatInput textarea");
  await delay(50);
}

async function clickSelector(selector) {
  const result = await evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert(result === true, `找不到或无法点击 ${selector}`);
  await delay(50);
}

async function screenshot(name) {
  const result = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
  if (!result?.data) return;
  const directory = path.join(root, ".tmp-ui");
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, name), Buffer.from(result.data, "base64"));
}

async function invoke(command, args = {}) {
  return await evalPage(
    `window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`
  );
}

async function connectChatTarget() {
  for (let attempt = 0; attempt < 180; attempt += 1) {
    ensureAlive();
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await response.json();
      const target = list.find((item) => {
        try {
          const url = new URL(item.url);
          return url.hostname === "tauri.localhost" && url.pathname === "/chat.html";
        } catch {
          return false;
        }
      });
      if (target) return target;
    } catch {
      /* port not ready */
    }
    await delay(250);
  }
  throw new Error(`没有找到 chat 的 CDP target${tailLog()}`);
}

async function main() {
  const mockPort = await getFreePort();
  const cdpFree = await getFreePort();
  // Prefer the configured default port when free, otherwise use a free one.
  const portToUse = cdpPort;
  await new Promise((resolve) => setTimeout(resolve, 1));
  void cdpFree;
  dataDir = mkdtempSync(path.join(tmpdir(), "lexora-chat-e2e-"));
  for (const dir of ["logs", "models", "engine", "engine-vulkan", "cache"]) {
    mkdirSync(path.join(dataDir, dir), { recursive: true });
  }
  const mockBase = `http://127.0.0.1:${mockPort}/v1`;
  writeFileSync(
    path.join(dataDir, "settings.json"),
    JSON.stringify(
      {
        version: 16,
        provider: {
          mode: "online",
          online: {
            preset: "custom",
            baseUrl: mockBase,
            apiKey: "chat-e2e-key",
            model: "mock-qwen",
            timeoutMs: 60000,
            temperature: 0.2,
            maxTokens: 1024,
          },
          local: { selectedModel: "", device: "cpu", lowResource: true, idleTimeoutMinutes: 5 },
        },
        app: { language: "zh", closeToTray: true, startAtLogin: false, animations: true },
        chat: { enabled: true, hotkey: "Alt+Space", systemPrompt: "", pinned: true },
      },
      null,
      2
    )
  );
  mock = spawn(process.execPath, [mockScript, String(mockPort)], { cwd: root, stdio: "ignore", windowsHide: true });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    ensureAlive();
    try {
      const response = await fetch(`${mockBase}/models`);
      if (response.ok) break;
    } catch {
      /* starting */
    }
    await delay(100);
  }
  const env = { ...process.env };
  env.LEXORA_DATA_DIR = dataDir;
  env.LEXORA_MODEL_DIR = path.join(dataDir, "models");
  env.LEXORA_LLAMA_DIR = path.join(dataDir, "engine");
  env.LEXORA_LLAMA_GPU_DIR = path.join(dataDir, "engine-vulkan");
  env.PORTABLE_EXECUTABLE_DIR = dataDir;
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${portToUse}`;
  app = spawn(exe, ["--show"], { cwd: root, env, stdio: "ignore", windowsHide: true });
  const chatTarget = await connectChatTarget();
  cdp = new CdpClient(chatTarget.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Page.enable");
  cdp.on("Runtime.exceptionThrown", (event) => pageErrors.push(`exception: ${event.exceptionDetails?.text || "unknown"}`));
  cdp.on("Runtime.consoleAPICalled", (event) => {
    if (event.type === "error") pageErrors.push(`console.error: ${JSON.stringify(event.args || [])}`);
  });
  cdp.on("Log.entryAdded", (event) => {
    if (event.entry?.level === "error") pageErrors.push(`log: ${event.entry.text}`);
  });

  await waitFor("React chat root", `!!document.querySelector('[data-testid="chat-window"]')`);
  await invoke("chat_open");
  await waitFor("chat window visible", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
  await waitFor("chat ready", `document.querySelector('[data-testid="chat-provider"]')?.textContent.includes('mock-qwen') && !!document.querySelector('[data-testid="chat-empty"]')`);

  await check("A 初始挂载：快速聊天小窗、本地 mock 在线服务与默认快捷键", async () => {
    const info = JSON.parse(
      await evalPage(`JSON.stringify({
        title: document.title,
        provider: document.querySelector('[data-testid="chat-provider"]').textContent.trim(),
        hotkey: document.querySelector('[data-testid="chat-hotkey"]').textContent.trim(),
        empty: !!document.querySelector('[data-testid="chat-empty"]'),
        viewport: [window.innerWidth, window.innerHeight],
        bg: getComputedStyle(document.documentElement).backgroundColor,
        shell: getComputedStyle(document.querySelector('.cx-shell')).borderRadius,
        pin: document.querySelector('[data-testid="chat-pin"]')?.getAttribute('aria-pressed'),
        radius: getComputedStyle(document.documentElement).getPropertyValue('--taste-radius').trim(),
        input: !!document.querySelector('[data-testid="chat-composer"] textarea')
      })`)
    );
    assert(info.title === "Lexora 快速聊天" && info.empty === true, `初始标题或空态错误: ${JSON.stringify(info)}`);
    assert(info.provider.includes("mock-qwen") && info.hotkey === "Alt + Space", `服务/快捷键错误: ${JSON.stringify(info)}`);
    assert(info.viewport[0] === 456 && info.viewport[1] === 640, `聊天窗口尺寸错误: ${JSON.stringify(info.viewport)}`);
    assert(info.pin === "true" && info.input === true, `置顶按钮或 Rare ChatInput 缺失: ${JSON.stringify(info)}`);
    await delay(450);
    await screenshot("r4-chat-empty.png");
  });

  await check("B 发送消息：真实 IPC 流式 Markdown、多轮上下文与会话落盘", async () => {
    await setComposer("Hello chat");
    await clickSelector(SEND_BUTTON);
    await waitFor("first user message", `document.querySelectorAll('[data-testid="chat-user-message"]').length === 1`);
    await waitFor("first assistant streaming", `document.querySelector('[data-testid="chat-assistant-message"]')?.textContent.includes('[MOCK]')`, 15000);
    await waitFor("first answer done", `!!document.querySelector(${JSON.stringify(SEND_BUTTON)}) && !!document.querySelector('[data-testid="chat-copy"]')`);
    const first = JSON.parse(await evalPage(`JSON.stringify({ user: document.querySelector('[data-testid="chat-user-message"]').textContent, assistant: document.querySelector('[data-testid="chat-assistant-message"]').textContent, actions: !!document.querySelector('[data-testid="chat-copy"]') && !!document.querySelector('[data-testid="chat-speak"]') })`));
    assert(first.user.includes("Hello chat") && first.assistant.includes("[MOCK]") && first.actions, `首轮回答错误: ${JSON.stringify(first)}`);
    const ready1 = await invoke("chat_ready");
    assert(ready1.messages.length === 2 && ready1.messages[0].role === "user" && ready1.messages[1].role === "assistant", `首轮未持久化: ${JSON.stringify(ready1.messages)}`);
    await click("chat-copy");
    await waitFor("copy feedback", `document.querySelector('[data-testid="chat-copy"]')?.getAttribute('aria-label') === '已复制'`);
    await screenshot("r4-chat-conversation.png");

    await setComposer("Second question");
    await clickSelector(SEND_BUTTON);
    await waitFor("second answer done", `document.querySelectorAll('[data-testid="chat-assistant-message"]').length === 2 && !!document.querySelector(${JSON.stringify(SEND_BUTTON)}) && document.querySelectorAll('[data-testid="chat-copy"]').length === 2`, 15000);
    const ready2 = await invoke("chat_ready");
    assert(ready2.messages.length === 4 && ready2.messages[2].content === "Second question", `多轮历史未持久化: ${JSON.stringify(ready2.messages)}`);
    assert(ready2.sessions.length === 1 && ready2.sessions[0].messageCount === 4, `会话摘要错误: ${JSON.stringify(ready2.sessions)}`);
    const sessionPath = path.join(dataDir, "chat-sessions.json");
    assert(existsSync(sessionPath), "chat-sessions.json 未写入");
    const saved = JSON.parse(readFileSync(sessionPath, "utf8"));
    assert(saved.sessions.length === 1 && saved.sessions[0].messages.length === 4, `会话文件消息数错误: ${JSON.stringify(saved.sessions.map((s) => s.messages.length))}`);
  });

  await check("C 多会话抽屉、停止生成与新建对话", async () => {
    await setComposer("Please stop this answer");
    // Slow the mock down only through a long prompt: click send and stop immediately.
    await clickSelector(SEND_BUTTON);
    await waitFor("streaming state", `!!document.querySelector(${JSON.stringify(STOP_BUTTON)})`);
    await clickSelector(STOP_BUTTON);
    await waitFor("stopped state", `!!document.querySelector(${JSON.stringify(SEND_BUTTON)})`);
    await waitFor("stopped label", `document.querySelectorAll('[data-testid="chat-assistant-message"]').length === 3 && document.querySelectorAll('[data-testid="chat-assistant-message"]')[2]?.textContent.includes('已停止生成')`);

    await click("chat-history-open");
    await waitFor("history drawer", `!!document.querySelector('[data-testid="chat-history"]') && document.querySelectorAll('[data-testid="chat-history-item"]').length === 1`);
    const historyTitle = await evalPage(`document.querySelector('[data-testid="chat-history-item"]')?.textContent || ""`);
    assert(historyTitle.includes("Hello chat"), `历史标题未取自首条消息: ${historyTitle}`);
    await delay(250);
    await screenshot("r4-chat-history.png");
    await click("chat-history-close");
    await waitFor("history closed", `!document.querySelector('[data-testid="chat-history"]')`);

    const beforeNew = await invoke("chat_ready");
    await click("chat-new");
    await waitFor("new chat empty", `!!document.querySelector('[data-testid="chat-empty"]') && document.querySelectorAll('[data-testid="chat-user-message"]').length === 0`);
    const ready = await invoke("chat_ready");
    assert(ready.messages.length === 0, `新对话未清空会话: ${JSON.stringify(ready.messages)}`);
    assert(ready.activeId !== beforeNew.activeId && ready.sessions.length === 2, `新对话未创建独立会话: ${JSON.stringify(ready.sessions)}`);
    assert(existsSync(path.join(dataDir, "chat-sessions.json")), "多会话文件不存在");

    await click("chat-history-open");
    await waitFor("two history items", `document.querySelectorAll('[data-testid="chat-history-item"]').length === 2`);
    const selectedOld = await evalPage(`(() => { const item = [...document.querySelectorAll('[data-testid="chat-history-item"]')].find((el) => el.textContent.includes('Hello chat')); const button = item?.querySelector('.cx-history-open'); if (!button) return false; button.click(); return true; })()`);
    assert(selectedOld === true, "未能选择历史对话");
    await waitFor("old conversation restored", `document.querySelectorAll('[data-testid="chat-user-message"]').length === 3 && document.querySelector('[data-testid="chat-user-message"]')?.textContent.includes('Hello chat')`);
    assert((await invoke("chat_ready")).activeId === beforeNew.activeId, "切换历史对话后 activeId 未恢复");
    await click("chat-history-open");
    await waitFor("history reopened", `document.querySelectorAll('[data-testid="chat-history-item"]').length === 2`);
    const deletedEmpty = await evalPage(`(() => { const item = [...document.querySelectorAll('[data-testid="chat-history-item"]')].find((el) => !el.textContent.includes('Hello chat')); const button = item?.querySelector('[data-testid="chat-history-delete"]'); if (!button) return false; button.click(); return true; })()`);
    assert(deletedEmpty === true, "未能删除空对话");
    await waitFor("empty conversation deleted", `document.querySelectorAll('[data-testid="chat-history-item"]').length === 1`);
    await click("chat-history-close");
  });

  await check("C2 引用上下文：发送到聊天、随消息展示并送入模型", async () => {
    const attached = await invoke("chat_attach_context", { text: "用户选中的原文：\n被引用的文字" });
    assert(attached.ok === true, `chat_attach_context 失败: ${JSON.stringify(attached)}`);
    await waitFor("context chip shown", `document.querySelector('[data-testid="chat-context"]')?.textContent.includes('被引用的文字')`);
    await setComposer("请解释这句话");
    await clickSelector(SEND_BUTTON);
    await waitFor("quoted user message shown", `document.querySelectorAll('[data-testid="chat-user-message"]').length === 4 && document.querySelectorAll('[data-testid="chat-message-quote"]')[0]?.textContent.includes('被引用的文字')`);
    await waitFor("quoted answer done", `document.querySelectorAll('[data-testid="chat-assistant-message"]').length >= 3 && !!document.querySelector(${JSON.stringify(SEND_BUTTON)})`, 15000);
    const ready = await invoke("chat_ready");
    const lastUser = [...ready.messages].reverse().find((message) => message.role === "user");
    assert(lastUser && lastUser.content === "请解释这句话" && String(lastUser.quote || "").includes("被引用的文字"), `引用未随消息持久化: ${JSON.stringify(lastUser)}`);
    assert((await evalPage(`!document.querySelector('[data-testid="chat-context"]')`)) === true, "发送后引用条未清除");
    await delay(200);
    await screenshot("r4-chat-quoted.png");
  });

  await check("D 置顶开关与服务指示打开模型服务设置", async () => {
    await click("chat-pin");
    await waitFor("unpinned", `document.querySelector('[data-testid="chat-pin"]')?.getAttribute('aria-pressed') === 'false'`);
    const unpinned = await invoke("chat_ready");
    assert(unpinned.settings.pinned === false, "取消钉住未持久化");
    await click("chat-pin");
    await waitFor("pinned again", `document.querySelector('[data-testid="chat-pin"]')?.getAttribute('aria-pressed') === 'true'`);
    const pinned = await invoke("chat_ready");
    assert(pinned.settings.pinned === true, "重新钉住未持久化");
    await click("chat-provider");
    await waitFor("chat hidden after provider switch", `window.__TAURI__.window.getCurrentWindow().isVisible().then((visible) => visible === false)`, 8000);
    const settingsVisible = await (async () => {
      for (let attempt = 0; attempt < 80; attempt += 1) {
        try {
          const list = await (await fetch(`http://127.0.0.1:${portToUse}/json/list`)).json();
          const target = list.find((item) => {
            try {
              const url = new URL(item.url);
              return url.hostname === "tauri.localhost" && (url.pathname === "/" || url.pathname === "/index.html");
            } catch { return false; }
          });
          if (target) {
            settingsCdp = new CdpClient(target.webSocketDebuggerUrl);
            await settingsCdp.ready;
            await settingsCdp.send("Runtime.enable");
            const visible = await settingsCdp.evaluate(`window.__TAURI__.window.getCurrentWindow().isVisible()`);
            if (visible) return true;
          }
        } catch { /* retry */ }
        await delay(150);
      }
      return false;
    })();
    assert(settingsVisible === true, "点击服务指示后设置窗口未打开");
  });

  await check("E 运行期间无未捕获异常/console.error", async () => {
    assert(pageErrors.length === 0, `页面错误: ${pageErrors.slice(0, 4).join(" | ")}`);
  });

  const failed = checks.filter((entry) => !entry.ok);
  console.log(`\n=== R4 CHAT E2E SUMMARY ===`);
  for (const entry of failed) console.log(` - ${entry.name}: ${entry.message}`);
  console.log(`${checks.length - failed.length}/${checks.length} 项通过`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

try {
  await main();
} catch (error) {
  console.error(String(error?.stack || error));
  process.exitCode = 1;
} finally {
  try { cdp?.close(); } catch { /* ignore */ }
  try { settingsCdp?.close(); } catch { /* ignore */ }
  for (const child of [app, mock]) {
    if (child?.pid) {
      try {
        const { execFileSync } = await import("node:child_process");
        execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } catch { /* ignore */ }
    }
  }
  await delay(400);
  if (dataDir && process.env.LEXORA_KEEP_DATA !== "1") {
    try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch { /* ignore */ }
  }
}
