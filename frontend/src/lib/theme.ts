import { initTasteTheme } from "@/lib/taste/theme";
import { initAnimationPreference } from "@/lib/motion/preferences";

/**
 * Every window now follows the Taste theme library. The historical function
 * name is kept as the window bootstrap hook so entries stay small.
 */
export function initSystemTheme(): () => void {
  // Every window entry calls this bootstrap hook first; apply the shared
  // animation preference before first paint to avoid an animated flash.
  initAnimationPreference();
  return initTasteTheme();
}
