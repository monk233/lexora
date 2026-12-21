/* Workspace sections and navigation vocabulary.
 *
 * Titles/descriptions reuse existing message-pack keys (no new keys were added
 * to messages.ts during R2 P4): overview uses `settings.windowTitle` /
 * `settings.page.subtitle`, the other sections use their legacy card titles and
 * descriptions.
 */
export type SectionId =
  | "overview"
  | "provider"
  | "tools"
  | "record"
  | "notes"
  | "picker"
  | "quick"
  | "chat"
  | "hotkey"
  | "app"
  | "about";

export const SECTION_IDS: SectionId[] = [
  "overview",
  "quick",
  "chat",
  "record",
  "notes",
  "picker",
  "provider",
  "tools",
  "hotkey",
  "app",
  "about",
];

export interface SectionMeta {
  titleKey: string;
  descriptionKey: string;
  /** Editorial index shown next to the title (decorative, aria-hidden). */
  index: string;
}

export const SECTION_META: Record<SectionId, SectionMeta> = {
  overview: {
    titleKey: "settings.windowTitle",
    descriptionKey: "settings.page.subtitle",
    index: "00",
  },
  provider: {
    titleKey: "settings.card.services.title",
    descriptionKey: "settings.card.services.desc",
    index: "01",
  },
  tools: {
    titleKey: "settings.tools.title",
    descriptionKey: "settings.tools.desc",
    index: "08",
  },
  record: {
    titleKey: "settings.record.title",
    descriptionKey: "settings.record.desc",
    index: "09",
  },
  notes: {
    titleKey: "settings.notes.title",
    descriptionKey: "settings.notes.placeholderDesc",
    index: "10",
  },
  picker: {
    titleKey: "settings.card.picker.title",
    descriptionKey: "settings.card.picker.desc",
    index: "02",
  },
  quick: {
    titleKey: "settings.quick.title",
    descriptionKey: "settings.quick.desc",
    index: "03",
  },
  chat: {
    titleKey: "settings.chat.title",
    descriptionKey: "settings.chat.desc",
    index: "04",
  },
  hotkey: {
    titleKey: "settings.card.shortcuts.title",
    descriptionKey: "settings.card.shortcuts.desc",
    index: "05",
  },
  app: {
    titleKey: "settings.card.app.title",
    descriptionKey: "settings.card.app.desc",
    index: "06",
  },
  about: {
    titleKey: "settings.card.about.title",
    descriptionKey: "settings.card.about.desc",
    index: "07",
  },
};

export function isSectionId(value: string): value is SectionId {
  return (SECTION_IDS as string[]).indexOf(value) >= 0;
}
