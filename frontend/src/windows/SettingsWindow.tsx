/* Lexora settings window (R2 P4).
 *
 * New layout: left grouped navigation + one right-hand workspace with a single
 * active configuration panel. The window is a normal bordered paper surface
 * (not a transparent overlay). Every panel stays mounted and hidden when
 * inactive so in-flight feedback, prompt expansion state and update events
 * survive navigation (the legacy single page kept all cards in the DOM too).
 *
 * State, optimistic autosave, drafts, toasts and download merging live in
 * `SettingsFormProvider` (hooks/useSettingsForm.tsx). This file only composes
 * the chrome, theme application, locale provider and panel switching.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Info,
  Keyboard,
  LayoutDashboard,
  MessageCircle,
  MousePointer2,
  Server,
  SlidersHorizontal,
  Video,
  FileText,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { SaveStatusPill, ToastStack } from "@/components/settings/ui";
import { ThemeGallery } from "@/components/settings/ThemeGallery";
import { AboutPanel } from "@/components/settings/panels/AboutPanel";
import { AppPanel } from "@/components/settings/panels/AppPanel";
import { ChatPanel } from "@/components/settings/panels/ChatPanel";
import { ToolsPanel } from "@/components/settings/panels/ToolsPanel";
import { HotkeyPanel } from "@/components/settings/panels/HotkeyPanel";
import { OverviewPanel } from "@/components/settings/panels/OverviewPanel";
import { PickerPanel } from "@/components/settings/panels/PickerPanel";
import { ProviderPanel } from "@/components/settings/panels/ProviderPanel";
import { QuickPanel } from "@/components/settings/panels/QuickPanel";
import { NotesPanel } from "@/components/settings/panels/NotesPanel";
import { RecordPanel } from "@/components/settings/panels/RecordPanel";
import { SettingsFormProvider, useSettingsForm } from "@/hooks/useSettingsForm";
import { I18nProvider, useI18n, type Locale } from "@/lib/i18n";
import { settingsApi, type SettingsApi } from "@/lib/settings/api";
import { SECTION_META, type SectionId } from "@/lib/settings/nav";
import { initTasteTheme } from "@/lib/taste/theme";
import { setAnimationsEnabled } from "@/lib/motion/preferences";
import { cn } from "@/lib/utils";

interface NavItem {
  id: SectionId;
  labelKey: string;
  icon: LucideIcon;
}

interface NavGroup {
  /** Optional visible group label; groups without one are separated by a rule. */
  labelKey?: string;
  items: NavItem[];
}

/* Navigation grouping: the assistants cluster hosts quick translate, quick chat
 * and screen recording (in that order); selection/capture and the application
 * cluster (model service, tools, shortcuts, app, about) keep their own tools. */
const NAV_GROUPS: NavGroup[] = [
  {
    items: [{ id: "overview", labelKey: "settings.nav.overview", icon: LayoutDashboard }],
  },
  {
    labelKey: "settings.nav.groupTranslate",
    items: [
      { id: "quick", labelKey: "settings.quick.title", icon: Zap },
      { id: "chat", labelKey: "settings.chat.title", icon: MessageCircle },
      { id: "record", labelKey: "settings.record.nav", icon: Video },
      { id: "notes", labelKey: "settings.notes.nav", icon: FileText },
    ],
  },
  {
    labelKey: "settings.nav.groupSelection",
    items: [{ id: "picker", labelKey: "settings.card.picker.title", icon: MousePointer2 }],
  },
  {
    labelKey: "settings.nav.groupApp",
    items: [
      { id: "provider", labelKey: "settings.card.services.title", icon: Server },
      { id: "tools", labelKey: "settings.tools.title", icon: Wrench },
      { id: "hotkey", labelKey: "settings.card.shortcuts.title", icon: Keyboard },
      { id: "app", labelKey: "settings.card.app.title", icon: SlidersHorizontal },
      { id: "about", labelKey: "settings.card.about.title", icon: Info },
    ],
  },
];

