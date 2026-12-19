/**
 * R2 真实应用测试用的极简 CDP 客户端。
 *
 * 只依赖 Node 内置的 fetch / WebSocket（Node >= 22），不引入第三方依赖；
 * 供 tests/r2/ 下的窗口脚本复用：连接 WebView2 DevTools、发送 CDP 命令、
 * 用 Runtime.evaluate 读取页面状态，并订阅 CDP 事件用于收集页面错误。
 */

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchJson(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}（${url}）`);
    return await response.json();
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error(`请求超时（${timeoutMs}ms）：${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 读取 WebView2 DevTools 的页面目标列表（GET /json/list）。 */
export async function listTargets(port, timeoutMs = 2000) {
  const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`, timeoutMs);
  if (!Array.isArray(targets)) {
    throw new Error(`/json/list 返回的不是数组（端口 ${port}）`);
  }
  return targets;
}

/**
 * 一个页面目标的 CDP 连接。
 * - `send(method, params)` 发送任意 CDP 命令；
 * - `evaluate(expression)` 以 awaitPromise + returnByValue 执行表达式并返回普通值；
 * - `on(method, handler)` 订阅事件，返回取消订阅函数。
 */
export class CdpClient {
  constructor(webSocketUrl, { callTimeoutMs = 20000 } = {}) {
    this.webSocketUrl = webSocketUrl;
    this.callTimeoutMs = callTimeoutMs;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    this.socket = new WebSocket(webSocketUrl);
    this.ready = new Promise((resolve, reject) => {
      this.socket.addEventListener("open", () => resolve(), { once: true });
      this.socket.addEventListener(
        "error",
        () => reject(new Error(`无法连接 CDP WebSocket：${webSocketUrl}`)),
        { once: true }
      );
    });
    // 避免未及时 await 时产生未处理的 Promise rejection；调用方 await 时仍会抛出。
    this.ready.catch(() => {});
    this.socket.addEventListener("message", (event) => this.#onMessage(event));
    this.socket.addEventListener("close", () => this.#onClose());
  }

  #onMessage(event) {
    let message;
    try {
      message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
    } catch {
      return;
    }
    if (message.id && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        const suffix = message.error.code ? `（code=${message.error.code}）` : "";
        entry.reject(new Error(`${message.error.message || "CDP 调用失败"}${suffix}`));
      } else {
        entry.resolve(message.result || {});
      }
      return;
    }
    if (message.method) {
      const handlers = this.listeners.get(message.method);
      if (!handlers) return;
      for (const handler of Array.from(handlers)) {
        try {
          handler(message.params || {});
        } catch {
          // 事件监听器自身的异常不能影响 CDP 消息循环。
        }
      }
    }
  }

  #onClose() {
    this.closed = true;
    const error = new Error("CDP 连接已关闭");
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  on(method, handler) {
    let handlers = this.listeners.get(method);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(method, handlers);
    }
    handlers.add(handler);
    return () => handlers.delete(handler);
  }

  async send(method, params = {}, timeoutMs = this.callTimeoutMs) {
    if (this.closed) throw new Error(`CDP 连接已关闭，无法调用 ${method}`);
    await this.ready;
    if (this.closed) throw new Error(`CDP 连接已关闭，无法调用 ${method}`);
    const id = this.nextId;
    this.nextId += 1;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} 超过 ${timeoutMs}ms 未返回`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  async evaluate(expression, timeoutMs = this.callTimeoutMs) {
    const result = await this.send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true, userGesture: true },
      timeoutMs
    );
    if (result.exceptionDetails) {
      const details = result.exceptionDetails;
      const exception = details.exception || {};
      const text = exception.description || exception.value || details.text || "evaluate failed";
      throw new Error(`页面表达式执行失败：${String(text).slice(0, 500)}`);
    }
    return result.result ? result.result.value : undefined;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.close();
    } catch {
      // 连接已断开时忽略。
    }
    const error = new Error("CDP 连接已关闭");
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }
}
