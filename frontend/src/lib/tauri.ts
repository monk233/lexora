export type InvokeResult<T extends object = Record<string, unknown>> = {
  ok: boolean;
  error?: string;
  hint?: string;
} & Partial<T>;

export interface TauriEvent<T = unknown> {
  payload?: T;
}

interface TauriGlobal {
  core: {
    invoke<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T>;
    /** Tauri v2 core helper: turn a local filesystem path into an `asset:`
     * (or `http://asset.localhost`) URL playable inside the webview. */
    convertFileSrc?: (filePath: string) => string;
  };
  event: {
    listen<T = unknown>(
      event: string,
      handler: (event: TauriEvent<T>) => void,
      options?: { target?: { kind: "WebviewWindow"; label: string } }
    ): Promise<() => void>;
  };
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobal;
  }
}

function errorText(error: unknown): string {
  if (error === null || error === undefined) return "未知错误";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const candidate = error as { message?: unknown; error?: unknown };
    if (typeof candidate.message === "string" && candidate.message) return candidate.message;
    if (typeof candidate.error === "string" && candidate.error) return candidate.error;
  }
  try {
    return String(error);
  } catch {
    return "未知错误";
  }
}

/**
 * Mirrors the legacy safeInvoke contract: every command resolves to an object
 * with `ok`; rejected Tauri calls become `{ok:false,error}`.
 */
export async function invokeSafe<T extends object = Record<string, unknown>>(
  command: string,
  args: Record<string, unknown> = {}
): Promise<InvokeResult<T>> {
  const core = window.__TAURI__?.core;
  if (typeof core?.invoke !== "function") {
    return { ok: false, error: "Tauri bridge is not available" } as unknown as InvokeResult<T>;
  }
  try {
    const value = await core.invoke<unknown>(command, args);
    if (value === null || value === undefined) return { ok: true } as InvokeResult<T>;
    if (typeof value !== "object") {
      return { ok: true, value } as unknown as InvokeResult<T>;
    }
    const result: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    if (typeof result.ok !== "boolean") result.ok = true;
    return result as InvokeResult<T>;
  } catch (error) {
    return { ok: false, error: errorText(error) } as unknown as InvokeResult<T>;
  }
}

/**
 * Local file → playable webview URL. Returns an empty string when the bridge
 * or `convertFileSrc` is unavailable (plain browser preview / tests) or when
 * the conversion throws, so callers can render an explicit fallback instead of
 * passing `undefined` into a `<video src>`.
 */
export function convertFileSrc(filePath: string): string {
  const path = String(filePath ?? "");
  if (!path) return "";
  const core = window.__TAURI__?.core;
  if (typeof core?.convertFileSrc !== "function") return "";
  try {
    const url = core.convertFileSrc(path);
    return typeof url === "string" ? url : "";
  } catch {
    return "";
  }
}

/**
 * Subscribes only to events emitted to the quicktranslate webview. The
 * default Any target leaks events addressed to other windows (contract §10.1).
 */
export function subscribeWindowEvent<T>(
  eventName: string,
  label: string,
  handler: (payload: T) => void
): () => void {
  const eventApi = window.__TAURI__?.event;
  if (typeof eventApi?.listen !== "function") return () => undefined;
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void Promise.resolve(
    eventApi.listen<T>(
      eventName,
      (event) => {
        if (disposed) return;
        const payload =
          event && typeof event === "object" && "payload" in event
            ? (event as TauriEvent<T>).payload
            : (event as unknown as T);
        try {
          handler(payload as T);
        } catch (error) {
          console.error(`[quick] handler failed for ${eventName}`, error);
        }
      },
      { target: { kind: "WebviewWindow", label } }
    )
  ).then(
    (dispose) => {
      if (disposed) {
        try {
          dispose();
        } catch {
          /* already gone */
        }
      } else {
        unlisten = dispose;
      }
    },
    (error) => console.warn(`[quick] listen(${eventName}) failed`, error)
  );
  return () => {
    disposed = true;
    if (unlisten) {
      try {
        unlisten();
      } catch {
        /* already gone */
      }
      unlisten = undefined;
    }
  };
}

export function subscribeQuickEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
  label = "quicktranslate"
): () => void {
  return subscribeWindowEvent(eventName, label, handler);
}
