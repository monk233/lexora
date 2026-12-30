/* Keyboard shortcuts panel (contract §10.4; legacy hotkey card bindings
 * web/settings.js:1451-1798, 4828-4856).
 *
 * Six mutually exclusive global recorders with individual enable/disable
 * switches: picker capture (`picker_set_hotkey`), screenshot
 * (`capture_set_hotkey`), quick translate (`quick_set_hotkey`), screen
 * recording (`record_set_hotkey`), quick chat (`chat_set_hotkey`), and quick
 * notes (`notes_set_hotkey`). Shortcuts are persisted by their dedicated Rust
 * commands; each toggle saves `{ <section>: { hotkeyEnabled } }`.
 */
import { useCallback, useState } from "react";
import { Switch } from "@rare-ui/core";

import { Field, PanelCard } from "@/components/settings/ui";
import { HotkeyRecorder, type HotkeyTarget } from "@/components/settings/HotkeyRecorder";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import {
  CAPTURE_FALLBACK,
  CHAT_FALLBACK,
  NOTES_FALLBACK,
  PICKER_FALLBACK,
  QUICK_FALLBACK,
  RECORD_FALLBACK,
} from "@/lib/settings/hotkeys";

export function HotkeyPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [recording, setRecording] = useState<HotkeyTarget | null>(null);

  const pickerRecordingChange = useCallback((active: boolean) => {
    setRecording((current) => (active ? "picker" : current === "picker" ? null : current));
  }, []);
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

  const pickerValue = form.settings?.picker?.hotkey ?? "";
  const captureValue = form.settings?.capture?.regionShortcut ?? "";
  const quickValue = form.settings?.quick?.hotkey ?? "";
  const chatValue = form.settings?.chat?.hotkey ?? "";
  const recordValue = form.settings?.record?.hotkey ?? "";
  const notesValue = form.settings?.notes?.hotkey ?? "";

  const pickerEnabled = form.settings?.picker?.hotkeyEnabled !== false;
  const captureEnabled = form.settings?.capture?.hotkeyEnabled !== false;
  const quickEnabled = form.settings?.quick?.hotkeyEnabled !== false;
  const recordEnabled = form.settings?.record?.hotkeyEnabled !== false;
  const chatEnabled = form.settings?.chat?.hotkeyEnabled !== false;
  const notesEnabled = form.settings?.notes?.hotkeyEnabled !== false;

  return (
    <div
      className="st-panel"
      data-panel="hotkey"
      aria-labelledby="workspace-title"
      hidden={hidden}
    >
      <PanelCard>
        <Field
          label={t("settings.field.pickerHotkey")}
          hint={t("settings.hint.pickerHotkey")}
          action={
            <Switch
              id="picker-hotkey-enabled"
              size="sm"
              checked={pickerEnabled}
              aria-label={t("settings.aria.toggleHotkey", {
                label: t("settings.hotkey.pickerLabel"),
              })}
              onCheckedChange={(checked) =>
                form.save({ picker: { hotkeyEnabled: checked === true } })
              }
            />
          }
        >
          <HotkeyRecorder
            target="picker"
            labelKey="settings.hotkey.pickerLabel"
            value={pickerValue}
            fallback={PICKER_FALLBACK}
            blocked={recording !== null && recording !== "picker"}
            disabled={!pickerEnabled}
            onRecordingChange={pickerRecordingChange}
            onSave={(shortcut) => form.api.setPickerHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.captureHotkey")}
          hint={t("settings.hint.captureHotkey")}
          action={
            <Switch
              id="capture-hotkey-enabled"
              size="sm"
              checked={captureEnabled}
              aria-label={t("settings.aria.toggleHotkey", {
                label: t("settings.hotkey.captureLabel"),
              })}
              onCheckedChange={(checked) =>
                form.save({ capture: { hotkeyEnabled: checked === true } })
              }
            />
          }
        >
          <HotkeyRecorder
            target="capture"
            labelKey="settings.hotkey.captureLabel"
            value={captureValue}
            fallback={CAPTURE_FALLBACK}
            blocked={recording !== null && recording !== "capture"}
            disabled={!captureEnabled}
            onRecordingChange={captureRecordingChange}
            onSave={(shortcut) => form.api.setCaptureHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.quickHotkey")}
          hint={t("settings.hint.quickHotkey")}
          action={
            <Switch
              id="quick-hotkey-enabled"
              size="sm"
              checked={quickEnabled}
              aria-label={t("settings.aria.toggleHotkey", {
                label: t("settings.hotkey.quickLabel"),
              })}
              onCheckedChange={(checked) =>
                form.save({ quick: { hotkeyEnabled: checked === true } })
              }
            />
          }
        >
          <HotkeyRecorder
            target="quick"
            labelKey="settings.hotkey.quickLabel"
            value={quickValue}
            fallback={QUICK_FALLBACK}
            blocked={recording !== null && recording !== "quick"}
            disabled={!quickEnabled}
            onRecordingChange={quickRecordingChange}
            onSave={(shortcut) => form.api.setQuickHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.recordHotkey")}
          hint={t("settings.hint.recordHotkey")}
          action={
            <Switch
              id="record-hotkey-enabled"
              size="sm"
              checked={recordEnabled}
              aria-label={t("settings.aria.toggleHotkey", {
                label: t("settings.hotkey.recordLabel"),
              })}
              onCheckedChange={(checked) =>
                form.save({ record: { hotkeyEnabled: checked === true } })
              }
            />
          }
        >
          <HotkeyRecorder
            target="record"
            labelKey="settings.hotkey.recordLabel"
            value={recordValue}
            fallback={RECORD_FALLBACK}
            blocked={recording !== null && recording !== "record"}
            disabled={!recordEnabled}
            onRecordingChange={recordRecordingChange}
            onSave={(shortcut) => form.api.setRecordHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.chatHotkey")}
          hint={t("settings.hint.chatHotkey")}
          action={
            <Switch
              id="chat-hotkey-enabled"
              size="sm"
              checked={chatEnabled}
              aria-label={t("settings.aria.toggleHotkey", {
                label: t("settings.hotkey.chatLabel"),
              })}
              onCheckedChange={(checked) =>
                form.save({ chat: { hotkeyEnabled: checked === true } })
              }
            />
          }
        >
          <HotkeyRecorder
            target="chat"
            labelKey="settings.hotkey.chatLabel"
            value={chatValue}
            fallback={CHAT_FALLBACK}
            blocked={recording !== null && recording !== "chat"}
            disabled={!chatEnabled}
            onRecordingChange={chatRecordingChange}
            onSave={(shortcut) => form.api.setChatHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>

        <Field
          label={t("settings.field.notesHotkey")}
          hint={t("settings.hint.notesHotkey")}
          action={
            <Switch
              id="notes-hotkey-enabled"
              size="sm"
              checked={notesEnabled}
              aria-label={t("settings.aria.toggleHotkey", {
                label: t("settings.hotkey.notesLabel"),
              })}
              onCheckedChange={(checked) =>
                form.save({ notes: { hotkeyEnabled: checked === true } })
              }
            />
          }
        >
          <HotkeyRecorder
            target="notes"
            labelKey="settings.hotkey.notesLabel"
            value={notesValue}
            fallback={NOTES_FALLBACK}
            blocked={recording !== null && recording !== "notes"}
            disabled={!notesEnabled}
            onRecordingChange={notesRecordingChange}
            onSave={(shortcut) => form.api.setNotesHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>
      </PanelCard>
    </div>
  );
}
