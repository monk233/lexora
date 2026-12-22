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
    await screen.findByTestId("notes-skill-row-improveWriting");
    expect(screen.getByTestId("notes-skill-list-selection").querySelectorAll("[data-testid^='notes-skill-row-']")).toHaveLength(6);
    expect(screen.getByTestId("notes-skill-list-cursor").querySelectorAll("[data-testid^='notes-skill-row-']")).toHaveLength(3);
    expect(screen.getByText("改进写作")).toBeTruthy();
    expect(screen.getByText("续写")).toBeTruthy();
    expect(screen.getByText("划词改写")).toBeTruthy();
    expect(screen.getByText("光标续写")).toBeTruthy();

    cleanup();
    renderPanel("en");
    await screen.findByTestId("notes-skill-row-improveWriting");
    expect(screen.getByText("Improve writing")).toBeTruthy();
    expect(screen.getByText("Selection rewrite")).toBeTruthy();
  });

  it("edits a built-in prompt and resets it to the localized default", async () => {
    const api = renderPanel("zh");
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

  it("adds a custom cursor skill and supports deleting it", async () => {
    const api = renderPanel("zh");
    await screen.findByTestId("notes-skill-row-continueWrite");
    fireEvent.click(screen.getByTestId("notes-skill-add-cursor"));
    await waitFor(() => {
      const custom = savedSkills(api)?.find((item) => !item.builtin);
      expect(custom?.mode).toBe("cursor");
      expect(custom?.name).toBe("新续写技能");
      expect(custom?.enabled).toBe(true);
    });
    const custom = savedSkills(api)!.find((item) => !item.builtin)!;
    await screen.findByTestId(`notes-skill-row-${custom.id}`);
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
    fireEvent.click(document.getElementById("notes-default-small-font")!);
    await waitFor(() => {
      const calls = api.callsOf("update_settings");
      const patch = calls[calls.length - 1].args?.patch as Record<string, any>;
      expect(patch?.notes?.defaultStyle?.smallFont).toBe(true);
    });
  });
});
