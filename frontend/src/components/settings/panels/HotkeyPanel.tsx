/* Keyboard shortcuts panel (contract §10.4; legacy hotkey card bindings
 * web/settings.js:1451-1798, 4828-4856).
 *
 * Two mutually exclusive global recorders: screenshot (`capture_set_hotkey`)
 * and quick translate (`quick_set_hotkey`). Shortcuts are not part of the
 * settings patch; Rust validates, normalizes and persists them, then broadcasts
 * state-changed. Failures keep the old value and render the backend error/hint
 * inline.
 */
import { useCallback, useState } from "react";

import { Field, PanelCard } from "@/components/settings/ui";
import { HotkeyRecorder, type HotkeyTarget } from "@/components/settings/HotkeyRecorder";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { CAPTURE_FALLBACK, CHAT_FALLBACK, QUICK_FALLBACK } from "@/lib/settings/hotkeys";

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

  const captureValue = form.settings?.capture?.regionShortcut ?? "";
  const quickValue = form.settings?.quick?.hotkey ?? "";
  const chatValue = form.settings?.chat?.hotkey ?? "";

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
      </PanelCard>
    </div>
  );
}
