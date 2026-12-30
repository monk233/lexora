/* Text / image skill lists.
 *
 * Rendered order follows the legacy page: enabled ids in saved order, then
 * hidden built-ins in canonical order, then hidden custom skills of the same
 * category. Drag ordering reorders only the enabled ids of the active category;
 * text merges those back into the stored list so other ids keep their slots,
 * image replaces `picker.captureSkills` directly. The text list refuses to
 * disable its last enabled skill; the image list may be empty.
 */
import { useMemo, useState, type ReactNode } from "react";

import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import {
  DEFAULT_TEXT_SKILLS,
  IMAGE_SKILLS,
  TEXT_SKILLS,
  builtinMetaFor,
  customSkillKind,
  customSkillMap,
  enabledCaptureSkills,
  enabledSkills,
  mergeCategoryOrder,
  normalizeCustomSkills,
  promptDefaultKey,
  skillCategory,
  skillSvg,
  type SkillMeta,
} from "@/lib/settings/skills";
import type { SettingsPatch } from "@/lib/settings/types";
import { cn } from "@/lib/utils";

import { PromptEditor } from "./PromptEditor";
import { SearchEnginePanel } from "./SearchEnginePanel";
import { SkillRow } from "./SkillRow";
import { useDragReorder } from "./useDragReorder";

export interface SkillListProps {
  kind: "text" | "image";
  hidden?: boolean;
  editingId?: string;
  onEditCustom: (id: string) => void;
  onDeleteCustom: (id: string) => void;
}

