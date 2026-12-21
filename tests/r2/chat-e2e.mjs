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
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  assert(result === true, `找不到输入框 ${testId}`);
  await delay(50);
}

const COMPOSER_TEXTAREA = '[data-testid="chat-input"]';
const SEND_BUTTON = '[data-testid="chat-send"][data-state="send"]';
const STOP_BUTTON = '[data-testid="chat-send"][data-state="stop"]';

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
        version: 22,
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
        chat: {
          enabled: true,
          hotkey: "Alt+Space",
          systemPrompt: "",
          pinned: true,
          instructions: [
            {
              id: "custom-test",
              name: "测试指令",
              prompt: "This is a test instruction:\n",
              builtin: false,
              enabled: true,
            },
          ],
        },
        tools: {
          deepseek: {
            apiKey: "tools-e2e-key",
            web: { enabled: true, count: 3, fetchPages: true },
            tts: { enabled: true, voiceId: "tide" },
          },
        },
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
  env.LEXORA_TOOLS_API_BASE = `http://127.0.0.1:${mockPort}`;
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

  await check("A 初始挂载：快捷聊天小窗、本地 mock 在线服务与默认快捷键", async () => {
    const info = JSON.parse(
      await evalPage(`JSON.stringify({
        title: document.title,
        provider: document.querySelector('[data-testid="chat-provider"]').textContent.trim(),
        empty: !!document.querySelector('[data-testid="chat-empty"]'),
        viewport: [window.innerWidth, window.innerHeight],
        bg: getComputedStyle(document.documentElement).backgroundColor,
        shell: getComputedStyle(document.querySelector('.cx-shell')).borderRadius,
        pin: document.querySelector('[data-testid="chat-pin"]')?.getAttribute('aria-pressed'),
        radius: getComputedStyle(document.documentElement).getPropertyValue('--taste-radius').trim(),
        input: !!document.querySelector('[data-testid="chat-input"]'),
        firstAction: document.querySelector('.cx-header-actions button')?.getAttribute('data-testid'),
        noHint: !document.querySelector('.cx-kbd') && !document.querySelector('.cx-composer-meta'),
        noStarters: document.querySelectorAll('.cx-starter').length === 0
      })`)
    );
    assert(info.title === "Lexora 快捷聊天" && info.empty === true, `初始标题或空态错误: ${JSON.stringify(info)}`);
    assert(info.provider.includes("mock-qwen"), `服务状态错误: ${JSON.stringify(info)}`);
    assert(info.viewport[0] === 456 && info.viewport[1] === 640, `聊天窗口尺寸错误: ${JSON.stringify(info.viewport)}`);
    assert(info.pin === "true" && info.input === true, `置顶按钮或 Rare ChatInput 缺失: ${JSON.stringify(info)}`);
    assert(info.firstAction === "chat-pin" && info.noHint && info.noStarters, `顶栏/底栏/推荐项未按反馈精简: ${JSON.stringify(info)}`);
    await delay(450);
    await screenshot("r4-chat-empty.png");
  });

  await check("B 发送消息：真实 IPC 流式 Markdown、多轮上下文与会话落盘", async () => {
    await setComposer("Hello chat");
    await clickSelector(SEND_BUTTON);
    await waitFor("first user message", `document.querySelectorAll('[data-testid="chat-user-message"]').length === 1`);
    const liveStatus = JSON.parse(
      await waitFor(
        "inline AI status animating (icon motion + shimmer label)",
        `(() => {
          const root = document.querySelector('.cx-ai-status[data-active]');
          const icon = root?.querySelector('[data-slot="ai-status-icon"] svg');
          const label = root?.querySelector('[data-slot="ai-status-label"]');
          const shimmer = label?.querySelector('[data-slot="ai-status-shimmer"]');
          if (!root || !icon || !label || !shimmer) return "";
          const iconStyle = getComputedStyle(icon);
          const shimmerStyle = getComputedStyle(shimmer);
          if (!iconStyle.animationName.includes("cx-ai-status")) return "";
          if (!shimmerStyle.animationName.includes("cx-ai-status-shimmer")) return "";
          if (!shimmerStyle.backgroundImage.includes("linear-gradient")) return "";
          if (!shimmerStyle.backgroundClip.includes("text") && !shimmerStyle.webkitBackgroundClip?.includes("text")) return "";
          return JSON.stringify({
            state: root.getAttribute("data-state"),
            icon: iconStyle.animationName,
            label: shimmerStyle.animationName,
            position: shimmerStyle.backgroundPosition,
            active: root.hasAttribute("data-active"),
            testId: root.closest('[data-testid="chat-status"]')?.getAttribute("data-state") || ""
          });
        })()`
      )
    );
    assert(
      liveStatus.active === true &&
        ["thinking", "researching", "analyzing", "writing"].includes(liveStatus.testId) &&
        liveStatus.icon.includes("cx-ai-status") &&
        liveStatus.label.includes("cx-ai-status-shimmer"),
      `Inline AI Status 未显示连续动效或流光: ${JSON.stringify(liveStatus)}`
    );
    await delay(120);
    const movedShimmer = await evalPage(`getComputedStyle(document.querySelector('[data-slot="ai-status-shimmer"]')).backgroundPosition`);
    assert(movedShimmer !== liveStatus.position, `流光背景位置未变化: ${liveStatus.position} -> ${movedShimmer}`);
    await screenshot("r4-chat-live-status.png");
    await waitFor("first assistant streaming", `document.querySelector('[data-testid="chat-assistant-message"]')?.textContent.includes('[MOCK]')`, 15000);
    await waitFor("first answer done", `document.querySelector('[data-testid="chat-send"]').getAttribute('data-state') === 'send' && !!document.querySelector('[data-testid="chat-copy"]')`);
    const first = JSON.parse(await evalPage(`JSON.stringify({ user: document.querySelector('[data-testid="chat-user-message"]').textContent, assistant: document.querySelector('[data-testid="chat-assistant-message"]').textContent, actions: !!document.querySelector('[data-testid="chat-copy"]') && !!document.querySelector('[data-testid="chat-speak"]'), userCopy: document.querySelector('[data-testid="chat-user-copy"]')?.getAttribute('aria-label') || '', userSpeak: document.querySelector('[data-testid="chat-user-speak"]')?.getAttribute('aria-label') || '', userBadActions: !!document.querySelector('[data-testid="chat-user-message"] [data-testid="chat-regenerate"]') || !!document.querySelector('[data-testid="chat-user-message"] [data-testid="chat-branch"]') })`));
    assert(first.user.includes("Hello chat") && first.assistant.includes("[MOCK]") && first.actions, `首轮回答错误: ${JSON.stringify(first)}`);
    assert(first.userCopy === "复制消息" && first.userSpeak === "朗读消息" && !first.userBadActions, `用户消息下方缺少复制/朗读图标或出现不适用操作: ${JSON.stringify(first)}`);
    await click("chat-user-copy");
    await waitFor("user copy feedback", `document.querySelector('[data-testid="chat-user-copy"]')?.getAttribute('aria-label') === '已复制'`);
    const ready1 = await invoke("chat_ready");
    assert(ready1.messages.length === 2 && ready1.messages[0].role === "user" && ready1.messages[1].role === "assistant", `首轮未持久化: ${JSON.stringify(ready1.messages)}`);
    await click("chat-copy");
    await waitFor("copy feedback", `document.querySelector('[data-testid="chat-copy"]')?.getAttribute('aria-label') === '已复制'`);
    await evalPage(`(() => {
      window.__mediaPlayLog = [];
      const originalPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        const entry = { src: String(this.src || ""), ok: null };
        window.__mediaPlayLog.push(entry);
        return originalPlay.call(this).then(
          (value) => { entry.ok = true; return value; },
          (error) => { entry.ok = false; entry.error = String(error); throw error; }
        );
      };
      return true;
    })()`);
    await click("chat-speak");
    await waitFor(
      "read-aloud uses TTS with speaking animation",
      `(() => {
        const button = document.querySelector('[data-testid="chat-speak"]');
        const bars = button?.querySelectorAll('[data-testid="speaking-bars"] > span') || [];
        if (!button || bars.length !== 4) return false;
        const animated = getComputedStyle(bars[0]).animationName.includes('lx-speak-bar');
        const delays = new Set(Array.from(bars).map((bar) => getComputedStyle(bar).animationDelay));
        return button.getAttribute('aria-pressed') === 'true' &&
          button.classList.contains('is-speaking') &&
          animated &&
          delays.size > 1;
      })()`
    );
    const played = JSON.parse(
      await waitFor(
        "TTS audio actually starts playing from a blob URL",
        `(() => {
          const entry = (window.__mediaPlayLog || [])[0];
          return entry && entry.ok === true ? JSON.stringify(entry) : "";
        })()`
      )
    );
    assert(
      played.src.startsWith("blob:"),
      `DeepSeek TTS 未通过 blob URL 播放（可能是 CSP 或解码失败）: ${JSON.stringify(played)}`
    );
    await screenshot("r4-chat-speaking.png");
    await delay(160);
    await click("chat-speak");
    await waitFor("read-aloud stops and animation resets", `document.querySelector('[data-testid="chat-speak"]').getAttribute('aria-pressed') === 'false' && !document.querySelector('[data-testid="chat-speak"]').classList.contains('is-speaking') && !!document.querySelector('[data-testid="chat-speak"] svg') && !document.querySelector('[data-testid="chat-speak"] [data-testid="speaking-bars"]')`);
    await screenshot("r4-chat-conversation.png");

    await setComposer("Second question");
    await clickSelector(SEND_BUTTON);
    await waitFor("second answer done", `document.querySelectorAll('[data-testid="chat-assistant-message"]').length === 2 && document.querySelector('[data-testid="chat-send"]').getAttribute('data-state') === 'send' && document.querySelectorAll('[data-testid="chat-copy"]').length === 2`, 15000);
    const ready2 = await invoke("chat_ready");
    assert(ready2.messages.length === 4 && ready2.messages[2].content === "Second question", `多轮历史未持久化: ${JSON.stringify(ready2.messages)}`);
    assert(ready2.sessions.length === 1 && ready2.sessions[0].messageCount === 4, `会话摘要错误: ${JSON.stringify(ready2.sessions)}`);
    const sessionPath = path.join(dataDir, "chat-sessions.json");
    assert(existsSync(sessionPath), "chat-sessions.json 未写入");
    const saved = JSON.parse(readFileSync(sessionPath, "utf8"));
    assert(saved.sessions.length === 1 && saved.sessions[0].messages.length === 4, `会话文件消息数错误: ${JSON.stringify(saved.sessions.map((s) => s.messages.length))}`);
  });

  await check("B2 图片对话：选择图片、仅图片发送、进入模型与持久化", async () => {
    const attached = await evalPage(`(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 48; canvas.height = 32;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#d81e1e'; ctx.fillRect(0, 0, 48, 32);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(12, 8, 24, 16);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const file = new File([blob], 'pixel.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('[data-testid="chat-image-input"]');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    assert(attached === true, "无法在页面内构造测试图片");
    await waitFor("attachment preview", `!!document.querySelector('[data-testid="chat-attachments"] img')`);
    const preview = await evalPage(`document.querySelector('[data-testid="chat-attachments"] img')?.getAttribute('src') || ''`);
    assert(preview.startsWith("data:image/jpeg;base64,") && preview.length > 200, `图片未压缩为 JPEG 预览: ${preview.slice(0, 60)}`);
    await clickSelector(SEND_BUTTON);
    await waitFor("image-only user bubble rendered", `document.querySelectorAll('[data-testid="chat-user-message"]').length === 3 && document.querySelectorAll('[data-testid="chat-message-images"] img').length === 1`);
    await waitFor("image answer done", `document.querySelectorAll('[data-testid="chat-assistant-message"]').length === 3 && document.querySelector('[data-testid="chat-send"]').getAttribute('data-state') === 'send' && document.querySelectorAll('[data-testid="chat-assistant-message"]')[2]?.textContent.includes('[images:1]')`, 15000);
    const ready = await invoke("chat_ready");
    const lastUser = [...ready.messages].reverse().find((message) => message.role === "user");
    assert(lastUser && lastUser.content === "" && lastUser.images?.length === 1 && lastUser.images[0].mime === "image/jpeg" && lastUser.images[0].data.length > 100, `图片消息未正确保存: ${JSON.stringify(lastUser && { ...lastUser, images: lastUser.images?.map((image) => ({ mime: image.mime, len: image.data.length })) })}`);
    assert(ready.messages.at(-1)?.content.includes("[images:1]"), `模型未收到 image_url 内容: ${ready.messages.at(-1)?.content}`);
    const saved = JSON.parse(readFileSync(path.join(dataDir, "chat-sessions.json"), "utf8"));
    const savedImageMessage = saved.sessions[0].messages.find((message) => message.images?.length === 1);
    assert(savedImageMessage && savedImageMessage.images[0].data.length > 100, "会话文件缺少图片数据");
    await delay(220);
    await screenshot("r4-chat-image.png");
  });

  await check("C 多会话抽屉、停止生成与新建对话", async () => {
    await setComposer("Please stop this answer");
    // Slow the mock down only through a long prompt: click send and stop immediately.
    await clickSelector(SEND_BUTTON);
    await waitFor("streaming state", `!!document.querySelector(${JSON.stringify(STOP_BUTTON)})`);
    await waitFor(
      "first partial chunk before stopping",
      `document.querySelectorAll('[data-testid="chat-assistant-message"]')[3]?.textContent.includes('[MOCK]')`
    );
    await clickSelector(STOP_BUTTON);
    await waitFor("stopped state", `document.querySelector('[data-testid="chat-send"]').getAttribute('data-state') === 'send'`);
    await waitFor("stopped label", `document.querySelectorAll('[data-testid="chat-assistant-message"]').length === 4 && document.querySelectorAll('[data-testid="chat-assistant-message"]')[3]?.textContent.includes('已停止生成')`);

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
    await waitFor("old conversation restored", `document.querySelectorAll('[data-testid="chat-user-message"]').length === 4 && document.querySelector('[data-testid="chat-user-message"]')?.textContent.includes('Hello chat')`);
    assert((await invoke("chat_ready")).activeId === beforeNew.activeId, "切换历史对话后 activeId 未恢复");
    await click("chat-history-open");
    await waitFor("history reopened", `document.querySelectorAll('[data-testid="chat-history-item"]').length === 2`);
    const deletedEmpty = await evalPage(`(() => { const item = [...document.querySelectorAll('[data-testid="chat-history-item"]')].find((el) => !el.textContent.includes('Hello chat')); const button = item?.querySelector('[data-testid="chat-history-delete"]'); if (!button) return false; button.click(); return true; })()`);
    assert(deletedEmpty === true, "未能删除空对话");
    await waitFor("empty conversation deleted", `document.querySelectorAll('[data-testid="chat-history-item"]').length === 1`);
    await click("chat-history-close");
  });

  await check("C2 快捷指令：任意位置 / 调用、输入框显示图标并随消息发送提示词", async () => {
    const readyBefore = await invoke("chat_ready");
    assert(
      readyBefore.instructions.length === 6 &&
        readyBefore.instructions.some((item) => item.id === "custom-test" && item.name === "测试指令") &&
        readyBefore.instructions.every((item) => item.builtin || item.id === "custom-test"),
      `快捷指令配置未从后端返回: ${JSON.stringify(readyBefore.instructions)}`
    );
    await setComposer("/");
    await waitFor("slash menu opened", `document.querySelectorAll('[data-testid="chat-slash-menu"] [role="option"]').length === 6`);
    const slashIds = await evalPage(`Array.from(document.querySelectorAll('[data-testid="chat-slash-menu"] [role="option"]')).map((el) => el.getAttribute('data-testid'))`);
    assert(
      ["translate", "polish", "summarize", "explain", "code", "custom-test"].every((id) =>
        slashIds.includes(`chat-slash-option-${id}`)
      ),
      `slash 菜单缺少指令: ${JSON.stringify(slashIds)}`
    );
    await delay(160);
    await screenshot("r4-chat-slash.png");
    await setComposer("请帮我 /测试");
    await waitFor("custom command filtered", `document.querySelectorAll('[data-testid="chat-slash-menu"] [role="option"]').length === 1 && !!document.querySelector('[data-testid="chat-slash-option-custom-test"]')`);
    await clickSelector('[data-testid="chat-slash-option-custom-test"]');
    await waitFor("command token removed and icon shown", `document.querySelector('[data-testid="chat-input"]')?.value === "请帮我 " && document.querySelector('[data-testid="chat-active-instruction"]')?.getAttribute('data-instruction-id') === 'custom-test' && !document.querySelector('[data-testid="chat-input"]')?.value.includes('This is a test instruction')`);
    await setComposer("请帮我 看一下");
    await delay(160);
    await screenshot("r4-chat-command-selected.png");
    await clickSelector(SEND_BUTTON);
    await waitFor("slash command answer done", `document.querySelectorAll('[data-testid="chat-assistant-message"]').length === 5 && document.querySelector('[data-testid="chat-send"]').getAttribute('data-state') === 'send'`, 15000);
    const lastUser = [...(await invoke("chat_ready")).messages].reverse().find((message) => message.role === "user");
    assert(
      lastUser?.content === "请帮我 看一下" &&
        lastUser?.instruction?.id === "custom-test" &&
        lastUser?.instruction?.name === "测试指令" &&
        lastUser?.instruction?.prompt === "This is a test instruction:",
      `指令未独立随消息发送: ${JSON.stringify(lastUser)}`
    );
    assert(
      (await evalPage(`!!document.querySelector('[data-testid="chat-message-instruction"]') && !document.querySelector('[data-testid="chat-active-instruction"]')`)) === true,
      "发送后消息未显示指令标记或输入框未清除指令图标"
    );
    assert(
      (await evalPage(`(() => { const main = document.querySelector('[data-testid="chat-messages"]'); const map = document.querySelector('[data-testid="chat-map"]'); return !!main && !main.classList.contains('scrollbar-themed') && getComputedStyle(main).scrollbarWidth === 'none' && !!map && map.getAttribute('data-scrollable') === 'true'; })()`)) === true,
      "聊天消息区应隐藏原生滚动条并显示对话地图导航"
    );
  });

  await check("C2b 对话地图导航：悬浮预览与点击跳转", async () => {
    const info = JSON.parse(
      await evalPage(`JSON.stringify((() => {
        const main = document.querySelector('[data-testid="chat-messages"]');
        const map = document.querySelector('[data-testid="chat-map"]');
        const marks = Array.from(document.querySelectorAll('[data-testid="chat-map-mark"]'));
        return {
          scrollable: map?.getAttribute('data-scrollable'),
          marks: marks.length,
          labels: marks.map((mark) => mark.getAttribute('data-label') || ""),
          scrollbarWidth: getComputedStyle(main).scrollbarWidth,
          atBottom: main.scrollHeight - main.scrollTop - main.clientHeight < 40,
          plane: !!document.querySelector('.cx-chat-map-plane svg'),
          rail: !!document.querySelector('.cx-chat-map-rail'),
        };
      })())`)
    );
    assert(
      info.scrollable === "true" && info.marks > 0 && info.labels.every((label) => label.length > 0) && info.scrollbarWidth === "none" && info.atBottom && info.plane && info.rail,
      `对话地图结构或滚动状态错误: ${JSON.stringify(info)}`
    );
    const firstMarkPoint = JSON.parse(
      await evalPage(`JSON.stringify((() => { const rect = document.querySelector('[data-testid="chat-map-mark"]').getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })())`)
    );
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: firstMarkPoint.x, y: firstMarkPoint.y });
    await waitFor("conversation map hover/focus preview", `!!document.querySelector('.cx-chat-map-preview') && document.querySelector('.cx-chat-map-preview')?.textContent.length > 2`);
    await delay(220);
    await screenshot("r4-chat-map.png");
    await evalPage(`document.querySelector('[data-testid="chat-map-mark"]').click(); true`);
    await waitFor(
      "map click jumps to first message",
      `(() => { const main = document.querySelector('[data-testid="chat-messages"]'); return main.scrollTop < 24 && document.querySelector('[data-testid="chat-map"]')?.getAttribute('data-active-index') === '0'; })()`
    );
    await evalPage(`document.querySelector('[data-testid="chat-map-mark"]').blur(); (() => { const main = document.querySelector('[data-testid="chat-messages"]'); main.scrollTop = main.scrollHeight; return true; })(); true`);
    await waitFor("map returns to bottom", `(() => { const main = document.querySelector('[data-testid="chat-messages"]'); return main.scrollHeight - main.scrollTop - main.clientHeight < 40; })()`);
    const trackPoint = JSON.parse(await evalPage(`JSON.stringify((() => {
      const rect = document.querySelector('[data-testid="chat-map-track"]').getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height * 0.04 };
    })())`));
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: trackPoint.x, y: trackPoint.y });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: trackPoint.x, y: trackPoint.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: trackPoint.x, y: trackPoint.y, button: "left", clickCount: 1 });
    await waitFor(
      "clicking anywhere on the map track jumps quickly",
      `(() => { const main = document.querySelector('[data-testid="chat-messages"]'); return main.scrollTop < 24 && document.querySelector('[data-testid="chat-map"]')?.getAttribute('data-active-index') === '0'; })()`
    );
    await evalPage(`(() => { const main = document.querySelector('[data-testid="chat-messages"]'); main.scrollTop = main.scrollHeight; return true; })()`);
    await waitFor("map reset to bottom before next check", `(() => { const main = document.querySelector('[data-testid="chat-messages"]'); return main.scrollHeight - main.scrollTop - main.clientHeight < 40; })()`);
    const topPoint = JSON.parse(await evalPage(`JSON.stringify((() => {
      const rect = document.querySelector('[data-testid="chat-map-track"]').getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top - 5 };
    })())`));
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: topPoint.x, y: topPoint.y });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: topPoint.x, y: topPoint.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: topPoint.x, y: topPoint.y, button: "left", clickCount: 1 });
    await waitFor(
      "clicking the top padding of the map jumps to the first message",
      `(() => { const main = document.querySelector('[data-testid="chat-messages"]'); return main.scrollTop < 24 && document.querySelector('[data-testid="chat-map"]')?.getAttribute('data-active-index') === '0'; })()`
    );
    await evalPage(`(() => { const main = document.querySelector('[data-testid="chat-messages"]'); main.scrollTop = main.scrollHeight; return true; })()`);
    await waitFor("map reset to bottom before next check", `(() => { const main = document.querySelector('[data-testid="chat-messages"]'); return main.scrollHeight - main.scrollTop - main.clientHeight < 40; })()`);
  });

  await check("C3 AI 消息重新生成与在新对话中分支", async () => {
    const before = await invoke("chat_ready");
    assert(before.messages.length >= 2 && before.messages.at(-1).role === "assistant", `缺少可重新生成的回答: ${JSON.stringify(before.messages.at(-1))}`);
    assert(
      (await evalPage(`Array.from(document.querySelectorAll('[data-testid="chat-regenerate"]')).length === document.querySelectorAll('[data-testid="chat-assistant-message"]').length`)) === true,
      "AI 消息下方未全部渲染重新生成按钮"
    );
    await evalPage(`Array.from(document.querySelectorAll('[data-testid="chat-regenerate"]')).at(-1)?.click(); true`);
    await waitFor("regenerated reply completes", `document.querySelector('[data-testid="chat-send"]')?.getAttribute('data-state') === 'send' && document.querySelectorAll('[data-testid="chat-assistant-message"]').length === ${before.messages.filter((message) => message.role === "assistant").length}`, 15000);
    await waitFor("regenerated reply persisted", `window.__TAURI__.core.invoke('chat_ready').then((r) => r.messages.length === ${before.messages.length} && r.messages.at(-1).role === 'assistant' && r.messages.at(-1).content.includes('[MOCK]'))`, 10000);
    const regenerated = await invoke("chat_ready");
    assert(regenerated.messages.at(-1).role === "assistant" && regenerated.messages.at(-1).content.includes("[MOCK]"), "重新生成后回答未持久化");

    assert(
      (await evalPage(`Array.from(document.querySelectorAll('[data-testid="chat-branch"]')).length === ${before.messages.filter((message) => message.role === "assistant").length}`)) === true,
      "AI 消息下方未全部渲染分支按钮"
    );
    await evalPage(`Array.from(document.querySelectorAll('[data-testid="chat-branch"]')).at(-1)?.click(); true`);
    await waitFor(
      "branched active session",
      `window.__TAURI__.core.invoke('chat_ready').then((r) => r.activeId !== ${JSON.stringify(before.activeId)} && r.sessions.length === ${before.sessions.length + 1} && r.messages.length === ${regenerated.messages.length})`,
      10000
    );
    const branched = await invoke("chat_ready");
    assert(
      branched.activeId !== before.activeId &&
        branched.sessions.length === before.sessions.length + 1 &&
        JSON.stringify(branched.messages) === JSON.stringify(regenerated.messages),
      "新对话分支未完整复制原消息"
    );
    await waitFor("branch view rendered", `document.querySelectorAll('[data-testid="chat-assistant-message"]').length === ${before.messages.filter((message) => message.role === "assistant").length}`);
  });

  await check("C4 联网仅保留图标与悬浮说明、点击高亮，并通过模型原生 tool calling 实时展示状态", async () => {
    const buttons = JSON.parse(
      await evalPage(`(() => {
        const image = document.querySelector('[data-testid="chat-attach-image"]');
        const web = document.querySelector('[data-testid="chat-web-search"]');
        return JSON.stringify({
          imageText: image?.textContent.trim() || "",
          imageIcon: !!image?.querySelector('svg'),
          webText: web?.textContent.trim() || "",
          webIcon: !!web?.querySelector('svg'),
          pressed: web?.getAttribute('aria-pressed'),
          imageTip: image?.getAttribute('data-tip') || "",
          webTip: web?.getAttribute('data-tip') || "",
        });
      })()`)
    );
    assert(
      buttons.imageText === "" && buttons.imageIcon && buttons.webText === "" && buttons.webIcon && buttons.pressed === "false",
      `输入框工具按钮应仅保留图标: ${JSON.stringify(buttons)}`
    );
    assert(
      buttons.imageTip.includes("图片") && buttons.webTip.includes("联网搜索"),
      `图片/联网按钮缺少悬浮 tips: ${JSON.stringify(buttons)}`
    );
    await clickSelector('[data-testid="chat-web-search"]');
    await waitFor(
      "web search button highlighted",
      `(() => { const b = document.querySelector('[data-testid="chat-web-search"]'); return b?.getAttribute('aria-pressed') === 'true' && b.classList.contains('is-active'); })()`
    );
    await delay(140);
    await screenshot("r4-chat-web-search.png");
    const assistantBefore = await evalPage(`document.querySelectorAll('[data-testid="chat-assistant-message"]').length`);
    await setComposer("火星上有水吗");
    await evalPage(`(() => {
      window.__statusLog = [];
      clearInterval(window.__statusTimer);
      window.__statusTimer = setInterval(() => {
        const root = Array.from(document.querySelectorAll('[data-testid="chat-status"]')).at(-1);
        if (!root) return;
        const entry = [root.getAttribute('data-state') || "", root.textContent.replace(/\\s+/g, " ").trim()];
        const last = (window.__statusLog || []).at(-1);
        if (!last || last[0] !== entry[0] || last[1] !== entry[1]) window.__statusLog.push(entry);
      }, 20);
      return true;
    })()`);
    await clickSelector(SEND_BUTTON);
    await waitFor(
      "web search reply completes",
      `document.querySelector('[data-testid="chat-send"]')?.getAttribute('data-state') === 'send' && document.querySelectorAll('[data-testid="chat-assistant-message"]').length === ${assistantBefore + 1}`,
      15000
    );
    const statusLog = JSON.parse(
      await evalPage(`(() => {
        clearInterval(window.__statusTimer);
        return JSON.stringify(window.__statusLog || []);
      })()`)
    );
    const statusStates = statusLog.map((entry) => entry[0]);
    assert(
      statusStates.includes("researching") && statusStates.includes("writing") && statusStates.includes("done"),
      `原生 tool calling 期间未实时切换状态: ${JSON.stringify(statusLog)}`
    );
    assert(
      statusLog.some((entry) => entry[0] === "researching" && entry[1].includes("火星上有水吗")),
      `联网调研状态未展示当前搜索词: ${JSON.stringify(statusLog)}`
    );
    const after = await invoke("chat_ready");
    const lastUser = [...after.messages].reverse().find((message) => message.role === "user");
    const lastAssistant = [...after.messages].reverse().find((message) => message.role === "assistant");
    assert(lastUser?.content === "火星上有水吗" && !lastUser?.webContext && !lastUser?.webAccess, `联网开关不应污染持久化的用户消息: ${JSON.stringify(lastUser)}`);
    assert(
      typeof lastAssistant?.content === "string" &&
        lastAssistant.content.includes("[MOCK-TOOL]") &&
        lastAssistant.content.includes("火星存在水活动证据"),
      `模型未通过原生 tool calling 调用搜索并回答: ${JSON.stringify(lastAssistant)}`
    );
    await clickSelector('[data-testid="chat-web-search"]');
    await waitFor(
      "web search button toggled off",
      `document.querySelector('[data-testid="chat-web-search"]')?.getAttribute('aria-pressed') === 'false'`
    );
  });

  await check("C5 生成失败的消息落盘，重新打开聊天后仍然保留", async () => {
    const bad = await invoke("update_settings", { patch: { provider: { online: { apiKey: "bad-key" } } } });
    assert(bad && bad.state, "无法写入 bad-key 以触发失败");
    await setComposer("失败消息保留测试");
    await clickSelector(SEND_BUTTON);
    await waitFor(
      "failed assistant bubble rendered",
      `(() => { const e = document.querySelector('[data-testid="chat-message-error"]'); return e && e.textContent.trim().length > 0; })()`,
      12000
    );
    const failedText = await evalPage(`document.querySelector('[data-testid="chat-message-error"]').textContent.trim()`);
    const persisted = await waitFor(
      "failed assistant turn saved in backend history",
      `window.__TAURI__.core.invoke("chat_ready", {}).then((r) => {
        const last = r.messages.at(-1);
        return last?.role === "assistant" && last.error?.message ? JSON.stringify(last.error) : "";
      })`
    );
    const persistedError = JSON.parse(persisted);
    assert(
      typeof persistedError.message === "string" && persistedError.message.length > 0 &&
        !(await evalPage(`window.__TAURI__.core.invoke("chat_ready", {}).then((r) => JSON.stringify(r.messages.filter((m) => m.role === "assistant").at(-1)?.content || ""))`)).includes("失败消息保留测试"),
      `失败消息未保存错误信息或被当作成功回答: ${persisted}`
    );
    const sessionRaw = readFileSync(path.join(dataDir, "chat-sessions.json"), "utf8");
    assert(sessionRaw.includes("error") && sessionRaw.includes(persistedError.message.slice(0, 8)), "chat-sessions.json 未保存失败消息");

    await invoke("chat_hide");
    await delay(200);
    await invoke("chat_open");
    await waitFor("chat visible after reopen", `window.__TAURI__.window.getCurrentWindow().isVisible()`);
    await waitFor(
      "failed message restored after reopening chat",
      `(() => { const e = document.querySelector('[data-testid="chat-message-error"]'); return e && e.textContent.trim() === ${JSON.stringify(failedText)} && !!document.querySelector('[data-testid="chat-status"][data-state="error"]'); })()`
    );
    const restored = await invoke("chat_ready");
    assert(
      restored.messages.at(-1)?.error?.message === persistedError.message,
      `重新打开后模型上下文不应丢失失败消息记录: ${JSON.stringify(restored.messages.at(-1))}`
    );
    // The model context must stay clean: send another message after restoring the key.
    const restore = await invoke("update_settings", { patch: { provider: { online: { apiKey: "chat-e2e-key" } } } });
    assert(restore && restore.state, "无法恢复有效 API Key");
    const beforeRetry = await invoke("chat_ready");
    assert(
      beforeRetry.messages.every((message) => !(message.role === "assistant" && message.error?.message && message.error.message.includes("bad-key"))),
      "错误消息结构异常"
    );
  });

  await check("C6 历史对话：编辑图标在删除左侧，支持重命名并持久化", async () => {
    await click("chat-history-open");
    await waitFor("history drawer for rename", `!!document.querySelector('[data-testid="chat-history"]') && !!document.querySelector('[data-testid="chat-history-rename"]')`);
    const beforeRename = JSON.parse(
      await evalPage(`JSON.stringify((() => {
        const item = document.querySelector('[data-testid="chat-history-item"]');
        const actions = Array.from(item?.querySelectorAll('.cx-history-actions button') || []);
        return {
          id: item?.getAttribute('data-session-id') || "",
          actionOrder: actions.map((button) => button.getAttribute('data-testid')),
          renameAria: item?.querySelector('[data-testid="chat-history-rename"]')?.getAttribute('aria-label') || "",
        };
      })())`)
    );
    assert(
      beforeRename.actionOrder.join(",") === "chat-history-rename,chat-history-delete" && beforeRename.renameAria.length > 0,
      `历史对话操作按钮顺序或无障碍标签错误: ${JSON.stringify(beforeRename)}`
    );
    await evalPage(`document.querySelector('[data-testid="chat-history-rename"]').click(); true`);
    await waitFor("rename input focused", `(() => { const input = document.querySelector('[data-testid="chat-history-rename-input"]'); return !!input && document.activeElement === input && input.value.length > 0; })()`);
    await setInput("chat-history-rename-input", "重命名测试对话");
    await evalPage(`(() => { const input = document.querySelector('[data-testid="chat-history-rename-input"]'); input.focus(); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()`);
    await waitFor(
      "renamed title persisted",
      `window.__TAURI__.core.invoke('chat_ready', {}).then((r) => r.sessions.some((s) => s.id === ${JSON.stringify(beforeRename.id)} && s.title === '重命名测试对话'))`
    );
    await waitFor(
      "renamed title rendered",
      `(() => { const item = document.querySelector('[data-testid="chat-history-item"][data-session-id="${beforeRename.id}"]'); return !!item && item.textContent.includes('重命名测试对话') && !item.querySelector('[data-testid="chat-history-rename-input"]'); })()`
    );
    const saved = readFileSync(path.join(dataDir, "chat-sessions.json"), "utf8");
    assert(saved.includes("重命名测试对话"), "重命名后的标题未写入 chat-sessions.json");
    await click("chat-history-close");
    await waitFor("history closed after rename", `!document.querySelector('[data-testid="chat-history"]')`);
  });

  await check("D 模型下拉仅列已配置服务与本地模型、档案归档与设置入口", async () => {
    await click("chat-pin");
    await waitFor("unpinned", `document.querySelector('[data-testid="chat-pin"]')?.getAttribute('aria-pressed') === 'false'`);
    const unpinned = await invoke("chat_ready");
    assert(unpinned.settings.pinned === false, "取消钉住未持久化");
    await click("chat-pin");
    await waitFor("pinned again", `document.querySelector('[data-testid="chat-pin"]')?.getAttribute('aria-pressed') === 'true'`);
    const pinned = await invoke("chat_ready");
    assert(pinned.settings.pinned === true, "重新钉住未持久化");

    // The model indicator opens an in-window dropdown instead of jumping to Settings.
    await click("chat-provider");
    await waitFor("provider dropdown expanded", `!!document.querySelector('[data-testid="chat-provider-menu"]')`);
    const menu = JSON.parse(await evalPage(`(async () => JSON.stringify({
      ids: Array.from(document.querySelectorAll('[data-testid^="chat-provider-option-"]')).map((el) => el.getAttribute('data-testid')),
      current: Array.from(document.querySelectorAll('[data-testid^="chat-provider-option-"]')).filter((el) => el.getAttribute('aria-checked') === 'true').map((el) => el.getAttribute('data-testid')),
      visible: await window.__TAURI__.window.getCurrentWindow().isVisible(),
      hasManage: !!document.querySelector('[data-testid="chat-provider-settings"]')
    }))()`));
    assert(
      menu.ids.join(",") === "chat-provider-option-local,chat-provider-option-custom",
      `下拉应仅列本地模型与已配置服务: ${JSON.stringify(menu)}`
    );
    assert(menu.current.join(",") === "chat-provider-option-custom" && menu.visible === true, `当前服务或窗口状态异常: ${JSON.stringify(menu)}`);
    await delay(180);
    await screenshot("r4-chat-provider-menu.png");

    await clickSelector('[data-testid="chat-provider-option-local"]');
    await waitFor("chat switched to local mode", `window.__TAURI__.core.invoke("chat_ready", {}).then((r) => r.provider.mode === 'local')`);
    const afterLocal = JSON.parse(await evalPage(`window.__TAURI__.core.invoke("get_state", {}).then((r) => JSON.stringify({
      mode: r.settings.provider.mode,
      archivedModel: r.settings.provider.onlineProfiles?.custom?.model || "",
      archivedBase: r.settings.provider.onlineProfiles?.custom?.baseUrl || ""
    }))`));
    assert(afterLocal.mode === "local" && afterLocal.archivedModel === "mock-qwen" && afterLocal.archivedBase.endsWith("/v1"), `切到本地时未归档原在线配置: ${JSON.stringify(afterLocal)}`);
    assert((await evalPage(`window.__TAURI__.window.getCurrentWindow().isVisible()`)) === true, "切换模型时窗口不应隐藏或跳转");

    await click("chat-provider");
    await waitFor("local selected in menu", `document.querySelector('[data-testid="chat-provider-option-local"]')?.getAttribute('aria-checked') === 'true'`);
    await clickSelector('[data-testid="chat-provider-option-custom"]');
    await waitFor("chat switched back to archived online provider", `window.__TAURI__.core.invoke("chat_ready", {}).then((r) => r.provider.mode === 'online' && r.provider.label.includes('mock-qwen'))`);

    await click("chat-provider");
    await waitFor("manage entry visible", `!!document.querySelector('[data-testid="chat-provider-settings"]')`);
    await clickSelector('[data-testid="chat-provider-settings"]');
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
    assert(settingsVisible === true, "点击下拉中的配置模型服务后设置窗口未打开");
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
