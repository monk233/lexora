import { layout, prepare, type PreparedText } from "@chenglou/pretext";

/**
 * Large-note height estimator for the Plate/Slate DOM.
 *
 * Only top-level plain paragraphs and headings get `content-visibility:auto`;
 * list wrappers are excluded because their markers/checkboxes live outside the
 * block box and would be clipped by paint containment. Pretext (canvas text
 * measurement + arithmetic line breaking) supplies `--nt-plate-est-h` which is
 * fed to `contain-intrinsic-block-size`.
 *
 * Performance: a full pass happens only on first mount, width change, font/
 * typography change or structural DOM replacement. Text edits only mark their
 * own top-level block dirty through MutationObserver, so typing into a large
 * note re-estimates exactly one paragraph (cache hits still short-circuit).
 * Work is sliced into ~8ms frames.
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
  private dirty = new Set<HTMLElement>();
  private needFull = true;
  private lastWidth = -1;
  private lastTypography = "";
  private disposed = false;
  private fontHandler = () => {
    this.cache = new WeakMap();
    this.needFull = true;
    this.requestSoon(0);
  };

  constructor(wrap: HTMLElement) {
    this.wrap = wrap;
    this.mutation = new MutationObserver((records) => this.onMutations(records));
    this.mutation.observe(wrap, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-expanded", "class"],
    });
    if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(() => {
        const root = this.ensureRoot();
        if (!root) return;
        if (root.clientWidth !== this.lastWidth) {
          this.needFull = true;
          this.requestNow();
        }
      });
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
    this.dirty.clear();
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

  private topLevelOf(node: Node | null, root: HTMLElement): HTMLElement | null {
    if (!node) return null;
    let el: Element | null = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    while (el && el.parentElement !== root) el = el.parentElement;
    return el && el.parentElement === root ? (el as HTMLElement) : null;
  }

  private onMutations(records: MutationRecord[]): void {
    if (this.disposed) return;
    const root = this.ensureRoot();
    if (!root) {
      this.needFull = true;
      this.requestSoon(180);
      return;
    }
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.target === this.wrap || record.target === root) this.needFull = true;
        else {
          const top = this.topLevelOf(record.target, root);
          if (top) this.dirty.add(top);
          else this.needFull = true;
        }
        continue;
      }
      if (record.type === "characterData") {
        const top = this.topLevelOf(record.target, root);
        if (top) this.dirty.add(top);
        else this.needFull = true;
        continue;
      }
      // childList: additions/removals inside one block only dirty that block;
      // replacing the whole document marks a full pass.
      if (record.target === root) {
        this.needFull = true;
        continue;
      }
      const targetTop = this.topLevelOf(record.target, root);
      if (!targetTop) {
        this.needFull = true;
        continue;
      }
      this.dirty.add(targetTop);
      for (const node of Array.from(record.addedNodes)) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const addedTop = this.topLevelOf(node, root);
          if (!addedTop) this.needFull = true;
          else this.dirty.add(addedTop);
        }
      }
    }
    this.requestSoon(180);
  }

  private eligible(el: HTMLElement): boolean {
    const cl = el.classList;
    const isHeading = cl.contains("slate-h1") || cl.contains("slate-h2") || cl.contains("slate-h3") || cl.contains("slate-h4") || cl.contains("slate-h5") || cl.contains("slate-h6");
    if (!cl.contains("slate-p") && !isHeading) return false;
    // Markers/checkboxes are painted outside the block box; content-visibility
    // would clip them. Keep every list wrapper normally rendered.
    if (el.getAttribute("role") === "listitem" || el.querySelector("ol, ul, [role='checkbox'], [role='listitem']")) {
      return false;
    }
    // Blockquote/code/table/toggle/media children are nested elements.
    if (el.querySelector('[data-slate-node="element"]:not([data-slate-inline="true"])')) return false;
    return true;
  }

  private typographyKey(root: HTMLElement): string {
    const style = getComputedStyle(root);
    return `${style.fontFamily}|${style.fontSize}|${style.fontWeight}|${style.lineHeight}|${style.letterSpacing}`;
  }

  private runOnce(): void {
    if (this.disposed) return;
    const root = this.ensureRoot();
    if (!root) return;
    const rootWidth = root.clientWidth;
    if (rootWidth <= 0) return;
    const typography = this.typographyKey(root);
    let full = this.needFull || rootWidth !== this.lastWidth || typography !== this.lastTypography;
    if (!full && this.dirty.size === 0) return;
    if (full) {
      this.needFull = false;
      this.lastWidth = rootWidth;
      this.lastTypography = typography;
      this.dirty.clear();
      this.queue = Array.from(root.querySelectorAll<HTMLElement>(':scope > [data-slate-node="element"]')).filter((el) => this.eligible(el));
      const keep = new Set(this.queue);
      for (const el of Array.from(this.seen)) {
        if (!keep.has(el)) {
          this.clear(el);
          this.seen.delete(el);
        }
      }
    } else {
      this.queue = Array.from(this.dirty).filter((el) => el.isConnected && el.parentElement === root && this.eligible(el));
      this.dirty.clear();
    }
    if (!this.queue.length) {
      this.prune();
      return;
    }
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
      const width = Math.max(24, Math.round((rootWidth - horizontal) * 4) / 4);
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
