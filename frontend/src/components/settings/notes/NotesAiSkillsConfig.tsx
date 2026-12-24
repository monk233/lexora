/* Quick-notes Ask AI skills configuration.
 * Mirrors the selection-behavior skill design: mode tabs + add button, card
 * skill rows with drag ordering/edit/delete/switch, an inline prompt editor
 * for built-in skills and a custom skill editor card for create/edit. */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Input, InputArea, Switch } from "@rare-ui/core";
import {
  GripVertical,
  Pencil,
  Plus,
  Sparkles,
  MousePointer2,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { SegmentedControl, StatusDot } from "@/components/settings/ui";
import { useArmedConfirm } from "@/components/settings/useArmedConfirm";
import { useDragReorder, type DragHandlers } from "@/components/settings/picker/useDragReorder";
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
import { cn } from "@/lib/utils";

type NotesSettingsSkillEditor = {
  draft: NotesAiSkill;
  editing: boolean;
};

function collapseDescription(text: string): string {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function NotesSkillIcon({ mode }: { mode: NotesAiSkillMode }) {
  return mode === "cursor" ? <Sparkles size={15} /> : <MousePointer2 size={15} />;
}

function NotesBuiltinPromptEditor({
  skill,
  title,
  defaultPrompt,
  onPromptChange,
  onReset,
  t,
}: {
  skill: NotesAiSkill;
  title: string;
  defaultPrompt: string;
  onPromptChange: (id: string, prompt: string) => void;
  onReset: (id: string) => void;
  t: ReturnType<typeof useI18n>["t"];
}) {
  const [prompt, setPrompt] = useState(skill.prompt || defaultPrompt);
  const promptId = `notes-skill-prompt-${skill.id}`;
  useEffect(() => {
    setPrompt(skill.prompt || defaultPrompt);
  }, [skill.prompt, defaultPrompt]);
  const commitPrompt = () => {
    const normalized = normalizePrompt(prompt, defaultPrompt);
    if (normalized !== skill.prompt) onPromptChange(skill.id, normalized);
    setPrompt(normalized || defaultPrompt);
  };
  return (
    <>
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
        <Button
          type="button"
          variant="ghost"
          size="sm"
          id={`notes-skill-prompt-reset-${skill.id}`}
          data-testid={`notes-skill-reset-${skill.id}`}
          onClick={() => {
            setPrompt(defaultPrompt);
            onReset(skill.id);
          }}
        >
          {t("settings.notes.aiSkillsReset")}
        </Button>
      </div>
    </>
  );
}

function NotesSkillRow({
  skill,
  t,
  canDrag,
  dragHandlers,
  dragging,
  dropBefore,
  dropAfter,
  promptOpen,
  editing,
  onEdit,
  onToggle,
  onDelete,
  onPromptChange,
  onPromptReset,
}: {
  skill: NotesAiSkill;
  t: ReturnType<typeof useI18n>["t"];
  canDrag: boolean;
  dragHandlers: DragHandlers;
  dragging: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  promptOpen: boolean;
  editing: boolean;
  onEdit: (skill: NotesAiSkill) => void;
  onToggle: (id: string, enabled: boolean) => void;
  onDelete: (id: string) => void;
  onPromptChange: (id: string, prompt: string) => void;
  onPromptReset: (id: string) => void;
}) {
  const title = getNotesAiSkillName(t, skill);
  const defaultPrompt = skill.builtin
    ? getNotesAiSkillDefaultPrompt(t, skill.id)
    : "";
  const description = collapseDescription(skill.prompt || defaultPrompt);
  const remove = useArmedConfirm(() => onDelete(skill.id));
  const enabled = skill.enabled !== false;
  const custom = !skill.builtin;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLLIElement>) => {
    if (!custom) return;
    if (event.key === "Escape") {
      remove.cancel();
      return;
    }
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter") {
      event.preventDefault();
      onEdit(skill);
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      remove.arm();
    }
  };

  return (
    <li
      data-testid={`notes-skill-row-${skill.id}`}
      data-skill-mode={skill.mode}
      data-disabled={enabled ? undefined : "true"}
      data-dragging={dragging ? "true" : undefined}
      data-drop={dropBefore ? "before" : dropAfter ? "after" : undefined}
      tabIndex={custom ? 0 : undefined}
      className={cn(
        "st-skill-item",
        !enabled && "is-disabled",
        dragging && "is-dragging",
        dropBefore && "is-drop-before",
        dropAfter && "is-drop-after"
      )}
      onKeyDown={onKeyDown}
      {...dragHandlers}
    >
      <div className="st-skill-line">
        <span
          role="img"
          aria-label={t("settings.notes.dragToSort")}
          data-testid={`notes-skill-drag-${skill.id}`}
          className={cn("st-skill-handle", canDrag && "can-drag")}
        >
          <GripVertical size={16} aria-hidden="true" />
        </span>
        <span className="st-skill-icon" aria-hidden="true">
          <NotesSkillIcon mode={skill.mode} />
        </span>
        <div className="st-skill-main">
          <div className="st-skill-name-row">
            <span className="st-skill-name">{title}</span>
            {custom ? (
              <span className="st-skill-kind-badge">
                {t(
                  skill.mode === "selection"
                    ? "settings.notes.aiSkillsGroupSelection"
                    : "settings.notes.aiSkillsGroupCursor"
                )}
              </span>
            ) : null}
          </div>
          {description ? <span className="st-skill-desc">{description}</span> : null}
        </div>
        <div className="st-skill-actions">
          <button
            type="button"
            className="st-icon-btn"
            data-testid={`notes-skill-edit-${skill.id}`}
            aria-label={t("settings.notes.aiSkillsEdit")}
            aria-expanded={promptOpen || editing}
            onClick={() => onEdit(skill)}
          >
            <Pencil size={14} aria-hidden="true" />
          </button>
          {custom ? (
            <button
              type="button"
              className={cn("st-icon-btn st-icon-danger", remove.armed && "is-armed")}
              data-testid={`notes-skill-delete-${skill.id}`}
              data-armed={remove.armed ? "1" : undefined}
              aria-label={
                remove.armed
                  ? t("settings.action.confirmDeleteAgain")
                  : t("settings.notes.aiSkillsDelete")
              }
              onClick={remove.arm}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          ) : null}
          <Switch
            id={`notes-skill-enabled-${skill.id}`}
            size="sm"
            checked={enabled}
            aria-label={t("settings.notes.aiSkillsEnabled")}
            onCheckedChange={(checked) => onToggle(skill.id, checked === true)}
          />
        </div>
      </div>
      {skill.builtin && promptOpen ? (
        <div className="st-skill-prompt">
          <NotesBuiltinPromptEditor
            skill={skill}
            title={title}
            defaultPrompt={defaultPrompt}
            onPromptChange={onPromptChange}
            onReset={onPromptReset}
            t={t}
          />
        </div>
      ) : null}
    </li>
  );
}

