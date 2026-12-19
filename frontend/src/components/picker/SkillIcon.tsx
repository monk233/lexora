import { cn } from "@/lib/utils";
import { resolveSkillIcon } from "@/lib/picker/icons";

export interface SkillIconProps {
  icon?: string | null;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

/** Renders one of the picker's skill icons (built-in or custom gallery key). */
export function SkillIcon({ icon, size = 15, strokeWidth = 1.8, className }: SkillIconProps) {
  const Icon = resolveSkillIcon(icon);
  return (
    <Icon
      size={size}
      strokeWidth={strokeWidth}
      aria-hidden="true"
      focusable="false"
      className={cn("pk-icon shrink-0", className)}
    />
  );
}
