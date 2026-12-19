import { afterEach, describe, expect, it, vi } from "vitest";

import { createLongshotApi, resolveLongshotLabel } from "./api";

async function flush(times = 8): Promise<void> {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
}

const windowWithTauri = window as unknown as { __TAURI__?: unknown };
const originalTauri = windowWithTauri.__TAURI__;

afterEach(() => {
  if (originalTauri === undefined) {
    delete windowWithTauri.__TAURI__;
  } else {
    windowWithTauri.__TAURI__ = originalTauri;
  }
  window.history.replaceState({}, "", "/");
});

function installTauri(options: { label?: string; fail?: boolean } = {}) {
  const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
  const listens: Array<{
    event: string;
    target: unknown;
    handler: (event: unknown) => void;
  }> = [];
  const unlisten = vi.fn();
  const invoke = vi.fn(async (cmd: string, args: Record<string, unknown> = {}) => {
    calls.push({ cmd, args });
    if (options.fail) throw new Error("boom");
    if (cmd === "longshot_state") {
      return { ok: true, width: 520, height: 640, frames: 1, revision: 2, direction: "vertical" };
    }
    if (cmd === "longshot_direction") return { ok: true, direction: args.direction };
    if (cmd === "longshot_autoscroll") return { ok: true, autoscroll: args.enabled };
    return { ok: true };
  });
  const listen = vi.fn(
    async (event: string, handler: (event: unknown) => void, opts: { target?: unknown } = {}) => {
      listens.push({ event, target: opts.target, handler });
      return unlisten;
    }
  );
  const fake: Record<string, unknown> = { core: { invoke }, event: { listen } };
  if (options.label) fake.window = { getCurrentWindow: () => ({ label: options.label }) };
  windowWithTauri.__TAURI__ = fake;
  return { calls, listens, unlisten, invoke, listen };
}

describe("longshot IPC commands", () => {
  it("exposes every legacy command with the same names, args and coercions", async () => {
    const fake = installTauri({ label: "longshot" });
    const api = createLongshotApi("longshot-bar");
    expect(typeof api.start).toBe("function");
    expect(typeof api.state).toBe("function");
    expect(typeof api.preview).toBe("function");
    expect(typeof api.previewReady).toBe("function");
    expect(typeof api.autoscroll).toBe("function");
    expect(typeof api.direction).toBe("function");
    expect(typeof api.finish).toBe("function");
    expect(typeof api.cancel).toBe("function");
    expect(typeof api.onStarted).toBe("function");
    expect(typeof api.onProgress).toBe("function");
    expect(typeof api.onCancelled).toBe("function");

    await api.start?.(2, { x: 1, y: 2, width: 300, height: 200 });
    await api.start?.(undefined as unknown as number, undefined as unknown as Record<string, unknown>);
    const state = await api.state?.();
    await api.preview?.();
    const ready = await api.previewReady?.();
    const on = await api.autoscroll?.(true);
    await api.autoscroll?.(false);
    await api.autoscroll?.(1 as unknown as boolean);
    const horizontal = await api.direction?.("horizontal");
    await api.direction?.(undefined as never);
    await api.finish?.();
    await api.cancel?.();

    expect(fake.calls).toEqual([
      { cmd: "longshot_start", args: { index: 2, rect: { x: 1, y: 2, width: 300, height: 200 } } },
      { cmd: "longshot_start", args: { index: 0, rect: {} } },
      { cmd: "longshot_state", args: {} },
      { cmd: "longshot_preview", args: {} },
      { cmd: "longshot_preview_ready", args: {} },
      { cmd: "longshot_autoscroll", args: { enabled: true } },
      { cmd: "longshot_autoscroll", args: { enabled: false } },
      { cmd: "longshot_autoscroll", args: { enabled: false } },
      { cmd: "longshot_direction", args: { direction: "horizontal" } },
      { cmd: "longshot_direction", args: { direction: "vertical" } },
      { cmd: "longshot_finish", args: {} },
      { cmd: "longshot_cancel", args: {} },
    ]);
    expect(state).toMatchObject({ ok: true, width: 520, height: 640, frames: 1, revision: 2 });
    expect(ready).toMatchObject({ ok: true });
    expect(on).toMatchObject({ ok: true, autoscroll: true });
    expect(horizontal).toMatchObject({ ok: true, direction: "horizontal" });
  });

  it("turns rejected invokes into the legacy {ok:false,error} envelope", async () => {
    installTauri({ label: "longshot", fail: true });
    const api = createLongshotApi("longshot");
    await expect(api.state?.()).resolves.toMatchObject({ ok: false, error: "boom" });
    await expect(api.finish?.()).resolves.toMatchObject({ ok: false, error: "boom" });
  });

  it("fails soft when the Tauri bridge is absent", async () => {
    delete windowWithTauri.__TAURI__;
    const api = createLongshotApi("longshot");
    const result = await api.state?.();
    expect(result?.ok).toBe(false);
    expect(result?.error).toBe("Tauri bridge is not available");
  });
});