function NotesSkillList({
  mode,
  hidden,
  skills,
  editingId,
  openPromptId,
  onReorder,
  onEdit,
  onToggle,
  onDelete,
  onPromptChange,
  onPromptReset,
  t,
}: {
  mode: NotesAiSkillMode;
  hidden: boolean;
  skills: NotesAiSkill[];
  editingId: string | null;
  openPromptId: string | null;
  onReorder: (mode: NotesAiSkillMode, nextEnabledIds: string[]) => void;
  onEdit: (skill: NotesAiSkill) => void;
  onToggle: (id: string, enabled: boolean) => void;
  onDelete: (id: string) => void;
  onPromptChange: (id: string, prompt: string) => void;
  onPromptReset: (id: string) => void;
  t: ReturnType<typeof useI18n>["t"];
}) {
  const enabled = skills.filter((skill) => skill.enabled !== false);
  const disabled = skills.filter((skill) => skill.enabled === false);
  const ordered = [...enabled, ...disabled];
  const dragIds = enabled.map((skill) => skill.id);
  const drag = useDragReorder({
    ids: dragIds,
    canDrag: (id) => dragIds.includes(id),
    onReorder: (next) => onReorder(mode, next),
  });
  const testId =
    mode === "selection"
      ? "notes-skill-list-selection"
      : "notes-skill-list-cursor";
  return (
    <ul id={testId} data-testid={testId} hidden={hidden} className="st-skill-list">
      {ordered.map((skill) => (
        <NotesSkillRow
          key={skill.id}
          skill={skill}
          t={t}
          canDrag={dragIds.includes(skill.id)}
          dragHandlers={drag.handlers(skill.id)}
          dragging={drag.dragId === skill.id}
          dropBefore={
            drag.overId === skill.id &&
            drag.dragId !== skill.id &&
            !drag.overAfter
          }
          dropAfter={
            drag.overId === skill.id &&
            drag.dragId !== skill.id &&
            drag.overAfter
          }
          promptOpen={openPromptId === skill.id}
          editing={editingId === skill.id}
          onEdit={onEdit}
          onToggle={onToggle}
          onDelete={onDelete}
          onPromptChange={onPromptChange}
          onPromptReset={onPromptReset}
        />
      ))}
    </ul>
  );
}

