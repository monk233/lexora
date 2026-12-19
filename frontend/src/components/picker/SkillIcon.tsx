import { cn } from "@/lib/utils";
import { customSkillIconSvg } from "@/lib/capture/skillIcons";

export interface SkillIconProps {
  icon?: string | null;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

/** Renders one of the picker's skill icons (built-in or custom gallery key). */
export function SkillIcon({ icon, size = 15, strokeWidth = 1.8, className }: SkillIconProps) {
  return (
    <span
      className={cn("pk-icon pk-skill-svg shrink-0", className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
      data-stroke={strokeWidth}
      dangerouslySetInnerHTML={{ __html: customSkillIconSvg(icon || "sparkles") }}
    />
  );
}
