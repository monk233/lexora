import { initTasteTheme } from "@/lib/taste/theme";

/**
 * Every window now follows the Taste theme library. The historical function
 * name is kept as the window bootstrap hook so entries stay small.
 */
export function initSystemTheme(): () => void {
  return initTasteTheme();
}
