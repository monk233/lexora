import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createFakeRecordApi,
  flushMicrotasks,
  type FakeRecordHarness,
} from "@/test/record-test-utils";

import { RecordSelectWindow } from "./RecordSelectWindow";

async function mount(harness: FakeRecordHarness) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<RecordSelectWindow api={harness.api} initialLocale="zh" />);
    await flushMicrotasks();
  });
  return result;
}

async function ready() {
  await waitFor(() =>
    expect(screen.getByTestId("record-select-layer")).toHaveAttribute("data-ready", "true")
  );
}

async function drag(fromX: number, fromY: number, toX: number, toY: number) {
  fireEvent.mouseDown(screen.getByTestId("record-select-layer"), {
    button: 0,
    clientX: fromX,
    clientY: fromY,
  });
  await act(async () => {
    fireEvent.mouseMove(window, { clientX: toX, clientY: toY });
    await flushMicrotasks();
  });
  await act(async () => {
    fireEvent.mouseUp(window, { clientX: toX, clientY: toY });
    await flushMicrotasks();
  });
}

afterEach(() => {
  cleanup();
});

describe("RecordSelectWindow", () => {
  it("maps a dragged selection from local CSS pixels to global physical pixels", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await ready();

    expect(document.title).toBe("Lexora 选择录制区域");
    expect(harness.api.regionContext).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("record-select-layer")).toHaveAttribute("data-selected", "false");
    expect(screen.queryByTestId("record-select-confirm")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-select-cancel")).not.toBeInTheDocument();
    expect(
      screen.queryByText("点击窗口吸附 · 拖动自由框选 · Enter 确认 · Esc 取消")
    ).not.toBeInTheDocument();
    expect(document.querySelector(".rsel-hint")).toBeNull();
    expect(screen.queryByTestId("record-select-size")).not.toBeInTheDocument();

    await drag(100, 50, 300, 200);
    expect(screen.getByTestId("record-select-layer")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("record-select-box")).toBeInTheDocument();
    // 200 × 150 CSS px at scaleFactor 2 → 400 × 300 physical px.
    expect(screen.getByTestId("record-select-size")).toHaveTextContent("400 × 300");
    const confirm = screen.getByTestId("record-select-confirm");
    expect(confirm).not.toBeDisabled();
    // Icon-only action bar: accessible names remain, visible text is gone.
    expect(confirm).toHaveTextContent("");
    expect(confirm).toHaveAccessibleName("录制此区域");
    expect(screen.getByTestId("record-select-cancel")).toHaveTextContent("");
    expect(screen.getByTestId("record-select-cancel")).toHaveAccessibleName("取消");
    const actionBar = screen.getByTestId("record-select-actions");
    // Anchored to the selection's bottom-right (local 300,200) with an 8px gap below.
    expect(actionBar).toHaveStyle({ left: "300px", top: "208px" });

    await act(async () => {
      fireEvent.click(confirm);
      await flushMicrotasks();
    });
    expect(harness.api.regionResult).toHaveBeenCalledTimes(1);
    // origin (1920, 0) + local (100, 50) × dpr 2 = (2120, 100).
    expect(harness.api.regionResult).toHaveBeenCalledWith({
      x: 2120,
      y: 100,
      width: 400,
      height: 300,
    });
    expect(screen.getByTestId("record-select-confirm")).toBeDisabled();
  });

  it("moves an existing selection by dragging inside it and keeps the icon bar at its bottom-right", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await ready();
    await drag(100, 50, 300, 200);
    expect(screen.getByTestId("record-select-actions")).toHaveStyle({ left: "300px", top: "208px" });

    fireEvent.mouseDown(screen.getByTestId("record-select-layer"), {
      button: 0,
      clientX: 150,
      clientY: 100,
    });
    expect(screen.queryByTestId("record-select-actions")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.mouseMove(window, { clientX: 190, clientY: 130 });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-select-box")).toHaveStyle({ left: "140px", top: "80px" });
    await act(async () => {
      fireEvent.mouseUp(window, { clientX: 190, clientY: 130 });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-select-size")).toHaveTextContent("400 × 300");
    expect(screen.getByTestId("record-select-actions")).toHaveStyle({ left: "340px", top: "238px" });
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-select-confirm"));
      await flushMicrotasks();
    });
    expect(harness.api.regionResult).toHaveBeenCalledWith({
      x: 2200,
      y: 160,
      width: 400,
      height: 300,
    });
  });

  it("resizes the selection from corner and edge handles and keeps the action bar attached", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await ready();
    await drag(100, 50, 300, 200);

    // Bottom-right handle: grows the rectangle by 50×40 CSS px.
    fireEvent.mouseDown(screen.getByTestId("record-select-handle-se"), {
      button: 0,
      clientX: 300,
      clientY: 200,
    });
    expect(screen.queryByTestId("record-select-handle-se")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.mouseMove(window, { clientX: 350, clientY: 240 });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-select-box")).toHaveStyle({
      left: "100px",
      top: "50px",
      width: "250px",
      height: "190px",
    });
    await act(async () => {
      fireEvent.mouseUp(window, { clientX: 350, clientY: 240 });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-select-size")).toHaveTextContent("500 × 380");
    expect(screen.getByTestId("record-select-actions")).toHaveStyle({ left: "350px", top: "248px" });

    // Top-left handle: moves the origin by -20/-10 while keeping the fixed bottom-right.
    fireEvent.mouseDown(screen.getByTestId("record-select-handle-nw"), {
      button: 0,
      clientX: 100,
      clientY: 50,
    });
    await act(async () => {
      fireEvent.mouseMove(window, { clientX: 80, clientY: 40 });
      await flushMicrotasks();
    });
    await act(async () => {
      fireEvent.mouseUp(window, { clientX: 80, clientY: 40 });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-select-box")).toHaveStyle({
      left: "80px",
      top: "40px",
      width: "270px",
      height: "200px",
    });
    expect(screen.getByTestId("record-select-actions")).toHaveStyle({ left: "350px", top: "248px" });
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-select-confirm"));
      await flushMicrotasks();
    });
    expect(harness.api.regionResult).toHaveBeenCalledWith({
      x: 2080,
      y: 80,
      width: 540,
      height: 400,
    });
  });

  it("highlights the window under the pointer and snaps the selection on click", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.regionHover).mockResolvedValue({
      ok: true,
      rect: { x: 2000, y: 100, width: 400, height: 300 },
    });
    await mount(harness);
    await ready();

    await act(async () => {
      fireEvent.mouseMove(window, { clientX: 140, clientY: 100 });
      await new Promise((resolve) => setTimeout(resolve, 70));
      await flushMicrotasks();
    });
    const hover = await screen.findByTestId("record-select-hover");
    // Physical (2000,100) minus origin (1920,0), divided by dpr 2 → local (40,50,200,150).
    expect(hover).toHaveStyle({ left: "40px", top: "50px", width: "200px", height: "150px" });
    expect(hover).toHaveTextContent("400 × 300");
    expect(harness.api.regionHover).toHaveBeenCalledWith(2200, 200);

    // A click (no drag) adopts the snapped window rectangle.
    await act(async () => {
      fireEvent.mouseDown(screen.getByTestId("record-select-layer"), {
        button: 0,
        clientX: 140,
        clientY: 100,
      });
      fireEvent.mouseUp(window, { clientX: 140, clientY: 100 });
      await flushMicrotasks();
    });
    expect(screen.queryByTestId("record-select-hover")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-select-size")).toHaveTextContent("400 × 300");
    expect(screen.getByTestId("record-select-confirm")).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-select-confirm"));
      await flushMicrotasks();
    });
    expect(harness.api.regionResult).toHaveBeenCalledWith({
      x: 2000,
      y: 100,
      width: 400,
      height: 300,
    });
  });

  it("draws only the crop rectangle while free-dragging (no crosshair guides)", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await ready();
    fireEvent.mouseDown(screen.getByTestId("record-select-layer"), {
      button: 0,
      clientX: 100,
      clientY: 50,
    });
    await act(async () => {
      fireEvent.mouseMove(window, { clientX: 260, clientY: 190 });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-select-box")).toBeInTheDocument();
    expect(document.querySelector(".rsel-cross-v, .rsel-cross-h")).toBeNull();
    await act(async () => {
      fireEvent.mouseUp(window, { clientX: 260, clientY: 190 });
      await flushMicrotasks();
    });
  });

  it("normalizes reverse drags, confirms with Enter and cancels with the button or Escape", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await ready();

    await drag(300, 200, 100, 50);
    expect(screen.getByTestId("record-select-size")).toHaveTextContent("400 × 300");
    await act(async () => {
      fireEvent.keyDown(window, { key: "Enter", code: "Enter" });
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(harness.api.regionResult).toHaveBeenCalledWith({
        x: 2120,
        y: 100,
        width: 400,
        height: 300,
      })
    );
    expect(harness.api.regionResult).toHaveBeenCalledTimes(1);
    cleanup();

    const second = createFakeRecordApi();
    await mount(second);
    await ready();
    await drag(100, 50, 300, 200);
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-select-cancel"));
      await flushMicrotasks();
    });
    expect(second.api.regionCancel).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
      await flushMicrotasks();
    });
    expect(second.api.regionCancel).toHaveBeenCalledTimes(2);
    await act(async () => {
      fireEvent.keyDown(window, { key: "Esc", code: "Escape" });
      await flushMicrotasks();
    });
    expect(second.api.regionCancel).toHaveBeenCalledTimes(3);
    expect(second.api.regionResult).not.toHaveBeenCalled();
  });

  it("rejects selections smaller than 64 physical pixels and clears the error on a valid drag", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await ready();

    // 20 × 20 CSS px at dpr 2 → 40 × 40 physical px (below the 64 px minimum).
    await drag(100, 50, 120, 70);
    expect(screen.getByTestId("record-select-confirm")).toBeDisabled();
    expect(screen.getByTestId("record-select-error")).toHaveTextContent("至少需要 64 × 64");
    expect(screen.getByTestId("record-select-error")).toHaveAttribute("role", "alert");
    expect(screen.queryByTestId("record-select-size")).not.toBeInTheDocument();
    expect(harness.api.regionResult).not.toHaveBeenCalled();

    await drag(100, 50, 200, 150);
    await waitFor(() =>
      expect(screen.getByTestId("record-select-confirm")).not.toBeDisabled()
    );
    expect(screen.queryByTestId("record-select-error")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-select-size")).toHaveTextContent("200 × 200");
  });

  it("shows the context error with retry and ignores drags until the context is ready", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.regionContext)
      .mockResolvedValueOnce({ ok: false, error: "显示器信息不可用" })
      .mockResolvedValueOnce({
        ok: true,
        originX: 100,
        originY: 20,
        width: 1024,
        height: 768,
        scaleFactor: 1,
      });
    await mount(harness);

    const error = await screen.findByTestId("record-select-context-error");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toHaveTextContent("显示器信息不可用");
    expect(screen.getByTestId("record-select-layer")).toHaveAttribute("data-ready", "false");
    // Dragging is ignored before the context arrives.
    fireEvent.mouseDown(screen.getByTestId("record-select-layer"), {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.mouseMove(window, { clientX: 200, clientY: 200 });
    fireEvent.mouseUp(window, { clientX: 200, clientY: 200 });
    expect(screen.queryByTestId("record-select-confirm")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-select-retry"));
      await flushMicrotasks();
    });
    await ready();
    expect(screen.queryByTestId("record-select-context-error")).not.toBeInTheDocument();
    await drag(10, 10, 110, 110);
    await waitFor(() =>
      expect(screen.getByTestId("record-select-confirm")).not.toBeDisabled()
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-select-confirm"));
      await flushMicrotasks();
    });
    expect(harness.api.regionResult).toHaveBeenCalledWith({
      x: 110,
      y: 30,
      width: 100,
      height: 100,
    });
  });

  it("reports confirm failures inline and stays on the overlay for another attempt", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.regionResult)
      .mockResolvedValueOnce({ ok: false, error: "区域超出显示器范围" })
      .mockResolvedValueOnce({ ok: true });
    await mount(harness);
    await ready();
    await drag(100, 50, 300, 200);

    const confirm = screen.getByTestId("record-select-confirm");
    await act(async () => {
      fireEvent.click(confirm);
      await flushMicrotasks();
    });
    const error = await screen.findByTestId("record-select-error");
    expect(error).toHaveTextContent("区域超出显示器范围");
    expect(confirm).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(confirm);
      await flushMicrotasks();
    });
    await waitFor(() => expect(harness.api.regionResult).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("record-select-confirm")).toBeDisabled();
  });

  it("reloads the pending monitor context and drops stale selection when the static window is shown again", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.regionContext)
      .mockResolvedValueOnce({ ok: false, error: "当前没有进行中的区域选择。" })
      .mockResolvedValueOnce({
        ok: true,
        originX: 1920,
        originY: 0,
        width: 2560,
        height: 1440,
        scaleFactor: 2,
      })
      .mockResolvedValueOnce({
        ok: true,
        originX: 0,
        originY: 0,
        width: 1920,
        height: 1080,
        scaleFactor: 1,
      });
    await mount(harness);
    expect(await screen.findByTestId("record-select-context-error")).toBeInTheDocument();

    // The backend shows + focuses the static overlay window without an event.
    await act(async () => {
      fireEvent.focus(window);
      await flushMicrotasks();
    });
    await ready();
    expect(harness.api.regionContext).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("record-select-context-error")).not.toBeInTheDocument();

    await drag(100, 50, 300, 200);
    expect(screen.getByTestId("record-select-confirm")).not.toBeDisabled();

    // Next region pick on another display: focus again, context reloads and
    // the old selection is cleared before a new drag is accepted.
    await act(async () => {
      fireEvent.focus(window);
      await flushMicrotasks();
    });
    await ready();
    expect(harness.api.regionContext).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("record-select-layer")).toHaveAttribute("data-selected", "false");
    expect(screen.queryByTestId("record-select-confirm")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-select-size")).not.toBeInTheDocument();

    await drag(10, 10, 110, 110);
    await waitFor(() =>
      expect(screen.getByTestId("record-select-confirm")).not.toBeDisabled()
    );
    expect(screen.getByTestId("record-select-size")).toHaveTextContent("100 × 100");
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-select-confirm"));
      await flushMicrotasks();
    });
    expect(harness.api.regionResult).toHaveBeenCalledWith({
      x: 10,
      y: 10,
      width: 100,
      height: 100,
    });
  });
});
