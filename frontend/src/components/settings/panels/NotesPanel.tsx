/* Quick-notes configuration: appearance, list defaults, selection toolbar,
 * slash command bar and Ask AI skills, laid out as horizontal categories. */
import {
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Switch } from "@rare-ui/core";
import {
  AudioLinesIcon,
  BaselineIcon,
  BoldIcon,
  CalendarIcon,
  ChevronRightIcon,
  Code2Icon,
  Columns3Icon,
  FilmIcon,
  FileUpIcon,
  GripVertical,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ImageIcon,
  ItalicIcon,
  LightbulbIcon,
  LinkIcon,
  ListIcon,
  ListOrdered,
  ListTodoIcon,
  MousePointer2,
  Palette,
  PaintBucketIcon,
  PenToolIcon,
  PilcrowIcon,
  Quote,
  RadicalIcon,
  RotateCcw,
  Slash,
  SmileIcon,
  SparklesIcon,
  StrikethroughIcon,
  Table,
  TableOfContentsIcon,
  TypeIcon,
  UnderlineIcon,
  WandSparklesIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field, PanelCard, SegmentedControl, SelectControl } from "@/components/settings/ui";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { translateEditorLabel } from "@/lib/notes/editorI18n";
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
import {
  DEFAULT_NOTES_SLASH_COMMANDS,
  NOTES_SLASH_COMMAND_IDS,
  NOTES_SLASH_COMMAND_LABEL_KEYS,
  normalizeNotesSlashCommands,
  type NotesSlashCommandId,
} from "@/lib/notes/slashCommands";
import { NotesAiSkillsConfig } from "@/components/settings/notes/NotesAiSkillsConfig";
import { cn } from "@/lib/utils";

const TOOLBAR_ICONS: Record<NotesSelectionToolbarId, ReactNode> = {
  askAi: <WandSparklesIcon size={15} />,
  turnInto: <PilcrowIcon size={15} />,
  fontSize: <TypeIcon size={15} />,
  textColor: <BaselineIcon size={15} />,
  backgroundColor: <PaintBucketIcon size={15} />,
  bold: <BoldIcon size={15} />,
  italic: <ItalicIcon size={15} />,
  underline: <UnderlineIcon size={15} />,
  strikethrough: <StrikethroughIcon size={15} />,
  code: <Code2Icon size={15} />,
  inlineEquation: <RadicalIcon size={15} />,
  link: <LinkIcon size={15} />,
  bulletedList: <ListIcon size={15} />,
  numberedList: <ListOrdered size={15} />,
  todoList: <ListTodoIcon size={15} />,
  emoji: <SmileIcon size={15} />,
  image: <ImageIcon size={15} />,
  video: <FilmIcon size={15} />,
  audio: <AudioLinesIcon size={15} />,
  file: <FileUpIcon size={15} />,
};

const SLASH_ICONS: Record<NotesSlashCommandId, ReactNode> = {
  ai: <SparklesIcon size={15} />,
  text: <PilcrowIcon size={15} />,
  heading1: <Heading1Icon size={15} />,
  heading2: <Heading2Icon size={15} />,
  heading3: <Heading3Icon size={15} />,
  bulletedList: <ListIcon size={15} />,
  numberedList: <ListOrdered size={15} />,
  todoList: <ListTodoIcon size={15} />,
  toggle: <ChevronRightIcon size={15} />,
  codeBlock: <Code2Icon size={15} />,
  table: <Table size={15} />,
  blockquote: <Quote size={15} />,
  callout: <LightbulbIcon size={15} />,
  emoji: <SmileIcon size={15} />,
  image: <ImageIcon size={15} />,
  video: <FilmIcon size={15} />,
  audio: <AudioLinesIcon size={15} />,
  file: <FileUpIcon size={15} />,
  tableOfContents: <TableOfContentsIcon size={15} />,
  columns3: <Columns3Icon size={15} />,
  equation: <RadicalIcon size={15} />,
  excalidraw: <PenToolIcon size={15} />,
  codeDrawing: <Code2Icon size={15} />,
  date: <CalendarIcon size={15} />,
  inlineEquation: <RadicalIcon size={15} />,
};

