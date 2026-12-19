import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/picker.css";
import "../styles/industrial.css";

import { createRoot } from "react-dom/client";

import { pickerAPI, pickerSurface } from "@/lib/picker/api";
import type { PickerApi } from "@/lib/picker/model";
import { initSystemTheme } from "@/lib/theme";
import { PickerWindow } from "@/windows/PickerWindow";

/* Frameless transparent window (picker + picker-toolbar): the document itself
 * never paints a background; only the inner toolbar/panel surfaces do. */
document.documentElement.dataset.window =
  pickerSurface === "toolbar" ? "picker-toolbar" : "picker";
initSystemTheme();

/* Legacy bridge global kept for compatibility with the existing smoke test
 * (`window.pickerAPI.surface`); it is the same object the React window uses. */
(window as unknown as { pickerAPI?: PickerApi }).pickerAPI = pickerAPI;

createRoot(document.getElementById("root")!).render(
  <PickerWindow api={pickerAPI} surface={pickerSurface} />
);
