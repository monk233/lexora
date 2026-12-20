/* DeepSeek TTS bridge used by chat, picker and quick-translate read-aloud.
 * Falls back to system speech when tools are unavailable, disabled, or the
 * request fails. */
export interface ToolsTtsConfig {
  enabled: boolean;
  voiceId: string;
}

function tauriCore() {
  return typeof window !== "undefined" ? window.__TAURI__?.core : undefined;
}

export async function getToolsTtsConfig(): Promise<ToolsTtsConfig | null> {
  const core = tauriCore();
  if (typeof core?.invoke !== "function") return null;
  try {
    const result = await core.invoke<Record<string, unknown>>("get_state", {});
    const state = (result?.state ?? result) as {
      settings?: {
        tools?: {
          ttsProvider?: string;
          deepseek?: { tts?: { enabled?: boolean; voiceId?: string } };
        };
      };
    };
    const tools = state?.settings?.tools;
    const tts = tools?.deepseek?.tts;
    if (!tts || typeof tts.enabled !== "boolean") return null;
    return {
      enabled: (tools?.ttsProvider ?? "deepseek") === "deepseek" && tts.enabled,
      voiceId: tts.voiceId === "tide" ? "tide" : "stella",
    };
  } catch {
    return null;
  }
}

export interface SynthesizedSpeech {
  /** Blob URL: WebView2 can play it under the media autoplay policy reliably. */
  url: string;
  revoke: () => void;
}

/** Returns a playable Blob URL, or null when TTS is unavailable/failed. */
export async function synthesizeSpeech(
  text: string,
  voiceId: string
): Promise<SynthesizedSpeech | null> {
  const core = tauriCore();
  if (typeof core?.invoke !== "function") return null;
  try {
    const result = await core.invoke<{
      ok?: boolean;
      audioBase64?: string;
      mime?: string;
      error?: string;
    }>("tools_tts", { text, voiceId });
    if (result?.ok && result.audioBase64) {
      const binary = window.atob(result.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      const url = URL.createObjectURL(
        new Blob([bytes], { type: result.mime || "audio/wav" })
      );
      return { url, revoke: () => URL.revokeObjectURL(url) };
    }
    return null;
  } catch {
    return null;
  }
}
