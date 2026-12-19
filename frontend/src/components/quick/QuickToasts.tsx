import type { QuickToast } from "@/hooks/useQuickTranslate";
import { cn } from "@/lib/utils";

export function QuickToasts({ toasts }: { toasts: readonly QuickToast[] }) {
  if (!toasts.length) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-[62px] z-50 flex flex-col items-center gap-1.5 px-4"
      aria-live="polite"
      data-testid="quick-toasts"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.tone === "error" ? "alert" : "status"}
          data-tone={toast.tone}
          className={cn(
            "qt-toast pointer-events-auto max-w-[80%] rounded-xl border px-3 py-1.5 text-xs shadow-float",
            toast.tone === "error"
              ? "border-danger bg-danger text-danger-foreground"
              : toast.tone === "success"
                ? "border-border-strong bg-foreground text-card"
                : "border-border-strong bg-card text-ink"
          )}
        >
          {toast.message}
        </div>
      ))}
    </div>
  );
}
