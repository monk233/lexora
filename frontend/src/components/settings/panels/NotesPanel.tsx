/* Quick-notes configuration: Ask AI skills (built-in presets + custom).
 * Mirrors the quick-chat instruction editor: localized built-in names/prompts,
 * per-skill enable switch, editable prompt with reset, custom name/category. */
import { useEffect, useRef, useState } from "react";
import { InputArea, Switch } from "@rare-ui/core";
import { ArrowDown, ArrowUp, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field, PanelCard, SegmentedControl, SelectControl } from "@/components/settings/ui";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { normalizePrompt } from "@/lib/settings/skills";
import {
  getNotesAiSkillDefaultPrompt,
  getNotesAiSkillName,
  newNotesCustomSkillId,
  normalizeNotesAiSkills,
  NOTES_AI_SKILL_MAX_NAME,
  NOTES_AI_SKILL_MAX_PROMPT,
  type NotesAiSkill,
  type NotesAiSkillMode,
} from "@/lib/notes/aiSkills";
import {
  normalizeNoteStyle,
  type NoteStyle,
} from "@/lib/notes/api";
import {
  DEFAULT_NOTES_SELECTION_TOOLBAR,
  NOTES_SELECTION_TOOLBAR_IDS,
  NOTES_SELECTION_TOOLBAR_LABEL_KEYS,
  normalizeNotesSelectionToolbar,
  type NotesSelectionToolbarId,
} from "@/lib/notes/selectionToolbar";
import {
  NOTES_LIST_STYLE_LABEL_KEYS,
  NOTES_ORDERED_LIST_STYLES,
  NOTES_UNORDERED_LIST_STYLES,
  normalizeNotesListDefaults,
} from "@/lib/notes/listDefaults";
import { cn } from "@/lib/utils";

