import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { applyTheme, normalizeTheme } from "@/lib/settings/theme";
import {
  TASTE_FAMILIES,
  TASTE_PALETTES,
  TASTE_STYLES,
  clearTasteTheme,
  defaultPaletteForStyle,
  defaultStyleForPalette,
  getTastePalette,
  getTasteTheme,
  paletteVariables,
  setTasteTheme,
  styleVariables,
  subscribeTasteTheme,
  type TasteFamily,
  type TastePalette,
  type TasteStyle,
} from "@/lib/taste/theme";
import { cn } from "@/lib/utils";

function styleLabel(id: string): string {
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function StylePreview({ style, palette }: { style: TasteStyle; palette: TastePalette }) {
  const vars = { ...paletteVariables(palette), ...styleVariables(style.id) } as CSSProperties;
  return (
    <div className="tg-preview" data-family={style.family} style={vars} aria-hidden="true">
      <div className="tg-preview-rail">
        <i />
        <i />
        <i />
      </div>
      <div className="tg-preview-main">
        <span className="tg-preview-kicker">{style.family}</span>
        <strong className="tg-preview-title">Lexora</strong>
        <span className="tg-preview-line tg-preview-line-wide" />
        <span className="tg-preview-line" />
        <div className="tg-preview-actions">
          <span className="tg-preview-cta" />
          <span className="tg-preview-ghost" />
        </div>
      </div>
    </div>
  );
}

export interface ThemeGalleryProps {
  open: boolean;
  onClose(): void;
}

export function ThemeGallery({ open, onClose }: ThemeGalleryProps) {
  const { t, locale } = useI18n();
  const form = useSettingsForm();
  const [selection, setSelection] = useState(getTasteTheme);
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<"all" | TasteFamily>("all");

  useEffect(() => subscribeTasteTheme(() => setSelection(getTasteTheme())), []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TASTE_STYLES.filter((style) => {
      if (family !== "all" && style.family !== family) return false;
      if (!q) return true;
      return (
        style.id.includes(q) ||
        style.family.includes(q) ||
        style.hint.toLowerCase().includes(q) ||
        style.opening.toLowerCase().includes(q)
      );
    });
  }, [query, family]);

  if (!open) return null;

  const activeStyle = selection?.styleId ?? null;
  const activePalette = selection?.paletteId ?? null;
  const familyLabel = (id: TasteFamily) =>
    t(`theme.family.${id}` as Parameters<typeof t>[0]);

  const chooseStyle = (styleId: string) => {
    const current = getTasteTheme();
    setTasteTheme({
      styleId,
      paletteId: current?.paletteId ?? defaultPaletteForStyle(styleId),
    });
  };

  const choosePalette = (paletteId: string) => {
    const current = getTasteTheme();
    setTasteTheme({
      styleId: current?.styleId ?? defaultStyleForPalette(paletteId),
      paletteId,
    });
  };

  const resetTheme = () => {
    clearTasteTheme();
    applyTheme(normalizeTheme(form.settings?.app?.theme));
  };

  const dialog = (
    <div
      className="tg-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="tg-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="theme-gallery-title"
        data-testid="theme-gallery"
      >
        <header className="tg-head">
          <div className="tg-head-title">
            <h2 id="theme-gallery-title">{t("theme.title")}</h2>
            <p>{t("theme.customHint")}</p>
          </div>
          <div className="tg-head-actions">
            <button
              type="button"
              className="tg-reset"
              data-testid="theme-reset"
              onClick={resetTheme}
            >
              {t("theme.reset")}
            </button>
            <button
              type="button"
              className="tg-close"
              aria-label={t("theme.close")}
              data-testid="theme-close"
              onClick={onClose}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </header>

        <div className="tg-body">
          <div className="tg-styles-pane">
            <div className="tg-styles-head">
              <div>
                <strong>{t("theme.styles")}</strong>
                <span>{t("theme.styleCount", { count: TASTE_STYLES.length })}</span>
              </div>
              <input
                type="search"
                className="tg-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("theme.search")}
                aria-label={t("theme.search")}
              />
            </div>
            <div className="tg-families" role="group" aria-label={t("theme.styles")}>
              <button
                type="button"
                className={cn("tg-family", family === "all" && "is-active")}
                aria-pressed={family === "all"}
                onClick={() => setFamily("all")}
              >
                {t("theme.all")}
              </button>
              {TASTE_FAMILIES.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={cn("tg-family", family === id && "is-active")}
                  aria-pressed={family === id}
                  onClick={() => setFamily(id)}
                >
                  {familyLabel(id)}
                </button>
              ))}
            </div>

            {filtered.length ? (
              <div className="tg-grid" data-testid="theme-style-grid">
                {filtered.map((style) => {
                  const palette = getTastePalette(
                    activePalette ?? defaultPaletteForStyle(style.id)
                  )!;
                  const active = activeStyle === style.id;
                  return (
                    <button
                      key={style.id}
                      type="button"
                      className={cn("tg-style-card", active && "is-active")}
                      aria-pressed={active}
                      data-style-id={style.id}
                      data-family-id={style.family}
                      onClick={() => chooseStyle(style.id)}
                    >
                      <StylePreview style={style} palette={palette} />
                      <span className="tg-style-meta">
                        <strong>{styleLabel(style.id)}</strong>
                        <span>{familyLabel(style.family)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="tg-empty">{t("theme.empty")}</p>
            )}
          </div>

          <aside className="tg-palette-pane" aria-label={t("theme.palettes")}>
            <div className="tg-palette-head">
              <strong>{t("theme.palettes")}</strong>
              <span>{t("theme.paletteCount", { count: TASTE_PALETTES.length })}</span>
            </div>
            <div className="tg-palettes" data-testid="theme-palette-list">
              {TASTE_PALETTES.map((palette) => {
                const active = activePalette === palette.id;
                const vars = paletteVariables(palette) as CSSProperties;
                return (
                  <button
                    key={palette.id}
                    type="button"
                    className={cn("tg-palette", active && "is-active")}
                    aria-pressed={active}
                    data-palette-id={palette.id}
                    onClick={() => choosePalette(palette.id)}
                  >
                    <span className="tg-palette-swatch" style={vars} aria-hidden="true">
                      <i className="tg-swatch-bg" />
                      <i className="tg-swatch-surface" />
                      <i className="tg-swatch-accent" />
                      <i className="tg-swatch-ink" />
                    </span>
                    <span className="tg-palette-name">{palette.name}</span>
                  </button>
                );
              })}
            </div>
            <div className="tg-palette-foot">
              {selection ? (
                <span data-testid="theme-active-summary">
                  {styleLabel(selection.styleId)} · {getTastePalette(selection.paletteId)?.name}
                </span>
              ) : (
                <span>{locale === "zh" ? "当前：Lexora 默认" : "Current: Lexora default"}</span>
              )}
            </div>
          </aside>
        </div>
      </section>
    </div>
  );

  return createPortal(dialog, document.body);
}
