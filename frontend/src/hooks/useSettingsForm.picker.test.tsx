import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { translate } from "@/lib/i18n";
import {
  byId,
  go,
  lastUpdate,
  mutateState,
  renderSettings,
  updatePatches,
} from "@/lib/settings/test-utils";

const zh = (key: string, params?: Record<string, string | number>) =>
  translate("zh", key, params);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function setupPicker(options: Parameters<typeof renderSettings>[0] = {}) {
  const result = await renderSettings(options);
  go("picker");
  return result;
}

function rowOrder(listId: string, attr: "data-skill" | "data-capture-skill"): string[] {
  return Array.from(document.querySelectorAll(`#${listId} > li[${attr}]`)).map(
    (node) => (node.getAttribute(attr) || "") as string
  );
}

function dragRow(
  source: Element,
  target: Element,
  position: "before" | "after"
) {
  const dataTransfer = {
    effectAllowed: "",
    dropEffect: "",
    setData: vi.fn(),
    getData: vi.fn(() => ""),
  };
  target.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 200,
      bottom: 40,
      width: 200,
      height: 40,
      toJSON: () => ({}),
    }) as DOMRect;
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { clientY: position === "after" ? 30 : 5, dataTransfer });
  fireEvent.drop(target, { clientY: position === "after" ? 30 : 5, dataTransfer });
}

function lastToast(): HTMLElement | null {
  const toasts = screen.queryAllByTestId("toast");
  return toasts.length ? toasts[toasts.length - 1] : null;
}