type NotesSettingsTab =
  | "appearance"
  | "listDefaults"
  | "selectionToolbar"
  | "slashCommands"
  | "aiSkills";

const NOTES_SETTINGS_TABS: {
  id: NotesSettingsTab;
  labelKey: string;
  icon: ReactNode;
}[] = [
  {
    id: "appearance",
    labelKey: "settings.notes.tabsAppearance",
    icon: <Palette size={15} />,
  },
  {
    id: "listDefaults",
    labelKey: "settings.notes.tabsListDefaults",
    icon: <ListOrdered size={15} />,
  },
  {
    id: "selectionToolbar",
    labelKey: "settings.notes.tabsSelectionToolbar",
    icon: <MousePointer2 size={15} />,
  },
  {
    id: "slashCommands",
    labelKey: "settings.notes.tabsSlashCommands",
    icon: <Slash size={15} />,
  },
  {
    id: "aiSkills",
    labelKey: "settings.notes.tabsAiSkills",
    icon: <SparklesIcon size={15} />,
  },
];

function reorderByDrop<T>(
  list: T[],
  idOf: (item: T) => string,
  dragId: string,
  targetId: string
): T[] {
  const from = list.findIndex((item) => idOf(item) === dragId);
  const to = list.findIndex((item) => idOf(item) === targetId);
  if (from < 0 || to < 0 || from === to) return list;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  const targetIndex = next.findIndex((item) => idOf(item) === targetId);
  next.splice(from < to ? targetIndex + 1 : targetIndex, 0, moved);
  return next;
}

