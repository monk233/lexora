import { Globe2, HardDrive } from "lucide-react";

import deepseekSvg from "@/assets/brands/deepseek.svg?raw";
import lmstudioSvg from "@/assets/brands/lmstudio.svg?raw";
import moonshotSvg from "@/assets/brands/moonshot.svg?raw";
import ollamaSvg from "@/assets/brands/ollama.svg?raw";
import openaiSvg from "@/assets/brands/openai.svg?raw";
import opencodeSvg from "@/assets/brands/opencode.svg?raw";
import zhipuSvg from "@/assets/brands/zhipu.svg?raw";

const BRAND_SVGS: Record<string, string> = {
  openai: openaiSvg,
  deepseek: deepseekSvg,
  moonshot: moonshotSvg,
  zhipu: zhipuSvg,
  ollama: ollamaSvg,
  lmstudio: lmstudioSvg,
  "opencode-go": opencodeSvg,
  opencode: opencodeSvg,
};

function cleanSvg(raw: string): string {
  return raw.replace(/<title>[\s\S]*?<\/title>/g, "");
}

/** Official provider marks for the model dropdown; local uses a device glyph
 * and custom/unknown endpoints fall back to a neutral globe. */
export function ProviderIcon({ id, size = 16 }: { id: string; size?: number }) {
  if (id === "local") {
    return <HardDrive size={size} aria-hidden="true" />;
  }
  const raw = BRAND_SVGS[id];
  if (!raw) {
    return <Globe2 size={size} aria-hidden="true" />;
  }
  return (
    <span
      className="cx-provider-official-icon"
      style={{ width: size, height: size }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: cleanSvg(raw) }}
    />
  );
}
