import { useCallback, useEffect, useRef, useState } from "react";

import { markdownToPlain } from "@/lib/markdown";
import {
  getToolsTtsConfig,
  synthesizeSpeech,
  type SynthesizedSpeech,
} from "@/lib/speech/tts";

export type ToastTone = "info" | "success" | "error";
export type ToastFn = (message: string, tone?: ToastTone) => void;
type Translate = (key: string, params?: Record<string, string | number>) => string;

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
export function pickQuickVoice(
  voices: SpeechSynthesisVoice[],
  text: string
): SpeechSynthesisVoice | null {
  const wantsChinese = /[\u4e00-\u9fff]/.test(text);
  const preferred = voices.filter((voice) => {
    const lang = String(voice.lang || "").toLowerCase();
    return wantsChinese ? lang.startsWith("zh") : lang.startsWith("en");
  });
  return preferred[0] || voices[0] || null;
}

export function useQuickSpeech(toast: ToastFn, getT: () => Translate) {
  const [speaking, setSpeaking] = useState(false);
  const utteranceRef = useRef<CancellableUtterance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<SynthesizedSpeech | null>(null);
  const speakingRef = useRef(false);
  const loadingRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const mountedRef = useRef(true);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const tRef = useRef(getT);
  tRef.current = getT;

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
      const value = String(rawText || "").trim();
      const t = tRef.current();
      if (!value) {
        toastRef.current(t("quick.toast.noText"), "error");
        return;
      }
      if (speakingRef.current) {
        stop();
        return;
      }
      if (loadingRef.current) return;
      cancelRequestedRef.current = false;
      // Show the live equalizer immediately; synthesis/voice lookup is async.
      setSpeakingBoth(true);
      const startSystem = () => {
        const synthNow = window.speechSynthesis;
        if (!synthNow || typeof window.SpeechSynthesisUtterance !== "function") {
          loadingRef.current = false;
          setSpeakingBoth(false);
          toastRef.current(tRef.current()("quick.toast.noVoice"), "error");
          return;
        }
        loadingRef.current = true;
        void waitForVoices(synthNow).then((voices) => {
          loadingRef.current = false;
          if (!mountedRef.current || cancelRequestedRef.current) return;
          const currentT = tRef.current();
          if (!voices.length) {
            setSpeakingBoth(false);
            toastRef.current(currentT("quick.toast.noVoice"), "error");
            return;
          }
          const utterance = new window.SpeechSynthesisUtterance(value) as CancellableUtterance;
          const voice = pickQuickVoice(voices, value);
          if (voice) {
            utterance.voice = voice;
            utterance.lang = voice.lang || "zh-CN";
          }
          utterance.rate = 1.0;
          utterance.onend = () => clearSpeechState(utterance);
          utterance.onerror = (event) => {
            const wasCurrent = utteranceRef.current === utterance;
            const cancelled =
              !!utterance.__lxCancelled ||
              cancelRequestedRef.current ||
              ["interrupted", "canceled", "cancelled"].includes(String(event?.error || ""));
            clearSpeechState(utterance);
            if (wasCurrent && !cancelled) {
              toastRef.current(tRef.current()("quick.toast.speechFailed"), "error");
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
            toastRef.current(currentT("quick.toast.speechFailed"), "error");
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
              const speech = await synthesizeSpeech(value, cfg.voiceId);
              if (!mountedRef.current || cancelRequestedRef.current) {
                loadingRef.current = false;
                speech?.revoke();
                return;
              }
              if (speech) {
                loadingRef.current = false;
                audioUrlRef.current?.revoke();
                audioUrlRef.current = speech;
                const audio = new Audio(speech.url);
                audioRef.current = audio;
                const finish = () => {
                  if (audioRef.current === audio) audioRef.current = null;
                  if (audioUrlRef.current === speech) {
                    audioUrlRef.current = null;
                    speech.revoke();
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
    [clearSpeechState, setSpeakingBoth, stop]
  );

  const toggleSpeakResult = useCallback(
    (markdown: string) => {
      const value = String(markdown || "").trim();
      const t = tRef.current();
      if (!value) {
        toastRef.current(t("quick.toast.noText"), "error");
        return;
      }
      if (speakingRef.current) {
        stop();
        return;
      }
      speak(markdownToPlain(value));
    },
    [speak, stop]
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
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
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

  return { speaking, toggleSpeakResult, speak, stop };
}