describe("picker panel: selection behavior", () => {
  it("saves picker switches, clipboard fallback and panel mode optimistically", async () => {
    const { api } = await setupPicker();
    const enabled = byId<HTMLButtonElement>("picker-enabled");
    const compact = byId<HTMLButtonElement>("picker-compact");
    const clipboard = byId<HTMLButtonElement>("picker-clipboard-fallback");
    expect(enabled).toHaveAttribute("aria-checked", "true");
    expect(compact).toHaveAttribute("aria-checked", "true");
    expect(clipboard).toHaveAttribute("aria-checked", "true");

    fireEvent.click(enabled);
    await waitFor(() => expect(api.state.settings.picker.enabled).toBe(false));
    expect(lastUpdate(api)).toEqual({ picker: { enabled: false } });
    expect(enabled).toHaveAttribute("aria-checked", "false");

    fireEvent.click(compact);
    await waitFor(() => expect(api.state.settings.picker.compact).toBe(false));
    fireEvent.click(clipboard);
    await waitFor(() => expect(api.state.settings.picker.clipboardFallback).toBe(false));

    /* Panel mode control is removed; the default stays adaptive (auto). */
    expect(document.querySelector("#panel-mode-auto")).toBeNull();
    expect(document.querySelector("#panel-mode-scroll")).toBeNull();
    expect(api.state.settings.picker.panelMode).toBe("auto");
  });

  it("toggles text skills, keeps the legacy row order and blocks disabling the last skill", async () => {
    const { api } = await setupPicker();
    expect(rowOrder("skill-list", "data-skill")).toEqual([
      "translate",
      "summarize",
      "explain",
      "read",
      "copy",
      "search",
      "polish",
      "screenshot",
    ]);
    expect(byId("skill-tab-text-count")).toHaveTextContent("(8)");
    expect(byId("skill-tab-image-count")).toHaveTextContent("(10)");

    /* Enable a hidden built-in skill. */
    const polish = document.querySelector('[data-skill-toggle="polish"]') as HTMLButtonElement;
    expect(polish).toHaveAttribute("aria-checked", "false");
    fireEvent.click(polish);
    await waitFor(() =>
      expect(api.state.settings.picker.skills).toEqual([
        "translate",
        "summarize",
        "explain",
        "read",
        "copy",
        "search",
        "polish",
      ])
    );
    await waitFor(() =>
      expect(document.querySelector('[data-skill-toggle="polish"]')).toHaveAttribute(
        "aria-checked",
        "true"
      )
    );

    /* Disable another skill. */
    fireEvent.click(document.querySelector('[data-skill-toggle="read"]') as HTMLElement);
    await waitFor(() =>
      expect(api.state.settings.picker.skills).not.toContain("read")
    );
    expect(rowOrder("skill-list", "data-skill")).toEqual([
      "translate",
      "summarize",
      "explain",
      "copy",
      "search",
      "polish",
      "read",
      "screenshot",
    ]);

    /* Last enabled skill cannot be disabled: error toast, no write. */
    mutateState(api, (state) => {
      state.settings.picker.skills = ["translate"];
    });
    await waitFor(() =>
      expect(document.querySelector('[data-skill-toggle="read"]')).toHaveAttribute(
        "aria-checked",
        "false"
      )
    );
    const writesBefore = api.callsOf("update_settings").length;
    fireEvent.click(document.querySelector('[data-skill-toggle="translate"]') as HTMLElement);
    await waitFor(() => expect(lastToast()).toHaveTextContent(zh("settings.toast.keepOneSkill")));
    expect(api.callsOf("update_settings")).toHaveLength(writesBefore);
    expect(api.state.settings.picker.skills).toEqual(["translate"]);
    expect(document.querySelector('[data-skill-toggle="translate"]')).toHaveAttribute(
      "aria-checked",
      "true"
    );
  });

  it("reorders text skills by drag in both directions while keeping other-category slots", async () => {
    const { api } = await setupPicker({
      state: {
        settings: {
          picker: {
            skills: ["translate", "custom-img", "explain", "read"],
            captureSkills: ["pin", "custom-img"],
            customSkills: [
              {
                id: "custom-img",
                label: "Describe image",
                icon: "image",
                kind: "image",
                prompt: "Describe {text}",
              },
            ],
          },
        },
      },
    });
    /* Text rows only; the custom image skill belongs to the screenshot list. */
    expect(rowOrder("skill-list", "data-skill").slice(0, 3)).toEqual([
      "translate",
      "explain",
      "read",
    ]);

    /* Move translate down past read (drop on the lower half). */
    const translateRow = document.querySelector('[data-testid="skill-row-text-translate"]')!;
    const readRow = document.querySelector('[data-testid="skill-row-text-read"]')!;
    act(() => {
      dragRow(translateRow, readRow, "after");
    });
    await waitFor(() =>
      expect(api.state.settings.picker.skills).toEqual([
        "explain",
        "custom-img",
        "read",
        "translate",
      ])
    );
    expect(lastUpdate(api)).toEqual({
      picker: { skills: ["explain", "custom-img", "read", "translate"] },
    });
    expect(rowOrder("skill-list", "data-skill").slice(0, 3)).toEqual([
      "explain",
      "read",
      "translate",
    ]);

    /* Move translate back up before explain (drop on the upper half). */
    const translateAgain = document.querySelector(
      '[data-testid="skill-row-text-translate"]'
    )!;
    const explainRow = document.querySelector('[data-testid="skill-row-text-explain"]')!;
    act(() => {
      dragRow(translateAgain, explainRow, "before");
    });
    await waitFor(() =>
      expect(api.state.settings.picker.skills).toEqual([
        "translate",
        "custom-img",
        "explain",
        "read",
      ])
    );

    /* Dropping onto itself is a no-op. */
    const writes = api.callsOf("update_settings").length;
    act(() => {
      dragRow(explainRow, explainRow, "after");
    });
    expect(api.callsOf("update_settings")).toHaveLength(writes);
  });

  it("shows the search engine config panel and persists the selected engine", async () => {
    const { api } = await setupPicker();
    expect(screen.queryByTestId("search-engine-panel")).not.toBeInTheDocument();
    const configButton = document.querySelector("[data-search-config]") as HTMLButtonElement;
    expect(configButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(configButton);
    expect(configButton).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByTestId("search-engine-panel");
    const searchRow = screen.getByTestId("skill-row-text-search");
    expect(searchRow).toContainElement(panel);
    expect(panel).toHaveTextContent(zh("settings.hint.searchEngine"));
    const radios = within(panel).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("data-search-engine"))).toEqual([
      "google",
      "baidu",
      "bing",
    ]);
    expect(within(panel).getByRole("radio", { name: /Google/ })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    fireEvent.click(within(panel).getByRole("radio", { name: /百度/ }));
    await waitFor(() => expect(api.state.settings.picker.searchEngine).toBe("baidu"));
    expect(lastUpdate(api)).toEqual({ picker: { searchEngine: "baidu" } });
    await waitFor(() =>
      expect(within(panel).getByRole("radio", { name: /百度/ })).toHaveAttribute(
        "aria-checked",
        "true"
      )
    );
    expect(within(panel).getByRole("radio", { name: /Google/ })).toHaveAttribute(
      "aria-checked",
      "false"
    );
    fireEvent.click(configButton);
    expect(screen.queryByTestId("search-engine-panel")).not.toBeInTheDocument();
  });

  it("removes the default target language setting and manages blacklist chips with legacy validation", async () => {
    const { api } = await setupPicker();
    expect(document.getElementById("default-target-lang")).toBeNull();
    expect(api.state.settings.picker.defaultTargetLang).toBe("auto");

    const input = byId<HTMLInputElement>("blacklist-input");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "  WeChat.exe  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(api.state.settings.picker.blacklist).toEqual(["WeChat.exe"]));
    expect(input.value).toBe("");
    const chips = byId("blacklist-chips");
    expect(within(chips).getByText("WeChat.exe")).toBeInTheDocument();
    const writes = api.callsOf("update_settings").length;

    /* Duplicate (case-insensitive, .exe optional) is cleared without adding. */
    fireEvent.change(input, { target: { value: "wechat" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("");
    expect(api.callsOf("update_settings")).toHaveLength(writes);

    /* Too-long entry: error toast, no write, typed value kept. */
    const longName = "x".repeat(121);
    fireEvent.change(input, { target: { value: longName } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(zh("settings.error.processNameTooLong"))
    );
    expect(api.callsOf("update_settings")).toHaveLength(writes);
    expect(input.value).toBe(longName);

    /* Blur adds a valid pending value. */
    fireEvent.change(input, { target: { value: "Notepad.exe" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(api.state.settings.picker.blacklist).toEqual(["WeChat.exe", "Notepad.exe"])
    );

    /* Backspace on empty input removes the last chip. */
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Backspace" });
    await waitFor(() => expect(api.state.settings.picker.blacklist).toEqual(["WeChat.exe"]));

    /* Chip remove button removes the exact entry. */
    const chipRemove = within(chips).getByRole("button", {
      name: zh("settings.aria.removeBlacklist", { name: "WeChat.exe" }),
    });
    fireEvent.click(chipRemove);
    await waitFor(() => expect(api.state.settings.picker.blacklist).toEqual([]));

    /* 200-entry cap: error toast and no write. */
    mutateState(api, (state) => {
      state.settings.picker.blacklist = Array.from({ length: 200 }, (_, i) => `app-${i}.exe`);
    });
    fireEvent.change(input, { target: { value: "overflow.exe" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(zh("settings.error.blacklistFull"))
    );
    expect(api.state.settings.picker.blacklist).toHaveLength(200);
  });
});

describe("picker panel: prompts and custom skills", () => {
  it("edits and resets text-skill prompts with defaults, sentinel normalization and toasts", async () => {
    const { api } = await setupPicker();
    const defaults = api.state.promptDefaults;
    const toggleButton = document.querySelector('[data-prompt-toggle="translate"]') as HTMLButtonElement;
    expect(toggleButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggleButton);
    expect(toggleButton).toHaveAttribute("aria-expanded", "true");
    const translateInput = document.querySelector(
      '[data-prompt-input="translate"]'
    ) as HTMLTextAreaElement;
    expect(translateInput.value).toBe(defaults.translate);
    expect(document.querySelector('[data-prompt-input="wordLookup"]')).toBeNull();

    fireEvent.focus(translateInput);
    fireEvent.change(translateInput, { target: { value: "  Custom {target} prompt  " } });
    expect(api.callsOf("update_settings")).toHaveLength(0);
    fireEvent.blur(translateInput);
    await waitFor(
      () => expect(api.state.settings.picker.prompts.translate).toBe("Custom {target} prompt")
    );
    expect(lastUpdate(api)).toEqual({
      picker: { prompts: { translate: "Custom {target} prompt" } },
    });

    /* Saving the default text again stores the empty override sentinel. */
    fireEvent.focus(translateInput);
    fireEvent.change(translateInput, { target: { value: `  ${defaults.translate}  ` } });
    fireEvent.blur(translateInput);
    await waitFor(() => expect(api.state.settings.picker.prompts.translate).toBe(""));
    expect(lastUpdate(api)).toEqual({ picker: { prompts: { translate: "" } } });

    /* Ctrl+Enter flushes textarea drafts. */
    fireEvent.focus(translateInput);
    fireEvent.change(translateInput, { target: { value: "Again {target}" } });
    fireEvent.keyDown(translateInput, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(api.state.settings.picker.prompts.translate).toBe("Again {target}"));

    /* Reset discards the draft and restores the default prompt. */
    const pending = document.querySelector(
      '[data-prompt-input="translate"]'
    ) as HTMLTextAreaElement;
    fireEvent.focus(pending);
    fireEvent.change(pending, { target: { value: "Unsaved" } });
    fireEvent.click(
      document.querySelector('[data-prompt-reset="translate"]') as HTMLButtonElement
    );
    await waitFor(() => expect(api.state.settings.picker.prompts.translate).toBe(""));
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(zh("settings.toast.promptReset"))
    );
    expect(
      (document.querySelector('[data-prompt-input="translate"]') as HTMLTextAreaElement).value
    ).toBe(defaults.translate);

    /* Collapsing flushes and hides the editors. */
    fireEvent.click(toggleButton);
    expect(document.querySelector('[data-prompt-input="translate"]')).not.toBeInTheDocument();
    expect(document.querySelector('[data-prompt-input="wordLookup"]')).not.toBeInTheDocument();

    /* Image-tab capture prompts use their own defaults and patch shape. */
    fireEvent.click(byId("skill-tab-image"));
    const captureToggle = document.querySelector(
      '[data-capture-prompt-toggle="translate"]'
    ) as HTMLButtonElement;
    fireEvent.click(captureToggle);
    const captureTranslate = document.querySelector(
      '[data-capture-prompt-input="translate"]'
    ) as HTMLTextAreaElement;
    expect(captureTranslate.value).toBe(defaults.captureTranslate);
    expect(document.querySelector('[data-capture-prompt-input="wordLookup"]')).toBeNull();

    /* Explain uses its own capture default. */
    fireEvent.click(
      document.querySelector('[data-capture-prompt-toggle="explain"]') as HTMLButtonElement
    );
    expect(
      (
        document.querySelector(
          '[data-capture-prompt-input="explain"]'
        ) as HTMLTextAreaElement
      ).value
    ).toBe(defaults.captureExplain);
  });

  it("validates, creates, edits, re-types and deletes custom skills with toolbar sync", async () => {
    const { api } = await setupPicker();
    fireEvent.click(byId("add-custom-skill"));
    expect(screen.getByTestId("custom-skill-editor")).toBeInTheDocument();
    expect(byId("custom-skill-editor-title")).toHaveTextContent(zh("settings.editor.newTitle"));

    /* Empty save: required-name error, focus name, no write. */
    fireEvent.click(byId("save-custom-skill"));
    expect(byId("custom-skill-error")).toHaveTextContent(zh("settings.error.skillNameRequired"));
    expect(byId("custom-skill-error")).not.toHaveAttribute("hidden");
    expect(document.activeElement).toBe(byId("custom-skill-name"));
    expect(api.callsOf("update_settings")).toHaveLength(0);

    /* Name without prompt: prompt-required error, focus prompt. */
    const nameInput = byId<HTMLInputElement>("custom-skill-name");
    fireEvent.change(nameInput, { target: { value: "  Extract   Keywords  " } });
    fireEvent.click(byId("save-custom-skill"));
    expect(byId("custom-skill-error")).toHaveTextContent(
      zh("settings.error.promptRequiredText")
    );
    expect(document.activeElement).toBe(byId("custom-skill-prompt"));

    /* Valid save: whitespace normalized, appended to skills, toast, row appears. */
    fireEvent.change(byId("custom-skill-prompt"), {
      target: { value: "  Extract keywords: {text}  " },
    });
    fireEvent.click(byId("save-custom-skill"));
    await waitFor(() => expect(api.state.settings.picker.customSkills).toHaveLength(1));
    const created = api.state.settings.picker.customSkills[0];
    expect(created).toMatchObject({
      label: "Extract Keywords",
      kind: "text",
      prompt: "Extract keywords: {text}",
    });
    expect(created.id).toMatch(/^custom-[a-z0-9]+$/);
    expect(api.state.settings.picker.skills).toContain(created.id);
    expect(api.state.settings.picker.captureSkills).not.toContain(created.id);
    expect(
      screen.queryByTestId("custom-skill-editor")
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(
        zh("settings.toast.skillAdded", { label: "Extract Keywords" })
      )
    );
    expect(byId("skill-tab-text-count")).toHaveTextContent("(9)");
    const newRow = document.querySelector(
      `#skill-list [data-testid="skill-row-text-${created.id}"]`
    ) as HTMLElement;
    expect(newRow).toBeInTheDocument();
    expect(within(newRow).getByText("Extract Keywords")).toBeInTheDocument();
    expect(within(newRow).getByText("Extract keywords: {text}")).toBeInTheDocument();

    /* Edit the custom skill: switch its kind to image. */
    fireEvent.click(newRow.querySelector(`[data-custom-edit="${created.id}"]`) as HTMLElement);
    expect(byId("custom-skill-editor-title")).toHaveTextContent(zh("settings.editor.editTitle"));
    expect(byId<HTMLInputElement>("custom-skill-name").value).toBe("Extract Keywords");
    expect(byId<HTMLTextAreaElement>("custom-skill-prompt").value).toBe(
      "Extract keywords: {text}"
    );
    expect(byId("delete-custom-skill")).toBeInTheDocument();
    fireEvent.change(byId("custom-skill-name"), { target: { value: "Describe Image" } });
    fireEvent.click(byId("custom-skill-kind-image"));
    expect(byId("custom-skill-kind-image")).toHaveAttribute("aria-pressed", "true");
    expect(byId("custom-skill-kind-hint")).toHaveTextContent(
      zh("settings.hint.customKind.image")
    );
    fireEvent.change(byId("custom-skill-prompt"), {
      target: { value: "Describe this image in {target}" },
    });
    fireEvent.click(byId("save-custom-skill"));
    await waitFor(() => expect(api.state.settings.picker.customSkills[0]).toMatchObject({
      id: created.id,
      label: "Describe Image",
      kind: "image",
      prompt: "Describe this image in {target}",
    }));
    expect(api.state.settings.picker.skills).not.toContain(created.id);
    expect(api.state.settings.picker.captureSkills).toContain(created.id);
    await waitFor(() => expect(byId("skill-tab-image")).toHaveAttribute("aria-selected", "true"));
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(
        zh("settings.toast.skillSaved", { label: "Describe Image" })
      )
    );
    const imageRow = document.querySelector(
      `#capture-action-list [data-testid="skill-row-image-${created.id}"]`
    ) as HTMLElement;
    expect(imageRow).toBeInTheDocument();
    expect(within(imageRow).getByText(zh("settings.skillKind.image"))).toBeInTheDocument();
    expect(byId("skill-tab-text-count")).toHaveTextContent("(8)");
    expect(byId("skill-tab-image-count")).toHaveTextContent("(11)");

    /* Prompt inline edit from the custom editor (save) keeps toolbar order. */
    const captureBefore = api.state.settings.picker.captureSkills.slice();
    fireEvent.click(imageRow.querySelector(`[data-custom-edit="${created.id}"]`) as HTMLElement);
    fireEvent.change(byId("custom-skill-prompt"), {
      target: { value: "Explain the picture in {target}" },
    });
    fireEvent.click(byId("save-custom-skill"));
    await waitFor(() =>
      expect(api.state.settings.picker.customSkills[0].prompt).toBe(
        "Explain the picture in {target}"
      )
    );
    expect(api.state.settings.picker.captureSkills).toEqual(captureBefore);

    /* Delete via the row action: first click arms, second click deletes. */
    const latestRow = document.querySelector(
      `#capture-action-list [data-testid="skill-row-image-${created.id}"]`
    ) as HTMLElement;
    const deleteButton = latestRow.querySelector(
      `[data-custom-delete="${created.id}"]`
    ) as HTMLButtonElement;
    fireEvent.click(deleteButton);
    expect(deleteButton).toHaveAttribute("data-armed", "1");
    expect(api.state.settings.picker.customSkills).toHaveLength(1);
    fireEvent.click(deleteButton);
    await waitFor(() => expect(api.state.settings.picker.customSkills).toHaveLength(0));
    expect(api.state.settings.picker.captureSkills).not.toContain(created.id);
    expect(api.state.settings.picker.skills).not.toContain(created.id);
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(
        zh("settings.toast.skillDeleted", { label: "Describe Image" })
      )
    );
    expect(
      document.querySelector(`[data-testid="skill-row-image-${created.id}"]`)
    ).not.toBeInTheDocument();

    /* Delete from inside the editor is also armed. */
    fireEvent.click(byId("add-custom-skill"));
    fireEvent.change(byId("custom-skill-name"), { target: { value: "Temp skill" } });
    fireEvent.change(byId("custom-skill-prompt"), { target: { value: "Do {text}" } });
    fireEvent.click(byId("save-custom-skill"));
    await waitFor(() => expect(api.state.settings.picker.customSkills).toHaveLength(1));
    const second = api.state.settings.picker.customSkills[0];
    fireEvent.click(byId("skill-tab-text"));
    fireEvent.click(
      document.querySelector(`[data-custom-edit="${second.id}"]`) as HTMLElement
    );
    const editorDelete = byId<HTMLButtonElement>("delete-custom-skill");
    fireEvent.click(editorDelete);
    expect(editorDelete).toHaveAttribute("data-armed", "1");
    expect(editorDelete).toHaveTextContent(zh("settings.action.confirmDeleteAgain"));
    expect(api.state.settings.picker.customSkills).toHaveLength(1);
    fireEvent.click(editorDelete);
    await waitFor(() => expect(api.state.settings.picker.customSkills).toHaveLength(0));
    expect(screen.queryByTestId("custom-skill-editor")).not.toBeInTheDocument();
    expect(api.state.settings.picker.skills).not.toContain(second.id);
  });

  it("reorders capture skills, toggles them off and refreshes the image count", async () => {
    const { api } = await setupPicker({
      state: {
        settings: {
          picker: {
            captureSkills: ["pin", "shape", "arrow", "pen", "text", "mosaic", "ocr", "translate", "explain"],
          },
        },
      },
    });
    fireEvent.click(byId("skill-tab-image"));
    const imageList = byId("capture-action-list");
    expect(imageList).not.toHaveAttribute("hidden");
    expect(rowOrder("capture-action-list", "data-capture-skill")).toEqual([
      "pin",
      "shape",
      "arrow",
      "pen",
      "text",
      "mosaic",
      "ocr",
      "translate",
      "explain",
      "number",
      "longshot",
    ]);
    expect(byId("capture-actions-empty")).toHaveAttribute("hidden");
    expect(byId("skill-tab-image-count")).toHaveTextContent("(9)");

    /* Toggle "pin" off: toolbar list persists without it, count drops. */
    fireEvent.click(
      within(imageList).getByRole("switch", {
        name: zh("settings.aria.enableSkill", { name: zh("capture.pin") }),
      })
    );
    await waitFor(() => expect(api.state.settings.picker.captureSkills).not.toContain("pin"));
    await waitFor(() => expect(byId("skill-tab-image-count")).toHaveTextContent("(8)"));

    /* Drag "explain" to the front of the enabled order. */
    const explainRow = document.querySelector(
      '#capture-action-list [data-capture-skill="explain"]'
    ) as HTMLElement;
    const shapeRow = document.querySelector(
      '#capture-action-list [data-capture-skill="shape"]'
    ) as HTMLElement;
    act(() => {
      dragRow(explainRow, shapeRow, "before");
    });
    await waitFor(() =>
      expect(api.state.settings.picker.captureSkills).toEqual([
        "explain",
        "shape",
        "arrow",
        "pen",
        "text",
        "mosaic",
        "ocr",
        "translate",
      ])
    );
    expect(lastUpdate(api)).toEqual({
      picker: {
        captureSkills: [
          "explain",
          "shape",
          "arrow",
          "pen",
          "text",
          "mosaic",
          "ocr",
          "translate",
        ],
      },
    });

    /* Disable every remaining capture skill → explicit [] and empty-state hint. */
    for (const id of ["explain", "shape", "arrow", "pen", "text", "mosaic", "ocr", "translate"]) {
      const attrs = api.state.settings.picker.captureSkills;
      expect(attrs).toContain(id);
      const row = document.querySelector(
        `#capture-action-list [data-capture-skill="${id}"]`
      ) as HTMLElement;
      const labelKey = `capture.${id}`;
      fireEvent.click(
        within(row).getByRole("switch", {
          name: zh("settings.aria.enableSkill", { name: zh(labelKey) }),
        })
      );
      await waitFor(() =>
        expect(api.state.settings.picker.captureSkills).not.toContain(id)
      );
    }
    await waitFor(() => expect(api.state.settings.picker.captureSkills).toEqual([]));
    await waitFor(() => expect(byId("skill-tab-image-count")).toHaveTextContent("(0)"));
    expect(byId("capture-actions-empty")).not.toHaveAttribute("hidden");
    expect(byId("capture-actions-empty")).toHaveTextContent(zh("settings.hint.captureEmpty"));
    /* Clearing the toolbar is a valid explicit [] (allowEmpty for captureSkills). */
    const finalPatch = updatePatches(api).reverse().find((patch) => {
      const picker = (patch as { picker?: { captureSkills?: unknown } }).picker;
      return picker && Object.prototype.hasOwnProperty.call(picker, "captureSkills");
    });
    expect((finalPatch as { picker: { captureSkills: string[] } }).picker.captureSkills).toEqual([]);
  });
});

describe("quick translate panel", () => {
  it("edits and resets both prompts and arms history clearing", async () => {
    const { api } = await renderSettings();
    go("quick");
    const defaults = api.state.promptDefaults;
    const quickEnabled = byId<HTMLButtonElement>("quick-enabled");
    expect(quickEnabled).toHaveAttribute("aria-checked", "true");
    fireEvent.click(quickEnabled);
    await waitFor(() => expect(api.state.settings.quick.enabled).toBe(false));

    const paragraph = byId<HTMLTextAreaElement>("quick-prompt");
    expect(paragraph.value).toBe(defaults.quickTranslate);
    expect(paragraph.placeholder).toBe(zh("settings.quick.promptPlaceholder"));
    expect(screen.getByText(zh("settings.quick.promptHintDetail"))).toBeInTheDocument();
    expect(document.getElementById("quick-word-prompt")).toBeNull();

    const quickWrites = api.callsOf("update_settings").length;
    fireEvent.focus(paragraph);
    fireEvent.change(paragraph, {
      target: { value: "  Translate {source} to {target}  " },
    });
    expect(api.callsOf("update_settings")).toHaveLength(quickWrites);
    fireEvent.blur(paragraph);
    await waitFor(() =>
      expect(api.state.settings.quick.prompt).toBe("Translate {source} to {target}")
    );
    expect(lastUpdate(api)).toEqual({
      quick: { prompt: "Translate {source} to {target}" },
    });

    /* Default-equal prompt saves the empty override sentinel. */
    fireEvent.focus(paragraph);
    fireEvent.change(paragraph, { target: { value: defaults.quickTranslate } });
    fireEvent.blur(paragraph);
    await waitFor(() => expect(api.state.settings.quick.prompt).toBe(""));

    /* Reset discards a draft, writes "" and restores the default text. */
    const paragraphAgain = byId<HTMLTextAreaElement>("quick-prompt");
    fireEvent.focus(paragraphAgain);
    fireEvent.change(paragraphAgain, { target: { value: "Unsaved draft" } });
    fireEvent.click(byId("quick-prompt-reset"));
    await waitFor(() => expect(lastToast()).toHaveTextContent(zh("settings.toast.promptReset")));
    await waitFor(() => expect(api.state.settings.quick.prompt).toBe(""));
    await waitFor(() =>
      expect(byId<HTMLTextAreaElement>("quick-prompt").value).toBe(defaults.quickTranslate)
    );
    /* Clear history: first click arms for 4 seconds, second click calls IPC. */
    const clearButton = byId<HTMLButtonElement>("quick-history-clear");
    expect(clearButton).toHaveTextContent(zh("settings.quick.clearHistory"));
    fireEvent.click(clearButton);
    expect(clearButton).toHaveAttribute("data-armed", "1");
    expect(clearButton).toHaveTextContent(zh("settings.quick.confirmClear"));
    expect(api.callsOf("quick_history_clear")).toHaveLength(0);
    fireEvent.click(clearButton);
    await waitFor(() => expect(api.callsOf("quick_history_clear")).toHaveLength(1));
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(zh("settings.quick.toast.historyCleared"))
    );
    expect(clearButton).not.toHaveAttribute("data-armed");
    expect(clearButton).toHaveTextContent(zh("settings.quick.clearHistory"));
  });

  it("reports quick history clear failures and preview degradation", async () => {
    const { api } = await renderSettings();
    go("quick");
    api.clearQuickHistory = vi.fn(async () => ({ ok: false, error: "denied" }));
    fireEvent.click(byId("quick-history-clear"));
    fireEvent.click(byId("quick-history-clear"));
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(
        zh("settings.quick.error.clearFailed", { error: "denied" })
      )
    );
    expect(api.clearQuickHistory).toHaveBeenCalledTimes(1);
  });

  it("shows the unsupported-API inline error in preview mode (live=false)", async () => {
    const { api } = await renderSettings({ live: false });
    go("quick");
    fireEvent.click(byId("quick-history-clear"));
    fireEvent.click(byId("quick-history-clear"));
    await waitFor(() =>
      expect(screen.getByText(zh("settings.quick.error.apiUnsupported"))).toBeInTheDocument()
    );
    expect(api.callsOf("quick_history_clear")).toHaveLength(0);
  });
});

describe("hotkey panel", () => {
  it("records capture and quick shortcuts with capture-phase keys, errors and restore", async () => {
    const { api } = await renderSettings();
    go("hotkey");
    const capture = byId<HTMLButtonElement>("capture-hotkey");
    const quick = byId<HTMLButtonElement>("quick-hotkey");
    expect(capture).toHaveTextContent("Win + Shift + X");
    expect(quick).toHaveTextContent("Alt + X");
    expect(capture).toHaveAttribute("aria-label", zh("settings.hotkey.currentAriaWithLabel", {
      label: zh("settings.hotkey.captureLabel"),
      shortcut: "Win + Shift + X",
    }));

    /* Start recording: label swaps, the other recorder is blocked. */
    fireEvent.click(capture);
    expect(capture).toHaveAttribute("data-recording", "true");
    expect(capture).toHaveTextContent(zh("settings.hotkey.recording"));
    expect(quick).toBeDisabled();

    /* Modifier-only keydown keeps waiting without an error. */
    fireEvent.keyDown(window, { key: "Control", ctrlKey: true });
    expect(capture).toHaveAttribute("data-recording", "true");
    expect(byId("capture-hotkey-error")).toHaveAttribute("hidden");

    /* Unsupported main key → inline error with hint, still recording. */
    fireEvent.keyDown(window, { key: "MediaPlayPause" });
    expect(byId("capture-hotkey-error")).not.toHaveAttribute("hidden");
    expect(byId("capture-hotkey-error")).toHaveTextContent(
      zh("settings.error.hotkeyUnsupportedKey")
    );
    expect(byId("capture-hotkey-error")).toHaveTextContent(zh("settings.hint.hotkeySupportedKeys"));
    expect(capture).toHaveAttribute("data-recording", "true");

    /* Known key without modifier → modifier-required error. */
    fireEvent.keyDown(window, { key: "a", code: "KeyA" });
    expect(byId("capture-hotkey-error")).toHaveTextContent(
      zh("settings.error.hotkeyModifierRequired")
    );
    expect(byId("capture-hotkey-error")).toHaveTextContent(
      zh("settings.hint.hotkeyModifierRequired")
    );

    /* Esc cancels and clears the error, keeping the old value. */
    fireEvent.keyDown(window, { key: "Escape" });
    expect(capture).toHaveAttribute("data-recording", "false");
    expect(capture).toHaveTextContent("Win + Shift + X");
    expect(byId("capture-hotkey-error")).toHaveAttribute("hidden");
    expect(quick).toBeEnabled();
    expect(api.callsOf("capture_set_hotkey")).toHaveLength(0);

    /* Valid combination saves; repeat keydowns are suppressed. */
    fireEvent.click(capture);
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true, altKey: true });
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true, altKey: true });
    await waitFor(() => expect(api.callsOf("capture_set_hotkey")).toHaveLength(1));
    expect(api.callsOf("capture_set_hotkey")[0].args).toEqual({ shortcut: "Ctrl+Alt+K" });
    await waitFor(() => expect(capture).toHaveTextContent("Ctrl + Alt + K"));
    expect(capture).toHaveAttribute("data-recording", "false");
    expect(api.state.settings.capture.regionShortcut).toBe("Ctrl+Alt+K");
    await waitFor(() =>
      expect(lastToast()).toHaveTextContent(zh("settings.toast.hotkeySaved"))
    );

    /* The capture listener runs in the capture phase: page listeners never see it. */
    const bubbleSpy = vi.fn();
    window.addEventListener("keydown", bubbleSpy);
    try {
      fireEvent.click(quick);
      expect(quick).toHaveAttribute("data-recording", "true");
      expect(capture).toBeDisabled();
      fireEvent.keyDown(window, {
        key: "p",
        code: "KeyP",
        ctrlKey: true,
        altKey: true,
        shiftKey: true,
      });
      await waitFor(() => expect(api.callsOf("quick_set_hotkey")).toHaveLength(1));
      expect(api.callsOf("quick_set_hotkey")[0].args).toEqual({ shortcut: "Ctrl+Alt+Shift+P" });
      expect(bubbleSpy).not.toHaveBeenCalled();
      await waitFor(() => expect(quick).toHaveTextContent("Ctrl + Alt + Shift + P"));
      expect(api.state.settings.quick.hotkey).toBe("Ctrl+Alt+Shift+P");
      await waitFor(() =>
        expect(lastToast()).toHaveTextContent(zh("settings.toast.quickHotkeySaved"))
      );
    } finally {
      window.removeEventListener("keydown", bubbleSpy);
    }

    /* Window blur cancels an active recording without saving. */
    fireEvent.click(capture);
    expect(capture).toHaveAttribute("data-recording", "true");
    fireEvent.blur(window);
    expect(capture).toHaveAttribute("data-recording", "false");
    expect(capture).toHaveTextContent("Ctrl + Alt + K");

    /* Backend rejection keeps the old value and shows error + hint inline. */
    const { api: failing } = await (async () => {
      cleanup();
      return renderSettings({
        hotkeyHook: (target, shortcut) => {
          if (target === "capture" && shortcut === "Ctrl+Shift+Z") {
            return { ok: false, error: "hotkey in use", hint: "choose another" };
          }
          return { ok: true, shortcut };
        },
      });
    })();
    go("hotkey");
    fireEvent.click(byId("capture-hotkey"));
    fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(byId("capture-hotkey-error")).toHaveTextContent("hotkey in use")
    );
    expect(byId("capture-hotkey-error").textContent).toBe("hotkey in use\nchoose another");
    expect(byId("capture-hotkey")).toHaveTextContent("Win + Shift + X");
    expect(byId("capture-hotkey")).toHaveAttribute("data-recording", "false");
    expect(failing.state.settings.capture.regionShortcut).toBe("Win+Shift+X");
    expect(failing.callsOf("capture_set_hotkey")).toHaveLength(1);

    /* Restore default sends the fallback combination. */
    fireEvent.click(byId("capture-hotkey-restore"));
    await waitFor(() => expect(failing.callsOf("capture_set_hotkey")).toHaveLength(2));
    expect(failing.callsOf("capture_set_hotkey")[1].args).toEqual({
      shortcut: "Win+Shift+X",
    });
    await waitFor(() => expect(byId("capture-hotkey")).toHaveTextContent("Win + Shift + X"));
    expect(failing.state.settings.capture.regionShortcut).toBe("Win+Shift+X");
    expect(byId("capture-hotkey-error")).toHaveAttribute("hidden");
    expect(byId("quick-hotkey")).toHaveTextContent("Alt + X");
  });

  it("shows picker Alt+C hotkey and toggles all six global shortcuts independently", async () => {
    const { api } = await renderSettings();
    go("hotkey");

    expect(byId("picker-hotkey")).toHaveTextContent("Alt + C");

    const toggleSpecs: Array<{
      id: string;
      buttonId: string;
      restoreId: string;
      section: "picker" | "capture" | "quick" | "record" | "chat" | "notes";
    }> = [
      { id: "picker-hotkey-enabled", buttonId: "picker-hotkey", restoreId: "picker-hotkey-restore", section: "picker" },
      { id: "capture-hotkey-enabled", buttonId: "capture-hotkey", restoreId: "capture-hotkey-restore", section: "capture" },
      { id: "quick-hotkey-enabled", buttonId: "quick-hotkey", restoreId: "quick-hotkey-restore", section: "quick" },
      { id: "record-hotkey-enabled", buttonId: "record-hotkey", restoreId: "record-hotkey-restore", section: "record" },
      { id: "chat-hotkey-enabled", buttonId: "chat-hotkey", restoreId: "chat-hotkey-restore", section: "chat" },
      { id: "notes-hotkey-enabled", buttonId: "notes-hotkey", restoreId: "notes-hotkey-restore", section: "notes" },
    ];

    for (const spec of toggleSpecs) {
      const sw = byId<HTMLButtonElement>(spec.id);
      const btn = byId<HTMLButtonElement>(spec.buttonId);
      const restore = byId<HTMLButtonElement>(spec.restoreId);
      expect(sw).toHaveAttribute("aria-checked", "true");
      expect(btn).toBeEnabled();
      expect(restore).toBeEnabled();

      fireEvent.click(sw);
      await waitFor(() =>
        expect(api.state.settings[spec.section]?.hotkeyEnabled).toBe(false)
      );
      expect(sw).toHaveAttribute("aria-checked", "false");
      expect(btn).toBeDisabled();
      expect(restore).toBeDisabled();

      fireEvent.click(sw);
      await waitFor(() =>
        expect(api.state.settings[spec.section]?.hotkeyEnabled).toBe(true)
      );
      expect(btn).toBeEnabled();
      expect(restore).toBeEnabled();
    }
  });

  it("manages UIA-only apps chips with case/exe deduplication", async () => {
    const { api } = await renderSettings();
    go("picker");

    const input = byId<HTMLInputElement>("uia-only-apps-input");
    fireEvent.change(input, { target: { value: "Code.exe" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(api.state.settings.picker.uiaOnlyApps).toContain("Code.exe")
    );

    const beforeCount = api.state.settings.picker.uiaOnlyApps.length;
    fireEvent.change(input, { target: { value: "code" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(api.state.settings.picker.uiaOnlyApps).toHaveLength(beforeCount);

    const removeBtn = document.querySelector<HTMLButtonElement>(
      '[data-uia-only-entry="Code.exe"]'
    );
    expect(removeBtn).not.toBeNull();
    fireEvent.click(removeBtn!);
    await waitFor(() =>
      expect(api.state.settings.picker.uiaOnlyApps).not.toContain("Code.exe")
    );
  });
});
