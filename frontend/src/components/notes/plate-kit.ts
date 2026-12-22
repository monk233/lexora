import { KEYS, TrailingBlockPlugin } from "platejs";
import { MarkdownPlugin, remarkMdx, remarkMention } from "@platejs/markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkEmoji from "remark-emoji";

import { NOTES_MEDIA_MARKDOWN_RULES } from "@/components/notes/plateMediaMarkdown";

import { AIKit } from "@/registry/components/editor/plugins/ai-kit";
import { AlignKit } from "@/registry/components/editor/plugins/align-kit";
import { AutoformatKit } from "@/registry/components/editor/plugins/autoformat-kit";
import { BasicBlocksKit } from "@/registry/components/editor/plugins/basic-blocks-kit";
import { BasicMarksKit } from "@/registry/components/editor/plugins/basic-marks-kit";
import { BlockMenuKit } from "@/registry/components/editor/plugins/block-menu-kit";
import { BlockPlaceholderKit } from "@/registry/components/editor/plugins/block-placeholder-kit";
import { CalloutKit } from "@/registry/components/editor/plugins/callout-kit";
import { CodeBlockKit } from "@/registry/components/editor/plugins/code-block-kit";
import { CodeDrawingKit } from "@/registry/components/editor/plugins/code-drawing-kit";
import { ColumnKit } from "@/registry/components/editor/plugins/column-kit";
import { CommentKit } from "@/registry/components/editor/plugins/comment-kit";
import { CursorOverlayKit } from "@/registry/components/editor/plugins/cursor-overlay-kit";
import { DateKit } from "@/registry/components/editor/plugins/date-kit";
import { DiscussionKit } from "@/registry/components/editor/plugins/discussion-kit";
import { DndKit } from "@/registry/components/editor/plugins/dnd-kit";
import { DocxKit } from "@/registry/components/editor/plugins/docx-kit";
import { EmojiKit } from "@/registry/components/editor/plugins/emoji-kit";
import { ExcalidrawKit } from "@/registry/components/editor/plugins/excalidraw-kit";
import { ExitBreakKit } from "@/registry/components/editor/plugins/exit-break-kit";
import { FloatingToolbarKit } from "@/registry/components/editor/plugins/floating-toolbar-kit";
import { FontKit } from "@/registry/components/editor/plugins/font-kit";
import { LineHeightKit } from "@/registry/components/editor/plugins/line-height-kit";
import { LinkKit } from "@/registry/components/editor/plugins/link-kit";
import { ListKit } from "@/registry/components/editor/plugins/list-kit";
import { MathKit } from "@/registry/components/editor/plugins/math-kit";
import { MediaKit } from "@/registry/components/editor/plugins/media-kit";
import { MentionKit } from "@/registry/components/editor/plugins/mention-kit";
import { SlashKit } from "@/registry/components/editor/plugins/slash-kit";
import { SuggestionKit } from "@/registry/components/editor/plugins/suggestion-kit";
import { TableKit } from "@/registry/components/editor/plugins/table-kit";
import { TocKit } from "@/registry/components/editor/plugins/toc-kit";
import { ToggleKit } from "@/registry/components/editor/plugins/toggle-kit";

/**
 * Plate Playground EditorKit with two Lexora-specific differences kept:
 *  - CopilotKit (needs a Next `/api/ai/copilot` route / faker demo) is omitted.
 *  - Markdown uses the notes GFM-only pipeline + R37 raw-HTML media rules
 *    (remark-mdx would swallow note content after list items).
 * The AIKit transport is our Lexora notes_ai_send bridge (use-chat.ts).
 */
export const NOTES_PLATE_PLUGINS = [
  ...AIKit,

  // Elements
  ...BasicBlocksKit,
  ...CodeBlockKit,
  ...CodeDrawingKit,
  ...ExcalidrawKit,
  ...TableKit,
  ...ToggleKit,
  ...TocKit,
  ...MediaKit,
  ...CalloutKit,
  ...ColumnKit,
  ...MathKit,
  ...DateKit,
  ...LinkKit,
  ...MentionKit,

  // Marks
  ...BasicMarksKit,
  ...FontKit,

  // Block Style
  ...ListKit,
  ...AlignKit,
  ...LineHeightKit,

  // Collaboration
  ...DiscussionKit,
  ...CommentKit,
  ...SuggestionKit,

  // Editing
  ...SlashKit,
  ...AutoformatKit,
  ...CursorOverlayKit,
  ...BlockMenuKit,
  ...DndKit,
  ...EmojiKit,
  ...ExitBreakKit,
  TrailingBlockPlugin,

  // Parsers
  ...DocxKit,
  MarkdownPlugin.configure({
    options: {
      // Comments/suggestions marks are editor-transient: do not serialize them
      // as unknown markdown marks. remarkMath handles inlineMath/math mdast
      // nodes produced by MathKit (inline equations, block equations).
      plainMarks: [KEYS.suggestion, KEYS.comment],
      remarkPlugins: [remarkMath, remarkGfm, remarkEmoji as never, remarkMdx as never, remarkMention as never],
      rules: NOTES_MEDIA_MARKDOWN_RULES as never,
    },
  }),

  // UI
  ...BlockPlaceholderKit,
  ...FloatingToolbarKit,
];
