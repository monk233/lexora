import { clearCache, layout, prepare, type PreparedText } from "@chenglou/pretext";
import {
  measureRichInlineStats,
  prepareRichInline,
  type PreparedRichInline,
  type RichInlineItem,
} from "@chenglou/pretext/rich-inline";

/**
 * Large quick-notes documents are one tall ProseMirror DOM tree. Whenever text
 * is re-wrapped (window resize, full-width/typography switch, or a long note
 * opening) Chromium has to lay out every block, even the ones far off-screen.
 *
 * This controller estimates each top-level block's height with Pretext (canvas
 * text measurement + pure arithmetic line breaking) and hands that estimate to
 * CSS as `contain-intrinsic-block-size`. Off-screen blocks can then use
 * `content-visibility: auto` so their text is skipped until scrolled near the
 * viewport, while estimates keep the scroll height and scrollbar stable.
 *
 * Blocks with inline styles (bold / italic / links / inline code) go through
 * Pretext's rich-inline layout; other block types (code blocks, tables, media,
 * dividers…) are left alone and simply stay rendered normally.
 *
 * Prepared Pretext handles are cached per block DOM node together with the
 * resolved typography profile:
 * - width-only changes (resize, full-width toggle) only rerun Pretext's cheap
 *   arithmetic `layout()` over cached handles;
 * - a MutationObserver invalidates just the edited blocks and their ancestors;
 * - typography switches (font / small text) re-prepare in time-sliced frames,
 *   so the UI never blocks on a single long task.
 */

const TEXT_BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "quote",
  "toggleListItem",
]);

const ROOT_BLOCKS = ":scope > .bn-block-group > .bn-block-outer";
const FALLBACK_NESTED_INDENT = 22;
const RICH_TAGS = new Set(["CODE", "STRONG", "B", "EM", "I"]);
/** Main-thread budget for one estimation slice (~half a 60Hz frame). */
const SLICE_BUDGET_MS = 8;

export interface PretextLayoutStats {
  blocks: number;
  estimated: number;
  unsupported: number;
  ms: number;
  slices: number;
}

interface BlockProfile {
  key: string;
  font: string;
  /** Canvas width of a fixed probe string; changes when a webfont actually loads for this font. */
  probeWidth: number;
  lineHeight: number;
  letterSpacing: number;
  whiteSpace: "pre-wrap" | "normal";
  /** Vertical box extras around the line boxes: content padding/borders plus inner padding/margins/borders. */
  paddingBlock: number;
  /** Horizontal room taken by the list marker / checkbox `::before` pseudo element. */
  markerWidth: number;
}

interface RunStyle {
  font: string;
  letterSpacing: number;
  extraWidth: number;
}

interface OwnCache {
  type: string;
  level: string;
  toggle: boolean;
  profileKey: string;
  probeWidth: number;
  rich: boolean;
  prepared: PreparedText | PreparedRichInline | null;
  lineHeight: number;
  paddingBlock: number;
  markerWidth: number;
}

interface BlockCache {
  content: HTMLElement | null;
  own: OwnCache | null;
  children: HTMLElement[];
  /** Toggle heading button; its aria-expanded state decides whether children contribute height. */
  toggleButton: HTMLElement | null;
  /** Regular nested lists add one indent level; toggle children stay at the same level. */
  childDepthDelta: number;
  /** Toggle children live in the chevron-indented second grid column. */
  childAddsToggleOffset: boolean;
}

interface LayoutJob {
  step: () => boolean;
}

function px(value: string | null | undefined): number {
  const n = Number.parseFloat(value ?? "");
  return Number.isFinite(n) ? n : 0;
}

