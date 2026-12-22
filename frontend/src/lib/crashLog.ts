/**
 * Frontend crash capture for the notes webview.
 *
 * Keeps a small ring of recent breadcrumbs, listens for uncaught errors /
 * unhandled rejections, and forwards reports to the Rust command
 * `report_frontend_crash` which appends them to `<data>/logs/crash.log`.
 * If the bridge itself is unavailable, the last report is mirrored into
 * localStorage so it is not lost when the renderer is reloaded.
 */

interface CrashBreadcrumb {
  t: number;
  event: string;
  data?: unknown;
}

const MAX_BREADCRUMBS = 40;
const breadcrumbs: CrashBreadcrumb[] = [];
const recentReports = new Map<string, number>();
let installed = false;
let originalConsoleError: ((...args: unknown[]) => void) | null = null;

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function stringifyArg(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  try {
    return typeof value === "object" ? safeJson(value) : String(value);
  } catch {
    return String(value);
  }
}

export function addCrashBreadcrumb(event: string, data?: unknown): void {
  try {
    const entry: CrashBreadcrumb = { t: Date.now(), event };
    if (data !== undefined) {
      const preview = stringifyArg(data);
      entry.data = preview.length > 1200 ? `${preview.slice(0, 1200)}…` : data;
    }
    breadcrumbs.push(entry);
    if (breadcrumbs.length > MAX_BREADCRUMBS) breadcrumbs.shift();
  } catch {
    /* breadcrumbs must never throw */
  }
}

export function getCrashBreadcrumbs(): CrashBreadcrumb[] {
  return breadcrumbs.slice();
}

function normalizeError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message || error.name, stack: error.stack };
  }
  if (typeof error === "object" && error !== null) {
    const record = error as { message?: unknown; stack?: unknown; reason?: unknown };
    if (record.reason !== undefined) return normalizeError(record.reason);
    return {
      message: String(record.message ?? safeJson(error)).slice(0, 4000),
      stack: typeof record.stack === "string" ? record.stack : undefined,
    };
  }
  return { message: String(error ?? "Unknown error") };
}

function report(payload: Record<string, unknown>): void {
  try {
    const tauri = (window as unknown as {
      __TAURI__?: { core?: { invoke?: (cmd: string, args?: unknown) => Promise<unknown> } };
    }).__TAURI__;
    const invoke = tauri?.core?.invoke;
    if (invoke) {
      Promise.resolve(invoke("report_frontend_crash", { payload })).catch(() => {
        saveLocal(payload);
      });
    } else {
      saveLocal(payload);
    }
  } catch {
    saveLocal(payload);
  }
}

function saveLocal(payload: Record<string, unknown>): void {
  try {
    window.localStorage.setItem("lexora.lastCrash", JSON.stringify(payload));
  } catch {
    /* storage may be unavailable */
  }
}

export function reportFrontendCrash(
  kind: string,
  error: unknown,
  extra: Record<string, unknown> = {}
): void {
  try {
    const normalized = normalizeError(error);
    const dedupeKey = `${kind}:${normalized.message.slice(0, 180)}:${normalized.stack?.split("\n")[1] ?? ""}`;
    const now = Date.now();
    const last = recentReports.get(dedupeKey) ?? 0;
    if (now - last < 1500) return;
    recentReports.set(dedupeKey, now);
    if (recentReports.size > 80) {
      for (const [key, at] of recentReports) {
        if (now - at > 60_000) recentReports.delete(key);
      }
    }
    const payload = {
      timestamp: new Date().toISOString(),
      window: extra.window ?? "notes",
      kind,
      message: normalized.message,
      stack: normalized.stack ?? null,
      ...extra,
      href: typeof location !== "undefined" ? location.href : "",
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
      breadcrumbs: getCrashBreadcrumbs(),
    };
    if (!("crumbsHeld" in extra)) {
      // The report carries a snapshot; clear so repeated reports stay focused
      // on what happened right before the most recent failure.
      breadcrumbs.length = 0;
    }
    report(payload);
  } catch {
    /* reporting must never throw into the app */
  }
}

export function installCrashLogging(windowName = "notes"): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  addCrashBreadcrumb("crash-log.installed", { window: windowName });

  window.addEventListener("error", (event) => {
    const error =
      event.error ??
      new Error(event.message || "Script error");
    void reportFrontendCrash("window.error", error, {
      window: windowName,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    void reportFrontendCrash("unhandledrejection", event.reason, {
      window: windowName,
    });
  });

  try {
    if (typeof console !== "undefined" && typeof console.error === "function") {
      originalConsoleError = console.error.bind(console);
      console.error = (...args: unknown[]) => {
        try {
          const message = args.map(stringifyArg).join(" ");
          addCrashBreadcrumb("console.error", {
            message: message.slice(0, 1500),
          });
        } catch {
          /* ignore */
        }
        originalConsoleError?.(...args);
      };
    }
  } catch {
    /* console may be frozen */
  }

  // Mark clean reload so a previous fallback state is not mistaken for a live crash.
  try {
    window.sessionStorage.setItem("lexora.notes.loaded", String(Date.now()));
  } catch {
    /* optional */
  }
}

export function readLastLocalCrash(): unknown {
  try {
    const raw = window.localStorage.getItem("lexora.lastCrash");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
