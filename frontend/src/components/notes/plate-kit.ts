import { BasicBlocksKit } from "@/registry/components/editor/plugins/basic-blocks-kit";
import { BasicMarksKit } from "@/registry/components/editor/plugins/basic-marks-kit";
import { AIKit } from "@/registry/components/editor/plugins/ai-kit";
import { CodeBlockKit } from "@/registry/components/editor/plugins/code-block-kit";
import { LinkKit } from "@/registry/components/editor/plugins/link-kit";
import { ListKit } from "@/registry/components/editor/plugins/list-kit";
import { MediaKit } from "@/registry/components/editor/plugins/media-kit";
import { SlashKit } from "@/registry/components/editor/plugins/slash-kit";
import { TableKit } from "@/registry/components/editor/plugins/table-kit";
import { MarkdownPlugin } from "@platejs/markdown";
import { BlockSelectionPlugin } from "@platejs/selection/react";
import { TogglePlugin } from "@platejs/toggle/react";
import remarkGfm from "remark-gfm";
import { NOTES_MEDIA_MARKDOWN_RULES } from "@/components/notes/plateMediaMarkdown";
import { ToggleElement } from "@/registry/ui/toggle-node";

/**
 * Plate plugin set for Lexora quick notes. Built from the official Plate UI
 * kits (copied into src/registry) so the schema and renderers stay aligned
 * with the upstream project.
 */
export const NOTES_PLATE_PLUGINS = [
  ...BasicBlocksKit,
  ...BasicMarksKit,
  ...LinkKit,
  ...ListKit,
  // The plugin supplies schema, keyboard behaviour and child visibility; our
  // ToggleElement adds local state + persisted `open` for legacy details.
  TogglePlugin.withComponent(ToggleElement),
  ...CodeBlockKit,
  ...TableKit,
  ...MediaKit,
  ...SlashKit,
  MarkdownPlugin.configure({
    options: {
      remarkPlugins: [remarkGfm],
      rules: NOTES_MEDIA_MARKDOWN_RULES as never,
    },
  }),
  BlockSelectionPlugin,
  ...AIKit,
];
