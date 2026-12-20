/* Quick-chat settings: enable switch, system prompt override and the
 * slash-command instruction list (built-in presets + custom commands). */
import { useEffect, useRef, useState } from "react";
import { InputArea, Switch } from "@rare-ui/core";
import { Pencil, Plus, Trash2 } from "lucide-react";

import { InstructionIcon } from "@/components/chat/InstructionIcon";
import { Button } from "@/components/ui/button";
import { Field, PanelCard } from "@/components/settings/ui";
import { PromptEditor } from "@/components/settings/picker/PromptEditor";
import { useSettingsForm, useSettingsTextField } from "@/hooks/useSettingsForm";
import type { ChatInstruction } from "@/lib/settings/types";
import { normalizePrompt } from "@/lib/settings/skills";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function InstructionRow({
  instruction,
  onToggle,
  onDelete,
  onRename,
  buildPromptPatch,
  resetPrompt,
}: {
  instruction: ChatInstruction;
  onToggle: (id: string, enabled: boolean) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
  buildPromptPatch: (id: string, prompt: string) => ChatInstruction[];
  resetPrompt: (id: string) => void;
}) {
  const { t } = useI18n();
  const form = useSettingsForm();
  const [name, setName] = useState(instruction.name);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setName(instruction.name);
  }, [instruction.name]);
  const title = instruction.builtin
    ? t(`chat.instruction.${instruction.id}.name`)
    : instruction.name || t("chat.instruction.unnamed");
  const defaultPrompt = instruction.builtin
    ? t(`chat.instruction.${instruction.id}.prompt`)
    : "";
  const draftId = `chat:instruction:${instruction.id}:prompt`;
  const field = useSettingsTextField({
    id: draftId,
    value: instruction.prompt || defaultPrompt,
    build: (raw) => ({
      chat: {
        instructions: buildPromptPatch(
          instruction.id,
          normalizePrompt(raw, defaultPrompt)
        ),
      },
    }),
    multiline: true,
  });
  const commitName = () => {
    const next = name.trim();
    if (next === instruction.name) {
      setName(instruction.name);
      return;
    }
    onRename(instruction.id, next);
  };
  const toggleEditor = () => {
    if (open) form.flushDraft(draftId);
    setOpen((previous) => !previous);
  };
  const reset = () => {
    form.cancelDraft(draftId);
    resetPrompt(instruction.id);
  };

  return (
    <div
      className={cn("st-chat-instruction", !instruction.enabled && "is-disabled")}
      data-testid={`chat-instruction-row-${instruction.id}`}
    >
      <div className="st-chat-instruction-head">
        <div className="st-chat-instruction-title">
          <span className="st-chat-instruction-icon" aria-hidden="true">
            <InstructionIcon id={instruction.id} size={15} />
          </span>
          {instruction.builtin ? (
            <span className="st-chat-instruction-name">{title}</span>
          ) : (
            <input
              type="text"
              className="st-chat-instruction-name-input"
              value={name}
              maxLength={20}
              placeholder={t("settings.chat.customInstructionName")}
              aria-label={t("settings.chat.customInstructionName")}
              data-testid={`chat-instruction-name-${instruction.id}`}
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
            data-testid={`chat-instruction-edit-${instruction.id}`}
            aria-label={t("settings.chat.editInstruction")}
            aria-expanded={open}
            onClick={toggleEditor}
          >
            <Pencil size={14} aria-hidden="true" />
          </button>
          <Switch
            id={`chat-instruction-enabled-${instruction.id}`}
            size="sm"
            checked={instruction.enabled !== false}
            aria-label={t("settings.chat.instructionEnabled")}
            onCheckedChange={(checked) => onToggle(instruction.id, checked === true)}
          />
          {!instruction.builtin ? (
            <button
              type="button"
              className="st-icon-btn st-chat-instruction-delete"
              data-testid={`chat-instruction-delete-${instruction.id}`}
              aria-label={t("settings.chat.deleteInstruction")}
              onClick={() => onDelete(instruction.id)}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {open ? (
        <div className="st-chat-instruction-editor">
          <InputArea
            {...field}
            id={`chat-instruction-prompt-${instruction.id}`}
            className="st-textarea"
            rows={4}
            maxLength={2000}
            spellCheck={false}
            placeholder={t("settings.chat.instructionPlaceholder")}
            aria-label={title}
          />
          {instruction.builtin ? (
            <div className="st-chat-instruction-editor-foot">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                id={`chat-instruction-prompt-reset-${instruction.id}`}
                data-testid={`chat-instruction-reset-${instruction.id}`}
                onClick={reset}
              >
                {t("settings.chat.resetInstructionPrompt")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ChatPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const chat = form.settings?.chat;
  const defaultPrompt = String(form.state?.promptDefaults?.chatSystem ?? "");
  const instructions = chat?.instructions ?? [];
  const listRef = useRef<ChatInstruction[]>(instructions);
  listRef.current = instructions;
  if (!chat) return null;

  const saveInstructions = (next: ChatInstruction[]) => {
    listRef.current = next;
    form.save({ chat: { instructions: next } });
  };
  const updateInstruction = (id: string, updates: Partial<ChatInstruction>) =>
    listRef.current.map((item) => (item.id === id ? { ...item, ...updates } : item));
  const buildPromptPatch = (id: string, prompt: string) => {
    const next = updateInstruction(id, { prompt });
    listRef.current = next;
    return next;
  };
  const resetPrompt = (id: string) => {
    saveInstructions(updateInstruction(id, { prompt: "" }));
    form.notify("success", t("settings.toast.promptReset"));
  };
  const addCustomInstruction = () => {
    const id = `custom-${Date.now().toString(36)}${Math.floor(Math.random() * 1296)
      .toString(36)
      .padStart(2, "0")}`;
    saveInstructions([
      ...listRef.current,
      {
        id,
        name: t("settings.chat.newInstructionName"),
        prompt: t("settings.chat.newInstructionPrompt"),
        builtin: false,
        enabled: true,
      },
    ]);
  };

  return (
    <div className="st-panel" data-panel="chat" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <Field
          label={t("settings.chat.enabled")}
          hint={t("settings.chat.enabledHint")}
          action={
            <Switch
              id="chat-enabled"
              size="sm"
              checked={chat.enabled !== false}
              aria-label={t("settings.chat.enabled")}
              onCheckedChange={(checked) => form.save({ chat: { enabled: checked === true } })}
            />
          }
        />

        <div className="st-quick-prompt">
          <PromptEditor
            title={t("settings.chat.promptLabel")}
            draftId="chat:systemPrompt"
            textareaId="chat-system-prompt"
            resetButtonId="chat-system-prompt-reset"
            headingHint={t("settings.chat.promptHint")}
            hint={t("settings.chat.promptHintDetail")}
            placeholder={t("settings.chat.promptPlaceholder")}
            value={typeof chat.systemPrompt === "string" ? chat.systemPrompt : ""}
            defaultPrompt={defaultPrompt}
            buildPatch={(normalized) => ({ chat: { systemPrompt: normalized } })}
            onReset={() => {
              form.save({ chat: { systemPrompt: "" } });
              form.notify("success", t("settings.toast.promptReset"));
            }}
            resetLabel={t("settings.chat.resetPrompt")}
            collapsible={false}
            testId="chat-prompt-editor"
          />
        </div>
      </PanelCard>

      <PanelCard>
        <div className="st-chat-instructions-head">
          <div>
            <h3 className="st-chat-instructions-title">
              {t("settings.chat.instructionsTitle")}
            </h3>
            <p className="st-hint">{t("settings.chat.instructionsHint")}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            id="chat-instruction-add"
            data-testid="chat-instruction-add"
            onClick={addCustomInstruction}
          >
            <Plus size={14} aria-hidden="true" />
            {t("settings.chat.addInstruction")}
          </Button>
        </div>
        <div className="st-chat-instruction-list" data-testid="chat-instruction-list">
          {instructions.map((instruction) => (
            <InstructionRow
              key={instruction.id}
              instruction={instruction}
              onToggle={(id, enabled) => {
                const next = updateInstruction(id, { enabled });
                listRef.current = next;
                form.save({ chat: { instructions: next } });
              }}
              onDelete={(id) =>
                saveInstructions(listRef.current.filter((item) => item.id !== id))
              }
              onRename={(id, name) => {
                const next = updateInstruction(id, { name });
                listRef.current = next;
                form.save({ chat: { instructions: next } });
              }}
              buildPromptPatch={buildPromptPatch}
              resetPrompt={resetPrompt}
            />
          ))}
        </div>
      </PanelCard>
    </div>
  );
}