export function NotesPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const notes = form.settings?.notes;
  const draggedToolbarRef = useRef<string | null>(null);
  const draggedSlashRef = useRef<string | null>(null);
  const [draggingToolbarId, setDraggingToolbarId] = useState<string | null>(null);
  const [draggingSlashId, setDraggingSlashId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NotesSettingsTab>("appearance");
  if (!notes) return null;
  const defaultStyle = normalizeNoteStyle(notes.defaultStyle);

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
  const moveToolbarItemTo = (dragId: string, targetId: string) => {
    if (dragId === targetId) return;
    saveSelectionToolbar(
      reorderByDrop(selectionToolbar, (item) => item, dragId, targetId)
    );
  };
  const slashCommands = normalizeNotesSlashCommands(notes.slashCommands);
  const saveSlashCommands = (next: string[]) => {
    form.save({ notes: { slashCommands: next } });
  };
  const slashCommandName = (id: NotesSlashCommandId) =>
    translateEditorLabel(t, t(NOTES_SLASH_COMMAND_LABEL_KEYS[id]));
  const moveSlashCommandTo = (dragId: string, targetId: string) => {
    if (dragId === targetId) return;
    saveSlashCommands(
      reorderByDrop(slashCommands, (item) => item, dragId, targetId)
    );
  };
  return (
    <div className="st-panel" data-panel="notes" aria-labelledby="workspace-title" hidden={hidden}>
      <div
        className="st-notes-tabs"
        role="tablist"
        aria-label={t("settings.notes.appearanceTitle")}
        data-testid="notes-settings-tabs"
      >
        {NOTES_SETTINGS_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`notes-settings-tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            aria-controls={`notes-settings-panel-${tab.id}`}
            className={cn("st-notes-tab", activeTab === tab.id && "is-active")}
            data-testid={`notes-settings-tab-${tab.id}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.icon}
            <span>{t(tab.labelKey)}</span>
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="notes-settings-panel-appearance"
        aria-labelledby="notes-settings-tab-appearance"
        className="st-notes-tabpanel"
        data-testid="notes-settings-panel-appearance"
        hidden={activeTab !== "appearance"}
      >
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
      </div>
      <div
        role="tabpanel"
        id="notes-settings-panel-listDefaults"
        aria-labelledby="notes-settings-tab-listDefaults"
        className="st-notes-tabpanel"
        data-testid="notes-settings-panel-listDefaults"
        hidden={activeTab !== "listDefaults"}
      >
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
      </div>
      <div
        role="tabpanel"
        id="notes-settings-panel-selectionToolbar"
        aria-labelledby="notes-settings-tab-selectionToolbar"
        className="st-notes-tabpanel"
        data-testid="notes-settings-panel-selectionToolbar"
        hidden={activeTab !== "selectionToolbar"}
      >
      <PanelCard
        title={t("settings.notes.selectionToolbarTitle")}
        description={t("settings.notes.selectionToolbarHint")}
      >
        <div className="st-notes-toolbar-config" data-testid="notes-toolbar-settings">
          {selectionToolbar.map((id) => {
            const name = toolbarName(id);
            return (
              <div
                key={id}
                onDragOver={(event) => {
                  const dragId = draggedToolbarRef.current;
                  if (!dragId || dragId === id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const dragId = draggedToolbarRef.current;
                  if (!dragId || dragId === id) return;
                  moveToolbarItemTo(dragId, id);
                  draggedToolbarRef.current = null;
                  setDraggingToolbarId(null);
                }}
              >
                <Field
                label={
                  <span
                    className="st-notes-toolbar-label"
                    style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                  >
                    <span
                      className="st-notes-drag-handle"
                      draggable
                      role="button"
                      aria-label={t("settings.notes.dragToSort")}
                      data-testid={`notes-toolbar-drag-${id}`}
                      onDragStart={(event) => {
                        draggedToolbarRef.current = id;
                        setDraggingToolbarId(id);
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", id);
                        const row = event.currentTarget.closest(".st-field") as HTMLElement | null;
                        if (row) {
                          try {
                            event.dataTransfer.setDragImage(row, 20, 18);
                          } catch {
                            // jsdom / environments without a drag image implementation.
                          }
                        }
                      }}
                      onDragEnd={() => {
                        draggedToolbarRef.current = null;
                        setDraggingToolbarId(null);
                      }}
                      onClick={(event) => event.preventDefault()}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 16,
                        height: 22,
                        flexShrink: 0,
                        cursor: "grab",
                        color: "var(--lx-ink-muted)",
                      }}
                    >
                      <GripVertical size={14} aria-hidden="true" />
                    </span>
                    <span
                      className="st-notes-toolbar-icon"
                      aria-hidden="true"
                      data-testid={`notes-toolbar-icon-${id}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 16,
                        height: 16,
                        flexShrink: 0,
                        color: "var(--lx-ink-muted)",
                      }}
                    >
                      {TOOLBAR_ICONS[id]}
                    </span>
                    <span>{name}</span>
                  </span>
                }
                className={cn(draggingToolbarId === id && "is-dragging")}
                data-testid={`notes-toolbar-item-${id}`}
                action={
                  <div className="st-notes-toolbar-actions">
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
              </div>
            );
          })}
          {NOTES_SELECTION_TOOLBAR_IDS.filter((id) => !selectionToolbar.includes(id)).map((id) => {
            const name = toolbarName(id);
            return (
              <Field
                key={id}
                label={
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span
                      className="st-notes-toolbar-icon"
                      aria-hidden="true"
                      data-testid={`notes-toolbar-icon-${id}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 16,
                        height: 16,
                        flexShrink: 0,
                        color: "var(--lx-ink-muted)",
                      }}
                    >
                      {TOOLBAR_ICONS[id]}
                    </span>
                    <span>{name}</span>
                  </span>
                }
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
      </div>
      <div
        role="tabpanel"
        id="notes-settings-panel-slashCommands"
        aria-labelledby="notes-settings-tab-slashCommands"
        className="st-notes-tabpanel"
        data-testid="notes-settings-panel-slashCommands"
        hidden={activeTab !== "slashCommands"}
      >
      <PanelCard
        title={t("settings.notes.slashCommandsTitle")}
        description={t("settings.notes.slashCommandsHint")}
      >
        <div className="st-notes-toolbar-config" data-testid="notes-slash-settings">
          {slashCommands.map((id) => {
            const name = slashCommandName(id);
            return (
              <div
                key={id}
                onDragOver={(event) => {
                  const dragId = draggedSlashRef.current;
                  if (!dragId || dragId === id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const dragId = draggedSlashRef.current;
                  if (!dragId || dragId === id) return;
                  moveSlashCommandTo(dragId, id);
                  draggedSlashRef.current = null;
                  setDraggingSlashId(null);
                }}
              >
                <Field
                  label={
                    <span
                      className="st-notes-toolbar-label"
                      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      <span
                        className="st-notes-drag-handle"
                        draggable
                        role="button"
                        aria-label={t("settings.notes.dragToSort")}
                        data-testid={`notes-slash-drag-${id}`}
                        onDragStart={(event) => {
                          draggedSlashRef.current = id;
                          setDraggingSlashId(id);
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", id);
                          const row = event.currentTarget.closest(".st-field") as HTMLElement | null;
                          if (row) {
                            try {
                              event.dataTransfer.setDragImage(row, 20, 18);
                            } catch {
                              // jsdom / environments without a drag image implementation.
                            }
                          }
                        }}
                        onDragEnd={() => {
                          draggedSlashRef.current = null;
                          setDraggingSlashId(null);
                        }}
                        onClick={(event) => event.preventDefault()}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 16,
                          height: 22,
                          flexShrink: 0,
                          cursor: "grab",
                          color: "var(--lx-ink-muted)",
                        }}
                      >
                        <GripVertical size={14} aria-hidden="true" />
                      </span>
                      <span
                        className="st-notes-toolbar-icon"
                        aria-hidden="true"
                        data-testid={`notes-slash-icon-${id}`}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 16,
                          height: 16,
                          flexShrink: 0,
                          color: "var(--lx-ink-muted)",
                        }}
                      >
                        {SLASH_ICONS[id]}
                      </span>
                      <span>{name}</span>
                    </span>
                  }
                  className={cn(draggingSlashId === id && "is-dragging")}
                  data-testid={`notes-slash-item-${id}`}
                  action={
                    <div className="st-notes-toolbar-actions">
                      <Switch
                        id={`notes-slash-enabled-${id}`}
                        size="sm"
                        checked
                        aria-label={`${t("settings.notes.slashCommandsEnabled")} ${name}`}
                        onCheckedChange={(checked) => {
                          if (checked === false) {
                            saveSlashCommands(slashCommands.filter((item) => item !== id));
                          }
                        }}
                      />
                    </div>
                  }
                />
              </div>
            );
          })}
          {NOTES_SLASH_COMMAND_IDS.filter((id) => !slashCommands.includes(id)).map((id) => {
            const name = slashCommandName(id);
            return (
              <Field
                key={id}
                label={
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span
                      className="st-notes-toolbar-icon"
                      aria-hidden="true"
                      data-testid={`notes-slash-icon-${id}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 16,
                        height: 16,
                        flexShrink: 0,
                        color: "var(--lx-ink-muted)",
                      }}
                    >
                      {SLASH_ICONS[id]}
                    </span>
                    <span>{name}</span>
                  </span>
                }
                className="is-disabled"
                data-testid={`notes-slash-item-${id}`}
                action={
                  <div className="st-notes-toolbar-actions">
                    <Switch
                      id={`notes-slash-enabled-${id}`}
                      size="sm"
                      checked={false}
                      aria-label={`${t("settings.notes.slashCommandsEnabled")} ${name}`}
                      onCheckedChange={(checked) => {
                        if (checked === true) {
                          saveSlashCommands([...slashCommands, id]);
                        }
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
              data-testid="notes-slash-reset"
              onClick={() => saveSlashCommands([...DEFAULT_NOTES_SLASH_COMMANDS])}
            >
              <RotateCcw size={13} aria-hidden="true" />
              {t("settings.notes.slashCommandsReset")}
            </Button>
          </div>
        </div>
      </PanelCard>
      </div>
      <div
        role="tabpanel"
        id="notes-settings-panel-aiSkills"
        aria-labelledby="notes-settings-tab-aiSkills"
        className="st-notes-tabpanel"
        data-testid="notes-settings-panel-aiSkills"
        hidden={activeTab !== "aiSkills"}
      >
      <PanelCard
        title={t("settings.notes.aiSkillsTitle")}
        description={t("settings.notes.aiSkillsHint")}
      >
        <NotesAiSkillsConfig />
      </PanelCard>
      </div>
    </div>
  );
}