describe("longshot events", () => {
  it("subscribes only to the fixed target label from getCurrentWindow", async () => {
    const fake = installTauri({ label: "longshot-bar" });
    const api = createLongshotApi("longshot");
    const progress = vi.fn();
    const cancelled = vi.fn();
    const started = vi.fn();
    const offProgress = api.onProgress?.(progress);
    api.onCancelled?.(cancelled);
    api.onStarted?.(started);
    await flush();

    expect(fake.listens.map((entry) => entry.event)).toEqual([
      "longshot-progress",
      "longshot-cancelled",
      "longshot-started",
    ]);
    for (const entry of fake.listens) {
      expect(entry.target).toEqual({ kind: "WebviewWindow", label: "longshot-bar" });
    }

    const payload = { width: 520, height: 900, frames: 2, revision: 3, stalled: false, autoscroll: true };
    fake.listens[0].handler({ payload });
    expect(progress).toHaveBeenCalledWith(payload);
    fake.listens[1].handler({ payload: { reason: "esc" } });
    expect(cancelled).toHaveBeenCalledWith({ reason: "esc" });
    fake.listens[2].handler({ payload: { index: 0 } });
    expect(started).toHaveBeenCalledWith({ index: 0 });
    // Raw payload-less events must not crash the wrapper.
    fake.listens[0].handler({});
    expect(progress).toHaveBeenCalledTimes(2);

    offProgress?.();
    await flush();
    expect(fake.unlisten).toHaveBeenCalledTimes(1);
  });

  it("resolves the label from the URL path, then the caller's fixed label", async () => {
    delete windowWithTauri.__TAURI__;
    window.history.replaceState({}, "", "/longshot-bar.html?lang=en");
    expect(resolveLongshotLabel("longshot")).toBe("longshot-bar");
    window.history.replaceState({}, "", "/longshot.html?lang=zh");
    expect(resolveLongshotLabel("longshot-bar")).toBe("longshot");
    window.history.replaceState({}, "", "/");
    expect(resolveLongshotLabel("longshot")).toBe("longshot");
    expect(resolveLongshotLabel("longshot-bar")).toBe("longshot-bar");

    // An unexpected Tauri label is ignored in favour of URL/fallback.
    installTauri({ label: "settings" });
    expect(resolveLongshotLabel("longshot-bar")).toBe("longshot-bar");
    window.history.replaceState({}, "", "/longshot.html");
    expect(resolveLongshotLabel("longshot-bar")).toBe("longshot");
  });

  it("resolveLongshotLabel prefers a valid live window label over the URL", async () => {
    installTauri({ label: "longshot" });
    window.history.replaceState({}, "", "/longshot-bar.html?lang=en");
    expect(resolveLongshotLabel("longshot-bar")).toBe("longshot");
    const fake = installTauri({ label: "longshot-bar" });
    const api = createLongshotApi("longshot");
    api.onProgress?.(() => undefined);
    await flush();
    expect(fake.listens[0].target).toEqual({ kind: "WebviewWindow", label: "longshot-bar" });
  });
});
