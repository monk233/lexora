/* Global shortcut recorder (contract §10.4 / quick-translate §7).
 *
 * The capture-phase listener on `window` must see the combination before any
 * button, text field or page shortcut; it calls preventDefault +
 * stopPropagation first (after the IME guard), exactly like
 * `web/settings.js:1754-1798`. State machine: idle → recording → saving → idle.
 * Esc, window blur or a second click cancels without saving. A failed save
 * keeps the previous value and renders the backend error/hint inline; a
 * successful save locks the returned canonical shortcut locally until the
 * backend state broadcast arrives.
 */
import { useEffect, useRef, useState } from "react";
import { Button as RareButton } from "@rare-ui/core";

import { Button } from "@/components/ui/button";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import {
  comboFromEvent,
  comboIssue,
  formatShortcut,
  isModifierKey,
  resolveShortcut,
} from "@/lib/settings/hotkeys";
import { cn } from "@/lib/utils";

export type HotkeyTarget = "picker" | "capture" | "quick" | "chat" | "record" | "notes";

export interface HotkeySaveResult {
  ok: boolean;
  shortcut?: string;
  error?: string;
  hint?: string;
}

export interface HotkeyRecorderProps {
  target: HotkeyTarget;
  /** Localized field label key used by the state-dependent aria labels. */
  labelKey: string;
  /** Current settings value; empty means "not set yet" → `fallback`. */
  value: string;
  fallback: string;
  /** The other recorder is recording → this one cannot arm. */
  blocked: boolean;
  /** Disables recording and restore (e.g. when this shortcut toggle is off). */
  disabled?: boolean;
  onRecordingChange: (recording: boolean) => void;
  onSave: (shortcut: string) => Promise<HotkeySaveResult>;
  /** Successful sanitized value, so the caller can keep any other view in sync. */
  onSaved: (shortcut: string) => void;
  /** Optional DOM-id prefix for a second recorder mounted in another panel
   * (the settings panels all stay mounted at once, so ids must stay unique).
   * With `idPrefix="record-panel"` the ids become `record-panel-hotkey`,
   * `record-panel-hotkey-restore` and `record-panel-hotkey-error`. */
  idPrefix?: string;
}

interface Failure {
  messageKey?: string;
  message?: string;
  hintKey?: string;
  hint?: string;
}

const UNSUPPORTED_KEY: Failure = {
  messageKey: "settings.error.hotkeyUnsupportedKey",
  hintKey: "settings.hint.hotkeySupportedKeys",
};

const MODIFIER_REQUIRED: Failure = {
  messageKey: "settings.error.hotkeyModifierRequired",
  hintKey: "settings.hint.hotkeyModifierRequired",
};

export const HOTKEY_DOM_IDS: Record<
  HotkeyTarget,
  { button: string; restore: string; error: string }
> = {
  picker: {
    button: "picker-hotkey",
    restore: "picker-hotkey-restore",
    error: "picker-hotkey-error",
  },
  capture: {
    button: "capture-hotkey",
    restore: "capture-hotkey-restore",
    error: "capture-hotkey-error",
  },
  quick: {
    button: "quick-hotkey",
    restore: "quick-hotkey-restore",
    error: "quick-hotkey-error",
  },
  chat: {
    button: "chat-hotkey",
    restore: "chat-hotkey-restore",
    error: "chat-hotkey-error",
  },
  record: {
    button: "record-hotkey",
    restore: "record-hotkey-restore",
    error: "record-hotkey-error",
  },
  notes: {
    button: "notes-hotkey",
    restore: "notes-hotkey-restore",
    error: "notes-hotkey-error",
  },
};

