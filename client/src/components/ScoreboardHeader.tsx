import type { MatchSummaryDTO } from "@krikbuzz/shared";
import { Radio, Bell, BellOff, LogIn, LogOut, Shield } from "lucide-react";
import type { ConnectionStatus } from "../hooks/useMatchSocket";
import type { UserDTO } from "@krikbuzz/shared";

function badgeClass(ball: string): string {
  if (ball.includes("W")) return "bg-rose-500 text-white border-rose-400";
  if (ball === "6") return "bg-amber-500 text-slate-950 border-amber-400";
  if (ball === "4") return "bg-sky-500 text-slate-950 border-sky-400";
  if (ball.includes("wd") || ball.includes("nb"))
    return "bg-purple-500/25 text-purple-200 border-purple-400/50";
  if (ball === "•" || ball === "0") return "bg-slate-800 text-slate-300 border-slate-700";
  return "bg-emerald-500/20 text-emerald-200 border-emerald-500/40";
}

export function ScoreboardHeader({
  match,
  connStatus,
  user,
  pushSubscribed,
  pushBusy,
  pushSupported,
  onOpenAuth,
  onLogout,
  onTogglePush,
}: {
  match: MatchSummaryDTO | null;
  connStatus: ConnectionStatus;
  user: UserDTO | null;
  pushSubscribed: boolean;
  pushBusy: boolean;
  pushSupported: boolean;
  onOpenAuth: () => void;
  onLogout: () => void;
  onTogglePush: () => void;
}) {
  const sc = match?.scorecard;

  return (
    <header className="sticky top-0 z-30 border-b border-line/80 bg-[#07131d]/92 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-3 py-2.5 sm:px-5 sm:py-3">
        {/* Top bar: Brand + controls */}
        <div className="flex items-center justify-between gap-2 pb-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-sm font-black text-slate-950 shadow-md shadow-emerald-950/50">
              KB
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-bold tracking-tight text-white sm:text-base">
                  Krikbuzz Live
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                    connStatus === "live"
                      ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                      : connStatus === "offline"
                        ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40"
                        : "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      connStatus === "live"
                        ? "live-dot bg-emerald-400"
                        : connStatus === "offline"
                          ? "bg-amber-400"
                          : "bg-sky-400"
                    }`}
                  />
                  {connStatus === "live"
                    ? "LIVE"
                    : connStatus === "offline"
                      ? "OFFLINE"
                      : "SYNC"}
                </span>
              </div>
              {match && (
                <p className="truncate text-[11px] text-slate-400">
                  {match.shortTitle} · {match.venue} · T{match.oversPerInnings} (Cycle #{match.currentCycle})
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {pushSupported && (
              <button
                type="button"
                onClick={onTogglePush}
                disabled={pushBusy}
                aria-label={pushSubscribed ? "Disable wicket alerts" : "Enable wicket alerts"}
                title={pushSubscribed ? "Wicket push alerts ON" : "Enable wicket push alerts"}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  pushSubscribed
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                    : "border-line bg-card text-slate-300 hover:bg-card-elevated"
                }`}
              >
                {pushSubscribed ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{pushSubscribed ? "Alerts On" : "Alerts"}</span>
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-1.5">
                <span className="hidden items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs text-slate-200 md:inline-flex">
                  {user.role === "admin" && <Shield className="h-3.5 w-3.5 text-amber-400" />}
                  <span className="max-w-[110px] truncate font-medium">{user.name}</span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
                    {user.role}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="Log out"
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-card-elevated hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Log out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>

        {/* Live Score Strip */}
        {!match || !sc ? (
          <div className="flex animate-pulse items-center justify-between rounded-2xl border border-line bg-card/60 px-4 py-4">
            <div className="h-7 w-40 rounded bg-slate-700/60" />
            <div className="h-5 w-24 rounded bg-slate-700/60" />
          </div>
        ) : (
          <div
            aria-live="polite"
            className="rounded-2xl border border-line bg-gradient-to-r from-[#0d2133] via-[#10293e] to-[#0c1d2e] px-3.5 py-3 shadow-lg shadow-black/25 sm:px-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="flex items-baseline gap-3">
                <div className="flex items-center gap-2">
                  <Radio className="hidden h-4 w-4 text-emerald-400 sm:block" />
                  <span className="text-sm font-bold tracking-wide text-emerald-300 sm:text-base">
                    {sc.battingTeamShort}
                  </span>
                </div>
                <span className="text-3xl font-extrabold tabular-nums tracking-tight text-white sm:text-4xl">
                  {sc.runs}/{sc.wickets}
                </span>
                <span className="text-sm font-medium tabular-nums text-slate-300">
                  ({sc.overs} ov)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-lg bg-slate-900/70 px-2.5 py-1 font-semibold tabular-nums text-slate-200 ring-1 ring-line">
                  CRR {sc.runRate.toFixed(2)}
                </span>
                {sc.target !== null && (
                  <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 font-semibold tabular-nums text-amber-200 ring-1 ring-amber-500/40">
                    Target {sc.target}
                    {sc.requiredRuns !== null && sc.requiredRuns > 0 ? ` · Need ${sc.requiredRuns}` : ""}
                    {sc.requiredRunRate !== null && sc.requiredRuns && sc.requiredRuns > 0
                      ? ` · RRR ${sc.requiredRunRate.toFixed(2)}`
                      : ""}
                  </span>
                )}
                {sc.firstInningsScore && (
                  <span className="rounded-lg bg-slate-900/70 px-2.5 py-1 font-medium tabular-nums text-slate-300 ring-1 ring-line">
                    1st Inn: {sc.firstInningsScore.teamShort} {sc.firstInningsScore.runs}/
                    {sc.firstInningsScore.wickets} ({sc.firstInningsScore.overs})
                  </span>
                )}
              </div>
            </div>

            {sc.resultText && (
              <p className="mt-1.5 text-xs font-semibold text-amber-300">{sc.resultText}</p>
            )}
            {sc.status === "innings_break" && (
              <p className="mt-1.5 text-xs font-semibold text-sky-300">
                Innings Break — Target {sc.target}. Over 1 of Innings 2 predictions are open!
              </p>
            )}

            {/* Batters / Bowler / Recent balls */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2 text-[11px] sm:text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-300">
                {sc.striker && (
                  <span>
                    <strong className="text-white">{sc.striker.name}*</strong>{" "}
                    <span className="tabular-nums text-emerald-300">
                      {sc.striker.runs}({sc.striker.balls})
                    </span>
                  </span>
                )}
                {sc.nonStriker && (
                  <span>
                    <span className="text-slate-200">{sc.nonStriker.name}</span>{" "}
                    <span className="tabular-nums text-slate-400">
                      {sc.nonStriker.runs}({sc.nonStriker.balls})
                    </span>
                  </span>
                )}
                {sc.bowler && (
                  <span className="text-slate-400">
                    Bowl: <strong className="text-slate-200">{sc.bowler.name}</strong>{" "}
                    <span className="tabular-nums">
                      {sc.bowler.wickets}/{sc.bowler.runsConceded}
                    </span>
                  </span>
                )}
              </div>

              {sc.recentBalls.length > 0 && (
                <div className="flex items-center gap-1 overflow-x-auto" aria-label="Recent deliveries">
                  {sc.recentBalls.slice(-8).map((b, idx) => (
                    <span
                      key={`${b}-${idx}`}
                      className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-full border px-1.5 text-[10px] font-bold tabular-nums ${badgeClass(b)}`}
                    >
                      {b}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
