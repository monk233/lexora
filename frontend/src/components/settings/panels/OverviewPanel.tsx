/* Overview landing panel: a compact status desk that links into the six
 * configuration panels. It reads the same backend state as every other panel
 * (no extra IPC), so it updates live after each save / state-changed event. */
import { ArrowUpRight, HardDrive, Keyboard, Languages, ShieldCheck } from "lucide-react";

import { PanelCard } from "@/components/settings/ui";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { formatShortcut, CAPTURE_FALLBACK, QUICK_FALLBACK, resolveShortcut } from "@/lib/settings/hotkeys";
import type { SectionId } from "@/lib/settings/nav";
import {
  countTextSkills,
  enabledCaptureSkills,
  normalizeCustomSkills,
} from "@/lib/settings/skills";
import { providerBadge } from "./ProviderPanel";

export function OverviewPanel({
  hidden,
  onNavigate,
}: {
  hidden?: boolean;
  onNavigate: (section: SectionId) => void;
}) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const settings = form.settings;
  const engine = form.state?.engine;
  if (!settings) return null;

  const badge = engine ? providerBadge(engine) : null;
  const mode = settings.provider.mode === "local" ? "local" : "online";
  const customSkills = normalizeCustomSkills(settings.picker.customSkills);
  const textSkillCount = countTextSkills(customSkills);
  const imageSkillCount = enabledCaptureSkills(settings.picker.captureSkills, customSkills).length;
  const targetLang = settings.picker.defaultTargetLang || "auto";
  const panelMode = settings.picker.panelMode === "scroll" ? "scroll" : "auto";
  const captureShortcut = formatShortcut(
    resolveShortcut(settings.capture?.regionShortcut, CAPTURE_FALLBACK)
  );
  const quickShortcut = formatShortcut(resolveShortcut(settings.quick?.hotkey, QUICK_FALLBACK));
  const modelsCount = form.state?.models?.length ?? 0;
  const currentModelName =
    engine?.localModelName ||
    form.state?.models?.[0]?.name ||
    form.state?.models?.[0]?.file ||
    "";

  const openSection = (section: SectionId) => () => onNavigate(section);

  return (
    <div
      className="st-panel st-overview"
      data-panel="overview"
      aria-labelledby="workspace-title"
      hidden={hidden}
    >
      <div className="st-overview-grid">
        <PanelCard
          className="st-stat-card"
          action={
            <button
              type="button"
              className="st-link-btn"
              aria-label={`${t("settings.action.open")} ${t("settings.card.services.title")}`}
              onClick={openSection("provider")}
            >
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          }
        >
          <div className="st-stat-head">
            <span className="st-stat-icon" aria-hidden="true">
              <Languages size={16} />
            </span>
            <h3 className="st-stat-title">{t("settings.card.services.title")}</h3>
          </div>
          <dl className="st-stat-rows">
            <div>
              <dt>{t("settings.field.connection")}</dt>
              <dd>{badge ? t(badge.key) : t(`settings.mode.${mode}`)}</dd>
            </div>
          </dl>
        </PanelCard>

        <PanelCard
          className="st-stat-card"
          action={
            <button
              type="button"
              className="st-link-btn"
              aria-label={`${t("settings.action.open")} ${t("settings.card.picker.title")}`}
              onClick={openSection("picker")}
            >
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          }
        >
          <div className="st-stat-head">
            <span className="st-stat-icon" aria-hidden="true">
              <ShieldCheck size={16} />
            </span>
            <h3 className="st-stat-title">{t("settings.card.picker.title")}</h3>
          </div>
          <dl className="st-stat-rows">
            <div>
              <dt>{t("settings.field.defaultTargetLang")}</dt>
              <dd>{t(`settings.targetLang.${targetLang}`)}</dd>
            </div>
            <div>
              <dt>{t("settings.field.panelMode")}</dt>
              <dd>{t(`settings.panelMode.${panelMode}`)}</dd>
            </div>
            <div>
              <dt>{t("settings.field.toolbarSkills")}</dt>
              <dd>
                {textSkillCount} / {imageSkillCount}
              </dd>
            </div>
          </dl>
        </PanelCard>

        <PanelCard
          className="st-stat-card"
          action={
            <button
              type="button"
              className="st-link-btn"
              aria-label={`${t("settings.action.open")} ${t("settings.card.shortcuts.title")}`}
              onClick={openSection("hotkey")}
            >
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          }
        >
          <div className="st-stat-head">
            <span className="st-stat-icon" aria-hidden="true">
              <Keyboard size={16} />
            </span>
            <h3 className="st-stat-title">{t("settings.card.shortcuts.title")}</h3>
          </div>
          <dl className="st-stat-rows">
            <div>
              <dt>{t("settings.field.captureHotkey")}</dt>
              <dd className="st-kbd-value">{captureShortcut}</dd>
            </div>
            <div>
              <dt>{t("settings.field.quickHotkey")}</dt>
              <dd className="st-kbd-value">{quickShortcut}</dd>
            </div>
          </dl>
        </PanelCard>

        <PanelCard
          className="st-stat-card"
          action={
            <button
              type="button"
              className="st-link-btn"
              aria-label={`${t("settings.action.open")} ${t("settings.about.localModels")}`}
              onClick={openSection("provider")}
            >
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          }
        >
          <div className="st-stat-head">
            <span className="st-stat-icon" aria-hidden="true">
              <HardDrive size={16} />
            </span>
            <h3 className="st-stat-title">{t("settings.overview.modelsTitle")}</h3>
          </div>
          <dl className="st-stat-rows">
            {modelsCount ? (
              <>
                <div>
                  <dt>{t("settings.overview.modelCount")}</dt>
                  <dd>{t("settings.overview.modelCountValue", { count: modelsCount })}</dd>
                </div>
                <div>
                  <dt>{t("settings.overview.currentModel")}</dt>
                  <dd>{currentModelName}</dd>
                </div>
              </>
            ) : (
              <div>
                <dt>{t("settings.overview.modelStatus")}</dt>
                <dd>{t("settings.overview.modelsNone")}</dd>
              </div>
            )}
          </dl>
        </PanelCard>
      </div>
    </div>
  );
}
