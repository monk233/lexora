import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { NotesPanel } from "./NotesPanel";
import { SettingsFormProvider } from "@/hooks/useSettingsForm";
import { I18nProvider } from "@/lib/i18n";
import { createFakeSettingsApi, type FakeSettingsApi } from "@/lib/settings/fake-api";
import type { NotesAiSkill } from "@/lib/notes/aiSkills";

function renderPanel(locale: "zh" | "en" = "zh") {
  const api = createFakeSettingsApi();
  render(
    <SettingsFormProvider api={api}>
      <I18nProvider locale={locale}>
        <NotesPanel />
      </I18nProvider>
    </SettingsFormProvider>
  );
  return api;
}

function savedSkills(api: FakeSettingsApi): NotesAiSkill[] | undefined {
  const calls = api.callsOf("update_settings");
  if (!calls.length) return undefined;
  const patch = calls[calls.length - 1].args?.patch as Record<string, any>;
  return patch?.notes?.aiSkills as NotesAiSkill[] | undefined;
}

afterEach(() => cleanup());

describe("NotesPanel AI skills", () => {
  it("renders built-in skills in interaction groups following the UI locale", async () => {
    renderPanel("zh");
    await screen.findByTestId("notes-settings-tab-aiSkills");
    fireEvent.click(screen.getByTestId("notes-settings-tab-aiSkills"));
    await screen.findByTestId("notes-skill-row-improveWriting");
    expect(screen.getByTestId("notes-skill-list-selection").querySelectorAll("[data-testid^='notes-skill-row-']")).toHaveLength(6);
    expect(screen.getByTestId("notes-skill-list-cursor").querySelectorAll("[data-testid^='notes-skill-row-']")).toHaveLength(3);
    expect(screen.getByText("改进写作")).toBeTruthy();
    expect(screen.getByText("续写")).toBeTruthy();
    expect(screen.getByText("划词改写")).toBeTruthy();
    expect(screen.getByText("光标续写")).toBeTruthy();

    cleanup();
    renderPanel("en");
    await screen.findByTestId("notes-settings-tab-aiSkills");
    fireEvent.click(screen.getByTestId("notes-settings-tab-aiSkills"));
    await screen.findByTestId("notes-skill-row-improveWriting");
    expect(screen.getByText("Improve writing")).toBeTruthy();
    expect(screen.getByText("Selection rewrite")).toBeTruthy();
  });

  it("edits a built-in prompt and resets it to the localized default", async () => {
    const api = renderPanel("zh");
    await screen.findByTestId("notes-settings-tab-aiSkills");
    fireEvent.click(screen.getByTestId("notes-settings-tab-aiSkills"));
    await screen.findByTestId("notes-skill-row-improveWriting");
    fireEvent.click(screen.getByTestId("notes-skill-edit-improveWriting"));
    const editor = (await screen.findByTestId("notes-skill-prompt-improveWriting")) as HTMLTextAreaElement;
    expect(editor.value).toContain("clarity");
    fireEvent.change(editor, { target: { value: "我的改写提示词 {editor}" } });
    fireEvent.blur(editor);
    await waitFor(() => {
      const skill = savedSkills(api)?.find((item) => item.id === "improveWriting");
      expect(skill?.prompt).toBe("我的改写提示词 {editor}");
    });

    fireEvent.click(screen.getByTestId("notes-skill-reset-improveWriting"));
    await waitFor(() => {
      const skill = savedSkills(api)?.find((item) => item.id === "improveWriting");
      expect(skill?.prompt).toBe("");
    });
    expect((screen.getByTestId("notes-skill-prompt-improveWriting") as HTMLTextAreaElement).value).toContain("clarity");
  });

  it("creates, edits and deletes a custom skill through the editor", async () => {
    const api = renderPanel("zh");
    await screen.findByTestId("notes-settings-tab-aiSkills");
    fireEvent.click(screen.getByTestId("notes-settings-tab-aiSkills"));
    await screen.findByTestId("notes-skill-tab-cursor");
    fireEvent.click(screen.getByTestId("notes-skill-tab-cursor"));
    fireEvent.click(screen.getByTestId("notes-skill-add-cursor"));
    const nameInput = (await screen.findByTestId("notes-skill-name-input")) as HTMLInputElement;
    const promptInput = screen.getByTestId("notes-skill-prompt-input") as HTMLTextAreaElement;
    fireEvent.click(screen.getByTestId("notes-skill-save"));
    expect(screen.getByTestId("notes-skill-editor-error").hidden).toBe(false);
    fireEvent.change(nameInput, { target: { value: "翻译成英文" } });
    fireEvent.change(promptInput, { target: { value: "Translate: {editor}" } });
    fireEvent.click(screen.getByTestId("notes-skill-save"));
    await waitFor(() => {
      const custom = savedSkills(api)?.find((item) => !item.builtin);
      expect(custom?.mode).toBe("cursor");
      expect(custom?.name).toBe("翻译成英文");
      expect(custom?.prompt).toBe("Translate: {editor}");
      expect(custom?.enabled).toBe(true);
    });
    const custom = savedSkills(api)!.find((item) => !item.builtin)!;
    await screen.findByTestId(`notes-skill-row-${custom.id}`);
    fireEvent.click(screen.getByTestId(`notes-skill-edit-${custom.id}`));
    await screen.findByTestId("notes-skill-editor");
    expect((screen.getByTestId("notes-skill-name-input") as HTMLInputElement).value).toBe("翻译成英文");
    fireEvent.change(screen.getByTestId("notes-skill-name-input"), {
      target: { value: "英文翻译" },
    });
    fireEvent.click(screen.getByTestId("notes-skill-save"));
    await waitFor(() => {
      expect(savedSkills(api)?.find((item) => item.id === custom.id)?.name).toBe("英文翻译");
    });
    fireEvent.click(screen.getByTestId(`notes-skill-delete-${custom.id}`));
    fireEvent.click(screen.getByTestId(`notes-skill-delete-${custom.id}`));
    await waitFor(() => {
      expect(savedSkills(api)?.some((item) => item.id === custom.id)).toBe(false);
    });
  });

  it("edits the default appearance at the top of the panel", async () => {
    const api = renderPanel("zh");
    await screen.findByTestId("notes-default-font-serif");
    fireEvent.click(screen.getByTestId("notes-default-font-serif"));
    await waitFor(() => {
      const calls = api.callsOf("update_settings");
      const patch = calls[calls.length - 1].args?.patch as Record<string, any>;
      expect(patch?.notes?.defaultStyle?.font).toBe("serif");
    });
    fireEvent.click(screen.getByTestId("notes-default-font-size-sm"));
    await waitFor(() => {
      const calls = api.callsOf("update_settings");
      const patch = calls[calls.length - 1].args?.patch as Record<string, any>;
      expect(patch?.notes?.defaultStyle?.fontSize).toBe("sm");
      expect(patch?.notes?.defaultStyle?.smallFont).toBe(true);
    });
  });

  it("saves default ordered and unordered list styles", async () => {
    const api = renderPanel("zh");
    await screen.findByTestId("notes-default-ordered-list");
    fireEvent.change(screen.getByTestId("notes-default-ordered-list"), {
      target: { value: "lower-alpha" },
    });
    await waitFor(() => {
      const calls = api.callsOf("update_settings");
      const patch = calls[calls.length - 1].args?.patch as Record<string, any>;
      expect(patch?.notes?.orderedListStyle).toBe("lower-alpha");
    });
    fireEvent.change(screen.getByTestId("notes-default-unordered-list"), {
      target: { value: "square" },
    });
    await waitFor(() => {
      const calls = api.callsOf("update_settings");
      const patch = calls[calls.length - 1].args?.patch as Record<string, any>;
      expect(patch?.notes?.unorderedListStyle).toBe("square");
    });
  });

  it("configures the selection toolbar tools and their order", async () => {
    const api = renderPanel("zh");
    await screen.findByTestId("notes-toolbar-settings");
    const savedToolbar = () => {
      const calls = api.callsOf("update_settings");
      const patch = calls[calls.length - 1]?.args?.patch as Record<string, any>;
      return patch?.notes?.selectionToolbar as string[] | undefined;
    };
    const itemOrder = () =>
      Array.from(
        screen.getByTestId("notes-toolbar-settings").querySelectorAll("[data-testid^='notes-toolbar-item-']")
      ).map((el) => el.getAttribute("data-testid"));
    expect(itemOrder().slice(0, 2)).toEqual([
      "notes-toolbar-item-askAi",
      "notes-toolbar-item-turnInto",
    ]);

    const dataTransfer = {
      data: {} as Record<string, string>,
      effectAllowed: "",
      dropEffect: "",
      setData(type: string, value: string) {
        this.data[type] = value;
      },
      getData(type: string) {
        return this.data[type] || "";
      },
      setDragImage() {},
    };
    fireEvent.dragStart(screen.getByTestId("notes-toolbar-drag-askAi"), { dataTransfer });
    fireEvent.dragOver(screen.getByTestId("notes-toolbar-item-turnInto"), { dataTransfer });
    fireEvent.drop(screen.getByTestId("notes-toolbar-item-turnInto"), { dataTransfer });
    await waitFor(() => {
      const next = savedToolbar();
      expect(next?.slice(0, 2)).toEqual(["turnInto", "askAi"]);
    });
    expect(itemOrder().slice(0, 2)).toEqual([
      "notes-toolbar-item-turnInto",
      "notes-toolbar-item-askAi",
    ]);

    fireEvent.click(document.getElementById("notes-toolbar-enabled-bold")!);
    await waitFor(() => {
      expect(savedToolbar()?.includes("bold")).toBe(false);
    });

    fireEvent.click(screen.getByTestId("notes-toolbar-reset"));
    await waitFor(() => {
      const next = savedToolbar();
      expect(next?.slice(0, 2)).toEqual(["askAi", "turnInto"]);
      expect(next?.includes("more")).toBe(false);
    });
  });

  it("drag-reorders AI skills inside their mode group", async () => {
    const api = renderPanel("zh");
    await screen.findByTestId("notes-settings-tab-aiSkills");
    fireEvent.click(screen.getByTestId("notes-settings-tab-aiSkills"));
    await screen.findByTestId("notes-skill-drag-improveWriting");
    const dataTransfer = {
      data: {} as Record<string, string>,
      effectAllowed: "",
      dropEffect: "",
      setData(type: string, value: string) {
        this.data[type] = value;
      },
      getData(type: string) {
        return this.data[type] || "";
      },
      setDragImage() {},
    };
    fireEvent.dragStart(screen.getByTestId("notes-skill-drag-emojify"), { dataTransfer });
    fireEvent.dragOver(screen.getByTestId("notes-skill-row-improveWriting"), { dataTransfer });
    fireEvent.drop(screen.getByTestId("notes-skill-row-improveWriting"), { dataTransfer });
    await waitFor(() => {
      const skills = savedSkills(api);
      expect(skills?.[0].id).toBe("emojify");
      expect(skills?.[1].id).toBe("improveWriting");
    });
  });

  it("shows one settings category per horizontal tab", async () => {
    renderPanel("zh");
    await screen.findByTestId("notes-settings-tabs");
    const tabs = screen
      .getByTestId("notes-settings-tabs")
      .querySelectorAll("[role='tab']");
    expect(Array.from(tabs).map((tab) => tab.textContent?.trim())).toEqual([
      "默认外观",
      "列表样式",
      "划词工具栏",
      "斜杠命令",
      "AI 技能",
    ]);
    expect(screen.getByTestId("notes-settings-tab-appearance").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("notes-settings-panel-appearance").hidden).toBe(false);
    expect(screen.getByTestId("notes-settings-panel-slashCommands").hidden).toBe(true);

    fireEvent.click(screen.getByTestId("notes-settings-tab-slashCommands"));
    expect(screen.getByTestId("notes-settings-tab-slashCommands").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("notes-settings-panel-appearance").hidden).toBe(true);
    expect(screen.getByTestId("notes-settings-panel-slashCommands").hidden).toBe(false);
    expect(screen.getByTestId("notes-settings-panel-aiSkills").hidden).toBe(true);
  });

  it("configures slash commands with switches and drag reordering", async () => {
    const api = renderPanel("zh");
    await screen.findByTestId("notes-settings-tab-slashCommands");
    fireEvent.click(screen.getByTestId("notes-settings-tab-slashCommands"));
    await screen.findByTestId("notes-slash-settings");
    const savedCommands = () => {
      const calls = api.callsOf("update_settings");
      const patch = calls[calls.length - 1]?.args?.patch as Record<string, any>;
      return patch?.notes?.slashCommands as string[] | undefined;
    };
    const itemOrder = () =>
      Array.from(
        screen.getByTestId("notes-slash-settings").querySelectorAll("[data-testid^='notes-slash-item-']")
      ).map((el) => el.getAttribute("data-testid"));
    expect(itemOrder().slice(0, 3)).toEqual([
      "notes-slash-item-ai",
      "notes-slash-item-text",
      "notes-slash-item-heading1",
    ]);

    const dataTransfer = {
      data: {} as Record<string, string>,
      effectAllowed: "",
      dropEffect: "",
      setData(type: string, value: string) {
        this.data[type] = value;
      },
      getData(type: string) {
        return this.data[type] || "";
      },
      setDragImage() {},
    };
    fireEvent.dragStart(screen.getByTestId("notes-slash-drag-ai"), { dataTransfer });
    fireEvent.dragOver(screen.getByTestId("notes-slash-item-text"), { dataTransfer });
    fireEvent.drop(screen.getByTestId("notes-slash-item-text"), { dataTransfer });
    await waitFor(() => {
      const next = savedCommands();
      expect(next?.slice(0, 2)).toEqual(["text", "ai"]);
    });

    fireEvent.click(document.getElementById("notes-slash-enabled-heading1")!);
    await waitFor(() => {
      expect(savedCommands()?.includes("heading1")).toBe(false);
    });
    fireEvent.click(screen.getByTestId("notes-slash-reset"));
    await waitFor(() => {
      const next = savedCommands();
      expect(next?.slice(0, 3)).toEqual(["ai", "text", "heading1"]);
      expect(next?.length).toBe(25);
    });
  });
});
