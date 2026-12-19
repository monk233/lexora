import type { RefObject } from "react";
import { Search, X } from "lucide-react";

import type { Locale } from "@/lib/i18n";
import {
  filterHistory,
  historyMeta,
  singleLine,
  type LanguageOption,
  type QuickHistoryEntry,
} from "@/lib/quick/model";
import { cn } from "@/lib/utils";

type Translate = (key: string, params?: Record<string, unknown>) => string;

interface Props {
  locale: Locale;
  t: Translate;
  entries: readonly QuickHistoryEntry[];
  query: string;
  armed: boolean;
  sourceLanguages: readonly LanguageOption[];
  searchRef: RefObject<HTMLInputElement>;
  onClose: () => void;
  onQuery: (value: string) => void;
  onBackfill: (entry: QuickHistoryEntry) => void;
  onDelete: (entry: QuickHistoryEntry) => void;
  onClear: () => void;
}

export function QuickHistoryDrawer({
  t,
  entries,
  query,
  armed,
  sourceLanguages,
  searchRef,
  onClose,
  onQuery,
  onBackfill,
  onDelete,
  onClear,
}: Props) {
  const visible = filterHistory(entries, query);
  const emptyText = t("quick.history.emptyText");
  const summary = entries.length
    ? query
      ? t("quick.history.summaryFiltered", {
          total: entries.length,
          count: visible.length,
        })
      : t("quick.history.summary", { count: entries.length })
    : t("quick.history.empty");

  return (
    <div
      className="qt-history-layer absolute inset-0 z-40 flex justify-end p-2"
      data-testid="quick-history-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-history-title"
        data-quick-history
        data-testid="quick-history-drawer"
        className="qt-history-drawer flex h-full w-[min(370px,94%)] flex-col overflow-hidden rounded-[24px] border border-border-strong bg-card shadow-float"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
              LEXORA / LOG
            </p>
            <h2
              id="quick-history-title"
              className="mt-1 font-display text-xl font-semibold tracking-tight text-foreground"
            >
              {t("quick.history.title")}
            </h2>
          </div>
          <button
            type="button"
            data-testid="quick-history-close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("quick.history.closeAria")}
            title={t("quick.action.close")}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="shrink-0 px-5">
          <div className="flex h-9 items-center gap-2 rounded-xl border border-border bg-background px-3 focus-within:border-border-strong focus-within:ring-2 focus-within:ring-accent">
            <Search size={14} aria-hidden="true" className="shrink-0 text-ink-muted" />
            <input
              ref={searchRef}
              type="search"
              autoComplete="off"
              data-testid="quick-history-search"
              value={query}
              placeholder={t("quick.history.searchPlaceholder")}
              aria-label={t("quick.history.searchAria")}
              onChange={(event) => onQuery(event.target.value)}
              className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-xs text-foreground outline-none placeholder:text-ink-muted"
            />
          </div>
        </div>

        <div
          role="list"
          data-testid="quick-history-list"
          className="qt-history-list mt-3 min-h-0 flex-1 overflow-y-auto px-3"
        >
          {visible.length === 0 ? (
            <div className="flex h-full min-h-[160px] items-center justify-center rounded-2xl border border-dashed border-border px-6 text-center text-xs leading-5 text-ink-muted">
              {entries.length ? t("quick.history.noMatch") : t("quick.history.empty")}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {visible.map((entry) => (
                <div
                  key={entry.id}
                  role="listitem"
                  data-testid="quick-history-item"
                  className="qt-history-item group relative flex items-stretch rounded-xl border border-transparent transition-colors hover:border-border hover:bg-background"
                >
                  <button
                    type="button"
                    data-testid="quick-history-open"
                    className="flex min-w-0 flex-1 flex-col gap-1 rounded-xl px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title={t("quick.history.backfill")}
                    onClick={() => onBackfill(entry)}
                  >
                    <span className="font-mono text-[10px] tracking-wide text-ink-muted">
                      {historyMeta(entry, t, sourceLanguages)}
                    </span>
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {singleLine(entry.source, emptyText)}
                    </span>
                    <span className="truncate text-[11px] text-ink-muted">
                      {singleLine(entry.target, emptyText)}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="quick-history-delete"
                    aria-label={t("quick.history.deleteAria")}
                    title={t("quick.history.delete")}
                    className="qt-history-delete m-1 inline-flex w-7 shrink-0 items-center justify-center self-start rounded-lg text-ink-muted transition-colors hover:bg-muted hover:text-danger focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(entry);
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-2 flex shrink-0 items-center justify-between gap-3 border-t border-border px-5 py-3">
          <span
            data-testid="quick-history-summary"
            className="min-w-0 truncate font-mono text-[10px] text-ink-muted"
          >
            {summary}
          </span>
          <button
            type="button"
            data-testid="quick-history-clear"
            disabled={!entries.length}
            className={cn(
              "h-8 shrink-0 rounded-lg px-3 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40",
              armed
                ? "bg-danger text-danger-foreground hover:bg-danger-hover"
                : "border border-border-strong bg-card text-ink-secondary hover:bg-muted hover:text-danger"
            )}
            onClick={onClear}
          >
            {armed ? t("quick.history.confirmClear") : t("quick.history.clear")}
          </button>
        </div>
      </aside>
    </div>
  );
}
