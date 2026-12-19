import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { renderSettings } from "@/lib/settings/test-utils";
import { setTasteTheme } from "@/lib/taste/theme";

afterEach(() => {
  setTasteTheme(null, { broadcast: false });
  window.localStorage.clear();
});

describe("ThemeGallery", () => {
  it("opens from the settings top bar and lists every Taste style and palette", async () => {
    await renderSettings();
    fireEvent.click(screen.getByTestId("theme-open"));
    expect(screen.getByTestId("theme-gallery")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-style-id]")).toHaveLength(76);
    expect(document.querySelectorAll("[data-palette-id]")).toHaveLength(64);
    expect(screen.getByText("76 种风格")).toBeInTheDocument();
    expect(screen.getByText("64 套配色")).toBeInTheDocument();
  });

  it("filters styles by family/search and applies style + palette live", async () => {
    await renderSettings();
    fireEvent.click(screen.getByTestId("theme-open"));
    fireEvent.click(screen.getByRole("button", { name: "运营" }));
    expect(document.querySelectorAll("[data-style-id]")).toHaveLength(10);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索风格" }), {
      target: { value: "telemetry" },
    });
    expect(document.querySelectorAll("[data-style-id]")).toHaveLength(1);
    fireEvent.click(document.querySelector('[data-style-id="telemetry"]')!);
    await waitFor(() =>
      expect(document.documentElement.dataset.tasteStyle).toBe("telemetry")
    );

    fireEvent.click(document.querySelector('[data-palette-id="black-crimson"]')!);
    await waitFor(() =>
      expect(document.documentElement.dataset.tastePalette).toBe("black-crimson")
    );
    expect(document.documentElement.dataset.tasteStyle).toBe("telemetry");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(JSON.parse(localStorage.getItem("lexora.taste.theme.v1")!)).toEqual({
      styleId: "telemetry",
      paletteId: "black-crimson",
    });
    expect(screen.getByTestId("theme-active-summary")).toHaveTextContent(
      "Telemetry · Black and crimson"
    );
  });

  it("resets to Horizon + Signal red, white and closes on Escape", async () => {
    setTasteTheme({ styleId: "horizon", paletteId: "black-crimson" }, { broadcast: false });
    await renderSettings();
    fireEvent.click(screen.getByTestId("theme-open"));
    expect(screen.getByTestId("theme-gallery")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("theme-reset"));
    await waitFor(() => expect(document.documentElement.dataset.tasteStyle).toBe("horizon"));
    expect(document.documentElement.dataset.tastePalette).toBe("white-signal-red");
    expect(document.documentElement.dataset.theme).toBe("light");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("theme-gallery")).not.toBeInTheDocument());
  });

  it("removes the light/dark/system switch and always follows the Taste theme", async () => {
    // Even a legacy persisted app.theme=dark has no effect: the Taste palette owns appearance.
    await renderSettings({ state: { settings: { app: { theme: "dark" } } } });
    expect(document.querySelector("#theme-light")).toBeNull();
    expect(document.querySelector("#theme-dark")).toBeNull();
    expect(document.querySelector("#theme-system")).toBeNull();
    expect(document.querySelector('[data-testid="theme-switch"]')).toBeNull();
    expect(document.documentElement.dataset.tasteStyle).toBe("horizon");
    expect(document.documentElement.dataset.tastePalette).toBe("white-signal-red");
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});
