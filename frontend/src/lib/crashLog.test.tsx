import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NotesErrorBoundary } from "@/components/notes/NotesErrorBoundary";
import { I18nProvider } from "@/lib/i18n";
import { addCrashBreadcrumb, installCrashLogging } from "./crashLog";

let invoke = vi.fn();

beforeEach(() => {
  invoke = vi.fn(async () => ({ ok: true }));
  (window as unknown as { __TAURI__?: unknown }).__TAURI__ = {
    core: { invoke },
  };
  installCrashLogging("notes-test");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("frontend crash capture", () => {
  it("reports uncaught errors with recent breadcrumbs", async () => {
    addCrashBreadcrumb("test.before-error", { step: 3 });
    window.dispatchEvent(
      new ErrorEvent("error", {
        error: new Error("ai render crashed"),
        message: "ai render crashed",
      })
    );
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(
        "report_frontend_crash",
        expect.objectContaining({
          payload: expect.objectContaining({
            kind: "window.error",
            window: "notes-test",
            message: "ai render crashed",
          }),
        })
      );
    });
    const call = invoke.mock.calls.find((entry) => entry[0] === "report_frontend_crash");
    expect(call).toBeTruthy();
    const payload = call![1].payload as {
      breadcrumbs: Array<{ event: string }>;
      stack?: string;
    };
    expect(payload.breadcrumbs.some((crumb) => crumb.event === "test.before-error")).toBe(true);
    expect(payload.stack).toContain("ai render crashed");
  });

  it("shows a recoverable fallback for React render crashes and reports them", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let shouldThrow = true;
    function BrokenPanel() {
      if (shouldThrow) throw new Error("editor render exploded");
      return <div>notes recovered</div>;
    }
    render(
      <I18nProvider locale="zh">
        <NotesErrorBoundary>
          <BrokenPanel />
        </NotesErrorBoundary>
      </I18nProvider>
    );
    expect(await screen.findByTestId("notes-crash-fallback")).toBeTruthy();
    expect(screen.getByText("笔记面板出了点问题")).toBeTruthy();
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(
        "report_frontend_crash",
        expect.objectContaining({
          payload: expect.objectContaining({
            kind: "react-error-boundary",
            message: "editor render exploded",
          }),
        })
      );
    });
    shouldThrow = false;
    fireEvent.click(screen.getByTestId("notes-crash-recover"));
    expect(await screen.findByText("notes recovered")).toBeTruthy();
    consoleError.mockRestore();
  });
});
