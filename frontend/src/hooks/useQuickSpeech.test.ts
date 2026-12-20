import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { translate } from "@/lib/i18n";

import { pickQuickVoice, useQuickSpeech } from "./useQuickSpeech";

class FakeUtterance {
  static instances: FakeUtterance[] = [];
  text: string;
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  __lxCancelled?: boolean;

  constructor(text: string) {
    this.text = text;
    FakeUtterance.instances.push(this);
  }
}

const voices = [
  { lang: "en-US", name: "English" } as SpeechSynthesisVoice,
  { lang: "zh-CN", name: "Chinese" } as SpeechSynthesisVoice,
];

const tZh = (key: string, params?: Record<string, unknown>) => translate("zh", key, params || {});
const originalSynthesis = Object.getOwnPropertyDescriptor(window, "speechSynthesis");
const originalUtterance = Object.getOwnPropertyDescriptor(window, "SpeechSynthesisUtterance");

let speak: ReturnType<typeof vi.fn>;
let cancel: ReturnType<typeof vi.fn>;

beforeEach(() => {
  FakeUtterance.instances = [];
  speak = vi.fn();
  cancel = vi.fn();
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      getVoices: () => voices,
      speak,
      cancel,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  Object.defineProperty(window, "SpeechSynthesisUtterance", {
    configurable: true,
    value: FakeUtterance,
  });
});

afterEach(() => {
  if (originalSynthesis) Object.defineProperty(window, "speechSynthesis", originalSynthesis);
  if (originalUtterance) {
    Object.defineProperty(window, "SpeechSynthesisUtterance", originalUtterance);
  }
});

describe("useQuickSpeech", () => {
  it("prefers a Chinese or English voice by script and falls back to the first", () => {
    expect(pickQuickVoice(voices, "你好世界")?.lang).toBe("zh-CN");
    expect(pickQuickVoice(voices, "Hello world")?.lang).toBe("en-US");
    expect(pickQuickVoice([{ lang: "fr-FR", name: "French" } as SpeechSynthesisVoice], "Hello")?.lang).toBe(
      "fr-FR"
    );
    expect(pickQuickVoice([], "Hello")).toBeNull();
  });

  it("speaks the Markdown plain text and toggles to a silent stop", async () => {
    const toast = vi.fn();
    const { result, unmount } = renderHook(() => useQuickSpeech(toast, () => tZh));
    expect(result.current.speaking).toBe(false);
    act(() => result.current.toggleSpeakResult("**Hello** *world*"));
    await waitFor(() => expect(speak).toHaveBeenCalledTimes(1));
    const utterance = FakeUtterance.instances[0];
    expect(utterance.text).toBe("Hello world");
    expect(utterance.lang).toBe("en-US");
    expect(utterance.voice).toBe(voices[0]);
    expect(result.current.speaking).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);

    act(() => result.current.toggleSpeakResult("**Hello** *world*"));
    expect(result.current.speaking).toBe(false);
    expect(utterance.__lxCancelled).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(toast).not.toHaveBeenCalled();

    act(() => utterance.onend?.());
    expect(result.current.speaking).toBe(false);
    unmount();
  });

  it("reports a genuine utterance error and stays quiet after cancel", async () => {
    const toast = vi.fn();
    const { result, unmount } = renderHook(() => useQuickSpeech(toast, () => tZh));
    act(() => result.current.toggleSpeakResult("Hello"));
    await waitFor(() => expect(FakeUtterance.instances).toHaveLength(1));
    const utterance = FakeUtterance.instances[0];
    act(() => {
      result.current.toggleSpeakResult("Hello");
      utterance.onerror?.({ error: "interrupted" });
    });
    expect(toast).not.toHaveBeenCalled();

    act(() => result.current.toggleSpeakResult("Hello"));
    await waitFor(() => expect(FakeUtterance.instances).toHaveLength(2));
    act(() => FakeUtterance.instances[1].onerror?.({ error: "synthesis-failed" }));
    expect(toast).toHaveBeenCalledWith("朗读失败，请检查 Windows 的语音设置", "error");
    expect(result.current.speaking).toBe(false);
    unmount();
  });

  it("rejects empty text without touching speechSynthesis", () => {
    const toast = vi.fn();
    const { result } = renderHook(() => useQuickSpeech(toast, () => tZh));
    act(() => result.current.toggleSpeakResult("   "));
    expect(toast).toHaveBeenCalledWith("没有可朗读的文本", "error");
    expect(speak).not.toHaveBeenCalled();
  });

  it("plays DeepSeek TTS through a Blob URL and falls back to system speech on playback failure", async () => {
    const toast = vi.fn();
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_state") {
        return {
          state: { settings: { tools: { deepseek: { tts: { enabled: true, voiceId: "tide" } } } } },
        };
      }
      if (command === "tools_tts") {
        return { ok: true, audioBase64: "UklGRg==", mime: "audio/wav" };
      }
      return {};
    });
    const originalTauri = (window as unknown as { __TAURI__?: unknown }).__TAURI__;
    const originalAudio = globalThis.Audio;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    let playShouldFail = false;
    class FakeAudio {
      src: string;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      pause = vi.fn();
      constructor(src: string) {
        this.src = src;
      }
      play(): Promise<void> {
        return playShouldFail ? Promise.reject(new Error("blocked")) : Promise.resolve();
      }
    }
    const created: FakeAudio[] = [];
    class TrackedAudio extends FakeAudio {
      constructor(src: string) {
        super(src);
        created.push(this);
      }
    }
    (window as unknown as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke } };
    globalThis.Audio = TrackedAudio as unknown as typeof Audio;
    URL.createObjectURL = vi.fn(() => "blob:speech");
    URL.revokeObjectURL = vi.fn();
    const { result, unmount } = renderHook(() => useQuickSpeech(toast, () => tZh));
    try {
      act(() => result.current.toggleSpeakResult("**Hello** *world*"));
      await waitFor(() =>
        expect(invoke).toHaveBeenCalledWith("tools_tts", { text: "Hello world", voiceId: "tide" })
      );
      await waitFor(() => expect(result.current.speaking).toBe(true));
      expect(created[0]?.src).toBe("blob:speech");
      expect(speak).not.toHaveBeenCalled();

      act(() => result.current.toggleSpeakResult("Hello world"));
      expect(result.current.speaking).toBe(false);
      expect(created[0]?.pause).toHaveBeenCalled();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:speech");

      playShouldFail = true;
      act(() => result.current.toggleSpeakResult("Fallback text"));
      await waitFor(() => expect(speak).toHaveBeenCalledTimes(1));
      expect(FakeUtterance.instances.at(-1)?.text).toBe("Fallback text");
      expect(result.current.speaking).toBe(true);
    } finally {
      unmount();
      globalThis.Audio = originalAudio;
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      if (originalTauri === undefined) {
        delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
      } else {
        (window as unknown as { __TAURI__?: unknown }).__TAURI__ = originalTauri;
      }
    }
  });
});
