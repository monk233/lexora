import { layout, prepare, type PreparedText } from "@chenglou/pretext";

/**
 * Large-note height estimator for the Plate/Slate DOM.
 *
 * Off-screen paragraphs and headings use CSS `content-visibility:auto`; this
 * controller estimates their heights with Pretext (canvas text measurement +
 * pure arithmetic line breaking) and exposes them as
 * `--nt-plate-est-h` / `contain-intrinsic-block-size`. Complex blocks (tables,
 * code, media, blockquotes, toggles) keep normal rendering.
 *
 * Text-block geometry is cached per DOM element and invalidated on text/width
 * changes. Work is sliced into ~8ms frames so opening a long note never blocks
 * the UI on one long layout pass.
 */

const SLICE_BUDGET_MS = 8;
const EST_ATTR = "data-nt-plate-est";
const EST_PROP = "--nt-plate-est-h";

interface CachedEstimate {
  text: string;
  font: string;
  letterSpacing: number;
  lineHeight: number;
  whiteSpace: "pre-wrap" | "normal";
  width: number;
  height: number;
}

function px(value: string | null | undefined): number {
  const n = Number.parseFloat(value ?? "");
  return Number.isFinite(n) ? n : 0;
}

function canvasFont(style: CSSStyleDeclaration): string {
  const prefix = style.fontStyle && style.fontStyle !== "normal" ? `${style.fontStyle} ` : "";
  return `${prefix}${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
}

export class PlatePretextBlockLayout {
  private wrap: HTMLElement;
  private mutation: MutationObserver | null = null;
  private resize: ResizeObserver | null = null;
  private timer: number | null = null;
  private frame: number | null = null;
  private queue: HTMLElement[] = [];
  private index = 0;
  private cache = new WeakMap<HTMLElement, CachedEstimate>();
  private seen = new Set<HTMLElement>();
  private disposed = false;
  private fontHandler = () => {
    this.cache = new WeakMap();
    this.requestSoon(0);
  };

  constructor(wrap: HTMLElement) {
    this.wrap = wrap;
    this.mutation = new MutationObserver(() => this.requestSoon(180));
    this.mutation.observe(wrap, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-expanded", "class"],
    });
    if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(() => this.requestNow());
      this.resize.observe(wrap);
    }
    try {
      (document as unknown as { fonts?: { addEventListener?: (type: string, fn: () => void) => void; removeEventListener?: (type: string, fn: () => void) => void } }).fonts?.addEventListener?.("loadingdone", this.fontHandler);
    } catch {
      /* document.fonts is optional */
    }
    this.requestNow();
  }

  requestSoon(delay = 180): void {
    if (this.disposed) return;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.ensureRoot();
      this.requestNow();
    }, delay);
  }

  requestNow(): void {
    if (this.disposed || this.frame !== null) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = null;
      this.runOnce();
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) window.clearTimeout(this.timer);
    if (this.frame !== null) window.cancelAnimationFrame(this.frame);
    this.timer = null;
    this.frame = null;
    this.mutation?.disconnect();
    this.resize?.disconnect();
    try {
      (document as unknown as { fonts?: { removeEventListener?: (type: string, fn: () => void) => void } }).fonts?.removeEventListener?.("loadingdone", this.fontHandler);
    } catch {
      /* ignore */
    }
    for (const el of this.seen) this.clear(el);
    this.seen.clear();
    this.queue = [];
  }

  private ensureRoot(): HTMLElement | null {
    const root = this.wrap.querySelector<HTMLElement>(".nt-plate-content");
    if (!root || root.getClientRects().length === 0) {
      for (const el of this.seen) this.clear(el);
      this.seen.clear();
      return null;
    }
    return root;
  }

  private clear(el: HTMLElement): void {
    el.style.removeProperty(EST_PROP);
    el.removeAttribute(EST_ATTR);
  }

  private eligible(el: HTMLElement): boolean {
    const cl = el.classList;
    const isHeading = cl.contains("slate-h1") || cl.contains("slate-h2") || cl.contains("slate-h3") || cl.contains("slate-h4") || cl.contains("slate-h5") || cl.contains("slate-h6");
    if (!cl.contains("slate-p") && !isHeading) return false;
    // Blockquote/code/table/toggle/media children are nested elements; keep
    // them normally rendered because their box height is not pure line flow.
    if (el.querySelector('[data-slate-node="element"]:not([data-slate-inline="true"])')) return false;
    return true;
  }

  private runOnce(): void {
    if (this.disposed) return;
    const root = this.ensureRoot();
    if (!root) return;
    const rootWidth = root.clientWidth;
    if (rootWidth <= 0) return;
    this.queue = Array.from(root.querySelectorAll<HTMLElement>(':scope > [data-slate-node="element"]')).filter((el) => this.eligible(el));
    this.index = 0;
    const step = () => {
      if (this.disposed) return;
      const currentRoot = this.wrap.querySelector<HTMLElement>(".nt-plate-content");
      if (!currentRoot || currentRoot !== root) return;
      const started = performance.now();
      while (this.index < this.queue.length) {
        const el = this.queue[this.index++];
        this.estimate(el, rootWidth);
        if (performance.now() - started > SLICE_BUDGET_MS) break;
      }
      if (this.index < this.queue.length) {
        this.frame = window.requestAnimationFrame(() => {
          this.frame = null;
          step();
        });
      } else {
        this.prune();
      }
    };
    step();
  }

  private prune(): void {
    for (const el of Array.from(this.seen)) {
      if (!el.isConnected || !this.wrap.contains(el)) {
        this.clear(el);
        this.seen.delete(el);
      }
    }
  }

  private estimate(el: HTMLElement, rootWidth: number): void {
    let estimate: CachedEstimate | null = null;
    try {
      const style = getComputedStyle(el);
      const fontSize = px(style.fontSize);
      const lineHeight = style.lineHeight.endsWith("px") ? px(style.lineHeight) : fontSize * 1.5;
      const letterSpacing = style.letterSpacing === "normal" ? 0 : px(style.letterSpacing);
      const whiteSpace: "pre-wrap" | "normal" = style.whiteSpace === "pre-wrap" ? "pre-wrap" : "normal";
      const font = canvasFont(style);
      const text = (el.textContent || "").replace(/\u200b/g, "");
      const horizontal =
        px(style.marginLeft) +
        px(style.paddingLeft) +
        px(style.paddingRight) +
        px(style.borderLeftWidth) +
        px(style.borderRightWidth);
      const markerAllowance = el.getAttribute("role") === "listitem" ? 22 : 0;
      const width = Math.max(24, Math.round((rootWidth - horizontal - markerAllowance) * 4) / 4);
      const cached = this.cache.get(el);
      if (
        cached &&
        cached.text === text &&
        cached.font === font &&
        cached.letterSpacing === letterSpacing &&
        cached.lineHeight === lineHeight &&
        cached.whiteSpace === whiteSpace &&
        cached.width === width
      ) {
        estimate = cached;
      } else if (lineHeight > 0) {
        let lineCount = 1;
        if (text.trim()) {
          const prepared: PreparedText = prepare(text, font, { whiteSpace, letterSpacing });
          lineCount = Math.max(1, layout(prepared, width, lineHeight).lineCount);
        }
        const paddingBlock =
          px(style.paddingTop) +
          px(style.paddingBottom) +
          px(style.borderTopWidth) +
          px(style.borderBottomWidth);
        estimate = {
          text,
          font,
          letterSpacing,
          lineHeight,
          whiteSpace,
          width,
          height: Math.ceil((lineCount * lineHeight + paddingBlock) * 4) / 4,
        };
        this.cache.set(el, estimate);
      }
    } catch {
      estimate = null;
    }
    if (!estimate) {
      this.clear(el);
      this.seen.delete(el);
      return;
    }
    el.style.setProperty(EST_PROP, `${estimate.height}px`);
    el.setAttribute(EST_ATTR, "1");
    this.seen.add(el);
  }
}