export function HotkeyRecorder({
  target,
  labelKey,
  value,
  fallback,
  blocked,
  disabled = false,
  onRecordingChange,
  onSave,
  onSaved,
  idPrefix,
}: HotkeyRecorderProps) {
  const { t } = useI18n();
  const { notify } = useSettingsForm();
  const dom = idPrefix
    ? {
        button: `${idPrefix}-hotkey`,
        restore: `${idPrefix}-hotkey-restore`,
        error: `${idPrefix}-hotkey-error`,
      }
    : HOTKEY_DOM_IDS[target];

  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const recordingRef = useRef(false);
  const savingRef = useRef(false);

  const current = useRef({ onSave, onSaved, onRecordingChange, target, notify, t });
  current.current = { onSave, onSaved, onRecordingChange, target, notify, t };

  /* Adopt an externally changed value (settings reset / other window). */
  useEffect(() => {
    setSaved(null);
  }, [value]);

  /* Cancel an in-progress recording if the shortcut switch is turned off. */
  useEffect(() => {
    if (disabled && recordingRef.current) {
      setFailure(null);
      recordingRef.current = false;
      setRecording(false);
      current.current.onRecordingChange(false);
    }
  }, [disabled]);

  const stopRecording = () => {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    setRecording(false);
    current.current.onRecordingChange(false);
  };

  const cancelRecording = () => {
    setFailure(null);
    stopRecording();
  };

  const commit = async (next: string) => {
    if (savingRef.current) return;
    savingRef.current = true;
    recordingRef.current = false;
    setRecording(false);
    current.current.onRecordingChange(false);
    setSaving(true);
    setFailure(null);
    let result: HotkeySaveResult;
    try {
      result = await current.current.onSave(next);
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    savingRef.current = false;
    setSaving(false);
    if (result && result.ok) {
      const stored = String(result.shortcut ?? next).trim() || next;
      setSaved(stored);
      current.current.onSaved(stored);
      current.current.notify(
        "success",
        current.current.t(
          current.current.target === "picker"
            ? "settings.toast.pickerHotkeySaved"
            : current.current.target === "quick"
              ? "settings.toast.quickHotkeySaved"
              : current.current.target === "chat"
                ? "settings.toast.chatHotkeySaved"
                : current.current.target === "record"
                  ? "settings.toast.recordHotkeySaved"
                  : current.current.target === "notes"
                    ? "settings.toast.notesHotkeySaved"
                    : "settings.toast.hotkeySaved"
        )
      );
      return;
    }
    /* Keep the previous value; show the backend message (or generic fallback)
     * plus its hint inline. */
    setFailure({
      message: result?.error,
      messageKey: result?.error ? undefined : "settings.error.hotkeySave",
      hint: result?.hint,
    });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!recordingRef.current) return;
    if (event.isComposing) return;
    /* Swallow before the repeat check so a held key never reaches the page. */
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    const key = String(event.key ?? "");
    if (key === "Escape" || key === "Esc") {
      cancelRecording();
      return;
    }
    if (isModifierKey(key)) {
      /* Only modifiers so far: keep waiting, no error. */
      return;
    }
    const combo = comboFromEvent(event);
    if (!combo) {
      setFailure(comboIssue(event) === "unsupported-key" ? UNSUPPORTED_KEY : MODIFIER_REQUIRED);
      return;
    }
    void commit(combo);
  };

  const handlerRef = useRef(handleKeyDown);
  handlerRef.current = handleKeyDown;

  /* The capture-phase listener exists for exactly as long as `recording`. */
  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (event: KeyboardEvent) => handlerRef.current(event);
    const onWindowBlur = () => {
      setFailure(null);
      if (recordingRef.current) {
        recordingRef.current = false;
        setRecording(false);
        current.current.onRecordingChange(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [recording]);

  const startRecording = () => {
    if (disabled || blocked || savingRef.current || recordingRef.current) return;
    setFailure(null);
    recordingRef.current = true;
    setRecording(true);
    current.current.onRecordingChange(true);
  };

  const restoreDefault = () => {
    if (disabled || recordingRef.current || savingRef.current) return;
    setFailure(null);
    void commit(fallback);
  };

  const shortcut = saved ?? resolveShortcut(value, fallback);
  const display = formatShortcut(shortcut);
  const label = t(labelKey);
  const ariaLabel = recording
    ? t("settings.hotkey.recordingAriaWithLabel", { label })
    : saving
      ? t("settings.hotkey.savingAriaWithLabel", { label })
      : t("settings.hotkey.currentAriaWithLabel", { label, shortcut: display });
  const shown = saving
    ? t("settings.hotkey.saving")
    : recording
      ? t("settings.hotkey.recording")
      : display;

  const failureText = failure
    ? [
        failure.messageKey ? t(failure.messageKey) : failure.message || t("settings.error.hotkeySave"),
        failure.hintKey ? t(failure.hintKey) : failure.hint || "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  return (
    <div className={cn("st-hotkey", disabled && "st-hotkey-disabled")} data-target={target}>
      <div className="st-hotkey-row">
        <RareButton
          id={dom.button}
          hierarchy="secondary-gray"
          size="sm"
          data-target={target}
          data-recording={recording ? "true" : "false"}
          disabled={disabled || blocked || saving}
          aria-label={ariaLabel}
          
          className={cn("st-hotkey-btn", recording && "st-hotkey-recording")}
          onClick={recording ? cancelRecording : startRecording}
        >
          <span className="st-hotkey-value" data-testid="hotkey-value">
            {shown}
          </span>
        </RareButton>
        <Button
          id={dom.restore}
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled || recording || saving}
          onClick={restoreDefault}
        >
          {t("settings.action.restoreDefault")}
        </Button>
      </div>
      <p id={dom.error} role="alert" className="st-error st-hotkey-error" hidden={!failure}>
        {failureText}
      </p>
    </div>
  );
}
