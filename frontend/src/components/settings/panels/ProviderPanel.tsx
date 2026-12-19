/* Translation service panel: mode segmented control (role=tab, aria-selected),
 * engine-derived service badge, and the online / local panels. Both panels
 * stay mounted while the other mode is hidden, so fetched model lists, custom
 * model mode and feedback survive toggling the mode (legacy DOM parity). */
import { InfoBadge, PanelCard, SegmentedControl, type Tone } from "@/components/settings/ui";
import { LocalPanel } from "@/components/settings/provider/LocalPanel";
import { OnlinePanel } from "@/components/settings/provider/OnlinePanel";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import type { EngineStatus } from "@/lib/settings/types";

/** Engine status → service badge copy (legacy web/settings.js:559-595). */
export function providerBadge(engine: EngineStatus): { tone: Tone; key: string } {
  if (engine.mode === "local") {
    if (engine.localState === "ready") {
      return { tone: "ok", key: "settings.provider.localRunning" };
    }
    if (engine.localState === "starting") {
      return { tone: "warn", key: "settings.provider.localStarting" };
    }
    if (engine.localState === "error") {
      return { tone: "error", key: "settings.provider.localError" };
    }
    if (engine.engineAvailable) {
      return { tone: "muted", key: "settings.provider.localStopped" };
    }
    return { tone: "warn", key: "settings.provider.localNoEngine" };
  }
  if (engine.ready) return { tone: "ok", key: "settings.provider.onlineReady" };
  if (engine.onlineConfigured) {
    return { tone: "warn", key: "settings.provider.onlineUnverified" };
  }
  return { tone: "warn", key: "settings.provider.onlineUnconfigured" };
}

export function ProviderPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const mode: "online" | "local" =
    form.settings?.provider.mode === "local" ? "local" : "online";
  const engine = form.state?.engine;
  const badge = engine ? providerBadge(engine) : null;

  return (
    <div className="st-panel" data-panel="provider" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <div className="st-provider-head">
          <SegmentedControl
            ariaLabel={t("settings.tabs.providerMode")}
            mode="tab"
            value={mode}
            options={[
              {
                value: "online",
                label: t("settings.mode.online"),
                id: "mode-online",
                data: { "data-mode": "online" },
              },
              {
                value: "local",
                label: t("settings.mode.local"),
                id: "mode-local",
                data: { "data-mode": "local" },
              },
            ]}
            onChange={(next) => {
              if (next === mode) return;
              form.save({ provider: { mode: next } });
            }}
          />
          {badge ? (
            <InfoBadge
              id="provider-badge"
              data-testid="provider-badge"
              tone={badge.tone}
            >
              {t(badge.key)}
            </InfoBadge>
          ) : null}
        </div>
      </PanelCard>

      <div id="provider-online" hidden={mode !== "online"}>
        <PanelCard>
          <OnlinePanel />
        </PanelCard>
      </div>
      <div id="provider-local" hidden={mode !== "local"}>
        <PanelCard>
          <LocalPanel />
        </PanelCard>
      </div>
    </div>
  );
}
