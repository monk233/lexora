import { describe, expect, it } from "vitest";

import { createQuickState, quickReducer } from "./state";

describe("quicktranslate state reducer", () => {
  it("moves through start → chunk → done and stores elapsed", () => {
    let state = createQuickState();
    state = quickReducer(state, { type: "source", value: "Hello" });
    state = quickReducer(state, { type: "start" });
    expect(state.translating).toBe(true);
    expect(state.raw).toBe("");
    state = quickReducer(state, { type: "chunk", text: "你" });
    state = quickReducer(state, { type: "chunk", text: "好" });
    expect(state.raw).toBe("你好");
    state = quickReducer(state, { type: "done", elapsedMs: 842.4 });
    expect(state.translating).toBe(false);
    expect(state.elapsedMs).toBe(842);
    expect(state.raw).toBe("你好");
  });

  it("ignores late chunks, done and fail when not translating", () => {
    let state = createQuickState();
    state = quickReducer(state, { type: "chunk", text: "late" });
    expect(state.raw).toBe("");
    const done = quickReducer(state, { type: "done", elapsedMs: 100 });
    expect(done).toBe(state);
    const failed = quickReducer(state, {
      type: "fail",
      error: { message: "x", hint: "" },
    });
    expect(failed).toBe(state);
  });

  it("keeps partial output when stopped and ignores later events", () => {
    let state = createQuickState();
    state = quickReducer(state, { type: "start" });
    state = quickReducer(state, { type: "chunk", text: "partial" });
    state = quickReducer(state, { type: "stop" });
    expect(state.translating).toBe(false);
    expect(state.raw).toBe("partial");
    expect(state.elapsedMs).toBeNull();
    const afterChunk = quickReducer(state, { type: "chunk", text: " late" });
    expect(afterChunk).toBe(state);
    const afterDone = quickReducer(state, { type: "done", elapsedMs: 900 });
    expect(afterDone).toBe(state);
  });

  it("adopts a finished translation as the next source on swap", () => {
    let state = createQuickState();
    state = quickReducer(state, { type: "source", value: "Hello" });
    state = quickReducer(state, { type: "start" });
    state = quickReducer(state, { type: "chunk", text: "你好" });
    state = quickReducer(state, { type: "done", elapsedMs: 100 });
    state = quickReducer(state, { type: "adopt-result" });
    expect(state.source).toBe("你好");
    expect(state.raw).toBe("");
    expect(state.elapsedMs).toBeNull();
  });

  it("backfills history, closes the drawer and clears errors", () => {
    let state = createQuickState();
    state = quickReducer(state, { type: "history-open" });
    state = quickReducer(state, { type: "history-query", value: "x" });
    state = quickReducer(state, { type: "fail", error: { message: "err", hint: "h" } });
    state = quickReducer(state, {
      type: "backfill",
      entry: { id: "1", source: "  Hello  ", target: "你好", elapsedMs: 800.6 },
    });
    expect(state.source).toBe("Hello");
    expect(state.raw).toBe("你好");
    expect(state.elapsedMs).toBe(801);
    expect(state.error).toBeNull();
    expect(state.historyOpen).toBe(false);
    expect(state.historyClearArmed).toBe(false);
  });

  it("clears input, result and errors", () => {
    let state = createQuickState();
    state = quickReducer(state, { type: "source", value: "abc" });
    state = quickReducer(state, { type: "start" });
    state = quickReducer(state, { type: "chunk", text: "xyz" });
    state = quickReducer(state, { type: "clear" });
    expect(state.source).toBe("");
    expect(state.raw).toBe("");
    expect(state.translating).toBe(false);
    expect(state.error).toBeNull();
  });
});