function BrandMark() {
  return (
    <span className="st-brand-mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" role="presentation">
        <rect width="32" height="32" rx="9" fill="#d81e1e" />
        <path
          d="M9.5 13.5v-4h4M18.5 9.5h4v4M22.5 18.5v4h-4M13.5 22.5h-4v-4"
          fill="none"
          stroke="#fffaf5"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M16 12.4 19.6 16 16 19.6 12.4 16Z"
          fill="none"
          stroke="#fffaf5"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function SettingsChrome() {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [section, setSection] = useState<SectionId>("overview");
  const [themeOpen, setThemeOpen] = useState(false);
  const navRef = useRef<HTMLElement | null>(null);
  const [navPill, setNavPill] = useState<{ top: number; height: number } | null>(null);
  const meta = SECTION_META[section];

useEffect(() => {
  initTasteTheme();
}, []);

  useEffect(() => {
    if (form.settings?.app) {
      setAnimationsEnabled(form.settings.app.animations !== false);
    }
  }, [form.settings?.app?.animations]);

  // FLIP-style shared active indicator: a single pill glides between nav items
  // with spring timing instead of every item snapping its own background.
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const active = nav.querySelector<HTMLElement>(".st-nav-item.is-active");
      if (!active) {
        setNavPill(null);
        return;
      }
      const navRect = nav.getBoundingClientRect();
      const rect = active.getBoundingClientRect();
      const top = rect.top - navRect.top + nav.scrollTop;
      const height = rect.height;
      setNavPill((previous) =>
        previous && Math.abs(previous.top - top) < 0.5 && Math.abs(previous.height - height) < 0.5
          ? previous
          : { top, height }
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    observer?.observe(nav);
    return () => observer?.disconnect();
  }, [section, form.locale]);

  useEffect(() => {
    document.title = t("settings.windowTitle");
  }, [t]);

  const hasState = form.state !== null;
  const loadErrorMessage = form.loadError
    ? t("settings.error.readSettings", {
        error: form.loadError || t("settings.error.unknown"),
      })
    : "";

  return (
    <div className="st-shell" data-window-surface="settings">
      <aside className="st-side">
        <div className="st-brand">
          <BrandMark />
          <span className="st-brand-title">{t("settings.page.title")}</span>
        </div>

        <nav ref={navRef} className="st-nav" aria-label={t("settings.windowTitle")}>
          <span
            className={`st-nav-pill${navPill ? " is-ready" : ""}`}
            aria-hidden="true"
            style={navPill ? { transform: `translateY(${navPill.top}px)`, height: `${navPill.height}px` } : undefined}
          />
          {NAV_GROUPS.map((group, groupIndex) => {
            const headerId = group.labelKey ? `nav-group-${groupIndex}` : undefined;
            return (
              <div
                key={groupIndex}
                className="st-nav-group"
                role="group"
                aria-labelledby={headerId}
              >
                {group.labelKey ? (
                  <p className="st-nav-label" id={headerId}>
                    {t(group.labelKey)}
                  </p>
                ) : null}
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={cn("st-nav-item", active && "is-active")}
                      data-nav={item.id}
                      data-testid={`nav-${item.id}`}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setSection(item.id)}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span className="st-nav-item-label">{t(item.labelKey)}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="st-side-foot">
          <span className="st-side-version">
            {form.state?.app?.version ? `v${form.state.app.version}` : "—"}
          </span>
          <span className="st-side-license">{form.state?.app?.license || "MITNC-1.0"}</span>
        </div>
      </aside>

      <div className="st-main">
        <header className="st-topbar">
          <div className="st-topbar-title">
            <div className="st-topbar-text">
              <h1
                key={section}
                id="workspace-title"
                className={section === "overview" ? "sr-only" : "st-topbar-h1"}
              >
                {t(meta.titleKey)}
              </h1>
              <p className="st-topbar-desc">{t(meta.descriptionKey)}</p>
            </div>
          </div>
          <div className="st-topbar-actions">
            <button
              id="theme-open"
              type="button"
              className="st-theme-open"
              data-testid="theme-open"
              onClick={() => setThemeOpen(true)}
            >
              <span className="st-theme-open-dot" aria-hidden="true" />
              {t("theme.open")}
            </button>
            <SaveStatusPill />
          </div>
        </header>

        <div className="st-content" id="workspace-content">
          {hasState ? (
            <>
              <OverviewPanel
                hidden={section !== "overview"}
                onNavigate={(next) => setSection(next)}
              />
              <ProviderPanel hidden={section !== "provider"} />
              <ToolsPanel hidden={section !== "tools"} />
              <RecordPanel hidden={section !== "record"} />
              <NotesPanel hidden={section !== "notes"} />
              <PickerPanel hidden={section !== "picker"} />
              <QuickPanel hidden={section !== "quick"} />
              <ChatPanel hidden={section !== "chat"} />
              <HotkeyPanel hidden={section !== "hotkey"} />
              <AppPanel hidden={section !== "app"} />
              <AboutPanel hidden={section !== "about"} />
            </>
          ) : (
            <div className="st-loading" role="status" aria-live="polite" data-testid="settings-loading">
              <span className="st-loading-dot" aria-hidden="true" />
              <p>{loadErrorMessage || t("settings.badge.loading")}</p>
            </div>
          )}
        </div>
      </div>

      <ToastStack />
      <ThemeGallery open={themeOpen} onClose={() => setThemeOpen(false)} />
    </div>
  );
}

function SettingsI18nBoundary() {
  const form = useSettingsForm();
  return (
    <I18nProvider locale={form.locale}>
      <SettingsChrome />
    </I18nProvider>
  );
}

export interface SettingsWindowProps {
  /** Injectable bridge for tests; defaults to the real Tauri IPC wrapper. */
  api?: SettingsApi;
  /** Initial locale before state arrives (tests). */
  initialLocale?: Locale;
}

export function SettingsWindow({ api, initialLocale }: SettingsWindowProps) {
  return (
    <SettingsFormProvider api={api ?? settingsApi} initialLocale={initialLocale}>
      <SettingsI18nBoundary />
    </SettingsFormProvider>
  );
}

export default SettingsWindow;
