/* Keyboard shortcuts panel (contract §10.4; legacy hotkey card bindings
 * web/settings.js:1451-1798, 4828-4856).
 *
 * Four mutually exclusive global recorders: screenshot (`capture_set_hotkey`),
 * quick translate (`quick_set_hotkey`), screen recording (`record_set_hotkey`)
 * and quick chat (`chat_set_hotkey`). Shortcuts are not part of the settings
 * patch; Rust validates, normalizes and persists them, then broadcasts
 * state-changed. Failures keep the old value and render the backend error/hint
 * inline. The record recorder here keeps the canonical `record-hotkey` ids;
 * RecordPanel mounts a second recorder for the same shortcut under the
 * `record-panel-hotkey` prefix so both panels can stay mounted.
 */
import { useCallback, useState } from "react";

import { Field, PanelCard } from "@/components/settings/ui";
import { HotkeyRecorder, type HotkeyTarget } from "@/components/settings/HotkeyRecorder";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import {
  CAPTURE_FALLBACK,
  CHAT_FALLBACK,
  NOTES_FALLBACK,
  QUICK_FALLBACK,
  RECORD_FALLBACK,
} from "@/lib/settings/hotkeys";

export function HotkeyPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [recording, setRecording] = useState<HotkeyTarget | null>(null);

  const captureRecordingChange = useCallback((active: boolean) => {
    setRecording((current) => (active ? "capture" : current === "capture" ? null : current));
  }, []);
  const quickRecordingChange = useCallback((active: boolean) => {
    setRecording((current) => (active ? "quick" : current === "quick" ? null : current));
  }, []);
  const chatRecordingChange = useCallback((active: boolean) => {
    setRecording((current) => (active ? "chat" : current === "chat" ? null : current));
  }, []);
  const recordRecordingChange = useCallback((active: boolean) => {
    setRecording((current) => (active ? "record" : current === "record" ? null : current));
  }, []);
  const notesRecordingChange = useCallback((active: boolean) => {
    setRecording((current) => (active ? "notes" : current === "notes" ? null : current));
  }, []);

  const captureValue = form.settings?.capture?.regionShortcut ?? "";
  const quickValue = form.settings?.quick?.hotkey ?? "";
  const chatValue = form.settings?.chat?.hotkey ?? "";
  const recordValue = form.settings?.record?.hotkey ?? "";
  const notesValue = form.settings?.notes?.hotkey ?? "";

  return (
    <div
      className="st-panel"
      data-panel="hotkey"
      aria-labelledby="workspace-title"
      hidden={hidden}
    >
      <PanelCard>
        <Field
          label={t("settings.field.captureHotkey")}
          hint={t("settings.hint.captureHotkey")}
        >
          <HotkeyRecorder
            target="capture"
            labelKey="settings.hotkey.captureLabel"
            value={captureValue}
            fallback={CAPTURE_FALLBACK}
            blocked={recording !== null && recording !== "capture"}
            onRecordingChange={captureRecordingChange}
            onSave={(shortcut) => form.api.setCaptureHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.quickHotkey")}
          hint={t("settings.hint.quickHotkey")}
        >
          <HotkeyRecorder
            target="quick"
            labelKey="settings.hotkey.quickLabel"
            value={quickValue}
            fallback={QUICK_FALLBACK}
            blocked={recording !== null && recording !== "quick"}
            onRecordingChange={quickRecordingChange}
            onSave={(shortcut) => form.api.setQuickHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.recordHotkey")}
          hint={t("settings.hint.recordHotkey")}
        >
          <HotkeyRecorder
            target="record"
            labelKey="settings.hotkey.recordLabel"
            value={recordValue}
            fallback={RECORD_FALLBACK}
            blocked={recording !== null && recording !== "record"}
            onRecordingChange={recordRecordingChange}
            onSave={(shortcut) => form.api.setRecordHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.chatHotkey")}
          hint={t("settings.hint.chatHotkey")}
        >
          <HotkeyRecorder
            target="chat"
            labelKey="settings.hotkey.chatLabel"
            value={chatValue}
            fallback={CHAT_FALLBACK}
            blocked={recording !== null && recording !== "chat"}
            onRecordingChange={chatRecordingChange}
            onSave={(shortcut) => form.api.setChatHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.notesHotkey")}
          hint={t("settings.hint.notesHotkey")}
        >
          <HotkeyRecorder
            target="notes"
            labelKey="settings.hotkey.notesLabel"
            value={notesValue}
            fallback={NOTES_FALLBACK}
            blocked={recording !== null && recording !== "notes"}
            onRecordingChange={notesRecordingChange}
            onSave={(shortcut) => form.api.setNotesHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>
      </PanelCard>
    </div>
  );
}
