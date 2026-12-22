import { Component, useEffect, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";

import { addCrashBreadcrumb, reportFrontendCrash } from "@/lib/crashLog";
import { useI18n } from "@/lib/i18n";

interface BoundaryProps {
  children: ReactNode;
  fallback: (error: Error, reset: () => void) => ReactNode;
}

interface BoundaryState {
  error: Error | null;
  resetKey: number;
}

class NotesBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, resetKey: 0 };

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    addCrashBreadcrumb("react.error-boundary", { message: error.message });
    reportFrontendCrash("react-error-boundary", error, {
      componentStack: info.componentStack ?? "",
      window: "notes",
    });
  }

  private reset = (): void => {
    addCrashBreadcrumb("react.error-boundary.reset");
    this.setState((previous) => ({
      error: null,
      resetKey: previous.resetKey + 1,
    }));
  };

  render(): ReactNode {
    if (this.state.error) {
      return this.props.fallback(this.state.error, this.reset);
    }
    return <div key={this.state.resetKey} style={{ display: "contents" }}>{this.props.children}</div>;
  }
}

function NotesCrashFallback({
  error,
  onReset,
}: {
  error: Error;
  onReset: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    // If the crashed panel is later summoned with Alt+R / the tray, reload the
    // webview automatically so the user does not need to restart the app.
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const event = (window as unknown as {
      __TAURI__?: {
        event?: {
          listen?: (
            name: string,
            handler: () => void,
            options?: { target?: { kind: string; label: string } }
          ) => Promise<() => void>;
        };
      };
    }).__TAURI__?.event;
    const trigger = () => {
      try {
        window.location.reload();
      } catch {
        /* ignore */
      }
    };
    void event
      ?.listen?.("notes-show", trigger, {
        target: { kind: "WebviewWindow", label: "notes" },
      })
      .then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const reload = () => {
    try {
      window.location.reload();
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      role="alert"
      data-testid="notes-crash-fallback"
      style={{
        height: "100%",
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 32,
        background: "var(--lx-bg, #fdfdfd)",
        color: "var(--lx-ink, #0a0a0a)",
        fontFamily: "var(--lx-font-ui, system-ui, sans-serif)",
        boxSizing: "border-box",
      }}
    >
      <div style={{ maxWidth: 640, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <AlertTriangle size={22} aria-hidden="true" />
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 650 }}>
            {t("notes.crash.title")}
          </h1>
        </div>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
          {t("notes.crash.desc")}
        </p>
        <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "var(--lx-ink-muted, #555)" }}>
          {t("notes.crash.logHint")}
        </p>
        <div style={{ display: "flex", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            data-testid="notes-crash-reload"
            onClick={reload}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "7px 12px",
              borderRadius: 6,
              border: "1px solid var(--lx-accent, #d1150a)",
              background: "var(--lx-accent, #d1150a)",
              color: "#fff",
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {t("notes.crash.reload")}
          </button>
          <button
            type="button"
            data-testid="notes-crash-recover"
            onClick={onReset}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "7px 12px",
              borderRadius: 6,
              border: "1px solid var(--lx-border, #aaa)",
              background: "transparent",
              color: "var(--lx-ink, #0a0a0a)",
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            <RotateCcw size={14} aria-hidden="true" />
            {t("notes.crash.recover")}
          </button>
        </div>
        <details style={{ marginTop: 8, fontSize: 12 }}>
          <summary style={{ cursor: "pointer" }}>{t("notes.crash.details")}</summary>
          <pre
            style={{
              marginTop: 8,
              padding: 10,
              borderRadius: 6,
              border: "1px solid var(--lx-border, #ccc)",
              background: "var(--lx-surface, #f5f5f5)",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: 220,
              overflow: "auto",
              fontSize: 11,
              lineHeight: 1.5,
            }}
          >
            {error.stack || `${error.name}: ${error.message}`}
          </pre>
        </details>
      </div>
    </div>
  );
}

export function NotesErrorBoundary({ children }: { children: ReactNode }) {
  return (
    <NotesBoundary
      fallback={(error, reset) => (
        <NotesCrashFallback error={error} onReset={reset} />
      )}
    >
      {children}
    </NotesBoundary>
  );
}
