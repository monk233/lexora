/*
 * Compact conversation map for the quick-chat window.
 *
 * The flying paper-plane rail is adapted from Rare UI's "Rail TOC"
 * (https://rareui.com, https://github.com/swamimalode07/rare-ui), MIT +
 * Commons Clause + Attribution. Instead of a heading TOC it marks chat turns:
 * one tick per message, a plane that glides along the rail with the reading
 * position, and a hover/focus preview card. Clicking a tick jumps to that row.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import type { ChatUiMessage } from "@/windows/ChatWindow";
import { cn } from "@/lib/utils";

export interface ChatMapItem {
  id: string;
  role: ChatUiMessage["role"];
  preview: string;
}

export interface ChatMapProps {
  items: ChatMapItem[];
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  onJump: (index: number) => void;
  label: string;
  jumpLabel: (preview: string) => string;
  roleLabel: (role: ChatUiMessage["role"]) => string;
}

interface MarkGeometry {
  top: number;
}

const MAX_MARKERS = 24;
const PLANE_SPRING = { type: "spring" as const, stiffness: 170, damping: 24, mass: 0.7 };
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

function markersFor(items: ChatMapItem[]) {
  if (items.length <= MAX_MARKERS) {
    return items.map((item, index) => ({ item, index }));
  }
  const step = Math.ceil(items.length / MAX_MARKERS);
  const markers: Array<{ item: ChatMapItem; index: number }> = [];
  for (let index = 0; index < items.length; index += step) {
    markers.push({ item: items[index], index });
  }
  if (markers[markers.length - 1]?.index !== items.length - 1) {
    markers.push({ item: items[items.length - 1], index: items.length - 1 });
  }
  return markers;
}

export function ChatMap({
  items,
  scrollerRef,
  onJump,
  label,
  jumpLabel,
  roleLabel,
}: ChatMapProps) {
  const reduceMotion = useReducedMotion();
  const markers = useMemo(() => markersFor(items), [items]);
  const [trackHeight, setTrackHeight] = useState(160);
  const [marks, setMarks] = useState<MarkGeometry[]>([]);
  const [progress, setProgress] = useState(0);
  const [activeMarker, setActiveMarker] = useState(0);
  const [scrollable, setScrollable] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const directionRef = useRef(1);
  const previousProgressRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const measure = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const clientHeight = scroller.clientHeight;
    const scrollHeight = scroller.scrollHeight;
    const height = Math.min(
      360,
      Math.max(140, Math.min(markers.length * 18, clientHeight - 130))
    );
    setTrackHeight((previous) => (Math.abs(previous - height) > 1 ? height : previous));

    const isScrollable = scrollHeight > clientHeight + 6;
    setScrollable(isScrollable);
    const maxScroll = Math.max(1, scrollHeight - clientHeight);
    const scrollerTop = scroller.getBoundingClientRect().top;
    const rows = Array.from(
      scroller.querySelectorAll<HTMLElement>("[data-chat-row-index]")
    );
    const byIndex = new Map<number, HTMLElement>();
    for (const row of rows) {
      const index = Number(row.dataset.chatRowIndex);
      if (Number.isFinite(index)) byIndex.set(index, row);
    }
    const nextMarks = markers.map(({ index }) => {
      const row = byIndex.get(index);
      if (!row) return { top: 0 };
      const raw = row.getBoundingClientRect().top - scrollerTop + scroller.scrollTop;
      return { top: Math.max(0, Math.min(1, raw / maxScroll)) };
    });
    setMarks((previous) => {
      if (
        previous.length === nextMarks.length &&
        previous.every((mark, index) => Math.abs(mark.top - nextMarks[index].top) < 0.001)
      ) {
        return previous;
      }
      return nextMarks;
    });

    const nextProgress = isScrollable
      ? Math.max(0, Math.min(1, scroller.scrollTop / maxScroll))
      : 1;
    if (Math.abs(nextProgress - previousProgressRef.current) > 0.0005) {
      directionRef.current = nextProgress >= previousProgressRef.current ? 1 : -1;
      previousProgressRef.current = nextProgress;
    }
    setProgress(nextProgress);

    let nextActive = 0;
    for (let index = 0; index < nextMarks.length; index += 1) {
      if (nextMarks[index].top <= nextProgress + 0.012) nextActive = index;
      else break;
    }
    if (nextProgress >= 0.999) nextActive = Math.max(0, nextMarks.length - 1);
    setActiveMarker(nextActive);
  };

  const scheduleMeasure = () => {
    if (typeof window.requestAnimationFrame !== "function") {
      measure();
      return;
    }
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      measure();
    });
  };

  useIsoLayoutEffect(() => {
    scheduleMeasure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, markers]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const onScroll = () => scheduleMeasure();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => scheduleMeasure()) : null;
    observer?.observe(scroller);
    const thread = scroller.querySelector<HTMLElement>(".cx-thread");
    if (thread) observer?.observe(thread);
    const mutation =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => scheduleMeasure())
        : null;
    mutation?.observe(scroller, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", onScroll);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      observer?.disconnect();
      mutation?.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollerRef, markers]);

  if (!items.length) return null;

  const hoveredMarker = hovered !== null ? markers[hovered] : null;
  const hoveredTop = hovered !== null ? marks[hovered]?.top ?? 0 : 0;
  const planeTransition = reduceMotion
    ? { duration: 0 }
    : PLANE_SPRING;
  const jumpToRatio = (rawRatio: number) => {
    const ratio = Math.max(0, Math.min(1, rawRatio));
    let nearest = 0;
    for (let index = 1; index < marks.length; index += 1) {
      if (
        Math.abs(marks[index].top - ratio) <
        Math.abs((marks[nearest]?.top ?? 0) - ratio)
      ) {
        nearest = index;
      }
    }
    const marker = markers[nearest];
    if (marker) onJump(marker.index);
  };

  return (
    <nav
      className={cn("cx-chat-map", !scrollable && "is-idle")}
      aria-label={label}
      data-testid="chat-map"
      data-scrollable={scrollable ? "true" : "false"}
      data-active-index={markers[activeMarker]?.index ?? 0}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest('[data-testid="chat-map-mark"]')) return;
        const track = event.currentTarget.querySelector<HTMLElement>(
          '[data-testid="chat-map-track"]'
        );
        if (!track) return;
        const rect = track.getBoundingClientRect();
        if (!rect.height) return;
        jumpToRatio((event.clientY - rect.top) / rect.height);
      }}
    >
      <div
        className="cx-chat-map-track"
        data-testid="chat-map-track"
        style={{ height: trackHeight }}
        onClick={(event) => {
          event.stopPropagation();
          const target = event.target as HTMLElement;
          if (target.closest('[data-testid="chat-map-mark"]')) return;
          const rect = event.currentTarget.getBoundingClientRect();
          if (!rect.height) return;
          jumpToRatio((event.clientY - rect.top) / rect.height);
        }}
      >
        <span className="cx-chat-map-rail" aria-hidden="true" />
        <motion.span
          className="cx-chat-map-flown"
          aria-hidden="true"
          initial={false}
          animate={{ height: `${progress * 100}%` }}
          transition={planeTransition}
        />
        {markers.map((marker, markerIndex) => {
          const active = markerIndex === activeMarker;
          const visited = markerIndex < activeMarker || progress >= 0.999;
          const top = marks[markerIndex]?.top ?? 0;
          return (
            <button
              key={marker.item.id}
              type="button"
              className={cn(
                "cx-chat-map-mark",
                marker.item.role === "user" ? "is-user" : "is-assistant",
                active && "is-active",
                visited && "is-visited"
              )}
              style={{ top: `${top * 100}%` }}
              data-testid="chat-map-mark"
              data-index={marker.index}
              data-role={marker.item.role}
              data-label={`${roleLabel(marker.item.role)}: ${marker.item.preview}`}
              aria-current={active ? "location" : undefined}
              aria-label={jumpLabel(`${roleLabel(marker.item.role)}: ${marker.item.preview}`)}
              onClick={() => onJump(marker.index)}
              onMouseEnter={() => setHovered(markerIndex)}
              onMouseLeave={() => setHovered((current) => (current === markerIndex ? null : current))}
              onFocus={() => setHovered(markerIndex)}
              onBlur={() => setHovered((current) => (current === markerIndex ? null : current))}
            >
              <span className="cx-chat-map-tick" aria-hidden="true" />
            </button>
          );
        })}
        <motion.span
          className="cx-chat-map-plane"
          aria-hidden="true"
          initial={false}
          animate={{
            top: `${progress * 100}%`,
            rotate: directionRef.current >= 0 ? 180 : 0,
          }}
          transition={planeTransition}
        >
          <svg viewBox="0 0 24 24">
            <path d="M12 2 20.5 21 12 17.5 3.5 21z" />
          </svg>
        </motion.span>
        <AnimatePresence>
          {hoveredMarker ? (
            <motion.div
              key={hoveredMarker.item.id}
              className="cx-chat-map-preview"
              style={{ top: `${hoveredTop * 100}%` }}
              initial={{ opacity: 0, x: 8, scale: 0.97 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 5, scale: 0.98 }}
              transition={{ duration: reduceMotion ? 0 : 0.16, ease: "easeOut" }}
              role="presentation"
            >
              <span className="cx-chat-map-preview-role">
                {roleLabel(hoveredMarker.item.role)}
              </span>
              <span className="cx-chat-map-preview-text">{hoveredMarker.item.preview}</span>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </nav>
  );
}
