/* System-voice speech for the picker (ported from web/picker.js:2960-3123).
 *
 * Only window.speechSynthesis is used (Windows system voices). An intentional
 * stop (second click, closing the panel, hiding, a new selection) stays fully
 * silent: cancelled utterances report `interrupted`/`canceled` and must never
 * surface as a failure toast.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { PickerController } from "@/lib/picker/controller";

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
      const synth = window.speechSynthesis;
      if (!synth || typeof window.SpeechSynthesisUtterance !== "function") {
        controller.showToast(t("picker.toast.noVoice"));
        return;
      }
      if (loadingRef.current) return;
      loadingRef.current = true;
      void waitForVoices(synth).then((voices) => {
        loadingRef.current = false;
        if (!mountedRef.current) return;
        if (!voices || !voices.length) {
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
          synth.cancel();
          synth.speak(utterance);
        } catch {
          clearSpeechState(utterance);
          controller.showToast(controller.tKey("picker.toast.speechFailed"));
        }
      });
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
      try {
        window.speechSynthesis?.cancel();
      } catch {
        /* ignore */
      }
    };
  }, []);

  return { speaking, speak, stop };
}
