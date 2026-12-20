import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { InfoTip } from "./info-tip";

afterEach(cleanup);

describe("InfoTip", () => {
  it("shows the explanation on hover, focus and click and hides on leave, blur or Escape", () => {
    render(
      <InfoTip
        testId="demo-tip"
        label="查看演示说明"
        placement="right"
        content="这是一段通用说明"
      />
    );
    const trigger = screen.getByTestId("demo-tip");
    const bubble = screen.getByTestId("demo-tip-bubble");
    expect(trigger).toHaveAttribute("aria-label", "查看演示说明");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(bubble.parentElement).toBe(document.body);
    expect(bubble).toHaveAttribute("role", "tooltip");
    expect(bubble).toHaveAttribute("data-placement", "right");
    expect(bubble).toHaveAttribute("hidden");
    expect(trigger).not.toHaveAttribute("aria-describedby");
    expect(trigger).not.toHaveAttribute("title");

    fireEvent.mouseEnter(trigger);
    expect(bubble).not.toHaveAttribute("hidden");
    expect(bubble).toHaveTextContent("这是一段通用说明");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-describedby", bubble.id);

    fireEvent.mouseLeave(trigger);
    expect(bubble).toHaveAttribute("hidden");

    fireEvent.focus(trigger);
    expect(bubble).not.toHaveAttribute("hidden");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(bubble).toHaveAttribute("hidden");

    fireEvent.blur(trigger);
    fireEvent.click(trigger);
    expect(bubble).not.toHaveAttribute("hidden");
  });
});
