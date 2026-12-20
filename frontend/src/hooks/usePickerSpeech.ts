/* System-voice speech for the picker (ported from web/picker.js:2960-3123).
 *
 * Only window.speechSynthesis is used (Windows system voices). An intentional
 * stop (second click, closing the panel, hiding, a new selection) stays fully
 * silent: cancelled utterances report `interrupted`/`canceled` and must never
 * surface as a failure toast.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { PickerController } from "@/lib/picker/controller";
import {
  getToolsTtsConfig,
  synthesizeSpeech,
  type SynthesizedSpeech,
} from "@/lib/speech/tts";

type CancellableUtterance = SpeechSynthesisUtterance & { __lxCancelled?: boolean };

function waitForVoices(synth: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
  const existing = synth.getVoices?.() || [];
  if (existing.length) return Promise.resolve(existing);
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        synth.removeEventListener("voiceschanged", finish);
      } catch {
        /* ignore */
      }
      try {
        resolve(synth.getVoices?.() || []);
      } catch {
        resolve([]);
      }
    };
    const timer = window.setTimeout(finish, 900);
    try {
      synth.addEventListener("voiceschanged", finish);
    } catch {
      synth.onvoiceschanged = finish;
    }
  });
}

/** Chinese text prefers a zh voice, otherwise English, then the first voice. */
export function pickPickerVoice(
  voices: SpeechSynthesisVoice[],
  text: string
): SpeechSynthesisVoice | null {
  const wantsChinese = /[\u4e00-\u9fff]/.test(text);
  const preferred = voices.filter((voice) => {
    const lang = String(voice.lang || "").toLowerCase();
    return wantsChinese ? lang.indexOf("zh") === 0 : lang.indexOf("en") === 0;
  });
  return preferred[0] || voices[0] || null;
}

export interface PickerSpeech {
  speaking: boolean;
  speak: (text: string) => void;
  stop: () => void;
}

