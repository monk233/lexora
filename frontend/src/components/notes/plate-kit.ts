import { BasicBlocksKit } from "@/registry/components/editor/plugins/basic-blocks-kit";
import { BasicMarksKit } from "@/registry/components/editor/plugins/basic-marks-kit";
import { CodeBlockKit } from "@/registry/components/editor/plugins/code-block-kit";
import { LinkKit } from "@/registry/components/editor/plugins/link-kit";
import { ListKit } from "@/registry/components/editor/plugins/list-kit";
import { MediaKit } from "@/registry/components/editor/plugins/media-kit";
import { SlashKit } from "@/registry/components/editor/plugins/slash-kit";
import { TableKit } from "@/registry/components/editor/plugins/table-kit";
import { ToggleKit } from "@/registry/components/editor/plugins/toggle-kit";
import { MarkdownPlugin, remarkMdx } from "@platejs/markdown";
import remarkGfm from "remark-gfm";
import { NOTES_MEDIA_MARKDOWN_RULES } from "@/components/notes/plateMediaMarkdown";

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
  ...ToggleKit,
  ...CodeBlockKit,
  ...TableKit,
  ...MediaKit,
  ...SlashKit,
  MarkdownPlugin.configure({
    options: {
      remarkPlugins: [remarkGfm, remarkMdx as never],
      rules: NOTES_MEDIA_MARKDOWN_RULES as never,
    },
  }),
];
