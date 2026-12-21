import { Globe2, HardDrive } from "lucide-react";

import deepseekSvg from "@/assets/brands/deepseek.svg?raw";
import googleTranslatePng from "@/assets/brands/google-translate.png";
import lmstudioSvg from "@/assets/brands/lmstudio.svg?raw";
import moonshotSvg from "@/assets/brands/moonshot.svg?raw";
import ollamaSvg from "@/assets/brands/ollama.svg?raw";
import openaiSvg from "@/assets/brands/openai.svg?raw";
import opencodeSvg from "@/assets/brands/opencode.svg?raw";
import searxngSvg from "@/assets/brands/searxng.svg?raw";
import tavilySvg from "@/assets/brands/tavily.svg?raw";
import voicerssPng from "@/assets/brands/voicerss.png";
import wikipediaSvg from "@/assets/brands/wikipedia.svg?raw";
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
  searxng: searxngSvg,
  wikipedia: wikipediaSvg,
  tavily: tavilySvg,
};

/// Official raster marks (Google Translate product icon, VoiceRSS site icon).
const BRAND_IMAGES: Record<string, string> = {
  google: googleTranslatePng,
  voicerss: voicerssPng,
};

function cleanSvg(raw: string): string {
  return raw.replace(/<title>[\s\S]*?<\/title>/g, "");
}

/** Official provider marks for model, search and speech providers; local uses
 * a device glyph and custom/unknown endpoints fall back to a neutral globe. */
export function ProviderIcon({ id, size = 16 }: { id: string; size?: number }) {
  if (id === "local") {
    return <HardDrive size={size} aria-hidden="true" />;
  }
  const image = BRAND_IMAGES[id];
  if (image) {
    return (
      <span
        className="cx-provider-official-icon"
        data-brand={id}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <img
          src={image}
          alt=""
          width={size}
          height={size}
          draggable={false}
          style={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
        />
      </span>
    );
  }
  const raw = BRAND_SVGS[id];
  if (!raw) {
    return <Globe2 size={size} aria-hidden="true" />;
  }
  return (
    <span
      className="cx-provider-official-icon"
      data-brand={id}
      style={{ width: size, height: size }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: cleanSvg(raw) }}
    />
  );
}
