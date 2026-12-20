/* DeepSeek TTS bridge used by chat and picker read-aloud. Falls back to system
 * speech when tools are unavailable, disabled, or the request fails. */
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
      settings?: { tools?: { deepseek?: { tts?: { enabled?: boolean; voiceId?: string } } } };
    };
    const tts = state?.settings?.tools?.deepseek?.tts;
    if (!tts || typeof tts.enabled !== "boolean") return null;
    return {
      enabled: tts.enabled,
      voiceId: tts.voiceId === "tide" ? "tide" : "stella",
    };
  } catch {
    return null;
  }
}

/** Returns a playable data URL, or null when TTS is unavailable/failed. */
export async function synthesizeSpeech(
  text: string,
  voiceId: string
): Promise<string | null> {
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
      return `data:${result.mime || "audio/wav"};base64,${result.audioBase64}`;
    }
    return null;
  } catch {
    return null;
  }
}