function NotesSkillEditor({
  draft,
  editing,
  onSave,
  onCancel,
  onDelete,
  t,
}: {
  draft: NotesAiSkill;
  editing: boolean;
  onSave: (draft: NotesAiSkill) => void;
  onCancel: () => void;
  onDelete?: () => void;
  t: ReturnType<typeof useI18n>["t"];
}) {
  const [value, setValue] = useState<NotesAiSkill>(() => ({ ...draft }));
  const [errors, setErrors] = useState<{ name?: boolean; prompt?: boolean }>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const remove = useArmedConfirm(() => onDelete?.());

  useEffect(() => {
    rootRef.current?.scrollIntoView?.({ block: "nearest" });
    nameRef.current?.focus();
  }, []);

  const patch = (next: Partial<NotesAiSkill>) => {
    setValue((previous) => ({ ...previous, ...next }));
  };

  const save = () => {
    const name = value.name.trim().slice(0, NOTES_AI_SKILL_MAX_NAME);
    const prompt = value.prompt.trim().slice(0, NOTES_AI_SKILL_MAX_PROMPT);
    const nextErrors = { name: !name, prompt: !prompt };
    setErrors(nextErrors);
    if (nextErrors.name) {
      nameRef.current?.focus();
      return;
    }
    if (nextErrors.prompt) {
      promptRef.current?.focus();
      return;
    }
    onSave({ ...value, name, prompt });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      save();
    }
  };

  const activeError = errors.name || errors.prompt;

  return (
    <div
      ref={rootRef}
      id="notes-skill-editor"
      data-testid="notes-skill-editor"
      role="group"
      aria-label={t(
        editing
          ? "settings.notes.aiSkillsEditorEdit"
          : "settings.notes.aiSkillsEditorNew"
      )}
      className="st-editor"
      onKeyDown={onKeyDown}
    >
      <div className="st-editor-head">
        <div className="st-editor-title-wrap">
          <span className="st-editor-title">
            {t(
              editing
                ? "settings.notes.aiSkillsEditorEdit"
                : "settings.notes.aiSkillsEditorNew"
            )}
          </span>
          <span className="st-editor-sub">
            {t("settings.notes.aiSkillsPromptHint")}
          </span>
        </div>
      </div>
      <div className="st-editor-body">
        <div className="st-editor-section">
          <span className="st-label">{t("settings.notes.aiSkillsMode")}</span>
          <SegmentedControl
            ariaLabel={t("settings.notes.aiSkillsMode")}
            mode="pressed"
            value={value.mode}
            options={[
              {
                value: "selection",
                label: t("settings.notes.aiSkillsGroupSelection"),
                id: `notes-skill-editor-mode-selection-${draft.id}`,
                testId: "notes-skill-editor-mode-selection",
                data: { "data-skill-kind": "selection" },
              },
              {
                value: "cursor",
                label: t("settings.notes.aiSkillsGroupCursor"),
                id: `notes-skill-editor-mode-cursor-${draft.id}`,
                testId: "notes-skill-editor-mode-cursor",
                data: { "data-skill-kind": "cursor" },
              },
            ]}
            onChange={(mode) =>
              patch({ mode: mode === "cursor" ? "cursor" : "selection" })
            }
          />
          <p className="st-hint">{t("settings.notes.aiSkillsModeHint")}</p>
        </div>

        <div className="st-editor-section">
          <label htmlFor="notes-skill-editor-name" className="st-label">
            {t("settings.notes.aiSkillsNamePlaceholder")}
          </label>
          <Input
            ref={nameRef}
            id="notes-skill-editor-name"
            data-testid="notes-skill-name-input"
            type="text"
            maxLength={NOTES_AI_SKILL_MAX_NAME}
            autoComplete="off"
            spellCheck={false}
            placeholder={t("settings.notes.aiSkillsNamePlaceholder")}
            value={value.name}
            className={cn(errors.name && "st-input-invalid")}
            onChange={(event) => {
              patch({ name: event.target.value });
              setErrors((previous) => ({ ...previous, name: false }));
            }}
          />
        </div>

        <div className="st-editor-section">
          <label htmlFor="notes-skill-editor-prompt" className="st-label">
            Prompt
          </label>
          <InputArea
            ref={promptRef}
            id="notes-skill-editor-prompt"
            data-testid="notes-skill-prompt-input"
            rows={6}
            maxLength={NOTES_AI_SKILL_MAX_PROMPT}
            spellCheck={false}
            placeholder={t("settings.notes.aiSkillsPromptPlaceholder")}
            value={value.prompt}
            className={cn("st-textarea", errors.prompt && "st-input-invalid")}
            onChange={(event) => {
              patch({ prompt: event.target.value });
              setErrors((previous) => ({ ...previous, prompt: false }));
            }}
          />
          <p className="st-hint">{t("settings.notes.aiSkillsPromptHint")}</p>
        </div>

        <p
          role="alert"
          className="st-error"
          hidden={!activeError}
          data-testid="notes-skill-editor-error"
        >
          {activeError ? (
            <>
              <StatusDot tone="error" />
              <span>{t("settings.notes.aiSkillsSaveError")}</span>
            </>
          ) : null}
        </p>

        <div className="st-editor-actions">
          <Button
            type="button"
            size="sm"
            data-testid="notes-skill-save"
            onClick={save}
          >
            {t("settings.action.save")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="notes-skill-cancel"
            onClick={onCancel}
          >
            {t("common.cancel")}
          </Button>
          {editing && onDelete ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="ml-auto"
              data-testid="notes-skill-editor-delete"
              data-armed={remove.armed ? "1" : undefined}
              onClick={remove.arm}
            >
              {t(
                remove.armed
                  ? "settings.action.confirmDeleteAgain"
                  : "settings.action.delete"
              )}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function NotesAiSkillsConfig() {
  const form = useSettingsForm();
  const { t } = useI18n();
  const notes = form.settings?.notes;
  const skills = useMemo(
    () => normalizeNotesAiSkills(notes?.aiSkills),
    [notes?.aiSkills]
  );
  const [activeMode, setActiveMode] = useState<NotesAiSkillMode>("selection");
  const [editor, setEditor] = useState<NotesSettingsSkillEditor | null>(null);
  const [openPromptId, setOpenPromptId] = useState<string | null>(null);

  useEffect(() => {
    if (
      editor?.editing &&
      !skills.some((skill) => skill.id === editor.draft.id)
    ) {
      setEditor(null);
    }
  }, [editor, skills]);

  if (!notes) return null;

  const saveSkills = (next: NotesAiSkill[]) => {
    form.save({ notes: { aiSkills: next } });
  };
  const updateSkill = (id: string, updates: Partial<NotesAiSkill>) =>
    skills.map((skill) =>
      skill.id === id ? { ...skill, ...updates } : skill
    );

  const openNewSkill = (mode: NotesAiSkillMode) => {
    setOpenPromptId(null);
    setEditor({
      draft: {
        id: newNotesCustomSkillId(),
        name: "",
        prompt: "",
        builtin: false,
        enabled: true,
        mode,
      },
      editing: false,
    });
  };

  const openEditSkill = (skill: NotesAiSkill) => {
    if (skill.builtin) {
      setEditor(null);
      setOpenPromptId((previous) => (previous === skill.id ? null : skill.id));
      return;
    }
    setOpenPromptId(null);
    setEditor({ draft: { ...skill }, editing: true });
  };

  const saveCustomSkill = (draft: NotesAiSkill) => {
    const current = skills;
    const index = current.findIndex((skill) => skill.id === draft.id);
    if (editor?.editing && index < 0) {
      setEditor(null);
      return;
    }
    const next = current.slice();
    if (index >= 0) next[index] = draft;
    else next.push(draft);
    saveSkills(next);
    setActiveMode(draft.mode);
    setEditor(null);
  };

  const deleteSkill = (id: string) => {
    saveSkills(skills.filter((skill) => skill.id !== id));
    if (editor?.draft.id === id) setEditor(null);
    if (openPromptId === id) setOpenPromptId(null);
  };

  const toggleSkill = (id: string, enabled: boolean) => {
    saveSkills(updateSkill(id, { enabled }));
  };

  const reorderSkills = (mode: NotesAiSkillMode, nextEnabledIds: string[]) => {
    const current = skills;
    const byId = new Map(current.map((skill) => [skill.id, skill]));
    const slots: number[] = [];
    current.forEach((skill, index) => {
      if (skill.mode === mode && skill.enabled !== false) slots.push(index);
    });
    const next = current.slice();
    slots.forEach((slot, index) => {
      const moved = byId.get(nextEnabledIds[index]);
      if (moved) next[slot] = moved;
    });
    saveSkills(next);
  };

  const counts = {
    selection: skills.filter(
      (skill) => skill.mode === "selection" && skill.enabled !== false
    ).length,
    cursor: skills.filter(
      (skill) => skill.mode === "cursor" && skill.enabled !== false
    ).length,
  };

  return (
    <div className="st-notes-ai-skills" data-testid="notes-skill-settings">
      <div className="st-skill-tabs-row">
        <SegmentedControl
          ariaLabel={t("settings.notes.aiSkillsMode")}
          mode="tab"
          value={activeMode}
          options={[
            {
              value: "selection",
              label: t("settings.notes.aiSkillsGroupSelection"),
              id: "notes-skill-tab-selection",
              testId: "notes-skill-tab-selection",
              ariaControls: "notes-skill-list-selection",
              data: { "data-skill-tab": "selection" },
              badge: (
                <span className="st-segment-count">
                  ({counts.selection})
                </span>
              ),
            },
            {
              value: "cursor",
              label: t("settings.notes.aiSkillsGroupCursor"),
              id: "notes-skill-tab-cursor",
              testId: "notes-skill-tab-cursor",
              ariaControls: "notes-skill-list-cursor",
              data: { "data-skill-tab": "cursor" },
              badge: (
                <span className="st-segment-count">
                  ({counts.cursor})
                </span>
              ),
            },
          ]}
          onChange={(value) => {
            setActiveMode(value === "cursor" ? "cursor" : "selection");
            setOpenPromptId(null);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="st-add-skill"
          id={`notes-skill-add-${activeMode}`}
          data-testid={`notes-skill-add-${activeMode}`}
          onClick={() => openNewSkill(activeMode)}
        >
          <Plus size={14} aria-hidden="true" />
          {t(
            activeMode === "selection"
              ? "settings.notes.aiSkillsAddSelection"
              : "settings.notes.aiSkillsAddCursor"
          )}
        </Button>
      </div>

      <div className="st-skill-lists">
        {(["selection", "cursor"] as const).map((mode) => (
          <NotesSkillList
            key={mode}
            mode={mode}
            hidden={activeMode !== mode}
            skills={skills.filter((skill) => skill.mode === mode)}
            editingId={editor?.draft.id ?? null}
            openPromptId={openPromptId}
            onReorder={reorderSkills}
            onEdit={openEditSkill}
            onToggle={toggleSkill}
            onDelete={deleteSkill}
            onPromptChange={(id, prompt) =>
              saveSkills(updateSkill(id, { prompt }))
            }
            onPromptReset={(id) =>
              saveSkills(updateSkill(id, { prompt: "" }))
            }
            t={t}
          />
        ))}
      </div>

      {editor ? (
        <NotesSkillEditor
          key={`${editor.draft.id}:${editor.editing ? "edit" : "new"}`}
          draft={editor.draft}
          editing={editor.editing}
          onSave={saveCustomSkill}
          onCancel={() => setEditor(null)}
          onDelete={
            editor.editing
              ? () => deleteSkill(editor.draft.id)
              : undefined
          }
          t={t}
        />
      ) : null}
    </div>
  );
}
