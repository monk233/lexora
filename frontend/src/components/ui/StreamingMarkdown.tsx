import { useLayoutEffect, useRef, type HTMLAttributes } from "react";

import { renderMarkdown } from "@/lib/markdown";
import { morphHtml } from "@/lib/motion/streamMorph";

export interface StreamingMarkdownProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  text: string;
  streaming?: boolean;
}

/**
 * Markdown renderer that patches the DOM incrementally while text streams in.
 * Newly inserted blocks/elements get a one-shot entrance animation; existing
 * text is updated in place so paragraphs do not flicker on every chunk.
 */
export function StreamingMarkdown({
  text,
  streaming = false,
  className,
  ...rest
}: StreamingMarkdownProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const html = renderMarkdown(text);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    morphHtml(root, html);
  }, [html]);

  return (
    <div
      ref={ref}
      className={className}
      data-streaming={streaming ? "true" : undefined}
      {...rest}
    />
  );
}
