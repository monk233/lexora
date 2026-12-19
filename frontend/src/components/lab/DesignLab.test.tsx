import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { DesignLab } from "./DesignLab";

describe("R2 design foundation", () => {
  it("renders Rare UI and shadcn controls together", () => {
    render(<DesignLab />);

    expect(screen.getByText("R2 · design lab")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rare 保存" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "shadcn 默认" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "总览" })).toBeInTheDocument();
    expect(screen.getByLabelText("术语表名称")).toBeInTheDocument();
  });

  it("switches Rare UI tab content", async () => {
    render(<DesignLab />);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "色板" }), { button: 0 });
    fireEvent.mouseUp(screen.getByRole("tab", { name: "色板" }), { button: 0 });
    fireEvent.click(screen.getByRole("tab", { name: "色板" }));

    expect(await screen.findByText("纸面 / Paper")).toBeInTheDocument();
  });

  it("keeps shadcn variants and merges conflicting classes", () => {
    render(
      <Button variant="outline" className="bg-muted px-8">
        shadcn 合并
      </Button>
    );

    const button = screen.getByRole("button", { name: "shadcn 合并" });
    expect(button.className).toContain("border-border-strong");
    expect(button.className).toContain("px-8");
    expect(button.className).not.toContain("px-4");
    expect(button.className).not.toContain("bg-primary");
    expect(cn("bg-primary", "bg-accent")).toBe("bg-accent");
  });
});