export function usePickerSpeech(controller: PickerController): PickerSpeech {
  const [speaking, setSpeaking] = useState(false);
  const utteranceRef = useRef<CancellableUtterance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<SynthesizedSpeech | null>(null);
  const speakingRef = useRef(false);
  const loadingRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const mountedRef = useRef(true);

  const setSpeakingBoth = useCallback((value: boolean) => {
    speakingRef.current = value;
    if (mountedRef.current) setSpeaking(value);
  }, []);

  const clearSpeechState = useCallback(
    (utterance: CancellableUtterance) => {
      if (utteranceRef.current !== utterance) return;
      utteranceRef.current = null;
      if (speakingRef.current) setSpeakingBoth(false);
    },
    [setSpeakingBoth]
  );

  /* Intentional stop: silent UI recovery; cancelled utterances never toast. */
  const stop = useCallback(() => {
    const utterance = utteranceRef.current;
    if (utterance) utterance.__lxCancelled = true;
    utteranceRef.current = null;
    cancelRequestedRef.current = true;
    const synth = window.speechSynthesis;
    if (synth) {
      try {
        synth.cancel();
      } catch {
        /* ignore */
      }
    }
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    audioUrlRef.current?.revoke();
    audioUrlRef.current = null;
    if (speakingRef.current) setSpeakingBoth(false);
  }, [setSpeakingBoth]);

  const speak = useCallback(
    (rawText: string) => {
      const value = String(rawText == null ? "" : rawText).trim();
      const t = (key: string) => controller.tKey(key);
      if (!value) {
        controller.showToast(t("picker.toast.noSpeechText"));
        return;
      }
      if (speakingRef.current) {
        stop();
        return;
      }
      if (loadingRef.current) return;
      // Switch the icon to its live equalizer immediately; TTS synthesis and
      // system-voice enumeration can take hundreds of milliseconds.
      cancelRequestedRef.current = false;
      setSpeakingBoth(true);

      const startSystem = () => {
        const synthNow = window.speechSynthesis;
        if (!synthNow || typeof window.SpeechSynthesisUtterance !== "function") {
          setSpeakingBoth(false);
          controller.showToast(t("picker.toast.noVoice"));
          return;
        }
        loadingRef.current = true;
        void waitForVoices(synthNow).then((voices) => {
        loadingRef.current = false;
        if (!mountedRef.current || cancelRequestedRef.current) return;
        if (!voices || !voices.length) {
          setSpeakingBoth(false);
          controller.showToast(controller.tKey("picker.toast.noVoice"));
          return;
        }
        const utterance = new window.SpeechSynthesisUtterance(value) as CancellableUtterance;
        const voice = pickPickerVoice(voices, value);
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang || "zh-CN";
        }
        utterance.rate = 1.0;
        utterance.onend = () => clearSpeechState(utterance);
        utterance.onerror = (event) => {
          const wasCurrent = utteranceRef.current === utterance;
          const eventError = String((event as { error?: unknown } | undefined)?.error || "");
          const cancelled =
            !!utterance.__lxCancelled ||
            cancelRequestedRef.current ||
            eventError === "interrupted" ||
            eventError === "canceled" ||
            eventError === "cancelled";
          clearSpeechState(utterance);
          // A user stop or a replaced utterance ends silently; only a genuine
          // failure of the utterance we started is worth reporting.
          if (wasCurrent && !cancelled) {
            controller.showToast(controller.tKey("picker.toast.speechFailed"));
          }
        };
        cancelRequestedRef.current = false;
        utteranceRef.current = utterance;
        setSpeakingBoth(true);
        try {
          synthNow.cancel();
          synthNow.speak(utterance);
        } catch {
          clearSpeechState(utterance);
          controller.showToast(controller.tKey("picker.toast.speechFailed"));
        }
      });
      };

      const hasTauri = typeof window.__TAURI__?.core?.invoke === "function";
      if (hasTauri) {
        loadingRef.current = true;
        cancelRequestedRef.current = false;
        void (async () => {
          try {
            const cfg = await getToolsTtsConfig();
            if (cfg?.enabled) {
              const audioUrl = await synthesizeSpeech(value, cfg.voiceId);
              if (!mountedRef.current || cancelRequestedRef.current) {
                loadingRef.current = false;
                audioUrl?.revoke();
                return;
              }
              if (audioUrl) {
                loadingRef.current = false;
                audioUrlRef.current?.revoke();
                audioUrlRef.current = audioUrl;
                const audio = new Audio(audioUrl.url);
                audioRef.current = audio;
                const finish = () => {
                  if (audioRef.current === audio) audioRef.current = null;
                  if (audioUrlRef.current === audioUrl) {
                    audioUrlRef.current = null;
                    audioUrl.revoke();
                  }
                  setSpeakingBoth(false);
                };
                audio.onended = finish;
                audio.onerror = () => {
                  finish();
                  if (mountedRef.current && !cancelRequestedRef.current) startSystem();
                };
                setSpeakingBoth(true);
                try {
                  await audio.play();
                } catch {
                  finish();
                  if (mountedRef.current && !cancelRequestedRef.current) startSystem();
                }
                return;
              }
            }
          } catch {
            /* fall back to the system voice */
          }
          loadingRef.current = false;
          if (mountedRef.current && !cancelRequestedRef.current) startSystem();
        })();
        return;
      }
      startSystem();
    },
    [clearSpeechState, controller, setSpeakingBoth, stop]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const utterance = utteranceRef.current;
      if (utterance) utterance.__lxCancelled = true;
      utteranceRef.current = null;
      cancelRequestedRef.current = true;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
        audioRef.current = null;
      }
      audioUrlRef.current?.revoke();
      audioUrlRef.current = null;
      try {
        window.speechSynthesis?.cancel();
      } catch {
        /* ignore */
      }
    };
  }, []);

  return { speaking, speak, stop };
}
