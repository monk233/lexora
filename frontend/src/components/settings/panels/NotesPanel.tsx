import { FileText } from "lucide-react";

import { PanelCard } from "@/components/settings/ui";
import { useI18n } from "@/lib/i18n";

/** Quick-notes configuration placeholder (R31). Notes themselves open from
 * the Alt+R panel; this page intentionally stays empty until options land. */
export function NotesPanel({ hidden }: { hidden?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="st-panel" data-panel="notes" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <div className="st-notes-placeholder" data-testid="notes-settings-placeholder">
          <span className="st-notes-placeholder-icon" aria-hidden="true">
            <FileText size={22} strokeWidth={1.6} />
          </span>
          <div>
            <h2 className="st-notes-placeholder-title">{t("settings.notes.placeholderTitle")}</h2>
            <p className="st-notes-placeholder-desc">{t("settings.notes.placeholderDesc")}</p>
          </div>
        </div>
      </PanelCard>
    </div>
  );
}
