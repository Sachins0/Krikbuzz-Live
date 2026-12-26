import { Info } from "lucide-react";

export function SimulatorNotice({
  isAdmin,
  onOpenAuth,
}: {
  isAdmin: boolean;
  onOpenAuth: () => void;
}) {
  return (
    <aside
      role="status"
      aria-label="Automatic simulator status"
      className="rounded-2xl border border-sky-500/30 bg-sky-500/5 p-3.5 text-xs text-slate-300"
    >
      <div className="flex items-start gap-2">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
        <div className="space-y-1.5">
          <p className="font-semibold text-sky-200">Automatic simulator is paused</p>
          <p>
            It is off by default in production to prevent background ball generation and
            unnecessary API usage. {isAdmin
              ? "Use Start in Admin Simulator Controls when you want to run the live demo."
              : "Sign in with an admin account to start the live demo."}
          </p>
          {!isAdmin && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="font-semibold text-sky-200 underline underline-offset-2 hover:text-white"
            >
              Sign in as admin
            </button>
          )}
          <div
            role="note"
            className="rounded-lg border border-slate-700/70 bg-slate-950/40 px-2.5 py-2"
          >
            <p className="font-semibold text-slate-200">Why is LLM ball commentary off?</p>
            <p className="mt-0.5">
              Generating commentary for every ball can quickly use limited provider quotas and
              hit rate limits, so the feed uses deterministic commentary instead.
            </p>
          </div>
        </div>
      </div>
    </aside>
  );
}