function canvasFont(style: CSSStyleDeclaration): string {
  const prefix = style.fontStyle && style.fontStyle !== "normal" ? `${style.fontStyle} ` : "";
  return `${prefix}${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
}

function roundQuarter(value: number): number {
  return Math.round(value * 4) / 4;
}

let probeContext: CanvasRenderingContext2D | null | undefined;

function probeFontWidth(font: string): number {
  if (probeContext === undefined) {
    try {
      probeContext = document.createElement("canvas").getContext("2d");
    } catch {
      probeContext = null;
    }
  }
  if (!probeContext) return 0;
  try {
    probeContext.font = font;
    return probeContext.measureText('笔记Ag"fi—0123456789').width;
  } catch {
    return 0;
  }
}

function readProfile(c: HTMLElement, type: string, level: string, toggle: boolean): BlockProfile | null {
  const inner = c.querySelector<HTMLElement>(".bn-inline-content");
  if (!inner) return null;
  const s = getComputedStyle(inner);
  const cs = getComputedStyle(c);
  const fontSize = px(s.fontSize);
  const lineHeight = s.lineHeight.endsWith("px") ? px(s.lineHeight) : fontSize * 1.2;
  const letterSpacing = s.letterSpacing === "normal" ? 0 : px(s.letterSpacing);
  const font = canvasFont(s);
  const whiteSpace = s.whiteSpace === "pre-wrap" ? "pre-wrap" : "normal";
  let paddingBlock =
    px(cs.paddingTop) +
    px(cs.paddingBottom) +
    px(cs.borderTopWidth) +
    px(cs.borderBottomWidth) +
    px(s.paddingTop) +
    px(s.paddingBottom) +
    px(s.marginTop) +
    px(s.marginBottom) +
    px(s.borderTopWidth) +
    px(s.borderBottomWidth);
  if (toggle) {
    // Toggle headings wrap their heading + children in a `.bn-toggle-frame`
    // whose top padding and chevron column are outside the heading box itself.
    const frame = c.parentElement?.parentElement;
    if (frame) {
      const fs = getComputedStyle(frame);
      paddingBlock += px(fs.paddingTop) + px(fs.paddingBottom);
    }
  }
  const before = getComputedStyle(c, "::before");
  const markerWidth = before.content && before.content !== "none" ? px(before.width) : 0;
  return {
    key: `${type}:${level}:${toggle ? "toggle" : "plain"}|${font}|${letterSpacing}|${lineHeight}|${whiteSpace}`,
    font,
    probeWidth: probeFontWidth(font),
    lineHeight,
    letterSpacing,
    whiteSpace,
    paddingBlock,
    markerWidth,
  };
}

function collectRichItems(
  inner: HTMLElement,
  variantFor: (tag: string, el: HTMLElement) => RunStyle,
  items: RichInlineItem[],
  base: RunStyle
): void {
  const walk = (node: Node, style: RunStyle) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      if (text) {
        items.push({
          text,
          font: style.font,
          letterSpacing: style.letterSpacing,
          extraWidth: style.extraWidth || undefined,
        });
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (tag === "BR") {
      items.push({
        text: "\n",
        font: style.font,
        letterSpacing: style.letterSpacing,
        extraWidth: style.extraWidth || undefined,
      });
      return;
    }
    const next = el !== inner && RICH_TAGS.has(tag) ? variantFor(tag, el) : style;
    for (const child of Array.from(el.childNodes)) walk(child, next);
  };
  for (const child of Array.from(inner.childNodes)) walk(child, base);
}

export class PretextBlockLayout {
  private readonly wrap: HTMLElement;
  private observedRoot: HTMLElement | null = null;
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly wrapMutation: MutationObserver | null = null;
  private readonly rootMutation: MutationObserver | null = null;
  private readonly contentObserver: MutationObserver | null = null;
  private readonly dirtyOuters = new WeakSet<HTMLElement>();
  private blocks = new WeakMap<HTMLElement, BlockCache>();
  private lastWrapWidth: number | null = null;
  private lastRootWidth: number | null = null;
  private rafId: number | null = null;
  private timeoutId: number | null = null;
  private job: LayoutJob | null = null;
  private pendingRefresh = false;
  private disposed = false;
  private applied = new WeakMap<HTMLElement, number>();
  private lastStats: PretextLayoutStats | null = null;

  private readonly handleFontsChanged = () => {
    if (this.disposed) return;
    // A webfont finished loading. Clear Pretext's glyph cache; the probe width
    // check in the next pass re-prepares only profiles whose real face changed
    // (unrelated font loads, e.g. a title size, leave note blocks untouched).
    try {
      clearCache();
    } catch {
      /* no canvas measurement in this runtime: estimator simply stays idle */
    }
    this.requestNow();
  };

  private readonly handleToggleClick = (event: MouseEvent) => {
    const target = event.target;
    if (target instanceof Element && target.closest(".bn-toggle-button")) {
      // Let BlockNote flip aria-expanded first, then re-estimate.
      this.requestSoon(0);
    }
  };

  constructor(wrap: HTMLElement) {
    this.wrap = wrap;
    wrap.addEventListener("click", this.handleToggleClick, true);
    if (typeof ResizeObserver !== "undefined") {
      // Only a width change re-wraps text. Height-only notifications are the
      // result of our own estimate/layout updates and must not re-enter.
      this.resizeObserver = new ResizeObserver((entries) => {
        let widthChanged = false;
        for (const entry of entries) {
          const width = entry.contentRect.width;
          if (entry.target === wrap) {
            if (this.lastWrapWidth === null) this.lastWrapWidth = width;
            else if (Math.abs(width - this.lastWrapWidth) > 0.5) {
              this.lastWrapWidth = width;
              widthChanged = true;
            }
          } else if (entry.target === this.observedRoot) {
            if (this.lastRootWidth === null) this.lastRootWidth = width;
            else if (Math.abs(width - this.lastRootWidth) > 0.5) {
              this.lastRootWidth = width;
              widthChanged = true;
            }
          }
        }
        if (widthChanged) this.requestNow();
      });
      this.resizeObserver.observe(wrap);
    }
    if (typeof MutationObserver !== "undefined") {
      // Typography switches toggle classes on the wrapper (is-serif / is-mono /
      // is-small / is-fullwidth / has-toc); re-estimate after the class lands.
      this.wrapMutation = new MutationObserver(() => this.requestNow());
      this.wrapMutation.observe(wrap, { attributes: true, attributeFilter: ["class"] });
      // BlockNote mounts its editor root asynchronously; discover (and then
      // size-observe) the root element when it appears.
      this.rootMutation = new MutationObserver(() => {
        const previous = this.observedRoot;
        const root = this.ensureRoot();
        if (root && root !== previous) this.requestNow();
      });
      this.rootMutation.observe(wrap, { childList: true, subtree: true });
      // Track content/structure edits inside the editor: those invalidate
      // cached prepared handles for the touched blocks and their ancestors.
      this.contentObserver = new MutationObserver((records) => this.markDirty(records));
    }
    if (typeof document !== "undefined" && document.fonts) {
      document.fonts.addEventListener("loadingdone", this.handleFontsChanged);
    }
    this.requestNow();
  }

  /** Queues a refresh on the next animation frame (coalesced). */
  requestNow(): void {
    if (this.disposed) return;
    this.ensureRoot();
    if (this.job) {
      this.pendingRefresh = true;
      return;
    }
    if (this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.runFrame();
    });
  }

  /** Debounced refresh for content edits so typing never pays for re-estimation per keystroke. */
  requestSoon(delay = 180): void {
    if (this.disposed) return;
    if (this.timeoutId !== null) window.clearTimeout(this.timeoutId);
    this.timeoutId = window.setTimeout(() => {
      this.timeoutId = null;
      if (!this.disposed) this.requestNow();
    }, delay);
  }

  getStats(): PretextLayoutStats | null {
    return this.lastStats;
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    if (this.timeoutId !== null) window.clearTimeout(this.timeoutId);
    this.rafId = null;
    this.timeoutId = null;
    this.job = null;
    this.resizeObserver?.disconnect();
    this.wrapMutation?.disconnect();
    this.rootMutation?.disconnect();
    this.contentObserver?.disconnect();
    document.fonts?.removeEventListener("loadingdone", this.handleFontsChanged);
    this.wrap.removeEventListener("click", this.handleToggleClick, true);
  }

  private ensureRoot(): HTMLElement | null {
    if (this.observedRoot && this.wrap.contains(this.observedRoot)) return this.observedRoot;
    const root = this.wrap.querySelector<HTMLElement>(".bn-editor");
    if (root !== this.observedRoot) {
      if (this.observedRoot) {
        this.resizeObserver?.unobserve(this.observedRoot);
        this.contentObserver?.disconnect();
      }
      this.observedRoot = root;
      this.lastRootWidth = null;
      this.blocks = new WeakMap();
      this.job = null;
      if (root) {
        this.resizeObserver?.observe(root);
        this.contentObserver?.observe(root, {
          childList: true,
          characterData: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class", "aria-expanded"],
        });
      }
    }
    return root;
  }

  private markDirty(records: MutationRecord[]): void {
    const root = this.observedRoot;
    if (!root) return;
    for (const record of records) {
      const target = record.target;
      const el = target.nodeType === Node.ELEMENT_NODE ? (target as Element) : target.parentElement;
      let outer = el?.closest<HTMLElement>(".bn-block-outer") ?? null;
      while (outer && root.contains(outer)) {
        this.dirtyOuters.add(outer);
        outer = outer.parentElement?.closest<HTMLElement>(".bn-block-outer") ?? null;
      }
    }
  }

  private runFrame(): void {
    if (this.disposed) return;
    if (!this.job) {
      this.job = this.createJob();
      if (!this.job) return;
    }
    let finished = false;
    try {
      finished = this.job.step();
    } catch (error) {
      // Canvas measurement can be unavailable in exotic runtimes; keep the
      // editor fully functional without containment estimates in that case.
      console.warn("[notes] pretext layout pass skipped", error);
      this.job = null;
      return;
    }
    if (finished) {
      this.job = null;
      if (this.pendingRefresh) {
        this.pendingRefresh = false;
        this.requestNow();
      }
    } else {
      this.rafId = window.requestAnimationFrame(() => {
        this.rafId = null;
        this.runFrame();
      });
    }
  }

  private createJob(): LayoutJob | null {
    const root = this.ensureRoot();
    if (!root || !root.isConnected) return null;
    const rootWidth = root.clientWidth;
    if (rootWidth <= 0) return null;

    const toggleProbe = root.querySelector<HTMLElement>(".bn-toggle-button");
    const toggleParent = toggleProbe?.parentElement ?? null;
    const toggleOffset = toggleProbe && toggleParent
      ? (parseFloat(getComputedStyle(toggleProbe).width) || 24) + px(getComputedStyle(toggleParent).columnGap)
      : 26;

    const indentProbe = root.querySelector<HTMLElement>(".bn-block-group .bn-block-group");
    const nestedIndent = indentProbe
      ? Math.abs(px(getComputedStyle(indentProbe).marginInlineStart || getComputedStyle(indentProbe).marginLeft))
      : 0;
    const indent = nestedIndent > 0 ? nestedIndent : FALLBACK_NESTED_INDENT;

    const profiles = new Map<string, BlockProfile | null>();
    const variants = new Map<string, RunStyle>();

    const profileFor = (c: HTMLElement, type: string, level: string, toggle: boolean): BlockProfile | null => {
      const mapKey = `${type}:${level}:${toggle ? "toggle" : "plain"}`;
      if (profiles.has(mapKey)) return profiles.get(mapKey) ?? null;
      let profile: BlockProfile | null = null;
      try {
        profile = readProfile(c, type, level, toggle);
      } catch {
        profile = null;
      }
      profiles.set(mapKey, profile);
      return profile;
    };

    const variantFor = (profile: BlockProfile, tag: string, el: HTMLElement): RunStyle => {
      const variantKey = `${profile.key}|${tag}`;
      const cached = variants.get(variantKey);
      if (cached) return cached;
      const s = getComputedStyle(el);
      const extraWidth =
        tag === "CODE"
          ? px(s.paddingLeft) + px(s.paddingRight) + px(s.borderLeftWidth) + px(s.borderRightWidth)
          : 0;
      const variant: RunStyle = {
        font: canvasFont(s),
        letterSpacing: s.letterSpacing === "normal" ? 0 : px(s.letterSpacing),
        extraWidth,
      };
      variants.set(variantKey, variant);
      return variant;
    };

    const prepareOwn = (c: HTMLElement, profile: BlockProfile, type: string, level: string, toggle: boolean): OwnCache | null => {
      const inner = c.querySelector<HTMLElement>(".bn-inline-content");
      if (!inner) return null;
      const rich = inner.childElementCount > 0;
      let prepared: PreparedText | PreparedRichInline | null = null;
      try {
        if (rich) {
          const items: RichInlineItem[] = [];
          collectRichItems(inner, (tag, el) => variantFor(profile, tag, el), items, {
            font: profile.font,
            letterSpacing: profile.letterSpacing,
            extraWidth: 0,
          });
          if (items.length > 0) prepared = prepareRichInline(items, { whiteSpace: profile.whiteSpace });
        } else {
          const text = inner.textContent ?? "";
          if (text) prepared = prepare(text, profile.font, { whiteSpace: profile.whiteSpace, letterSpacing: profile.letterSpacing });
        }
      } catch {
        return null;
      }
      return {
        type,
        level,
        toggle,
        profileKey: profile.key,
        probeWidth: profile.probeWidth,
        rich,
        prepared,
        lineHeight: profile.lineHeight,
        paddingBlock: profile.paddingBlock,
        markerWidth: profile.markerWidth,
      };
    };

    const buildBlock = (outer: HTMLElement): BlockCache => {
      const block = outer.firstElementChild;
      const firstChild = block?.firstElementChild ?? null;
      const toggleFrame =
        firstChild instanceof HTMLElement && firstChild.classList.contains("bn-toggle-frame") ? firstChild : null;
      const content = toggleFrame
        ? toggleFrame.querySelector<HTMLElement>(":scope > .bn-toggle-slot > .bn-block-content")
        : firstChild;
      const toggleButton = toggleFrame ? toggleFrame.querySelector<HTMLElement>(":scope > .bn-toggle-button") : null;
      let cache: BlockCache = { content: null, own: null, children: [], toggleButton, childDepthDelta: 0, childAddsToggleOffset: false };
      if (block && content instanceof HTMLElement && content.classList.contains("bn-block-content")) {
        const type = content.dataset.contentType ?? "";
        const toggle = toggleFrame !== null;
        let own: OwnCache | null = null;
        if (TEXT_BLOCK_TYPES.has(type)) {
          const level = content.dataset.level ?? "";
          const profile = profileFor(content, type, level, toggle);
          if (profile) own = prepareOwn(content, profile, type, level, toggle);
        }
        const children: HTMLElement[] = [];
        if (own) {
          const group = toggleFrame
            ? toggleFrame.querySelector<HTMLElement>(":scope > .bn-toggle-slot > .bn-block-group")
            : block.querySelector<HTMLElement>(":scope > .bn-block-group");
          if (group) {
            for (const child of Array.from(group.children)) {
              if (!(child instanceof HTMLElement) || !child.classList.contains("bn-block-outer")) continue;
              children.push(child);
              buildBlock(child);
            }
          }
        }
        cache = { content, own, children, toggleButton, childDepthDelta: toggle ? 0 : 1, childAddsToggleOffset: toggle };
      }
      this.blocks.set(outer, cache);
      this.dirtyOuters.delete(outer);
      return cache;
    };

    const stats: PretextLayoutStats = { blocks: 0, estimated: 0, unsupported: 0, ms: 0, slices: 0 };

    const estimateOuter = (outer: HTMLElement, depth: number, extraOffset: number): number | null => {
      let cache = this.blocks.get(outer);
      if (!cache || this.dirtyOuters.has(outer)) cache = buildBlock(outer);
      let own = cache.own;
      if (own) {
        const content = cache.content as HTMLElement;
        const profile = profileFor(content, own.type, own.level, own.toggle);
        if (!profile) {
          own = null;
          cache.own = null;
        } else if (profile.key !== own.profileKey || Math.abs(profile.probeWidth - own.probeWidth) > 0.05) {
          own = prepareOwn(content, profile, own.type, own.level, own.toggle);
          cache.own = own;
        }
      }
      if (!own) return null;
      let lineCount = 1;
      if (own.prepared) {
        const available = Math.max(
          24,
          roundQuarter(rootWidth - depth * indent - extraOffset - (own.toggle ? toggleOffset : 0) - own.markerWidth)
        );
        try {
          lineCount =
            own.rich && own.prepared
              ? measureRichInlineStats(own.prepared as PreparedRichInline, available).lineCount
              : layout(own.prepared as PreparedText, available, own.lineHeight).lineCount;
        } catch {
          return null;
        }
      }
      let total = Math.max(1, lineCount) * own.lineHeight + own.paddingBlock;
      if (cache.toggleButton && cache.toggleButton.getAttribute("aria-expanded") === "false") {
        // Collapsed toggle: children are display:none and contribute no height.
        return total;
      }
      const childDepth = depth + cache.childDepthDelta;
      const childExtraOffset = extraOffset + (cache.childAddsToggleOffset ? toggleOffset : 0);
      for (const child of cache.children) {
        const childHeight = estimateOuter(child, childDepth, childExtraOffset);
        if (childHeight === null) return null;
        total += childHeight;
      }
      return total;
    };

    const outers = Array.from(root.querySelectorAll<HTMLElement>(ROOT_BLOCKS));
    let index = 0;

    return {
      step: () => {
        if (!root.isConnected) return true;
        const sliceStarted = performance.now();
        while (index < outers.length) {
          const outer = outers[index++];
          stats.blocks++;
          const estimate = estimateOuter(outer, 0, 0);
          if (estimate !== null && Number.isFinite(estimate)) {
            const rounded = Math.round(estimate * 100) / 100;
            if (this.applied.get(outer) !== rounded) {
              outer.style.setProperty("--nt-est-h", `${rounded}px`);
              outer.setAttribute("data-nt-est", "1");
              this.applied.set(outer, rounded);
            }
            stats.estimated++;
          } else {
            if (this.applied.has(outer) || outer.hasAttribute("data-nt-est")) {
              outer.style.removeProperty("--nt-est-h");
              outer.removeAttribute("data-nt-est");
              this.applied.delete(outer);
            }
            stats.unsupported++;
          }
          if (performance.now() - sliceStarted >= SLICE_BUDGET_MS) break;
        }
        stats.slices++;
        const active = performance.now() - sliceStarted;
        stats.ms = Math.round((stats.ms + active) * 10) / 10;
        if (index >= outers.length) {
          this.lastStats = stats;
          return true;
        }
        return false;
      },
    };
  }
}
