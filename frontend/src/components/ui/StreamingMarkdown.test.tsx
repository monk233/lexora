import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StreamingMarkdown } from "./StreamingMarkdown";

describe("StreamingMarkdown", () => {
  it("patches existing blocks in place and only animates newly inserted blocks", () => {
    const { container, rerender } = render(
      <StreamingMarkdown text={"First paragraph"} streaming />
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.textContent).toBe("First paragraph");
    const firstParagraph = root.querySelector("p");
    expect(firstParagraph).not.toBeNull();
    expect(firstParagraph?.classList.contains("lx-stream-enter")).toBe(true);

    rerender(<StreamingMarkdown text={"First paragraph grows"} streaming />);
    expect(root.querySelector("p")).toBe(firstParagraph);
    expect(firstParagraph?.textContent).toBe("First paragraph grows");

    rerender(
      <StreamingMarkdown text={"First paragraph grows\n\nSecond paragraph"} streaming />
    );
    const paragraphs = root.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toBe(firstParagraph);
    expect(paragraphs[1].textContent).toBe("Second paragraph");
    expect(paragraphs[1].classList.contains("lx-stream-enter")).toBe(true);
    expect(root.dataset.streaming).toBe("true");
  });
});