function NotesSkillRow({
  skill,
  t,
  onToggle,
  onDelete,
  onRename,
  onPromptChange,
  onModeChange,
  autoOpen,
}: {
  skill: NotesAiSkill;
  t: ReturnType<typeof useI18n>["t"];
  onToggle: (id: string, enabled: boolean) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onPromptChange: (id: string, prompt: string) => void;
  onModeChange: (id: string, mode: NotesAiSkillMode) => void;
  autoOpen?: boolean;
}) {
  const title = getNotesAiSkillName(t, skill);
  const defaultPrompt = skill.builtin ? getNotesAiSkillDefaultPrompt(t, skill.id) : "";
  const [name, setName] = useState(skill.name);
  const [prompt, setPrompt] = useState(skill.prompt || defaultPrompt);
  const [mode, setMode] = useState<NotesAiSkillMode>(skill.mode);
  const [open, setOpen] = useState(!!autoOpen);
  const promptId = `notes-skill-prompt-${skill.id}`;

  useEffect(() => setName(skill.name), [skill.name]);
  useEffect(() => setMode(skill.mode), [skill.mode]);
  useEffect(() => {
    setPrompt(skill.builtin ? skill.prompt || defaultPrompt : skill.prompt);
  }, [skill.prompt, skill.builtin, defaultPrompt]);

  const commitName = () => {
    if (skill.builtin) return;
    const next = name.trim().slice(0, NOTES_AI_SKILL_MAX_NAME);
    if (!next) {
      setName(skill.name);
      return;
    }
    if (next !== skill.name) onRename(skill.id, next);
  };

  const commitPrompt = () => {
    if (skill.builtin) {
      const normalized = normalizePrompt(prompt, defaultPrompt);
      if (normalized !== skill.prompt) onPromptChange(skill.id, normalized);
      setPrompt(normalized || defaultPrompt);
      return;
    }
    const next = prompt.trim().slice(0, NOTES_AI_SKILL_MAX_PROMPT);
    if (!next) {
      setPrompt(skill.prompt);
      return;
    }
    if (next !== skill.prompt) onPromptChange(skill.id, next);
    setPrompt(next);
  };

  const toggleOpen = () => {
    if (open) commitPrompt();
    setOpen((previous) => !previous);
  };

  return (
    <div
      className={cn("st-chat-instruction st-notes-skill", !skill.enabled && "is-disabled")}
      data-testid={`notes-skill-row-${skill.id}`}
      data-skill-mode={skill.mode}
    >
      <div className="st-chat-instruction-head">
        <div className="st-chat-instruction-title">
          <span className="st-chat-instruction-icon" aria-hidden="true">
            <Pencil size={14} />
          </span>
          {skill.builtin ? (
            <span className="st-chat-instruction-name">{title}</span>
          ) : (
            <input
              type="text"
              className="st-chat-instruction-name-input"
              value={name}
              maxLength={NOTES_AI_SKILL_MAX_NAME}
              placeholder={t("settings.notes.aiSkillsNamePlaceholder")}
              aria-label={t("settings.notes.aiSkillsNamePlaceholder")}
              data-testid={`notes-skill-name-${skill.id}`}
              onChange={(event) => setName(event.target.value)}
              onBlur={commitName}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
            />
          )}
        </div>
        <div className="st-chat-instruction-actions">
          <button
            type="button"
            className="st-icon-btn st-chat-instruction-edit"
            data-testid={`notes-skill-edit-${skill.id}`}
            aria-label={t("settings.notes.aiSkillsEdit")}
            aria-expanded={open}
            onClick={toggleOpen}
          >
            <Pencil size={14} aria-hidden="true" />
          </button>
          <Switch
            id={`notes-skill-enabled-${skill.id}`}
            size="sm"
            checked={skill.enabled !== false}
            aria-label={t("settings.notes.aiSkillsEnabled")}
            onCheckedChange={(checked) => onToggle(skill.id, checked === true)}
          />
          {!skill.builtin ? (
            <button
              type="button"
              className="st-icon-btn st-chat-instruction-delete"
              data-testid={`notes-skill-delete-${skill.id}`}
              aria-label={t("settings.notes.aiSkillsDelete")}
              onClick={() => onDelete(skill.id)}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {open ? (
        <div className="st-chat-instruction-editor st-notes-skill-editor">
          {!skill.builtin ? (
            <div className="st-notes-skill-mode">
              <span className="st-label">{t("settings.notes.aiSkillsMode")}</span>
              <SegmentedControl
                ariaLabel={t("settings.notes.aiSkillsMode")}
                mode="pressed"
                value={mode}
                options={[
                  {
                    value: "selection",
                    label: t("settings.notes.aiSkillsGroupSelection"),
                    id: `notes-skill-mode-selection-${skill.id}`,
                  },
                  {
                    value: "cursor",
                    label: t("settings.notes.aiSkillsGroupCursor"),
                    id: `notes-skill-mode-cursor-${skill.id}`,
                  },
                ]}
                onChange={(value) => {
                  const next = value === "selection" ? "selection" : "cursor";
                  setMode(next);
                  if (next !== skill.mode) onModeChange(skill.id, next);
                }}
              />
            </div>
          ) : null}
          <InputArea
            id={promptId}
            className="st-textarea"
            rows={4}
            maxLength={NOTES_AI_SKILL_MAX_PROMPT}
            spellCheck={false}
            value={prompt}
            placeholder={t("settings.notes.aiSkillsPromptPlaceholder")}
            aria-label={title}
            data-testid={`notes-skill-prompt-${skill.id}`}
            onChange={(event) => setPrompt(event.target.value)}
            onBlur={commitPrompt}
          />
          <div className="st-chat-instruction-editor-foot">
            <span className="st-hint">{t("settings.notes.aiSkillsPromptHint")}</span>
            {skill.builtin ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                id={`notes-skill-prompt-reset-${skill.id}`}
                data-testid={`notes-skill-reset-${skill.id}`}
                onClick={() => {
                  setPrompt(defaultPrompt);
                  onPromptChange(skill.id, "");
                }}
              >
                {t("settings.notes.aiSkillsReset")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function NotesPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const notes = form.settings?.notes;
  const listRef = useRef<NotesAiSkill[]>([]);
  const [autoOpenId, setAutoOpenId] = useState<string | null>(null);
  if (!notes) return null;
  const skills = normalizeNotesAiSkills(notes.aiSkills);
  const defaultStyle = normalizeNoteStyle(notes.defaultStyle);
  listRef.current = skills;

  const saveDefaultStyle = (patch: Partial<NoteStyle>) => {
    form.save({
      notes: {
        defaultStyle: normalizeNoteStyle({
          ...defaultStyle,
          ...patch,
        }),
      },
    });
  };

  const saveSkills = (next: NotesAiSkill[]) => {
    listRef.current = next;
    form.save({ notes: { aiSkills: next } });
  };

  const selectionToolbar = normalizeNotesSelectionToolbar(notes.selectionToolbar);
  const listDefaults = normalizeNotesListDefaults({
    ordered: notes.orderedListStyle,
    unordered: notes.unorderedListStyle,
  });
  const saveSelectionToolbar = (next: string[]) => {
    form.save({ notes: { selectionToolbar: next } });
  };
  const toolbarName = (id: NotesSelectionToolbarId) =>
    t(NOTES_SELECTION_TOOLBAR_LABEL_KEYS[id]).replace(/\s*\([^)]*\)\s*$/, "");
  const moveToolbarItem = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= selectionToolbar.length) return;
    const next = [...selectionToolbar];
    [next[index], next[target]] = [next[target], next[index]];
    saveSelectionToolbar(next);
  };
  const updateSkill = (id: string, updates: Partial<NotesAiSkill>) =>
    listRef.current.map((item) => (item.id === id ? { ...item, ...updates } : item));

  const addCustomSkill = (mode: NotesAiSkillMode) => {
    const id = newNotesCustomSkillId();
    const skill: NotesAiSkill = {
      id,
      name: t(
        mode === "selection"
          ? "settings.notes.aiSkillsNewSelectionName"
          : "settings.notes.aiSkillsNewCursorName"
      ).slice(0, NOTES_AI_SKILL_MAX_NAME),
      prompt: t("settings.notes.aiSkillsNewPrompt"),
      builtin: false,
      enabled: true,
      mode,
    };
    setAutoOpenId(id);
    saveSkills([...listRef.current, skill]);
  };

  const renderGroup = (mode: NotesAiSkillMode) => {
    const group = listRef.current.filter((skill) => skill.mode === mode);
    return (
      <div className="st-notes-skill-group" data-testid={`notes-skill-group-${mode}`}>
        <div className="st-notes-skill-group-head">
          <div>
            <h4 className="st-notes-skill-group-title">
              {t(
                mode === "selection"
                  ? "settings.notes.aiSkillsGroupSelection"
                  : "settings.notes.aiSkillsGroupCursor"
              )}
            </h4>
            <p className="st-hint">
              {t(
                mode === "selection"
                  ? "settings.notes.aiSkillsGroupHintSelection"
                  : "settings.notes.aiSkillsGroupHintCursor"
              )}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            id={`notes-skill-add-${mode}`}
            data-testid={`notes-skill-add-${mode}`}
            onClick={() => addCustomSkill(mode)}
          >
            <Plus size={14} aria-hidden="true" />
            {t(
              mode === "selection"
                ? "settings.notes.aiSkillsAddSelection"
                : "settings.notes.aiSkillsAddCursor"
            )}
          </Button>
        </div>
        <div className="st-chat-instruction-list" data-testid={`notes-skill-list-${mode}`}>
          {group.map((skill) => (
            <NotesSkillRow
              key={skill.id}
              skill={skill}
              t={t}
              autoOpen={skill.id === autoOpenId}
              onToggle={(id, enabled) =>
                saveSkills(updateSkill(id, { enabled }))
              }
              onDelete={(id) => {
                if (autoOpenId === id) setAutoOpenId(null);
                saveSkills(listRef.current.filter((item) => item.id !== id));
              }}
              onRename={(id, name) => saveSkills(updateSkill(id, { name }))}
              onPromptChange={(id, prompt) => saveSkills(updateSkill(id, { prompt }))}
              onModeChange={(id, nextMode) => {
                saveSkills(updateSkill(id, { mode: nextMode }));
              }}
            />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="st-panel" data-panel="notes" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard
        title={t("settings.notes.appearanceTitle")}
        description={t("settings.notes.appearanceHint")}
      >
        <Field label={t("notes.fontStyle")}>
          <div id="notes-default-font">
            <SegmentedControl
              ariaLabel={t("notes.fontStyle")}
              value={defaultStyle.font}
              options={(["default", "sans", "serif", "kai", "mono"] as const).map((font) => ({
                value: font,
                label: t("notes.font." + font),
                id: `notes-default-font-${font}`,
                testId: `notes-default-font-${font}`,
              }))}
              onChange={(value) =>
                saveDefaultStyle({ font: value as NoteStyle["font"] })
              }
            />
          </div>
        </Field>
        <Field label={t("notes.fontSize")}>
          <div id="notes-default-font-size">
            <SegmentedControl
              ariaLabel={t("notes.fontSize")}
              value={defaultStyle.fontSize}
              options={(["sm", "md", "lg", "xl"] as const).map((size) => ({
                value: size,
                label: t("notes.fontSize." + size),
                id: `notes-default-font-size-${size}`,
                testId: `notes-default-font-size-${size}`,
              }))}
              onChange={(value) =>
                saveDefaultStyle({ fontSize: value as NoteStyle["fontSize"] })
              }
            />
          </div>
        </Field>
        <Field
          label={t("notes.fullWidth")}
          hint={t("notes.fullWidthDesc")}
          action={
            <Switch
              id="notes-default-full-width"
              size="sm"
              checked={defaultStyle.fullWidth}
              aria-label={t("notes.fullWidth")}
              onCheckedChange={(checked) =>
                saveDefaultStyle({ fullWidth: checked === true })
              }
            />
          }
        />
        <Field
          label={t("notes.toc")}
          hint={t("notes.tocDesc")}
          action={
            <Switch
              id="notes-default-toc"
              size="sm"
              checked={defaultStyle.toc}
              aria-label={t("notes.toc")}
              onCheckedChange={(checked) =>
                saveDefaultStyle({ toc: checked === true })
              }
            />
          }
        />
      </PanelCard>
      <PanelCard
        title={t("settings.notes.listDefaultsTitle")}
        description={t("settings.notes.listDefaultsHint")}
      >
        <Field label={t("notes.listDefaults.ordered")}>
          <SelectControl
            id="notes-default-ordered-list"
            data-testid="notes-default-ordered-list"
            value={listDefaults.ordered}
            ariaLabel={t("notes.listDefaults.ordered")}
            options={NOTES_ORDERED_LIST_STYLES.map((style) => ({
              value: style,
              label: t(NOTES_LIST_STYLE_LABEL_KEYS[style]),
            }))}
            onChange={(value) => form.save({ notes: { orderedListStyle: value } })}
          />
        </Field>
        <Field label={t("notes.listDefaults.unordered")}>
          <SelectControl
            id="notes-default-unordered-list"
            data-testid="notes-default-unordered-list"
            value={listDefaults.unordered}
            ariaLabel={t("notes.listDefaults.unordered")}
            options={NOTES_UNORDERED_LIST_STYLES.map((style) => ({
              value: style,
              label: t(NOTES_LIST_STYLE_LABEL_KEYS[style]),
            }))}
            onChange={(value) => form.save({ notes: { unorderedListStyle: value } })}
          />
        </Field>
      </PanelCard>
      <PanelCard
        title={t("settings.notes.selectionToolbarTitle")}
        description={t("settings.notes.selectionToolbarHint")}
      >
        <div className="st-notes-toolbar-config" data-testid="notes-toolbar-settings">
          {selectionToolbar.map((id, index) => {
            const name = toolbarName(id);
            return (
              <Field
                key={id}
                label={name}
                data-testid={`notes-toolbar-item-${id}`}
                action={
                  <div className="st-notes-toolbar-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 shrink-0 px-0"
                      aria-label={`${t("settings.notes.selectionToolbarMoveUp")} ${name}`}
                      title={t("settings.notes.selectionToolbarMoveUp")}
                      data-testid={`notes-toolbar-up-${id}`}
                      disabled={index === 0}
                      onClick={() => moveToolbarItem(index, -1)}
                    >
                      <ArrowUp size={14} aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 shrink-0 px-0"
                      aria-label={`${t("settings.notes.selectionToolbarMoveDown")} ${name}`}
                      title={t("settings.notes.selectionToolbarMoveDown")}
                      data-testid={`notes-toolbar-down-${id}`}
                      disabled={index === selectionToolbar.length - 1}
                      onClick={() => moveToolbarItem(index, 1)}
                    >
                      <ArrowDown size={14} aria-hidden="true" />
                    </Button>
                    <Switch
                      id={`notes-toolbar-enabled-${id}`}
                      size="sm"
                      checked
                      aria-label={`${t("settings.notes.selectionToolbarEnabled")} ${name}`}
                      onCheckedChange={(checked) => {
                        if (checked === false) {
                          saveSelectionToolbar(selectionToolbar.filter((item) => item !== id));
                        }
                      }}
                    />
                  </div>
                }
              />
            );
          })}
          {NOTES_SELECTION_TOOLBAR_IDS.filter((id) => !selectionToolbar.includes(id)).map((id) => {
            const name = toolbarName(id);
            return (
              <Field
                key={id}
                label={name}
                className="is-disabled"
                data-testid={`notes-toolbar-item-${id}`}
                action={
                  <div className="st-notes-toolbar-actions">
                    <Switch
                      id={`notes-toolbar-enabled-${id}`}
                      size="sm"
                      checked={false}
                      aria-label={`${t("settings.notes.selectionToolbarEnabled")} ${name}`}
                      onCheckedChange={(checked) => {
                        if (checked === true) saveSelectionToolbar([...selectionToolbar, id]);
                      }}
                    />
                  </div>
                }
              />
            );
          })}
          <div className="st-notes-toolbar-foot">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="notes-toolbar-reset"
              onClick={() => saveSelectionToolbar([...DEFAULT_NOTES_SELECTION_TOOLBAR])}
            >
              <RotateCcw size={13} aria-hidden="true" />
              {t("settings.notes.selectionToolbarReset")}
            </Button>
          </div>
        </div>
      </PanelCard>
      <PanelCard
        title={t("settings.notes.aiSkillsTitle")}
        description={t("settings.notes.aiSkillsHint")}
      >
        <div className="st-notes-skill-groups" data-testid="notes-skill-settings">
          {renderGroup("selection")}
          {renderGroup("cursor")}
        </div>
      </PanelCard>
    </div>
  );
}
