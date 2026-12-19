/* App & startup panel (legacy app card bindings web/settings.js:3909-3964,
 * 5046-5112; contract §5.1).
 *
 * Language applies immediately (explicit zh/en optimize the I18nProvider
 * locale, `system` relies on the backend-resolved app.locale and follows the
 * Windows region/time zone). Start-with-Windows reflects `state.loginItem`,
 * never `app.startAtLogin`, and saves through `set_start_at_login`. Reset and
 * quit are two-step armed actions; directories open through `open_dir`.
 */
import { useState } from "react";
import { Switch } from "@rare-ui/core";

import { Field, PanelCard, SelectControl } from "@/components/settings/ui";
import { useArmedConfirm } from "@/components/settings/useArmedConfirm";
import { Button } from "@/components/ui/button";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n, translate } from "@/lib/i18n";
import { effectiveSettingsLocale } from "@/lib/settings/locale";
import type { AppLanguageSetting, DirKind } from "@/lib/settings/types";

const LANGUAGES: Array<{ value: AppLanguageSetting; labelKey: string }> = [
  { value: "system", labelKey: "common.followSystem" },
  { value: "zh", labelKey: "language.zh" },
  { value: "en", labelKey: "language.en" },
];

const DIRS: Array<{ which: DirKind; labelKey: string }> = [
  { which: "data", labelKey: "settings.action.dataDir" },
  { which: "models", labelKey: "settings.action.modelsDir" },
  { which: "logs", labelKey: "settings.action.logsDir" },
  { which: "engine", labelKey: "settings.action.engineDir" },
];

export function AppPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const app = form.settings?.app;
  const login = form.state?.loginItem;
  const portable = form.state?.app.portable === true;
  const supported = !portable && login?.supported !== false;

  const [loginBusy, setLoginBusy] = useState(false);
  const [loginPending, setLoginPending] = useState<boolean | null>(null);

  const resetSettings = async () => {
    let result;
    try {
      result = await form.api.resetSettings();
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    if (result.ok && result.state) {
      form.applyState(result.state);
      /* The reset may change the UI language: announce the toast in the language
       * the resettled window now displays, not the stale pre-reset closure. */
      const nextLocale = effectiveSettingsLocale(result.state);
      form.notify("success", translate(nextLocale, "settings.toast.resetDone"));
      return;
    }
    form.notify(
      "error",
      t("settings.error.resetSettings", {
        error: result.error || t("settings.error.unknown"),
      })
    );
  };

  const quitApp = async () => {
    if (!form.api.live) {
      form.notify("info", t("settings.toast.previewNoQuit"));
      return;
    }
    try {
      await form.api.quit();
    } catch {
      /* quitting is fire-and-forget in the legacy bridge */
    }
  };

  const reset = useArmedConfirm(() => {
    void resetSettings();
  });
  const quitConfirm = useArmedConfirm(() => {
    void quitApp();
  });

  if (!app) return null;

  const language: AppLanguageSetting =
    app.language === "zh" || app.language === "en" ? app.language : "system";

  const toggleStartAtLogin = async (enabled: boolean) => {
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginPending(enabled);
    let result;
    try {
      result = await form.api.setStartAtLogin(enabled);
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    if (!result.ok) {
      setLoginBusy(false);
      setLoginPending(null);
      form.notify(
        "error",
        t("settings.error.startAtLogin", {
          error: result.error || t("settings.error.unknown"),
        })
      );
      return;
    }
    await form.refresh();
    setLoginBusy(false);
    setLoginPending(null);
  };

  const openDir = async (which: DirKind) => {
    if (!form.api.live) {
      form.notify("info", t("settings.toast.previewNoOpenDir"));
      return;
    }
    let result;
    try {
      result = await form.api.openDir(which);
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    if (!result || result.ok === false) {
      form.notify(
        "error",
        (result && result.error) || t("settings.error.openDir")
      );
    }
  };

  const loginChecked = loginPending ?? login?.enabled === true;
  const loginHint = supported
    ? t("settings.hint.startAtLogin")
    : t("settings.login.portableHint");

  return (
    <div className="st-panel" data-panel="app" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <Field
          label={t("settings.language.title")}
          htmlFor="app-language"
          hint={t("settings.language.hint")}
        >
          <div className="st-narrow">
            <SelectControl
              id="app-language"
              value={language}
              options={LANGUAGES.map((entry) => ({
                value: entry.value,
                label: t(entry.labelKey),
              }))}
              onChange={(value) => {
                const next: AppLanguageSetting =
                  value === "zh" || value === "en" ? value : "system";
                form.save({ app: { language: next } });
              }}
              ariaLabel={t("settings.language.title")}
              data-testid="app-language"
            />
          </div>
        </Field>

        <Field
          label={t("settings.field.startAtLogin")}
          hint={<span id="start-at-login-hint">{loginHint}</span>}
          action={
            <Switch
              id="start-at-login"
              size="sm"
              checked={loginChecked}
              disabled={!supported || loginBusy}
              aria-label={t("settings.field.startAtLogin")}
              onCheckedChange={(checked) => {
                void toggleStartAtLogin(checked === true);
              }}
            />
          }
        >
          <p
            id="start-at-login-note"
            className="st-hint"
            hidden={supported}
          >
            {t("settings.login.portableNote")}
          </p>
        </Field>

        <Field
          label={t("settings.field.closeToTray")}
          hint={t("settings.hint.closeToTray")}
          action={
            <Switch
              id="close-to-tray"
              size="sm"
              checked={app.closeToTray !== false}
              aria-label={t("settings.field.closeToTray")}
              onCheckedChange={(checked) =>
                form.save({ app: { closeToTray: checked === true } })
              }
            />
          }
        />

        <Field
          label={t("settings.field.animations")}
          hint={t("settings.hint.animations")}
          action={
            <Switch
              id="app-animations"
              size="sm"
              checked={app.animations !== false}
              aria-label={t("settings.field.animations")}
              onCheckedChange={(checked) =>
                form.save({ app: { animations: checked === true } })
              }
            />
          }
        />

        <Field
          label={t("settings.field.dataDirs")}
          hint={t("settings.hint.dataDirs")}
        >
          <div className="st-dir-grid">
            {DIRS.map((entry) => (
              <Button
                key={entry.which}
                type="button"
                variant="outline"
                size="sm"
                data-open-dir={entry.which}
                onClick={() => {
                  void openDir(entry.which);
                }}
              >
                {t(entry.labelKey)}
              </Button>
            ))}
          </div>
        </Field>
      </PanelCard>

      <PanelCard className="st-danger-card">
        <Field
          label={t("settings.danger.resetTitle")}
          hint={t("settings.danger.resetDesc")}
          action={
            <Button
              id="reset-settings"
              type="button"
              variant="destructive"
              size="sm"
              data-action="reset"
              data-armed={reset.armed ? "1" : undefined}
              onClick={reset.arm}
            >
              {t(reset.armed ? "settings.action.confirmReset" : "settings.action.reset")}
            </Button>
          }
        />
        <Field
          label={t("settings.danger.quitTitle")}
          hint={t("settings.danger.quitDesc")}
          action={
            <Button
              id="quit-app"
              type="button"
              variant="destructive"
              size="sm"
              data-action="quit"
              data-armed={quitConfirm.armed ? "1" : undefined}
              onClick={quitConfirm.arm}
            >
              {t(quitConfirm.armed ? "settings.action.confirmQuit" : "settings.action.quit")}
            </Button>
          }
        />
      </PanelCard>
    </div>
  );
}
