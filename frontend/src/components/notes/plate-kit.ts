import { BasicBlocksKit } from "@/registry/components/editor/plugins/basic-blocks-kit";
import { BasicMarksKit } from "@/registry/components/editor/plugins/basic-marks-kit";
import { CodeBlockKit } from "@/registry/components/editor/plugins/code-block-kit";
import { LinkKit } from "@/registry/components/editor/plugins/link-kit";
import { ListKit } from "@/registry/components/editor/plugins/list-kit";
import { MarkdownKit } from "@/registry/components/editor/plugins/markdown-kit";
import { MediaKit } from "@/registry/components/editor/plugins/media-kit";
import { SlashKit } from "@/registry/components/editor/plugins/slash-kit";
import { TableKit } from "@/registry/components/editor/plugins/table-kit";
import { ToggleKit } from "@/registry/components/editor/plugins/toggle-kit";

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
  ...MarkdownKit,
];
