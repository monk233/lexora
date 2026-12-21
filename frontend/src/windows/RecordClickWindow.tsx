/* Recordable mouse-click water ripple overlay (`record-click`).
 *
 * Uses the existing MIT-licensed `lwkripple` water simulation (wave equation
 * on a small canvas) instead of hand-drawn CSS rings. The backend positions
 * this small transparent click-through window over the cursor; each real click
 * calls `drop()` in the center with theme-accent highlight/shadow colors. The
 * canvas is deliberately recordable so the finished video keeps the ripple at
 * the clicked point and the focus pass zooms it along with the cursor. */
import { useEffect, useRef, useState } from "react";
import { ripple, type RippleController } from "lwkripple";

import { subscribeWindowEvent } from "@/lib/tauri";

interface ThemeRippleColors {
  highlight: string;
  shadow: string;
}

function resolveThemeRippleColors(): ThemeRippleColors {
  const probe = document.createElement("span");
  probe.style.cssText = "position:fixed;left:-9999px;top:-9999px;color:var(--lx-accent)";
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  const channels = (computed.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const [r, g, b] =
    channels.length === 3 && channels.every(Number.isFinite)
      ? channels
      : [209, 21, 10];
  const lift = (value: number, amount: number) => Math.round(value + (255 - value) * amount);
  const darken = (value: number, amount: number) => Math.round(value * amount);
  return {
    highlight: `rgb(${lift(r, 0.42)}, ${lift(g, 0.42)}, ${lift(b, 0.42)})`,
    shadow: `rgb(${darken(r, 0.58)}, ${darken(g, 0.58)}, ${darken(b, 0.58)})`,
  };
}

export function RecordClickWindow() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<RippleController | null>(null);
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const colors = resolveThemeRippleColors();
    const controller = ripple(host, {
      preset: "pond",
      highlight: colors.highlight,
      shadow: colors.shadow,
      hover: false,
      click: false,
      auto: false,
      layer: "over",
      zIndex: 0,
      opacity: 1,
      intensity: 1.15,
      radius: 17,
      strength: 1.25,
      speed: 1.35,
      lifetime: 0.72,
      edges: "absorb",
      renderer: "auto",
      reducedMotion: "ignore",
      pauseOffscreen: false,
    });
    controllerRef.current = controller;
    return () => {
      controllerRef.current = null;
      controller.destroy();
    };
  }, []);

  useEffect(
    () =>
      subscribeWindowEvent("record-click-effect", "record-click", () => {
        const controller = controllerRef.current;
        const host = hostRef.current;
        if (!controller || !host) return;
        const x = host.clientWidth / 2;
        const y = host.clientHeight / 2;
        if (x < 2 || y < 2) return;
        const colors = resolveThemeRippleColors();
        controller.update({
          highlight: colors.highlight,
          shadow: colors.shadow,
        });
        controller.drop(x, y, 1.0, 17);
        setFrame((previous) => previous + 1);
      }),
    []
  );

  return (
    <div className="rec-click" data-testid="record-click" data-frame={frame}>
      <div
        ref={hostRef}
        className="rec-click-water"
        data-testid="record-click-water"
        aria-hidden="true"
      />
    </div>
  );
}

export default RecordClickWindow;