function collapseDescription(text: string): string {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

export function SkillList({
  kind,
  hidden,
  editingId,
  onEditCustom,
  onDeleteCustom,
}: SkillListProps) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [openPrompts, setOpenPrompts] = useState<Set<string>>(() => new Set());
  const [searchOpen, setSearchOpen] = useState(false);

  const picker = form.settings?.picker;
  const isImage = kind === "image";
  const customSkills = useMemo(
    () => normalizeCustomSkills(picker?.customSkills),
    [picker?.customSkills]
  );
  const customMap = useMemo(() => customSkillMap(customSkills), [customSkills]);
  const builtins = isImage ? IMAGE_SKILLS : TEXT_SKILLS;

  const enabledAll = useMemo(() => {
    if (!picker) return [];
    return isImage
      ? enabledCaptureSkills(picker.captureSkills, customSkills)
      : enabledSkills(picker.skills, customSkills);
  }, [picker, isImage, customSkills]);

  const categoryCustoms = useMemo(
    () => customSkills.filter((skill) => (skill.kind === "image") === isImage),
    [customSkills, isImage]
  );

  /* Rendered order: enabled category ids first (saved order), then disabled
   * built-ins, then disabled custom skills of this category. */
  const order = useMemo(() => {
    const next = enabledAll.filter((id) => {
      if (isImage) return builtinMetaFor("image", id) !== undefined || categoryCustoms.some((c) => c.id === id);
      return skillCategory(id, customMap) === "text";
    });
    for (const meta of builtins) if (!next.includes(meta.id)) next.push(meta.id);
    for (const skill of categoryCustoms) if (!next.includes(skill.id)) next.push(skill.id);
    return next;
  }, [enabledAll, isImage, categoryCustoms, builtins, customMap]);

  /* Only the enabled ids of the active category participate in drag sorting. */
  const dragIds = useMemo(
    () =>
      enabledAll.filter((id) =>
        isImage
          ? builtinMetaFor("image", id) !== undefined || categoryCustoms.some((c) => c.id === id)
          : skillCategory(id, customMap) === "text"
      ),
    [enabledAll, isImage, categoryCustoms, customMap]
  );

  const drag = useDragReorder({
    ids: dragIds,
    canDrag: (id) => dragIds.includes(id),
    onReorder: (next) => {
      if (!picker) return;
      if (isImage) {
        form.save({ picker: { captureSkills: next } });
        return;
      }
      const stored = Array.isArray(picker.skills)
        ? picker.skills.map(String).filter((id) => !!id)
        : DEFAULT_TEXT_SKILLS.slice();
      const merged = mergeCategoryOrder(stored, "text", next, customMap);
      form.save({ picker: { skills: merged } });
    },
  });

  if (!picker) return null;

  const promptDefaults = form.state?.promptDefaults ?? {};
  const promptOpenKey = (id: string) => `${kind}:${id}`;
  const isPromptOpen = (id: string) => openPrompts.has(promptOpenKey(id));

  const togglePrompt = (id: string) => {
    setOpenPrompts((previous) => {
      const key = promptOpenKey(id);
      if (previous.has(key)) {
        const next = new Set(previous);
        next.delete(key);
        return next;
      }
      return new Set(previous).add(key);
    });
  };

  const toggleSkill = (id: string, enabled: boolean) => {
    if (isImage) {
      if (enabled) {
        if (!enabledAll.includes(id)) form.save({ picker: { captureSkills: [...enabledAll, id] } });
      } else {
        form.save({ picker: { captureSkills: enabledAll.filter((item) => item !== id) } });
      }
      return;
    }
    if (enabled) {
      if (!enabledAll.includes(id)) form.save({ picker: { skills: [...enabledAll, id] } });
      return;
    }
    if (enabledAll.length <= 1) {
      form.notify("error", t("settings.toast.keepOneSkill"));
      return;
    }
    form.save({ picker: { skills: enabledAll.filter((item) => item !== id) } });
  };

  const renderPromptNode = (meta: SkillMeta): ReactNode => {
    const slots = meta.promptSlots ?? [];
    if (slots.length === 0) return null;
    const promptTarget = meta.promptTarget ?? "prompts";
    const current = ((picker as unknown as Record<string, unknown>)[promptTarget] ?? {}) as Record<
      string,
      string
    >;
    const label = t(meta.labelKey);
    const isTranslate = meta.id === "translate";
    const isCapture = promptTarget === "capturePrompts";

    return (
      <div className="st-prompt-group">
        {slots.map((slot) => {
          const defaultKey = promptDefaultKey(promptTarget, slot);
          const defaultPrompt = String(promptDefaults[defaultKey] ?? "");
          const title = isTranslate
            ? t(
                slot === "wordLookup"
                  ? "settings.prompt.wordLookup"
                  : "settings.prompt.translate"
              )
            : t("settings.prompt.forSkill", { skill: label });
          const hint = isTranslate
            ? t(
                slot === "wordLookup"
                  ? isCapture
                    ? "settings.prompt.wordLookupHintCapture"
                    : "settings.prompt.wordLookupHint"
                  : "settings.prompt.translateHint"
              )
            : t(isCapture ? "settings.hint.capturePrompt" : "settings.hint.skillPrompt");
          const buildPatch = (normalized: string): SettingsPatch => ({
            picker: { [promptTarget]: { [slot]: normalized } },
          });
          return (
            <PromptEditor
              key={slot}
              title={title}
              draftId={`prompt:${kind}:${meta.id}:${slot}`}
              
              hint={hint}
              value={String(current[slot] ?? "")}
              defaultPrompt={defaultPrompt}
              buildPatch={buildPatch}
              onReset={() => {
                form.save({ picker: { [promptTarget]: { [slot]: "" } } });
                form.notify("success", t("settings.toast.promptReset"));
              }}
              collapsible={false}
              inputDataAttr={
                isCapture
                  ? { "data-capture-prompt-input": slot }
                  : { "data-prompt-input": slot }
              }
              resetDataAttr={
                isCapture
                  ? { "data-capture-prompt-reset": slot }
                  : { "data-prompt-reset": slot }
              }
            />
          );
        })}
      </div>
    );
  };

  return (
    <ul
      id={isImage ? "capture-action-list" : "skill-list"}
      data-testid={isImage ? "capture-action-list" : "skill-list"}
      hidden={hidden}
      data-picker-disabled={picker.enabled === false ? "true" : undefined}
      className={cn("st-skill-list", picker.enabled === false && "is-picker-off")}
    >
      {order.map((id) => {
        const meta = builtinMetaFor(kind, id);
        const custom = customMap[id];
        if (!meta && !custom) return null;
        const customKind = custom ? customSkillKind(custom) : null;
        const matchedCustom = custom && customKind === kind ? custom : undefined;
        const matchedMeta = meta ? meta : undefined;
        if (!matchedMeta && !matchedCustom) return null;
        const label = matchedMeta
          ? t(matchedMeta.labelKey)
          : matchedCustom!.label || t("settings.skill.customFallback");
        let description = "";
        if (matchedMeta) {
          const descKey = `${matchedMeta.labelKey}.desc`;
          const text = t(descKey);
          description = text === descKey ? "" : text;
        } else if (matchedCustom) {
          description = collapseDescription(matchedCustom.prompt);
        }
        const iconKey = matchedMeta ? matchedMeta.icon : matchedCustom!.icon;
        const enabled = enabledAll.includes(id);
        const hasPrompt = !!matchedMeta && (matchedMeta.promptSlots?.length ?? 0) > 0;
        const promptOpen = hasPrompt && isPromptOpen(id);
        const isSearch = !isImage && id === "search";
        const canDrag = enabled && dragIds.includes(id);

        return (
          <SkillRow
            key={id}
            kind={kind}
            id={id}
            label={label}
            description={description || undefined}
            iconSvg={skillSvg(iconKey)}
            enabled={enabled}
            custom={Boolean(matchedCustom)}
            canDrag={canDrag}
            dragging={drag.dragId === id}
            dropBefore={drag.overId === id && drag.dragId !== id && !drag.overAfter}
            dropAfter={drag.overId === id && drag.dragId !== id && drag.overAfter}
            onToggle={(next) => toggleSkill(id, next)}
            drag={drag.handlers(id)}
            hasPrompt={hasPrompt}
            promptOpen={promptOpen}
            onPromptToggle={hasPrompt ? () => togglePrompt(id) : undefined}
            promptNode={promptOpen && matchedMeta ? renderPromptNode(matchedMeta) : undefined}
            searchConfig={
              isSearch
                ? {
                    open: searchOpen,
                    onToggle: () => setSearchOpen((previous) => !previous),
                    panel: searchOpen ? (
                      <SearchEnginePanel
                        value={picker.searchEngine}
                        onChange={(engine) => form.save({ picker: { searchEngine: engine } })}
                      />
                    ) : undefined,
                  }
                : undefined
            }
            onEdit={matchedCustom ? () => onEditCustom(id) : undefined}
            onDelete={matchedCustom ? () => onDeleteCustom(id) : undefined}
            editing={Boolean(matchedCustom) && editingId === id}
            badge={
              matchedCustom && isImage ? (
                <span
                  className="st-skill-kind-badge"
                  
                >
                  {t("settings.skillKind.image")}
                </span>
              ) : undefined
            }
          />
        );
      })}
    </ul>
  );
}
