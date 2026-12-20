import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PickerController } from "@/lib/picker/controller";

import { pickPickerVoice, usePickerSpeech } from "./usePickerSpeech";

class FakeUtterance {
  text: string;
  voice: SpeechSynthesisVoice | null = null;
  lang = "";
  rate = 1;
  onend: (() => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

interface SynthHarness {
  spoken: FakeUtterance[];
  cancel: ReturnType<typeof vi.fn>;
  speak: ReturnType<typeof vi.fn>;
  getVoices: ReturnType<typeof vi.fn>;
}

function installSynth(voices: Array<{ lang: string; name?: string }>): SynthHarness {
  const harness: SynthHarness = {
    spoken: [],
    cancel: vi.fn(),
    speak: vi.fn((utterance: FakeUtterance) => {
      harness.spoken.push(utterance);
    }),
    getVoices: vi.fn(() => voices as unknown as SpeechSynthesisVoice[]),
  };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: harness });
  Object.defineProperty(window, "SpeechSynthesisUtterance", {
    configurable: true,
    value: FakeUtterance,
  });
  return harness;
}

function fakeController() {
  const toast = vi.fn();
  const controller = {
    tKey: (key: string) => key,
    showToast: toast,
  } as unknown as PickerController;
  return { controller, toast };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as unknown as { speechSynthesis?: unknown }).speechSynthesis;
  delete (window as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
});

describe("usePickerSpeech", () => {
  it("prefers Chinese/English voices by text and recovers after utterance end", async () => {
    const synth = installSynth([{ lang: "en-US", name: "en" }, { lang: "zh-CN", name: "zh" }]);
    const { controller } = fakeController();
    const { result } = renderHook(() => usePickerSpeech(controller));
    await act(async () => {
      result.current.speak("你好世界");
    });
    expect(synth.speak).toHaveBeenCalledTimes(1);
    const utterance = synth.spoken[0];
    expect(utterance.text).toBe("你好世界");
    expect(utterance.voice?.lang).toBe("zh-CN");
    expect(utterance.lang).toBe("zh-CN");
    expect(utterance.rate).toBe(1);
    expect(result.current.speaking).toBe(true);

    act(() => {
      utterance.onend?.();
    });
    expect(result.current.speaking).toBe(false);
    expect(pickPickerVoice([{ lang: "en-US" } as SpeechSynthesisVoice], "hello")?.lang).toBe("en-US");
  });

  it("a second click stops speech silently and ignores cancelled/interrupted errors", async () => {
    const synth = installSynth([{ lang: "zh-CN" }]);
    const { controller, toast } = fakeController();
    const { result } = renderHook(() => usePickerSpeech(controller));
    await act(async () => {
      result.current.speak("朗读文本");
    });
    const utterance = synth.spoken[0];
    await act(async () => {
      result.current.speak("朗读文本");
    });
    expect(synth.cancel).toHaveBeenCalled();
    expect(result.current.speaking).toBe(false);
    // A late error from the intentionally cancelled utterance stays silent.
    act(() => {
      utterance.onerror?.({ error: "interrupted" });
      utterance.onerror?.({ error: "canceled" });
    });
    expect(toast).not.toHaveBeenCalled();
    // A genuine failure of the current utterance surfaces the speech-failed toast.
    await act(async () => {
      result.current.speak("另一段");
    });
    const second = synth.spoken[1];
    act(() => {
      second.onerror?.({ error: "synthesis-failed" });
    });
    expect(toast).toHaveBeenLastCalledWith("picker.toast.speechFailed");
    expect(result.current.speaking).toBe(false);
  });

  it("toasts for empty text, missing voices and an unsupported speech API", async () => {
    const { controller, toast } = fakeController();
    const { result, unmount } = renderHook(() => usePickerSpeech(controller));
    await act(async () => {
      result.current.speak("   ");
    });
    expect(toast).toHaveBeenLastCalledWith("picker.toast.noSpeechText");
    unmount();

    installSynth([]);
    const emptyVoices = renderHook(() => usePickerSpeech(controller));
    await act(async () => {
      emptyVoices.result.current.speak("text");
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(toast).toHaveBeenLastCalledWith("picker.toast.noVoice");
    emptyVoices.unmount();

    delete (window as unknown as { speechSynthesis?: unknown }).speechSynthesis;
    const unsupported = renderHook(() => usePickerSpeech(controller));
    await act(async () => {
      unsupported.result.current.speak("text");
    });
    expect(toast).toHaveBeenLastCalledWith("picker.toast.noVoice");
    unsupported.unmount();
  });

  it("waits for voiceschanged (up to 900ms) when voices are populated asynchronously", async () => {
    const listeners: Array<() => void> = [];
    let voices: Array<{ lang: string }> = [];
    const synth = {
      spoken: [] as FakeUtterance[],
      cancel: vi.fn(),
      speak: vi.fn((u: FakeUtterance) => synth.spoken.push(u)),
      getVoices: vi.fn(() => voices),
      addEventListener: vi.fn((name: string, callback: () => void) => {
        if (name === "voiceschanged") listeners.push(callback);
      }),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synth });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: FakeUtterance });
    const { controller } = fakeController();
    const { result } = renderHook(() => usePickerSpeech(controller));
    await act(async () => {
      result.current.speak("hello");
    });
    // The equalizer must start on click, not after the system voice list loads.
    expect(result.current.speaking).toBe(true);
    expect(synth.speak).not.toHaveBeenCalled();
    voices = [{ lang: "en-US" }];
    await act(async () => {
      for (const listener of listeners) listener();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(synth.spoken[0].voice?.lang).toBe("en-US");
  });
});
