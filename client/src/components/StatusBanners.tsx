import { AlertTriangle, WifiOff, RefreshCw, Flame, X } from "lucide-react";
import type { ConnectionStatus } from "../hooks/useMatchSocket";

export function StatusBanners({
  connStatus,
  offlineSavedAt,
  wicketAlert,
  onDismissWicket,
}: {
  connStatus: ConnectionStatus;
  offlineSavedAt: string | null;
  wicketAlert: string | null;
  onDismissWicket: () => void;
}) {
  return (
    <div className="space-y-2">
      {connStatus === "offline" && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            You are offline — showing last cached scorecard
            {offlineSavedAt ? ` (saved ${new Date(offlineSavedAt).toLocaleTimeString()})` : ""}.
          </span>
        </div>
      )}

      {connStatus === "reconnecting" && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3.5 py-2 text-xs font-medium text-sky-200"
        >
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
          <span>Connection lost — reconnecting and catching up missed balls automatically…</span>
        </div>
      )}

      {wicketAlert && (
        <div
          role="alert"
          className="animate-ball-in flex items-center justify-between gap-3 rounded-xl border border-rose-500/50 bg-rose-500/15 px-3.5 py-2.5 text-sm font-semibold text-rose-100 shadow-lg shadow-rose-950/30"
        >
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{wicketAlert}</span>
          </div>
          <button
            type="button"
            onClick={onDismissWicket}
            aria-label="Dismiss wicket alert"
            className="rounded-lg p-1 text-rose-200 hover:bg-rose-500/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-500/30"
        >
          Retry
        </button>
      )}
    </div>
  );
}
